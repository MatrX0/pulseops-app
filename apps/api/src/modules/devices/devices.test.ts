import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX } from '../../app';
import { deviceTokens } from '../../db/schema';
import { createHarness, type Harness } from '../../test/harness';

const URL_ = `${API_PREFIX}/devices/push-token`;
const token = () => `ExponentPushToken[${Math.random().toString(36).slice(2, 14)}]`;

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ deviceRateLimitPerMinute: 5 });
});
afterAll(async () => {
  await h.close();
});

describe('POST /devices/push-token', () => {
  it('registers a device for the caller', async () => {
    const user = await h.signUp();
    const pushToken = token();
    const res = await h.app.inject({ method: 'POST', url: URL_, headers: user.auth, payload: { pushToken, platform: 'ios' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ platform: 'ios' });
    const rows = await h.db.select().from(deviceTokens).where(eq(deviceTokens.pushToken, pushToken));
    expect(rows).toMatchObject([{ userId: user.userId, platform: 'ios' }]);
  });

  it('is idempotent and moves a token to whoever registers it last', async () => {
    const alice = await h.signUp();
    const bob = await h.signUp();
    const pushToken = token();
    const first = await h.app.inject({ method: 'POST', url: URL_, headers: alice.auth, payload: { pushToken, platform: 'android' } });
    const again = await h.app.inject({ method: 'POST', url: URL_, headers: alice.auth, payload: { pushToken, platform: 'android' } });
    expect(again.json<{ id: string }>().id).toBe(first.json<{ id: string }>().id);

    await h.app.inject({ method: 'POST', url: URL_, headers: bob.auth, payload: { pushToken, platform: 'android' } });
    const rows = await h.db.select().from(deviceTokens).where(eq(deviceTokens.pushToken, pushToken));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(bob.userId);
  });

  it('rejects anonymous callers and malformed tokens', async () => {
    const user = await h.signUp();
    const anon = await h.app.inject({ method: 'POST', url: URL_, payload: { pushToken: token(), platform: 'ios' } });
    expect(anon.statusCode).toBe(401);
    const bad = await h.app.inject({ method: 'POST', url: URL_, headers: user.auth, payload: { pushToken: 'fcm-raw-token', platform: 'ios' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('rate limits registrations per user', async () => {
    const user = await h.signUp();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await h.app.inject({ method: 'POST', url: URL_, headers: user.auth, payload: { pushToken: token(), platform: 'ios' } });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes.at(-1)).toBe(429);
    // Another user on the same IP has their own budget.
    const other = await h.signUp();
    const res = await h.app.inject({ method: 'POST', url: URL_, headers: other.auth, payload: { pushToken: token(), platform: 'ios' } });
    expect(res.statusCode).toBe(200);
  });
});

describe('DELETE /devices/push-token', () => {
  it("removes the caller's device but cannot remove someone else's", async () => {
    const alice = await h.signUp();
    const mallory = await h.signUp();
    const pushToken = token();
    await h.app.inject({ method: 'POST', url: URL_, headers: alice.auth, payload: { pushToken, platform: 'ios' } });

    const foreign = await h.app.inject({ method: 'DELETE', url: URL_, headers: mallory.auth, payload: { pushToken } });
    expect(foreign.statusCode).toBe(204);
    expect(await h.db.select().from(deviceTokens).where(eq(deviceTokens.pushToken, pushToken))).toHaveLength(1);

    const own = await h.app.inject({ method: 'DELETE', url: URL_, headers: alice.auth, payload: { pushToken } });
    expect(own.statusCode).toBe(204);
    expect(await h.db.select().from(deviceTokens).where(eq(deviceTokens.pushToken, pushToken))).toHaveLength(0);
  });
});

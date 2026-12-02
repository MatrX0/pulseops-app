import { and, count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkResults, incidents, monitors, users, webhookEvents } from '../db/schema';
import { verifyPassword } from '../lib/password';
import { createHarness, type Harness } from '../test/harness';
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemo } from './seed';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('portfolio seed', () => {
  it('creates the demo account, four monitors, 24h of history, resolved incidents and webhook logs', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const result = await seedDemo(h.db, { now });
    expect(result).toMatchObject({ status: 'seeded', email: DEMO_EMAIL, monitors: 4, incidents: 3, webhooks: 9 });

    const [user] = await h.db.select().from(users).where(eq(users.email, DEMO_EMAIL));
    expect(user).toBeDefined();
    expect(await verifyPassword(DEMO_PASSWORD, user?.passwordHash ?? '')).toBe(true);

    const rows = await h.db.select().from(monitors).where(eq(monitors.userId, user?.id ?? ''));
    expect(rows.map((m) => m.name).sort()).toEqual(['API Gateway', 'Auth Service', 'Payment Webhook', 'Staging DB Proxy']);
    expect(rows.every((m) => m.url.startsWith('https://httpbin.org/'))).toBe(true);

    // 30s → 2880, 60s → 1440 ×2, 300s → 288 checks; all inside the last 24h.
    if (result.status !== 'seeded') throw new Error('unexpected');
    expect(result.checks).toBe(2880 + 1440 + 1440 + 288);
    const gateway = rows.find((m) => m.name === 'API Gateway');
    const [{ value: gatewayFailures } = { value: -1 }] = await h.db
      .select({ value: count() })
      .from(checkResults)
      .where(and(eq(checkResults.monitorId, gateway?.id ?? ''), eq(checkResults.isSuccess, false)));
    expect(gatewayFailures).toBe(1); // the lone flap: no incident

    const seededIncidents = await h.db.select().from(incidents);
    expect(seededIncidents.filter((i) => i.status === 'RESOLVED' && i.durationSec !== null)).toHaveLength(3);
    for (const incident of seededIncidents) {
      expect(incident.timeline.at(0)?.type).toBe('CHECK_FAILED');
      expect(incident.timeline.at(-1)?.type).toBe('RESOLVED');
      expect(incident.startedAt.getTime()).toBeLessThan(incident.resolvedAt?.getTime() ?? 0);
    }

    const hooks = await h.db.select().from(webhookEvents);
    expect(hooks.some((w) => !w.signatureValid && w.responseStatus === 401)).toBe(true);
  });

  it('is idempotent: refuses to duplicate, and --reset recreates from scratch', async () => {
    expect(await seedDemo(h.db)).toEqual({ status: 'exists', email: DEMO_EMAIL });
    const again = await seedDemo(h.db, { reset: true, targetBase: 'https://echo.example.com/' });
    expect(again.status).toBe('seeded');
    const all = await h.db.select().from(monitors);
    expect(all).toHaveLength(4);
    expect(all.every((m) => m.url.startsWith('https://echo.example.com/'))).toBe(true);
  });
});

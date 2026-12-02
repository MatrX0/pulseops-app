import { eq } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pushDataSchema } from '@pulseops/shared';
import { deviceTokens } from '../db/schema';
import { createHarness, type Harness } from '../test/harness';
import {
  buildPushMessage,
  createExpoPushNotifier,
  createLogNotifier,
  type AlertNotification,
  type ExpoPushMessage,
} from './notifications';

const INCIDENT = '0b8f5a8e-3c1d-4c3e-9a51-2f4d6e7a8b90';
const MONITOR = '6f1c2b0e-8a43-4f7e-9d61-0c2b8e5a1f00';

const alert = (userId: string, category: AlertNotification['category'] = 'CRITICAL'): AlertNotification => ({
  category,
  userId,
  monitorId: MONITOR,
  incidentId: INCIDENT,
  title: 'Auth API is down',
  body: 'HTTP 503 on 3 consecutive checks',
});

/** Records requests and answers like the Expo Push API. */
function fakeExpo(ticketFor: (msg: ExpoPushMessage) => object = () => ({ status: 'ok', id: 'ticket' })) {
  const requests: { headers: Record<string, string>; body: ExpoPushMessage[] }[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as ExpoPushMessage[];
    requests.push({ headers: init?.headers as Record<string, string>, body });
    return new Response(JSON.stringify({ data: body.map(ticketFor) }), { status: 200 });
  }) as typeof fetch;
  return { requests, fetchImpl };
}

const silent = pino({ level: 'silent' });
const token = (i: number) => `ExponentPushToken[device-${i}]`;

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

async function userWithDevices(count: number) {
  const user = await h.signUp();
  if (count > 0) {
    await h.db.insert(deviceTokens).values(
      Array.from({ length: count }, (_, i) => ({
        userId: user.userId,
        pushToken: token(i + Math.floor(Math.random() * 1e9)),
        platform: i % 2 === 0 ? ('ios' as const) : ('android' as const),
      })),
    );
  }
  return user;
}

describe('buildPushMessage', () => {
  it('maps categories to channel, priority and a deep link the app accepts', () => {
    const critical = buildPushMessage(token(1), alert('u', 'CRITICAL'));
    expect(critical).toMatchObject({ channelId: 'critical', priority: 'high', interruptionLevel: 'time-sensitive', sound: 'default' });
    expect(critical.data).toEqual({ category: 'CRITICAL', incidentId: INCIDENT, monitorId: MONITOR, url: `pulseops://incident/${INCIDENT}` });
    expect(pushDataSchema.safeParse(critical.data).success).toBe(true);

    expect(buildPushMessage(token(1), alert('u', 'WARNING'))).toMatchObject({ channelId: 'warning', priority: 'normal' });
    expect(buildPushMessage(token(1), alert('u', 'RESOLVED'))).toMatchObject({ channelId: 'resolved', sound: null, interruptionLevel: 'passive' });
  });
});

describe('Expo push notifier', () => {
  it('sends one message per registered device, in batches of 100', async () => {
    const user = await userWithDevices(150);
    const expo = fakeExpo();
    await createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: expo.fetchImpl }).notify(alert(user.userId));
    expect(expo.requests.map((r) => r.body.length)).toEqual([100, 50]);
    expect(expo.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('sends the access token when configured', async () => {
    const user = await userWithDevices(1);
    const expo = fakeExpo();
    await createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: expo.fetchImpl, accessToken: 'expo-secret' }).notify(
      alert(user.userId),
    );
    expect(expo.requests[0]?.headers.authorization).toBe('Bearer expo-secret');
  });

  it('prunes tokens Expo reports as DeviceNotRegistered and keeps the rest', async () => {
    const user = await userWithDevices(3);
    const tokens = (await h.db.select().from(deviceTokens).where(eq(deviceTokens.userId, user.userId))).map((d) => d.pushToken);
    const dead = tokens[1];
    const expo = fakeExpo((msg) =>
      msg.to === dead
        ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } }
        : { status: 'ok', id: 't' },
    );
    await createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: expo.fetchImpl }).notify(alert(user.userId));
    const left = (await h.db.select().from(deviceTokens).where(eq(deviceTokens.userId, user.userId))).map((d) => d.pushToken);
    expect(left.sort()).toEqual(tokens.filter((t) => t !== dead).sort());
  });

  it('does nothing for users without devices', async () => {
    const user = await userWithDevices(0);
    const expo = fakeExpo();
    await createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: expo.fetchImpl }).notify(alert(user.userId));
    expect(expo.requests).toHaveLength(0);
  });

  it('never throws into the alert engine when Expo is down', async () => {
    const user = await userWithDevices(1);
    const broken = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const rejected = (async () => new Response('{"errors":[{"code":"X","message":"bad"}]}', { status: 500 })) as typeof fetch;
    await expect(createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: broken }).notify(alert(user.userId))).resolves.toBeUndefined();
    await expect(createExpoPushNotifier({ db: h.db, log: silent, fetchImpl: rejected }).notify(alert(user.userId))).resolves.toBeUndefined();
  });
});

describe('log notifier (PUSH_PROVIDER=log)', () => {
  it('logs instead of sending', async () => {
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (line: string) => void lines.push(line) });
    await createLogNotifier(log).notify(alert('user-1', 'WARNING'));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ alert: { category: 'WARNING', incidentId: INCIDENT } });
  });
});

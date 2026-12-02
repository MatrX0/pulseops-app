import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createMemoryOnceStore,
  createMemoryStreakCounters,
  createRedisEventBus,
  createRedisOnceStore,
  createRedisStreakCounters,
  type OnceStore,
  type StreakCounters,
} from './redis-primitives';

/*
 * The Redis implementations run against a real server when TEST_REDIS_URL is
 * set (e.g. `TEST_REDIS_URL=redis://localhost:6379/15` with docker compose up);
 * the in-memory twins used by the other suites always run the same contract.
 */
const redisUrl = process.env.TEST_REDIS_URL;

function contract(name: string, make: () => { streaks: StreakCounters; once: OnceStore }) {
  describe(name, () => {
    it('tracks consecutive outcomes, resetting the opposite streak', async () => {
      const { streaks } = make();
      const id = `m-${Math.random()}`;
      expect(await streaks.record(id, false)).toEqual({ consecutiveFailures: 1, consecutiveSuccesses: 0 });
      expect(await streaks.record(id, false)).toEqual({ consecutiveFailures: 2, consecutiveSuccesses: 0 });
      expect(await streaks.record(id, true)).toEqual({ consecutiveFailures: 0, consecutiveSuccesses: 1 });
      expect(await streaks.record(id, false)).toEqual({ consecutiveFailures: 1, consecutiveSuccesses: 0 });
      await streaks.reset(id);
      expect(await streaks.record(id, true)).toEqual({ consecutiveFailures: 0, consecutiveSuccesses: 1 });
    });

    it('stays consistent under concurrent writers', async () => {
      const { streaks } = make();
      const id = `m-${Math.random()}`;
      const results = await Promise.all(Array.from({ length: 25 }, () => streaks.record(id, false)));
      expect(results.map((r) => r.consecutiveFailures).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 25 }, (_, i) => i + 1),
      );
    });

    it('claims a once-key a single time', async () => {
      const { once } = make();
      const key = `k-${Math.random()}`;
      const claims = await Promise.all(Array.from({ length: 10 }, () => once.claim(key, 60)));
      expect(claims.filter(Boolean)).toHaveLength(1);
    });
  });
}

contract('in-memory primitives', () => ({ streaks: createMemoryStreakCounters(), once: createMemoryOnceStore() }));

describe.skipIf(redisUrl === undefined)('Redis primitives', () => {
  let redis: Redis;
  let subscriber: Redis;
  beforeAll(() => {
    redis = new Redis(redisUrl ?? '');
    subscriber = new Redis(redisUrl ?? '');
  });
  afterAll(async () => {
    await Promise.all([redis.quit(), subscriber.quit()]);
  });

  contract('redis', () => ({ streaks: createRedisStreakCounters(redis), once: createRedisOnceStore(redis) }));

  it('fans pub/sub events out to the right user only', async () => {
    const bus = createRedisEventBus(redis, subscriber);
    await new Promise((r) => setTimeout(r, 100)); // let SUBSCRIBE land
    const got: string[] = [];
    const unsubscribe = bus.subscribe('user-a', (e) => got.push(e.type));
    await bus.publish('user-b', { type: 'ready', at: new Date().toISOString() });
    await bus.publish('user-a', { type: 'ready', at: new Date().toISOString() });
    await new Promise((r) => setTimeout(r, 150));
    expect(got).toEqual(['ready']);
    unsubscribe();
    await bus.close();
  });
});

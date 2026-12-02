import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { streamEventSchema, type StreamEvent } from '@pulseops/shared';

/* -------------------------------------------------------------------------- */
/* Streak counters                                                            */
/* -------------------------------------------------------------------------- */

export interface Streak {
  consecutiveFailures: number;
  consecutiveSuccesses: number;
}

/** Consecutive outcome counters per monitor (flap prevention input). */
export interface StreakCounters {
  /** Atomically extends the matching streak and zeroes the other one. */
  record(monitorId: string, isSuccess: boolean): Promise<Streak>;
  reset(monitorId: string): Promise<void>;
}

const STREAK_TTL_SEC = 7 * 24 * 60 * 60;
const streakKeys = (id: string) => ({ fail: `alert:streak:${id}:fail`, ok: `alert:streak:${id}:ok` });

export function createRedisStreakCounters(redis: Redis): StreakCounters {
  return {
    async record(monitorId, isSuccess) {
      const keys = streakKeys(monitorId);
      const grow = isSuccess ? keys.ok : keys.fail;
      const clear = isSuccess ? keys.fail : keys.ok;
      // MULTI/EXEC: two workers probing the same monitor can't interleave half-updates.
      const results = await redis.multi().incr(grow).del(clear).expire(grow, STREAK_TTL_SEC).exec();
      const [incrErr, count] = results?.[0] ?? [new Error('MULTI aborted'), 0];
      if (incrErr) throw incrErr;
      const n = Number(count);
      return isSuccess ? { consecutiveFailures: 0, consecutiveSuccesses: n } : { consecutiveFailures: n, consecutiveSuccesses: 0 };
    },
    async reset(monitorId) {
      const keys = streakKeys(monitorId);
      await redis.del(keys.fail, keys.ok);
    },
  };
}

export function createMemoryStreakCounters(): StreakCounters {
  const streaks = new Map<string, Streak>();
  return {
    async record(monitorId, isSuccess) {
      const prev = streaks.get(monitorId) ?? { consecutiveFailures: 0, consecutiveSuccesses: 0 };
      const next = isSuccess
        ? { consecutiveFailures: 0, consecutiveSuccesses: prev.consecutiveSuccesses + 1 }
        : { consecutiveFailures: prev.consecutiveFailures + 1, consecutiveSuccesses: 0 };
      streaks.set(monitorId, next);
      return next;
    },
    async reset(monitorId) {
      streaks.delete(monitorId);
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Once-keys (alert cooldowns, webhook replay protection)                     */
/* -------------------------------------------------------------------------- */

export interface OnceStore {
  /** True the first time `key` is claimed within `ttlSec`; false while it is held. */
  claim(key: string, ttlSec: number): Promise<boolean>;
}

export function createRedisOnceStore(redis: Redis): OnceStore {
  return {
    async claim(key, ttlSec) {
      return (await redis.set(key, '1', 'EX', ttlSec, 'NX')) === 'OK';
    },
  };
}

export function createMemoryOnceStore(now: () => number = Date.now): OnceStore {
  const held = new Map<string, number>();
  return {
    async claim(key, ttlSec) {
      const until = held.get(key);
      if (until !== undefined && until > now()) return false;
      held.set(key, now() + ttlSec * 1000);
      return true;
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Event bus (worker → API → SSE clients)                                     */
/* -------------------------------------------------------------------------- */

export type StreamListener = (event: StreamEvent) => void;

export interface EventBus {
  publish(userId: string, event: StreamEvent): Promise<void>;
  /** Local subscription for one user's SSE connections. */
  subscribe(userId: string, listener: StreamListener): () => void;
  close(): Promise<void>;
}

const CHANNEL = 'pulseops:events';

function createLocalFanout() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return {
    emit: (userId: string, event: StreamEvent) => emitter.emit(userId, event),
    subscribe(userId: string, listener: StreamListener) {
      emitter.on(userId, listener);
      return () => {
        emitter.off(userId, listener);
      };
    },
    count: (userId: string) => emitter.listenerCount(userId),
  };
}

/**
 * Redis pub/sub so a worker in another process can reach SSE clients held by
 * the API process. `subscriber` must be a dedicated connection.
 */
export function createRedisEventBus(publisher: Redis, subscriber?: Redis): EventBus {
  const fanout = createLocalFanout();
  if (subscriber !== undefined) {
    void subscriber.subscribe(CHANNEL);
    subscriber.on('message', (channel: string, message: string) => {
      if (channel !== CHANNEL) return;
      try {
        const envelope = JSON.parse(message) as { userId?: unknown; event?: unknown };
        const parsed = streamEventSchema.safeParse(envelope.event);
        if (typeof envelope.userId === 'string' && parsed.success) fanout.emit(envelope.userId, parsed.data);
      } catch {
        // Ignore malformed messages; the channel is internal.
      }
    });
  }
  return {
    async publish(userId, event) {
      await publisher.publish(CHANNEL, JSON.stringify({ userId, event }));
    },
    subscribe: (userId, listener) => fanout.subscribe(userId, listener),
    async close() {
      if (subscriber !== undefined) await subscriber.unsubscribe(CHANNEL).catch(() => undefined);
    },
  };
}

export function createMemoryEventBus(): EventBus & { published: { userId: string; event: StreamEvent }[] } {
  const fanout = createLocalFanout();
  const published: { userId: string; event: StreamEvent }[] = [];
  return {
    published,
    async publish(userId, event) {
      published.push({ userId, event });
      fanout.emit(userId, event);
    },
    subscribe: (userId, listener) => fanout.subscribe(userId, listener),
    async close() {},
  };
}

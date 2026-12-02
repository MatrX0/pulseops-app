import { Queue, type ConnectionOptions } from 'bullmq';

export const CHECK_QUEUE = 'monitor-checks';
export const CHECK_JOB = 'check';

export interface CheckJobData {
  monitorId: string;
}

export interface ScheduledMonitor {
  id: string;
  intervalSec: number;
}

/**
 * Keeps one repeating BullMQ job per active monitor. The API calls `upsert`
 * / `remove` on every change; the worker calls `sync` at boot to repair drift
 * (e.g. if Redis was flushed or a request failed half-way).
 */
export interface MonitorScheduler {
  upsert(monitor: ScheduledMonitor): Promise<void>;
  remove(monitorId: string): Promise<void>;
  sync(active: readonly ScheduledMonitor[]): Promise<{ upserted: number; removed: number }>;
  close(): Promise<void>;
}

export const schedulerIdFor = (monitorId: string) => `monitor:${monitorId}`;

export function createBullScheduler(connection: ConnectionOptions): MonitorScheduler {
  const queue = new Queue<CheckJobData>(CHECK_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 1, // a failed probe is data, not an error to retry
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    },
  });

  const upsert = async (monitor: ScheduledMonitor) => {
    await queue.upsertJobScheduler(
      schedulerIdFor(monitor.id),
      { every: monitor.intervalSec * 1000 },
      { name: CHECK_JOB, data: { monitorId: monitor.id } },
    );
  };

  const remove = async (monitorId: string) => {
    await queue.removeJobScheduler(schedulerIdFor(monitorId));
  };

  return {
    upsert,
    remove,
    async sync(active) {
      const wanted = new Set(active.map((m) => schedulerIdFor(m.id)));
      const existing = await queue.getJobSchedulers(0, -1);
      let removed = 0;
      for (const scheduler of existing) {
        if (!wanted.has(scheduler.key)) {
          await queue.removeJobScheduler(scheduler.key);
          removed += 1;
        }
      }
      for (const monitor of active) await upsert(monitor);
      return { upserted: active.length, removed };
    },
    close: () => queue.close(),
  };
}

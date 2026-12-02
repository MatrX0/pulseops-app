import { Worker, type ConnectionOptions } from 'bullmq';
import { eq, ne } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client';
import { monitors } from '../db/schema';
import type { AlertEngine } from '../services/alertEngine';
import type { EventBus } from '../services/redis-primitives';
import { runMonitorCheck } from './check-runner';
import type { Prober } from './probe';
import { CHECK_QUEUE, type CheckJobData, type MonitorScheduler } from './scheduler';

export interface CheckWorkerDeps {
  db: Database;
  probe: Prober;
  scheduler: MonitorScheduler;
  engine: AlertEngine;
  bus: EventBus;
  connection: ConnectionOptions;
  concurrency: number;
  log: FastifyBaseLogger;
}

export type CheckJobOutcome =
  | { skipped: 'deleted' | 'paused' }
  | { checkId: number; isSuccess: boolean; latencyMs: number };

/** Registers every non-paused monitor with the scheduler and drops stale schedules. */
export async function syncSchedules(db: Database, scheduler: MonitorScheduler) {
  const active = await db
    .select({ id: monitors.id, intervalSec: monitors.intervalSec })
    .from(monitors)
    .where(ne(monitors.currentStatus, 'PAUSED'));
  return scheduler.sync(active);
}

export function startCheckWorker(deps: CheckWorkerDeps): Worker<CheckJobData, CheckJobOutcome> {
  const { db, probe, scheduler, engine, bus, log } = deps;

  const worker = new Worker<CheckJobData, CheckJobOutcome>(
    CHECK_QUEUE,
    async (job) => {
      const [monitor] = await db.select().from(monitors).where(eq(monitors.id, job.data.monitorId)).limit(1);
      if (monitor === undefined) {
        await scheduler.remove(job.data.monitorId);
        return { skipped: 'deleted' };
      }
      if (monitor.currentStatus === 'PAUSED') {
        await scheduler.remove(monitor.id);
        return { skipped: 'paused' };
      }
      const row = await runMonitorCheck({ db, probe, engine, bus }, monitor);
      return { checkId: row.id, isSuccess: row.isSuccess, latencyMs: row.latencyMs };
    },
    { connection: deps.connection, concurrency: deps.concurrency },
  );

  worker.on('completed', (job, outcome) => {
    if ('skipped' in outcome) {
      log.info({ monitorId: job.data.monitorId, skipped: outcome.skipped }, 'check skipped');
    } else {
      log.debug({ monitorId: job.data.monitorId, ...outcome }, 'check stored');
    }
  });
  worker.on('failed', (job, err) => {
    log.error({ err, monitorId: job?.data.monitorId }, 'check job crashed');
  });
  worker.on('error', (err) => log.error({ err }, 'worker error'));

  return worker;
}

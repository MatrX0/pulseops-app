import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { eq } from 'drizzle-orm';
import { monitors } from '../db/schema';
import { runSslInspection, sweepSslCertificates, type SslRunnerDeps } from './sslInspector';

export const SSL_QUEUE = 'ssl-inspections';
const SWEEP_SCHEDULER_ID = 'ssl:sweep';
/** The sweep runs hourly but only touches monitors whose last inspection is > 12h old. */
const SWEEP_EVERY_MS = 60 * 60 * 1000;

type SslJob = { name: 'sweep' } | { name: 'inspect'; monitorId: string };
interface SslJobData {
  monitorId?: string;
}

/** API-side handle: ask for a prompt inspection after a monitor is created or its URL changes. */
export interface SslScheduler {
  inspectSoon(monitorId: string): Promise<void>;
  /** Registers the hourly sweep (idempotent). Called by the worker at boot. */
  ensureSweep(): Promise<void>;
  close(): Promise<void>;
}

export function createBullSslScheduler(connection: ConnectionOptions): SslScheduler {
  const queue = new Queue<SslJobData>(SSL_QUEUE, {
    connection,
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: { count: 500 } },
  });
  return {
    async inspectSoon(monitorId) {
      // jobId dedupes bursts (create + immediate PATCH) while a job is still queued.
      await queue.add('inspect', { monitorId }, { jobId: `inspect-${monitorId}`, delay: 2_000 });
    },
    async ensureSweep() {
      await queue.upsertJobScheduler(SWEEP_SCHEDULER_ID, { every: SWEEP_EVERY_MS, immediately: true }, { name: 'sweep', data: {} });
    },
    close: () => queue.close(),
  };
}

function parseJob(name: string, data: SslJobData): SslJob | null {
  if (name === 'sweep') return { name: 'sweep' };
  if (name === 'inspect' && typeof data.monitorId === 'string') return { name: 'inspect', monitorId: data.monitorId };
  return null;
}

export function startSslWorker(deps: SslRunnerDeps & { connection: ConnectionOptions }): Worker<SslJobData> {
  const { connection, ...runner } = deps;
  const worker = new Worker<SslJobData>(
    SSL_QUEUE,
    async (job) => {
      const parsed = parseJob(job.name, job.data);
      if (parsed === null) return { skipped: 'unknown-job' };
      if (parsed.name === 'sweep') {
        const outcome = await sweepSslCertificates(runner);
        if (outcome.inspected > 0) runner.log.info(outcome, 'ssl sweep finished');
        return outcome;
      }
      const [monitor] = await runner.db.select().from(monitors).where(eq(monitors.id, parsed.monitorId)).limit(1);
      if (monitor === undefined || monitor.currentStatus === 'PAUSED') return { skipped: 'gone-or-paused' };
      const result = await runSslInspection(runner, monitor);
      return { ok: result.ok };
    },
    // Handshakes are cheap but external; keep the fan-out small.
    { connection, concurrency: 2 },
  );
  worker.on('failed', (job, err) => runner.log.error({ err, job: job?.name }, 'ssl job crashed'));
  worker.on('error', (err) => runner.log.error({ err }, 'ssl worker error'));
  return worker;
}

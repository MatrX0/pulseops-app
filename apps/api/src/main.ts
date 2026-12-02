import type { Worker } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { buildApp } from './app';
import { connectDatabase } from './db/client';
import { loadEnv } from './env';
import { createLogger } from './lib/logger';
import { AlertEngine } from './services/alertEngine';
import { createNotifier } from './services/notifications';
import {
  createRedisEventBus,
  createRedisOnceStore,
  createRedisStreakCounters,
} from './services/redis-primitives';
import { SslAlertEngine } from './services/sslAlertEngine';
import { createProber } from './worker/probe';
import { createBullScheduler } from './worker/scheduler';
import { createBullSslScheduler, startSslWorker } from './worker/ssl-sweep';
import { createCertificateInspector } from './worker/sslInspector';
import { startCheckWorker, syncSchedules } from './worker/worker';

const env = loadEnv();
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const roleArg = arg('role');
const role = roleArg === 'api' || roleArg === 'worker' || roleArg === 'all' ? roleArg : env.PROCESS_ROLE;
const runApi = role !== 'worker';
const runWorker = role !== 'api';
/** `--exit-after=<seconds>`: shut down cleanly after a fixed time (smoke tests, CI). */
const exitAfterSec = Number(arg('exit-after') ?? 0);

const log = createLogger(env);
const pushLog = log.child({ module: 'push' });

// BullMQ needs `maxRetriesPerRequest: null`; pub/sub needs its own connection.
const redisOptions = { maxRetriesPerRequest: null } as const;
const { db, close: closeDb } = connectDatabase(env.DATABASE_URL);
const commandRedis = new Redis(env.REDIS_URL, redisOptions);
const subscriberRedis = runApi ? new Redis(env.REDIS_URL, redisOptions) : undefined;
const bus = createRedisEventBus(commandRedis, subscriberRedis);
const once = createRedisOnceStore(commandRedis);
const notifier = createNotifier({ provider: env.PUSH_PROVIDER, db, log: pushLog, expoAccessToken: env.EXPO_ACCESS_TOKEN });
const engine = new AlertEngine({
  db,
  streaks: createRedisStreakCounters(commandRedis),
  once,
  bus,
  notifier,
  log: log.child({ module: 'alerts' }),
});
const scheduler = createBullScheduler(commandRedis);
const sslScheduler = createBullSslScheduler(commandRedis);
const probe = createProber();

let app: FastifyInstance | undefined;
const workers: Worker[] = [];
let workerRedis: Redis | undefined;

async function start(): Promise<void> {
  log.info({ role, push: env.PUSH_PROVIDER }, 'starting PulseOps');
  if (env.PUSH_PROVIDER === 'log') pushLog.info('PUSH_PROVIDER=log: alerts are logged, no push notifications are sent');

  if (runWorker) {
    const workerLog = log.child({ module: 'worker' });
    const synced = await syncSchedules(db, scheduler);
    workerLog.info(synced, 'check schedules synced with database');
    workerRedis = new Redis(env.REDIS_URL, redisOptions);
    workers.push(
      startCheckWorker({
        db,
        probe,
        scheduler,
        engine,
        bus,
        connection: workerRedis,
        concurrency: env.WORKER_CONCURRENCY,
        log: workerLog,
      }),
    );
    const sslLog = log.child({ module: 'ssl' });
    await sslScheduler.ensureSweep();
    workers.push(
      startSslWorker({
        db,
        inspect: createCertificateInspector(),
        alerts: new SslAlertEngine({ db, once, bus, notifier, log: sslLog }),
        bus,
        log: sslLog,
        connection: workerRedis,
      }),
    );
    workerLog.info({ concurrency: env.WORKER_CONCURRENCY }, 'poller and ssl inspector running');
  }

  if (runApi) {
    app = await buildApp({
      db,
      scheduler,
      sslScheduler,
      probe,
      engine,
      bus,
      once,
      jwtSecret: env.JWT_SECRET,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
      corsOrigin: env.CORS_ORIGIN,
      loggerInstance: log.child({ module: 'http' }),
      globalRateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE,
    });
    await app.listen({ host: env.HOST, port: env.PORT });
  }

  if (exitAfterSec > 0) {
    log.info({ exitAfterSec }, 'will exit automatically');
    setTimeout(() => void shutdown('exit-after'), exitAfterSec * 1000).unref();
  }
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'shutting down');
  const timer = setTimeout(() => {
    log.error('graceful shutdown timed out');
    process.exit(1);
  }, 15_000);
  timer.unref();
  // Stop taking work first, then release connections.
  await app?.close();
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled([scheduler.close(), sslScheduler.close()]);
  await bus.close();
  await Promise.allSettled([commandRedis.quit(), subscriberRedis?.quit(), workerRedis?.quit(), closeDb()]);
  log.info('bye');
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

start().catch((err: unknown) => {
  log.fatal({ err }, 'failed to start');
  void shutdown('startup-failure').finally(() => {
    process.exitCode = 1;
  });
});

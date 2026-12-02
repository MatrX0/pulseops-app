import pino, { type Logger, type LoggerOptions } from 'pino';
import type { Env } from '../env';

/**
 * One structured (JSON) pino logger for the whole process. Fastify, the
 * poller, the SSL sweep and the push dispatcher log through child loggers
 * tagged with `module`, so `module=ssl` or a `requestId` can be filtered in any
 * log pipeline. Development pretty-prints the same records.
 */

/** Never let credentials reach a log line, even when a whole object is logged. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-pulseops-signature"]',
  'headers.authorization',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.pushToken',
  '*.webhookSecret',
  '*.secret',
  '*.accessToken',
];

export function loggerOptions(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): LoggerOptions {
  const base: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service: 'pulseops-api', env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    formatters: { level: (label) => ({ level: label }) },
  };
  if (env.NODE_ENV !== 'development') return base;
  // pino-pretty ignores `formatters.level`; keep numeric levels for it.
  const { formatters: _ignored, ...pretty } = base;
  return {
    ...pretty,
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname,service,env' },
    },
  };
}

export function createLogger(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): Logger {
  return pino(loggerOptions(env));
}

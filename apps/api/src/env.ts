import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  CORS_ORIGIN: z.string().default('*'),
  PROCESS_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/, 'Use a duration like 15m, 12h or 7d').default('7d'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(200).default(10),
  /** Requests per minute per signed-in user (or per IP when anonymous) on every route. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(300),
  /**
   * `log` (default): alerts are only logged, nothing leaves the machine.
   * `expo`: deliver through the Expo Push API (APNs / FCM) to registered devices.
   */
  PUSH_PROVIDER: z.enum(['log', 'expo']).default('log'),
  /** Only needed when "enhanced push security" is enabled on the Expo project. */
  EXPO_ACCESS_TOKEN: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v === '' ? undefined : v)),
});

export type Env = z.infer<typeof envSchema>;

/** Validates `process.env` once at boot and exits with a readable message on failure. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}\nSee apps/api/.env.example.`);
  }
  return parsed.data;
}

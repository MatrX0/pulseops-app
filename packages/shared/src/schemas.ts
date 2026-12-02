import { z } from 'zod';
import {
  checkErrorCategorySchema,
  checkIntervalSchema,
  devicePlatformSchema,
  httpMethodSchema,
  incidentKindSchema,
  incidentStatusSchema,
  metricsRangeSchema,
  monitorStatusSchema,
  pushCategorySchema,
  severitySchema,
  webhookSourceSchema,
} from './enums';

const isoDate = z.iso.datetime({ offset: true });

/* -------------------------------------------------------------------------- */
/* Monitor                                                                    */
/* -------------------------------------------------------------------------- */

export const monitorSchema = z.object({
  id: z.uuid(),
  userId: z.string().min(1),
  name: z.string().min(1).max(80),
  url: z.url({ protocol: /^https?$/ }),
  method: httpMethodSchema,
  intervalSec: checkIntervalSchema,
  timeoutMs: z.number().int().min(500).max(30_000),
  expectedStatus: z.number().int().min(100).max(599),
  failureThreshold: z.number().int().min(1).max(10),
  recoveryThreshold: z.number().int().min(1).max(10),
  currentStatus: monitorStatusSchema,
  /** Peer certificate `valid_to`, from the SSL inspector (HTTPS monitors only). */
  sslExpiresAt: isoDate.nullable(),
  /** Certificate subject common name, e.g. `api.example.com`. */
  sslSubject: z.string().nullable(),
  /** Issuing CA, e.g. `Let's Encrypt R11`. */
  sslIssuer: z.string().nullable(),
  /** When the certificate was last inspected; null until the first inspection. */
  sslCheckedAt: isoDate.nullable(),
  createdAt: isoDate,
});
export type Monitor= z.infer<typeof monitorSchema>;

const monitorFields = {
  name: z.string().trim().min(1, 'Give the monitor a name').max(80),
  url: z.url({ protocol: /^https?$/, error: 'Enter a full http:// or https:// URL' }).max(2048),
  method: httpMethodSchema,
  intervalSec: checkIntervalSchema,
  timeoutMs: z.number().int().min(500).max(30_000),
  expectedStatus: z.number().int().min(100).max(599),
  failureThreshold: z.number().int().min(1).max(10),
  recoveryThreshold: z.number().int().min(1).max(10),
};

/** `POST /api/v1/monitors` */
export const createMonitorInputSchema = z.object({
  name: monitorFields.name,
  url: monitorFields.url,
  method: monitorFields.method.default('GET'),
  intervalSec: monitorFields.intervalSec.default(60),
  timeoutMs: monitorFields.timeoutMs.default(5_000),
  expectedStatus: monitorFields.expectedStatus.default(200),
  failureThreshold: monitorFields.failureThreshold.default(3),
  recoveryThreshold: monitorFields.recoveryThreshold.default(2),
});
export type CreateMonitorInput = z.input<typeof createMonitorInputSchema>;
export type CreateMonitorPayload = z.output<typeof createMonitorInputSchema>;

/** `PATCH /api/v1/monitors/:id` — any subset of fields, plus pause / resume. */
export const updateMonitorInputSchema = z
  .object({ ...monitorFields, paused: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Send at least one field to update' });
export type UpdateMonitorInput = z.infer<typeof updateMonitorInputSchema>;

export const monitorIdParamsSchema = z.object({ id: z.uuid() });

/** One point of the mini sparkline shown on dashboard cards. */
export const sparkPointSchema = z.object({
  latencyMs: z.number().int().nonnegative(),
  isSuccess: z.boolean(),
});
export type SparkPoint = z.infer<typeof sparkPointSchema>;

/** `GET /api/v1/monitors` list item: monitor + live health summary. */
export const monitorSummarySchema = monitorSchema.extend({
  uptime24h: z.number().min(0).max(100),
  lastLatencyMs: z.number().int().nonnegative().nullable(),
  lastStatusCode: z.number().int().nullable(),
  lastCheckedAt: isoDate.nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
  sparkline: z.array(sparkPointSchema),
});
export type MonitorSummary = z.infer<typeof monitorSummarySchema>;

/* -------------------------------------------------------------------------- */
/* Check results                                                              */
/* -------------------------------------------------------------------------- */

export const checkResultSchema = z.object({
  id: z.number().int().positive(),
  monitorId: z.uuid(),
  statusCode: z.number().int().nullable(),
  latencyMs: z.number().int().nonnegative(),
  isSuccess: z.boolean(),
  /** Machine-readable failure class; null on success. */
  errorCategory: checkErrorCategorySchema.nullable(),
  errorMessage: z.string().nullable(),
  checkedAt: isoDate,
});
export type CheckResult = z.infer<typeof checkResultSchema>;

/** `GET /api/v1/monitors/:id/checks` — newest first, keyset-paginated by `before`. */
export const checksQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: isoDate.optional(),
});
export type ChecksQuery = z.infer<typeof checksQuerySchema>;

export const checksPageSchema = z.object({
  items: z.array(checkResultSchema),
  /** Pass as `before` to fetch the next (older) page; null when exhausted. */
  nextCursor: isoDate.nullable(),
});
export type ChecksPage = z.infer<typeof checksPageSchema>;

/* -------------------------------------------------------------------------- */
/* Metrics                                                                    */
/* -------------------------------------------------------------------------- */

export const metricsQuerySchema = z.object({
  range: metricsRangeSchema.default('24h'),
});
export type MetricsQuery = z.infer<typeof metricsQuerySchema>;

export const metricsBucketSchema = z.object({
  bucketStart: isoDate,
  p50: z.number().nonnegative().nullable(),
  p95: z.number().nonnegative().nullable(),
  checks: z.number().int().nonnegative(),
  failures: z.number().int().nonnegative(),
});
export type MetricsBucket = z.infer<typeof metricsBucketSchema>;

export const monitorMetricsSchema = z.object({
  monitorId: z.uuid(),
  range: metricsRangeSchema,
  p50: z.number().nonnegative().nullable(),
  p95: z.number().nonnegative().nullable(),
  avg: z.number().nonnegative().nullable(),
  uptimePct: z.number().min(0).max(100),
  totalChecks: z.number().int().nonnegative(),
  failedChecks: z.number().int().nonnegative(),
  series: z.array(metricsBucketSchema),
});
export type MonitorMetrics = z.infer<typeof monitorMetricsSchema>;

/* -------------------------------------------------------------------------- */
/* Incidents                                                                  */
/* -------------------------------------------------------------------------- */

export const INCIDENT_EVENT_TYPES = [
  'CHECK_FAILED',
  'OPENED',
  'NOTIFIED',
  'ESCALATED',
  'ACKNOWLEDGED',
  'RESOLVED',
] as const;
export const incidentEventSchema = z.object({
  type: z.enum(INCIDENT_EVENT_TYPES),
  at: isoDate,
  detail: z.string(),
});
export type IncidentEvent = z.infer<typeof incidentEventSchema>;

export const incidentSchema = z.object({
  id: z.uuid(),
  monitorId: z.uuid(),
  monitorName: z.string(),
  /** AVAILABILITY = monitor DOWN; SSL_EXPIRY = certificate close to (or past) expiry. */
  kind: incidentKindSchema,
  severity: severitySchema,
  status: incidentStatusSchema,
  /** Short human summary, e.g. `HTTP 503 — 2 consecutive failures`. */
  summary: z.string(),
  /** Root cause token shown on the timeline, e.g. `HTTP 503`, `Timeout > 5000ms`. */
  cause: z.string(),
  /** Flap prevention confirmation: failed checks seen vs. the monitor threshold. */
  confirmedFailures: z.number().int().nonnegative(),
  failureThreshold: z.number().int().min(1),
  startedAt: isoDate,
  acknowledgedAt: isoDate.nullable(),
  resolvedAt: isoDate.nullable(),
  /** Downtime in seconds, recorded when the incident resolves. */
  durationSec: z.number().int().nonnegative().nullable(),
  timeline: z.array(incidentEventSchema),
});
export type Incident = z.infer<typeof incidentSchema>;

/** `GET /api/v1/incidents` — `active` is shorthand for OPEN + ACKNOWLEDGED. */
export const incidentListQuerySchema = z.object({
  status: z.union([incidentStatusSchema, z.literal('active')]).optional(),
  severity: severitySchema.optional(),
  kind: incidentKindSchema.optional(),
  monitorId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type IncidentListQuery = z.infer<typeof incidentListQuerySchema>;

export const incidentIdParamsSchema = z.object({ id: z.uuid() });

/* -------------------------------------------------------------------------- */
/* Alert rules                                                                */
/* -------------------------------------------------------------------------- */

export const alertRuleSchema = z.object({
  monitorId: z.uuid(),
  /** Consecutive failures before an incident opens (flap prevention). */
  failureThreshold: z.number().int().min(1).max(10),
  /** Consecutive successes before an open incident resolves. */
  recoveryThreshold: z.number().int().min(1).max(10),
  /** Redis TTL for `alert:cooldown:{monitorId}`. */
  cooldownSec: z.number().int().min(60).max(86_400),
  sslWarningDays: z.number().int().min(1).max(60),
  notifyOnRecovery: z.boolean(),
  channels: z.array(z.enum(['push'])).min(1),
});
export type AlertRule = z.infer<typeof alertRuleSchema>;

/* -------------------------------------------------------------------------- */
/* Inbound webhooks                                                           */
/* -------------------------------------------------------------------------- */

export const WEBHOOK_STATUSES = ['ok', 'warn', 'fail'] as const;
export const webhookStatusSchema = z.enum(WEBHOOK_STATUSES);
export type WebhookStatus = z.infer<typeof webhookStatusSchema>;

/**
 * Body accepted by `POST /api/v1/webhooks/:source` once the HMAC signature
 * checks out. `source` comes from the path, not the body.
 */
export const inboundWebhookBodySchema = z.object({
  event: z.string().min(1).max(120),
  status: webhookStatusSchema,
  message: z.string().max(500).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type InboundWebhookBody = z.infer<typeof inboundWebhookBodySchema>;

export const webhookSourceParamsSchema = z.object({ source: webhookSourceSchema });

/**
 * Signature scheme (Stripe-style):
 *   X-PulseOps-Monitor:   <monitor id>
 *   X-PulseOps-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>
 * Requests older than 5 minutes, or reusing a signature, are rejected with 401.
 */
export const WEBHOOK_SIGNATURE_HEADER = 'x-pulseops-signature';
export const WEBHOOK_MONITOR_HEADER = 'x-pulseops-monitor';
export const WEBHOOK_TOLERANCE_SEC = 300;

/** A received webhook as stored and shown in the log explorer. */
export const webhookEventSchema = z.object({
  id: z.uuid(),
  monitorId: z.uuid(),
  monitorName: z.string(),
  source: webhookSourceSchema,
  event: z.string(),
  status: webhookStatusSchema,
  signatureValid: z.boolean(),
  /** HTTP status PulseOps answered with (202 accepted, 401 bad signature, 422 invalid body). */
  responseStatus: z.number().int(),
  payload: z.record(z.string(), z.unknown()),
  receivedAt: isoDate,
});
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

/** `GET /api/v1/webhooks` — `severity` filters on the event status; `rejected` = failed verification. */
export const webhookListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  severity: z.union([webhookStatusSchema, z.literal('rejected')]).optional(),
  monitorId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: isoDate.optional(),
});
export type WebhookListQuery = z.infer<typeof webhookListQuerySchema>;

export const webhookPageSchema = z.object({
  items: z.array(webhookEventSchema),
  nextCursor: isoDate.nullable(),
});
export type WebhookPage = z.infer<typeof webhookPageSchema>;

/** `GET /api/v1/monitors/:id/webhook` — what a sender needs to sign requests. */
export const webhookEndpointSchema = z.object({
  monitorId: z.uuid(),
  path: z.string(),
  secret: z.string(),
  signatureHeader: z.string(),
  monitorHeader: z.string(),
  toleranceSec: z.number().int(),
});
export type WebhookEndpoint = z.infer<typeof webhookEndpointSchema>;

/* -------------------------------------------------------------------------- */
/* Real-time stream (SSE `GET /api/v1/stream`)                                */
/* -------------------------------------------------------------------------- */

export const streamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), at: isoDate }),
  z.object({
    type: z.literal('monitor.status'),
    monitorId: z.uuid(),
    status: monitorStatusSchema,
    previousStatus: monitorStatusSchema,
    at: isoDate,
  }),
  z.object({ type: z.literal('check.created'), check: checkResultSchema }),
  z.object({
    type: z.literal('monitor.ssl'),
    monitorId: z.uuid(),
    sslExpiresAt: isoDate.nullable(),
    sslSubject: z.string().nullable(),
    sslIssuer: z.string().nullable(),
    sslCheckedAt: isoDate,
  }),
  z.object({ type: z.literal('incident.opened'), incident: incidentSchema }),
  z.object({ type: z.literal('incident.updated'), incident: incidentSchema }),
  z.object({ type: z.literal('webhook.received'), event: webhookEventSchema }),
]);
export type StreamEvent = z.infer<typeof streamEventSchema>;

/* -------------------------------------------------------------------------- */
/* Devices                                                                    */
/* -------------------------------------------------------------------------- */

/** Expo push token as returned by `getExpoPushTokenAsync`: `ExponentPushToken[xxxx]`. */
export const expoPushTokenSchema = z
  .string()
  .trim()
  .max(256)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/, { error: 'Not an Expo push token' });

/** `POST /api/v1/devices/push-token` — registers (or re-assigns) this device to the caller. */
export const registerPushTokenInputSchema = z.object({
  pushToken: expoPushTokenSchema,
  platform: devicePlatformSchema,
});
export type RegisterPushTokenInput = z.infer<typeof registerPushTokenInputSchema>;

/** `DELETE /api/v1/devices/push-token` — called on sign-out so the device stops receiving alerts. */
export const unregisterPushTokenInputSchema = z.object({ pushToken: expoPushTokenSchema });
export type UnregisterPushTokenInput = z.infer<typeof unregisterPushTokenInputSchema>;

export const deviceRegistrationSchema = z.object({
  id: z.uuid(),
  platform: devicePlatformSchema,
  updatedAt: isoDate,
});
export type DeviceRegistration = z.infer<typeof deviceRegistrationSchema>;

/**
 * `data` attached to every push notification. The app reads it when the user
 * taps the notification and deep-links to `url` (`pulseops://incident/<id>`).
 */
export const pushDataSchema = z.object({
  category: pushCategorySchema,
  incidentId: z.uuid(),
  monitorId: z.uuid(),
  url: z.string().startsWith('pulseops://'),
});
export type PushData = z.infer<typeof pushDataSchema>;

/* -------------------------------------------------------------------------- */
/* Auth                                                                       */
/* -------------------------------------------------------------------------- */

/** Normalised before validation so `  Ada@Example.COM ` and `ada@example.com` are one account. */
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Enter a valid email address' }));

export const registerInputSchema = z.object({
  email,
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.object({
  email,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const authUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  createdAt: isoDate,
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authResponseSchema = z.object({
  token: z.string(),
  user: authUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

/* -------------------------------------------------------------------------- */
/* API envelope                                                               */
/* -------------------------------------------------------------------------- */

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

import { z } from 'zod';

export const MONITOR_STATUSES = ['UP', 'DEGRADED', 'DOWN', 'PAUSED', 'UNKNOWN'] as const;
export const monitorStatusSchema = z.enum(MONITOR_STATUSES);
export type MonitorStatus = z.infer<typeof monitorStatusSchema>;

export const HTTP_METHODS = ['GET', 'POST', 'HEAD'] as const;
export const httpMethodSchema = z.enum(HTTP_METHODS);
export type HttpMethod = z.infer<typeof httpMethodSchema>;

/** Supported polling intervals in seconds (30s / 1m / 5m). */
export const CHECK_INTERVALS = [30, 60, 300] as const;
export const checkIntervalSchema = z.union([z.literal(30), z.literal(60), z.literal(300)]);
export type CheckInterval = z.infer<typeof checkIntervalSchema>;

export const SEVERITIES = ['CRITICAL', 'WARNING'] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

export const INCIDENT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const;
export const incidentStatusSchema = z.enum(INCIDENT_STATUSES);
export type IncidentStatus = z.infer<typeof incidentStatusSchema>;

export const DEVICE_PLATFORMS = ['ios', 'android'] as const;
export const devicePlatformSchema = z.enum(DEVICE_PLATFORMS);
export type DevicePlatform = z.infer<typeof devicePlatformSchema>;

export const METRICS_RANGES = ['24h', '7d'] as const;
export const metricsRangeSchema = z.enum(METRICS_RANGES);
export type MetricsRange = z.infer<typeof metricsRangeSchema>;

export const WEBHOOK_SOURCES = ['github_actions', 'stripe', 'ci_cd', 'cron_heartbeat', 'custom'] as const;
export const webhookSourceSchema = z.enum(WEBHOOK_SOURCES);
export type WebhookSource = z.infer<typeof webhookSourceSchema>;

/** Why a probe failed. Persisted on `check_results.error_category`. */
export const CHECK_ERROR_CATEGORIES = [
  'TIMEOUT',
  'DNS_ERROR',
  'TLS_ERROR',
  'CONNECTION_REFUSED',
  'SSRF_BLOCKED',
  'UNEXPECTED_STATUS',
  'TOO_MANY_REDIRECTS',
  'NETWORK_ERROR',
] as const;
export const checkErrorCategorySchema = z.enum(CHECK_ERROR_CATEGORIES);
export type CheckErrorCategory = z.infer<typeof checkErrorCategorySchema>;

/** Buckets used by the log explorer filter chips. */
export const CHECK_CATEGORIES = ['2xx', '3xx', '4xx', '5xx', 'timeout', 'error'] as const;
export type CheckCategory = (typeof CHECK_CATEGORIES)[number];

export const RANGE_MS: Record<MetricsRange, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

/** What an incident is about: the service being unreachable, or its certificate running out. */
export const INCIDENT_KINDS = ['AVAILABILITY', 'SSL_EXPIRY'] as const;
export const incidentKindSchema = z.enum(INCIDENT_KINDS);
export type IncidentKind = z.infer<typeof incidentKindSchema>;

/** A certificate with this many days or fewer left raises a WARNING incident. */
export const SSL_WARNING_DAYS = 14;
/** ...and this many days or fewer (or already expired) escalates it to CRITICAL. */
export const SSL_CRITICAL_DAYS = 3;
/** An SSL inspection is trusted this long before the sweep re-checks the certificate. */
export const SSL_RECHECK_HOURS = 12;

/**
 * Push notification categories. Each maps to an Android channel and an iOS
 * category: CRITICAL = monitor DOWN, WARNING = certificate expiring, RESOLVED = back UP.
 */
export const PUSH_CATEGORIES = ['CRITICAL', 'WARNING', 'RESOLVED'] as const;
export const pushCategorySchema = z.enum(PUSH_CATEGORIES);
export type PushCategory = z.infer<typeof pushCategorySchema>;

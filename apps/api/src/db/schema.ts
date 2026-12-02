import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  CHECK_ERROR_CATEGORIES,
  DEVICE_PLATFORMS,
  HTTP_METHODS,
  INCIDENT_KINDS,
  INCIDENT_STATUSES,
  MONITOR_STATUSES,
  SEVERITIES,
  WEBHOOK_SOURCES,
  type IncidentEvent,
} from '@pulseops/shared';

/* Enums mirror packages/shared so the database rejects anything the contracts would. */
export const monitorStatusEnum = pgEnum('monitor_status', MONITOR_STATUSES);
export const httpMethodEnum = pgEnum('http_method', HTTP_METHODS);
export const checkErrorCategoryEnum = pgEnum('check_error_category', CHECK_ERROR_CATEGORIES);
export const severityEnum = pgEnum('incident_severity', SEVERITIES);
export const incidentStatusEnum = pgEnum('incident_status', INCIDENT_STATUSES);
export const incidentKindEnum = pgEnum('incident_kind', INCIDENT_KINDS);
export const devicePlatformEnum = pgEnum('device_platform', DEVICE_PLATFORMS);
export const webhookSourceEnum = pgEnum('webhook_source', WEBHOOK_SOURCES);
export const webhookStatusEnum = pgEnum('webhook_status', ['ok', 'warn', 'fail']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored lower-cased (normalised by the shared Zod schema). */
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_key').on(t.email)],
);

export const monitors = pgTable(
  'monitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    url: text('url').notNull(),
    method: httpMethodEnum('method').notNull().default('GET'),
    intervalSec: integer('interval_sec').notNull().default(60),
    timeoutMs: integer('timeout_ms').notNull().default(5000),
    expectedStatus: integer('expected_status').notNull().default(200),
    failureThreshold: integer('failure_threshold').notNull().default(3),
    recoveryThreshold: integer('recovery_threshold').notNull().default(2),
    currentStatus: monitorStatusEnum('current_status').notNull().default('UNKNOWN'),
    /** Peer certificate details, written by the SSL inspector sweep (HTTPS monitors only). */
    sslExpiresAt: timestamp('ssl_expires_at', { withTimezone: true }),
    sslSubject: text('ssl_subject'),
    sslIssuer: text('ssl_issuer'),
    /** Last inspection time; the sweep re-inspects after SSL_RECHECK_HOURS. Reset on URL change. */
    sslCheckedAt: timestamp('ssl_checked_at', { withTimezone: true }),
    /** HMAC key for inbound webhooks (roadmap week 3). Never returned by the API. */
    webhookSecret: text('webhook_secret').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('monitors_user_id_idx').on(t.userId),
    check('monitors_interval_sec_check', sql`${t.intervalSec} IN (30, 60, 300)`),
    check('monitors_timeout_ms_check', sql`${t.timeoutMs} BETWEEN 500 AND 30000`),
    check('monitors_expected_status_check', sql`${t.expectedStatus} BETWEEN 100 AND 599`),
    check('monitors_failure_threshold_check', sql`${t.failureThreshold} BETWEEN 1 AND 10`),
    check('monitors_recovery_threshold_check', sql`${t.recoveryThreshold} BETWEEN 1 AND 10`),
  ],
);

export const checkResults = pgTable(
  'check_results',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    statusCode: integer('status_code'),
    latencyMs: integer('latency_ms').notNull(),
    isSuccess: boolean('is_success').notNull(),
    errorCategory: checkErrorCategoryEnum('error_category'),
    errorMessage: text('error_message'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Latency history, sparklines and keyset pagination all read newest-first per monitor.
    index('check_results_monitor_checked_at_idx').on(t.monitorId, t.checkedAt.desc()),
  ],
);

export const incidents = pgTable(
  'incidents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    kind: incidentKindEnum('kind').notNull().default('AVAILABILITY'),
    severity: severityEnum('severity').notNull(),
    status: incidentStatusEnum('status').notNull().default('OPEN'),
    summary: text('summary').notNull(),
    cause: text('cause').notNull(),
    confirmedFailures: integer('confirmed_failures').notNull().default(0),
    timeline: jsonb('timeline').$type<IncidentEvent[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Downtime recorded when the incident resolves. */
    durationSec: integer('duration_sec'),
  },
  (t) => [
    index('incidents_monitor_started_at_idx').on(t.monitorId, t.startedAt.desc()),
    // At most one unresolved incident per monitor *and kind*, enforced by Postgres even if
    // two workers race: a monitor can be DOWN and have an expiring certificate at once,
    // but never two open outages. Also serves the engines' "open incident" lookups.
    uniqueIndex('incidents_one_open_per_monitor_kind')
      .on(t.monitorId, t.kind)
      .where(sql`${t.status} <> 'RESOLVED'`),
  ],
);

export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Expo push token. Unique: a device re-registering under another account moves to it. */
    pushToken: text('push_token').notNull(),
    platform: devicePlatformEnum('platform').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('device_tokens_push_token_key').on(t.pushToken), index('device_tokens_user_id_idx').on(t.userId)],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    source: webhookSourceEnum('source').notNull().default('custom'),
    event: text('event').notNull(),
    status: webhookStatusEnum('status').notNull(),
    signatureValid: boolean('signature_valid').notNull(),
    responseStatus: integer('response_status').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('webhook_events_monitor_received_at_idx').on(t.monitorId, t.receivedAt.desc())],
);

export type UserRow = typeof users.$inferSelect;
export type MonitorRow = typeof monitors.$inferSelect;
export type CheckResultRow = typeof checkResults.$inferSelect;
export type NewCheckResultRow = typeof checkResults.$inferInsert;
export type IncidentRow = typeof incidents.$inferSelect;
export type WebhookEventRow = typeof webhookEvents.$inferSelect;
export type DeviceTokenRow = typeof deviceTokens.$inferSelect;

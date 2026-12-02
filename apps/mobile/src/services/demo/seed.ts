import type {
  CheckErrorCategory,
  CheckInterval,
  CheckResult,
  HttpMethod,
  Incident,
  IncidentEvent,
  Monitor,
  WebhookEvent,
  WebhookSource,
} from '@pulseops/shared';
import { SSL_WARNING_DAYS, sslAlertSeverity } from '@pulseops/shared';
import { pick, uuidFrom, type Rng } from './random';

export const DEMO_USER_ID = 'demo-user';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DEMO_ISSUERS = ["Let's Encrypt R11", 'Google Trust Services WE1', 'Amazon RSA 2048 M02', "Let's Encrypt E6"];
const HISTORY_STEP_MS = 5 * MINUTE;
export const HISTORY_SPAN_MS = 7 * DAY;

export type FailureKind = 'http503' | 'http502' | 'timeout' | 'refused';

export interface FailureShape {
  statusCode: number | null;
  errorCategory: CheckErrorCategory;
  errorMessage: string;
  cause: string;
}

export function failureShape(kind: FailureKind, timeoutMs: number): FailureShape {
  switch (kind) {
    case 'http503':
      return { statusCode: 503, errorCategory: 'UNEXPECTED_STATUS', errorMessage: 'Status 503', cause: 'HTTP 503' };
    case 'http502':
      return { statusCode: 502, errorCategory: 'UNEXPECTED_STATUS', errorMessage: 'Status 502', cause: 'HTTP 502' };
    case 'timeout':
      return { statusCode: null, errorCategory: 'TIMEOUT', errorMessage: 'ETIMEDOUT', cause: `Timeout > ${timeoutMs}ms` };
    case 'refused':
      return { statusCode: null, errorCategory: 'CONNECTION_REFUSED', errorMessage: 'ECONNREFUSED', cause: 'ECONNREFUSED' };
  }
}

/** How a demo monitor behaves when the simulator probes it. */
export interface LatencyProfile {
  baseMs: number;
  /** Probability that a healthy check still fails (drives the flapping monitor). */
  flakiness: number;
  flakeKind: FailureKind;
  /** Ongoing outage present at launch (keeps one live incident on screen). */
  chronic: FailureKind | null;
}

interface PastOutage {
  kind: FailureKind;
  startedMinAgo: number;
  durationMin: number;
  ackAfterMin: number | null;
}

interface MonitorSeed {
  id: string;
  name: string;
  url: string;
  method: HttpMethod;
  intervalSec: CheckInterval;
  timeoutMs: number;
  failureThreshold: number;
  sslDays: number | null;
  paused: boolean;
  profile: LatencyProfile;
  outages: PastOutage[];
  createdDaysAgo: number;
}

const healthy = (baseMs: number): LatencyProfile => ({
  baseMs,
  flakiness: 0,
  flakeKind: 'http503',
  chronic: null,
});

const MONITOR_SEEDS: MonitorSeed[] = [
  {
    id: '3b1f6c2e-9d4a-4e7b-8c1d-2a5f0e9b7c01',
    name: 'Production Auth API',
    url: 'https://auth.example.com/v1/health',
    method: 'GET',
    intervalSec: 30,
    timeoutMs: 5000,
    failureThreshold: 2,
    sslDays: 64,
    paused: false,
    profile: healthy(118),
    outages: [{ kind: 'timeout', startedMinAgo: 26 * 60, durationMin: 6, ackAfterMin: 2 }],
    createdDaysAgo: 41,
  },
  {
    id: '7a2c4e6f-1b3d-4f5a-9e8c-3d6b1a0f2e02',
    name: 'Billing Service',
    url: 'https://billing.example.com/healthz',
    method: 'GET',
    intervalSec: 60,
    timeoutMs: 5000,
    failureThreshold: 2,
    sslDays: 5,
    paused: false,
    profile: healthy(204),
    outages: [],
    createdDaysAgo: 38,
  },
  {
    id: 'c4d8e2a1-6f3b-4a9c-8d7e-5b2f1c0a9e03',
    name: 'Postgres Primary',
    url: 'https://db-proxy.example.com/pg/health',
    method: 'GET',
    intervalSec: 60,
    timeoutMs: 3000,
    failureThreshold: 3,
    sslDays: 112,
    paused: false,
    profile: healthy(42),
    outages: [],
    createdDaysAgo: 40,
  },
  {
    id: 'e9f1a3b5-2c4d-4e6f-a8b0-7c9d1e3f5a04',
    name: 'Search Gateway',
    url: 'https://search.example.com/v2/ping',
    method: 'HEAD',
    intervalSec: 30,
    timeoutMs: 2000,
    failureThreshold: 3,
    sslDays: 47,
    paused: false,
    profile: { baseMs: 236, flakiness: 0.09, flakeKind: 'http503', chronic: null },
    outages: [{ kind: 'http503', startedMinAgo: 3 * 24 * 60 + 130, durationMin: 14, ackAfterMin: 4 }],
    createdDaysAgo: 22,
  },
  {
    id: '1d3f5b7a-9c2e-4b4d-9f6a-8e0c2b4d6f05',
    name: 'Webhook Relay',
    url: 'https://hooks.example.com/status',
    method: 'POST',
    intervalSec: 60,
    timeoutMs: 5000,
    failureThreshold: 2,
    sslDays: 88,
    paused: false,
    profile: healthy(87),
    outages: [{ kind: 'refused', startedMinAgo: 5 * 24 * 60 + 410, durationMin: 21, ackAfterMin: null }],
    createdDaysAgo: 30,
  },
  {
    id: '5f7b9d1c-3e5a-4c7e-b1d3-9f2a4c6e8b06',
    name: 'Image CDN Origin',
    url: 'https://cdn-origin.example.com/health',
    method: 'GET',
    intervalSec: 300,
    timeoutMs: 8000,
    failureThreshold: 2,
    sslDays: 29,
    paused: false,
    profile: healthy(318),
    outages: [],
    createdDaysAgo: 19,
  },
  {
    id: '8b0d2f4a-6c8e-4a1b-93d5-0e2f4a6c8d07',
    name: 'Legacy Reports API',
    url: 'https://reports.example.com/api/status',
    method: 'GET',
    intervalSec: 60,
    timeoutMs: 5000,
    failureThreshold: 3,
    sslDays: 21,
    paused: false,
    profile: { baseMs: 410, flakiness: 0, flakeKind: 'http502', chronic: 'http502' },
    outages: [],
    createdDaysAgo: 60,
  },
  {
    id: '2e4a6c8f-0b2d-4f4e-a6b8-1c3e5a7c9e08',
    name: 'Staging Notifications',
    url: 'https://staging-notify.example.com/health',
    method: 'GET',
    intervalSec: 300,
    timeoutMs: 5000,
    failureThreshold: 2,
    sslDays: 73,
    paused: true,
    profile: healthy(150),
    outages: [],
    createdDaysAgo: 12,
  },
];

/** Minutes the chronic outage on Legacy Reports has been running at launch. */
const CHRONIC_STARTED_MIN_AGO = 47;

export interface SeedData {
  monitors: Monitor[];
  profiles: Record<string, LatencyProfile>;
  checks: Record<string, CheckResult[]>;
  incidents: Incident[];
  webhooks: WebhookEvent[];
  nextCheckId: number;
}

export function sampleLatency(rng: Rng, profile: LatencyProfile, at: number): number {
  const hour = new Date(at).getUTCHours();
  const diurnal = 1 + 0.18 * Math.sin(((hour - 8) / 24) * Math.PI * 2);
  const jitter = 0.82 + rng() * 0.36;
  const spike = rng() < 0.025 ? 2.2 + rng() * 2.5 : 1;
  return Math.max(4, Math.round(profile.baseMs * diurnal * jitter * spike));
}

const iso = (t: number) => new Date(t).toISOString();

function incidentTimeline(
  startedAt: number,
  failures: number,
  intervalSec: number,
  cause: string,
  ackAt: number | null,
  resolvedAt: number | null,
): IncidentEvent[] {
  const events: IncidentEvent[] = [];
  for (let i = 0; i < failures; i++) {
    const at = startedAt - (failures - 1 - i) * intervalSec * 1000;
    events.push({ type: 'CHECK_FAILED', at: iso(at), detail: `${cause} on check ${i + 1} of ${failures}` });
  }
  events.push({ type: 'OPENED', at: iso(startedAt), detail: 'Threshold reached, monitor marked DOWN' });
  events.push({ type: 'NOTIFIED', at: iso(startedAt + 1500), detail: 'Critical push sent to 1 device' });
  if (ackAt !== null) events.push({ type: 'ACKNOWLEDGED', at: iso(ackAt), detail: 'Acknowledged from mobile' });
  if (resolvedAt !== null) {
    events.push({ type: 'RESOLVED', at: iso(resolvedAt), detail: '2 consecutive successful checks, monitor back UP' });
  }
  return events;
}

export function buildSeed(now: number, rng: Rng): SeedData {
  const monitors: Monitor[] = [];
  const profiles: Record<string, LatencyProfile> = {};
  const checks: Record<string, CheckResult[]> = {};
  const incidents: Incident[] = [];
  let nextCheckId = 1;

  for (const seed of MONITOR_SEEDS) {
    const monitor: Monitor = {
      id: seed.id,
      userId: DEMO_USER_ID,
      name: seed.name,
      url: seed.url,
      method: seed.method,
      intervalSec: seed.intervalSec,
      timeoutMs: seed.timeoutMs,
      expectedStatus: 200,
      failureThreshold: seed.failureThreshold,
      recoveryThreshold: 2,
      currentStatus: seed.paused ? 'PAUSED' : seed.profile.chronic !== null ? 'DOWN' : 'UP',
      sslExpiresAt: seed.sslDays === null ? null : iso(now + seed.sslDays * DAY + 3 * 60 * MINUTE),
      sslSubject: seed.sslDays === null ? null : new URL(seed.url).hostname,
      sslIssuer: seed.sslDays === null ? null : DEMO_ISSUERS[MONITOR_SEEDS.indexOf(seed) % DEMO_ISSUERS.length] ?? null,
      sslCheckedAt: seed.sslDays === null ? null : iso(now - (2 + (MONITOR_SEEDS.indexOf(seed) % 9)) * HOUR),
      createdAt: iso(now - seed.createdDaysAgo * DAY),
    };
    monitors.push(monitor);
    profiles[seed.id] = seed.profile;

    // Past outage windows, in absolute time.
    const windows = seed.outages.map((o) => ({
      ...o,
      from: now - o.startedMinAgo * MINUTE,
      to: now - (o.startedMinAgo - o.durationMin) * MINUTE,
    }));
    const chronicFrom = seed.profile.chronic !== null ? now - CHRONIC_STARTED_MIN_AGO * MINUTE : null;

    const history: CheckResult[] = [];
    const pausedFrom = seed.paused ? now - 2 * DAY : Number.POSITIVE_INFINITY;
    for (let t = now - HISTORY_SPAN_MS; t <= now - HISTORY_STEP_MS; t += HISTORY_STEP_MS) {
      if (t >= pausedFrom) break;
      const window = windows.find((w) => t >= w.from && t < w.to);
      const chronic = chronicFrom !== null && t >= chronicFrom;
      const failKind = window?.kind ?? (chronic ? seed.profile.chronic : null);
      if (failKind !== null && failKind !== undefined) {
        const shape = failureShape(failKind, seed.timeoutMs);
        history.push({
          id: nextCheckId++,
          monitorId: seed.id,
          statusCode: shape.statusCode,
          latencyMs:
            failKind === 'timeout'
              ? seed.timeoutMs
              : failKind === 'refused'
                ? 3 + Math.round(rng() * 9)
                : sampleLatency(rng, seed.profile, t),
          isSuccess: false,
          errorCategory: shape.errorCategory,
          errorMessage: shape.errorMessage,
          checkedAt: iso(t),
        });
      } else {
        history.push({
          id: nextCheckId++,
          monitorId: seed.id,
          statusCode: 200,
          latencyMs: sampleLatency(rng, seed.profile, t),
          isSuccess: true,
          errorCategory: null,
          errorMessage: null,
          checkedAt: iso(t),
        });
      }
    }
    checks[seed.id] = history;

    for (const w of windows) {
      const shape = failureShape(w.kind, seed.timeoutMs);
      const ackAt = w.ackAfterMin === null ? null : w.from + w.ackAfterMin * MINUTE;
      incidents.push({
        id: uuidFrom(rng),
        monitorId: seed.id,
        monitorName: seed.name,
        kind: 'AVAILABILITY',
        severity: 'CRITICAL',
        status: 'RESOLVED',
        summary: `${shape.cause} — ${seed.failureThreshold} consecutive failures`,
        cause: shape.cause,
        confirmedFailures: seed.failureThreshold,
        failureThreshold: seed.failureThreshold,
        startedAt: iso(w.from),
        acknowledgedAt: ackAt === null ? null : iso(ackAt),
        resolvedAt: iso(w.to),
        durationSec: Math.round((w.to - w.from) / 1000),
        timeline: incidentTimeline(w.from, seed.failureThreshold, seed.intervalSec, shape.cause, ackAt, w.to),
      });
    }

    if (chronicFrom !== null && seed.profile.chronic !== null) {
      const shape = failureShape(seed.profile.chronic, seed.timeoutMs);
      incidents.push({
        id: uuidFrom(rng),
        monitorId: seed.id,
        monitorName: seed.name,
        kind: 'AVAILABILITY',
        severity: 'CRITICAL',
        status: 'OPEN',
        summary: `${shape.cause} — ${seed.failureThreshold} consecutive failures`,
        cause: shape.cause,
        confirmedFailures: seed.failureThreshold,
        failureThreshold: seed.failureThreshold,
        startedAt: iso(chronicFrom),
        acknowledgedAt: null,
        resolvedAt: null,
        durationSec: null,
        timeline: incidentTimeline(chronicFrom, seed.failureThreshold, seed.intervalSec, shape.cause, null, null),
      });
    }

    const sslSeverity = sslAlertSeverity(seed.sslDays);
    if (seed.sslDays !== null && sslSeverity !== null) {
      const openedAt = now - (SSL_WARNING_DAYS - seed.sslDays) * DAY;
      incidents.push({
        id: uuidFrom(rng),
        monitorId: seed.id,
        monitorName: seed.name,
        kind: 'SSL_EXPIRY',
        severity: sslSeverity,
        status: 'OPEN',
        summary: `Certificate expires in ${seed.sslDays} days`,
        cause: `SSL expires ${iso(now + seed.sslDays * DAY).slice(0, 10)}`,
        confirmedFailures: 0,
        failureThreshold: seed.failureThreshold,
        startedAt: iso(openedAt),
        acknowledgedAt: null,
        resolvedAt: null,
        durationSec: null,
        timeline: [
          { type: 'OPENED', at: iso(openedAt), detail: `Certificate entered the ${SSL_WARNING_DAYS}-day warning window` },
          { type: 'NOTIFIED', at: iso(openedAt + 1500), detail: 'Warning push sent to 1 device' },
        ],
      });
    }
  }

  incidents.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

  return {
    monitors,
    profiles,
    checks,
    incidents,
    webhooks: seedWebhooks(now, rng, monitors),
    nextCheckId,
  };
}

/* -------------------------------------------------------------------------- */
/* Webhooks                                                                   */
/* -------------------------------------------------------------------------- */

interface WebhookTemplate {
  source: WebhookSource;
  event: string;
  status: WebhookEvent['status'];
  responseStatus: number;
  signatureValid: boolean;
  payload: (rng: Rng, monitor: Monitor, at: number) => Record<string, unknown>;
}

const SERVICES = ['auth-service', 'billing-service', 'search-gateway', 'reports-api'];
const sha = (rng: Rng) => Math.floor(rng() * 0xfffffff).toString(16).padStart(7, '0');

const TEMPLATES: WebhookTemplate[] = [
  {
    source: 'github_actions',
    event: 'workflow_run.completed',
    status: 'ok',
    responseStatus: 202,
    signatureValid: true,
    payload: (rng) => ({
      action: 'completed',
      workflow: 'deploy-production',
      run_id: 9_100_000 + Math.floor(rng() * 90_000),
      conclusion: 'success',
      head_branch: 'main',
      head_sha: sha(rng),
      duration_sec: 140 + Math.floor(rng() * 160),
      repository: `example/${pick(rng, SERVICES)}`,
    }),
  },
  {
    source: 'github_actions',
    event: 'workflow_run.completed',
    status: 'fail',
    responseStatus: 202,
    signatureValid: true,
    payload: (rng) => ({
      action: 'completed',
      workflow: 'integration-tests',
      run_id: 9_100_000 + Math.floor(rng() * 90_000),
      conclusion: 'failure',
      head_branch: pick(rng, ['main', 'release/2.14', 'feat/rate-limits']),
      head_sha: sha(rng),
      failed_jobs: ['e2e-checkout'],
      repository: `example/${pick(rng, SERVICES)}`,
    }),
  },
  {
    source: 'cron_heartbeat',
    event: 'heartbeat',
    status: 'ok',
    responseStatus: 202,
    signatureValid: true,
    payload: (rng, _m, at) => ({
      job: pick(rng, ['nightly-db-backup', 'invoice-export', 'cache-warmup']),
      exit_code: 0,
      duration_ms: 1_800 + Math.floor(rng() * 50_000),
      host: `worker-${1 + Math.floor(rng() * 4)}`,
      next_run: new Date(at + 60 * MINUTE).toISOString(),
    }),
  },
  {
    source: 'ci_cd',
    event: 'deploy.finished',
    status: 'ok',
    responseStatus: 202,
    signatureValid: true,
    payload: (rng, monitor) => ({
      service: monitor.name.toLowerCase().replace(/\s+/g, '-'),
      version: `v2.${10 + Math.floor(rng() * 6)}.${Math.floor(rng() * 9)}`,
      environment: 'production',
      triggered_by: 'release-bot',
      rollout: { strategy: 'rolling', replicas: 4, healthy: 4 },
    }),
  },
  {
    source: 'custom',
    event: 'queue.depth',
    status: 'warn',
    responseStatus: 202,
    signatureValid: true,
    payload: (rng) => ({
      queue: pick(rng, ['emails', 'webhooks-out', 'pdf-render']),
      depth: 1_200 + Math.floor(rng() * 1_400),
      threshold: 1_000,
      consumers: 2,
    }),
  },
  {
    source: 'ci_cd',
    event: 'deploy.finished',
    status: 'ok',
    responseStatus: 401,
    signatureValid: false,
    payload: (rng) => ({
      service: 'unknown',
      version: `v0.0.${Math.floor(rng() * 9)}`,
      note: 'X-PulseOps-Signature did not match — request rejected',
    }),
  },
  {
    source: 'custom',
    event: 'status.update',
    status: 'fail',
    responseStatus: 422,
    signatureValid: true,
    payload: () => ({
      status: 'unknown',
      error: 'Body failed validation: status must be ok | warn | fail',
    }),
  },
];

/** Weighted so most traffic is healthy and rejected requests stay rare. */
const TEMPLATE_WEIGHTS = [5, 1.2, 6, 3, 1.2, 0.5, 0.4];

export function randomWebhook(rng: Rng, monitors: readonly Monitor[], at: number): WebhookEvent {
  const total = TEMPLATE_WEIGHTS.reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  let index = 0;
  for (; index < TEMPLATE_WEIGHTS.length - 1; index++) {
    roll -= TEMPLATE_WEIGHTS[index] ?? 0;
    if (roll <= 0) break;
  }
  const template = TEMPLATES[index] ?? TEMPLATES[0]!;
  const monitor = pick(rng, monitors);
  const payload = template.payload(rng, monitor, at);
  return {
    id: uuidFrom(rng),
    monitorId: monitor.id,
    monitorName: monitor.name,
    source: template.source,
    event: template.event,
    status: template.status,
    signatureValid: template.signatureValid,
    responseStatus: template.responseStatus,
    payload: { event: template.event, status: template.status, source: template.source, data: payload },
    receivedAt: iso(at),
  };
}

function seedWebhooks(now: number, rng: Rng, monitors: readonly Monitor[]): WebhookEvent[] {
  const events: WebhookEvent[] = [];
  let t = now - 90_000;
  for (let i = 0; i < 42; i++) {
    events.push(randomWebhook(rng, monitors, t));
    t -= (8 + rng() * 50) * MINUTE;
  }
  return events;
}

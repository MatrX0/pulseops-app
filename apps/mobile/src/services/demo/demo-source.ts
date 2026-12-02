import {
  computeMonitorMetrics,
  createMonitorInputSchema,
  evaluateCheck,
  isBlockedHostLiteral,
  uptimePercent,
  type CheckInterval,
  type CheckResult,
  type CreateMonitorInput,
  type Incident,
  type MetricsRange,
  type MonitorMetrics,
  type IncidentEvent,
  type Monitor,
  type MonitorAlertState,
  type MonitorSummary,
  type WebhookEvent,
} from '@pulseops/shared';
import type {
  AlertNotice,
  CreateMonitorResult,
  PulseBeat,
  PulseDataSource,
  PulseSnapshot,
} from '../data-source';
import { mulberry32, uuidFrom, type Rng } from './random';
import {
  buildSeed,
  DEMO_USER_ID,
  failureShape,
  HISTORY_SPAN_MS,
  randomWebhook,
  sampleLatency,
  type FailureKind,
  type LatencyProfile,
} from './seed';

const DAY = 24 * 60 * 60 * 1000;
const PULSE_LENGTH = 72;
const SPARKLINE_LENGTH = 24;
const MAX_WEBHOOKS = 200;
const METRIC_BUCKETS: Record<MetricsRange, number> = { '24h': 48, '7d': 56 };

/** Demo time compression: how many ticks between checks for each interval. */
const TICKS_PER_CHECK: Record<CheckInterval, number> = { 30: 1, 60: 2, 300: 6 };

export interface DemoOptions {
  clock?: () => number;
  seed?: number;
  tickMs?: number;
  /** Simulated first-load latency so skeleton states are visible. */
  readyDelayMs?: number;
  /** Simulated round-trip for "Run check now" and mutations. */
  networkDelayMs?: number;
  /** Mirrors the Redis `alert:cooldown:{monitorId}` TTL. */
  alertCooldownMs?: number;
  /** Disable random webhook / flake traffic (tests). */
  quiet?: boolean;
}

interface Runtime {
  alert: MonitorAlertState;
  /** ISO timestamps of the current failure streak (feeds the incident timeline). */
  failureStreak: { at: string; cause: string }[];
  openIncidentId: string | null;
}

const iso = (t: number) => new Date(t).toISOString();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DemoDataSource implements PulseDataSource {
  readonly kind = 'demo' as const;

  private readonly listeners = new Set<() => void>();
  private readonly clock: () => number;
  private readonly rng: Rng;
  private readonly tickMs: number;
  private readonly readyDelayMs: number;
  private readonly networkDelayMs: number;
  private readonly alertCooldownMs: number;
  private readonly quiet: boolean;

  private monitors: Monitor[];
  private readonly profiles: Record<string, LatencyProfile>;
  private checks: Record<string, CheckResult[]>;
  private incidents: Incident[];
  private webhooks: WebhookEvent[];
  private pulse: PulseBeat[] = [];
  private readonly runtime = new Map<string, Runtime>();
  private readonly cooldownUntil = new Map<string, number>();
  private outageMonitorId: string | null = null;
  private alert: AlertNotice | null = null;
  private ready = false;
  private nextCheckId: number;
  private tickCount = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: PulseSnapshot;

  constructor(options: DemoOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.rng = mulberry32(options.seed ?? 20261201);
    this.tickMs = options.tickMs ?? 3000;
    this.readyDelayMs = options.readyDelayMs ?? 650;
    this.networkDelayMs = options.networkDelayMs ?? 550;
    this.alertCooldownMs = options.alertCooldownMs ?? 10 * 60 * 1000;
    this.quiet = options.quiet ?? false;

    const seed = buildSeed(this.clock(), this.rng);
    this.monitors = seed.monitors;
    this.profiles = seed.profiles;
    this.checks = seed.checks;
    this.incidents = seed.incidents;
    this.webhooks = seed.webhooks;
    this.nextCheckId = seed.nextCheckId;

    for (const monitor of this.monitors) {
      const open = this.incidents.find(
        (i) => i.monitorId === monitor.id && i.kind === 'AVAILABILITY' && i.status !== 'RESOLVED',
      );
      this.runtime.set(monitor.id, {
        alert: {
          status: monitor.currentStatus,
          consecutiveFailures: open ? open.confirmedFailures : 0,
          consecutiveSuccesses: 0,
          hasOpenIncident: open !== undefined,
        },
        failureStreak: [],
        openIncidentId: open?.id ?? null,
      });
    }

    this.pulse = this.seedPulse();
    this.snapshot = this.buildSnapshot();
  }

  /* ------------------------------ store plumbing ----------------------------- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PulseSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  start(): void {
    if (this.timer !== null) return;
    if (!this.ready) {
      this.readyTimer = setTimeout(() => {
        this.ready = true;
        this.emit();
      }, this.readyDelayMs);
    }
    this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.readyTimer !== null) clearTimeout(this.readyTimer);
    this.timer = null;
    this.readyTimer = null;
  }

  /** Advances the simulation by one step. Public so tests can drive it. */
  tick(): void {
    this.tickCount += 1;
    const now = this.clock();
    for (const monitor of this.monitors) {
      if (monitor.currentStatus === 'PAUSED') continue;
      const due = this.tickCount % TICKS_PER_CHECK[monitor.intervalSec] === 0;
      if (due || monitor.id === this.outageMonitorId) this.performCheck(monitor.id, now);
    }
    if (!this.quiet && this.rng() < 0.22) {
      this.webhooks = [randomWebhook(this.rng, this.monitors, now), ...this.webhooks].slice(
        0,
        MAX_WEBHOOKS,
      );
    }
    this.emit();
  }

  /* --------------------------------- actions -------------------------------- */

  /** History is already in memory. */
  async loadChecks(): Promise<void> {}

  async loadMetrics(monitorId: string, range: MetricsRange): Promise<MonitorMetrics> {
    return computeMonitorMetrics(monitorId, this.checks[monitorId] ?? [], range, this.clock(), METRIC_BUCKETS[range]);
  }

  async refresh(): Promise<void> {}

  async runCheckNow(monitorId: string): Promise<CheckResult | null> {
    await sleep(this.networkDelayMs);
    const monitor = this.monitors.find((m) => m.id === monitorId);
    if (!monitor || monitor.currentStatus === 'PAUSED') return null;
    const result = this.performCheck(monitorId, this.clock());
    this.emit();
    return result;
  }

  async acknowledgeIncident(incidentId: string): Promise<void> {
    await sleep(this.networkDelayMs / 2);
    const now = iso(this.clock());
    this.incidents = this.incidents.map((incident) =>
      incident.id === incidentId && incident.status === 'OPEN'
        ? {
            ...incident,
            status: 'ACKNOWLEDGED',
            acknowledgedAt: now,
            timeline: [
              ...incident.timeline,
              { type: 'ACKNOWLEDGED', at: now, detail: 'Acknowledged from mobile' },
            ],
          }
        : incident,
    );
    this.emit();
  }

  async createMonitor(input: CreateMonitorInput): Promise<CreateMonitorResult> {
    const parsed = createMonitorInputSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Partial<Record<keyof CreateMonitorInput, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && key in createMonitorInputSchema.shape) {
          fieldErrors[key as keyof CreateMonitorInput] ??= issue.message;
        }
      }
      return { ok: false, fieldErrors };
    }
    const data = parsed.data;
    const host = new URL(data.url).hostname;
    if (isBlockedHostLiteral(host)) {
      return {
        ok: false,
        fieldErrors: {
          url: 'Private, loopback and cloud metadata addresses are blocked to prevent SSRF',
        },
      };
    }

    await sleep(this.networkDelayMs);
    const now = this.clock();
    const monitor: Monitor = {
      id: uuidFrom(this.rng),
      userId: DEMO_USER_ID,
      ...data,
      currentStatus: 'UNKNOWN',
      sslExpiresAt: data.url.startsWith('https:')
        ? iso(now + (30 + Math.floor(this.rng() * 60)) * DAY)
        : null,
      sslSubject: data.url.startsWith('https:') ? host : null,
      sslIssuer: data.url.startsWith('https:') ? "Let's Encrypt R11" : null,
      sslCheckedAt: data.url.startsWith('https:') ? iso(now) : null,
      createdAt: iso(now),
    };
    this.monitors = [...this.monitors, monitor];
    this.profiles[monitor.id] = {
      baseMs: 70 + Math.round(this.rng() * 220),
      flakiness: 0,
      flakeKind: 'http503',
      chronic: null,
    };
    this.checks = { ...this.checks, [monitor.id]: [] };
    this.runtime.set(monitor.id, {
      alert: { status: 'UNKNOWN', consecutiveFailures: 0, consecutiveSuccesses: 0, hasOpenIncident: false },
      failureStreak: [],
      openIncidentId: null,
    });
    this.performCheck(monitor.id, now);
    this.emit();
    return { ok: true, monitor };
  }

  async setPaused(monitorId: string, paused: boolean): Promise<void> {
    await sleep(this.networkDelayMs / 2);
    const rt = this.runtime.get(monitorId);
    if (!rt) return;
    rt.alert = paused
      ? { ...rt.alert, status: 'PAUSED' }
      : { status: 'UNKNOWN', consecutiveFailures: 0, consecutiveSuccesses: 0, hasOpenIncident: rt.alert.hasOpenIncident };
    this.patchMonitor(monitorId, { currentStatus: rt.alert.status });
    if (paused && this.outageMonitorId === monitorId) this.outageMonitorId = null;
    if (!paused) this.performCheck(monitorId, this.clock());
    this.emit();
  }

  setSimulatedOutage(monitorId: string | null): void {
    const previous = this.outageMonitorId;
    this.outageMonitorId = monitorId;
    const now = this.clock();
    // Probe immediately so the UI reacts on tap: the target fails once
    // (DEGRADED — flap prevention holds the alert), the released one recovers.
    if (previous !== null && previous !== monitorId) this.performCheck(previous, now);
    if (monitorId !== null) {
      const monitor = this.monitors.find((m) => m.id === monitorId);
      if (monitor?.currentStatus === 'PAUSED') {
        void this.setPaused(monitorId, false);
      } else {
        this.performCheck(monitorId, now);
      }
    }
    this.emit();
  }

  dismissAlert(): void {
    if (this.alert === null) return;
    this.alert = null;
    this.emit();
  }

  /* ------------------------------- simulation ------------------------------- */

  private decideFailure(monitor: Monitor): FailureKind | null {
    const profile = this.profiles[monitor.id];
    if (!profile) return null;
    if (monitor.id === this.outageMonitorId) return 'http503';
    if (profile.chronic !== null) return profile.chronic;
    if (!this.quiet && profile.flakiness > 0 && this.rng() < profile.flakiness) return profile.flakeKind;
    return null;
  }

  private performCheck(monitorId: string, now: number): CheckResult | null {
    const monitor = this.monitors.find((m) => m.id === monitorId);
    const rt = this.runtime.get(monitorId);
    const profile = this.profiles[monitorId];
    if (!monitor || !rt || !profile || rt.alert.status === 'PAUSED') return null;

    const failure = this.decideFailure(monitor);
    const shape = failure === null ? null : failureShape(failure, monitor.timeoutMs);
    const latencyMs =
      failure === 'timeout'
        ? monitor.timeoutMs
        : failure === 'refused'
          ? 3 + Math.round(this.rng() * 9)
          : Math.min(monitor.timeoutMs, sampleLatency(this.rng, profile, now));

    const result: CheckResult = {
      id: this.nextCheckId++,
      monitorId,
      statusCode: shape ? shape.statusCode : monitor.expectedStatus,
      latencyMs,
      isSuccess: shape === null,
      errorCategory: shape ? shape.errorCategory : null,
      errorMessage: shape ? shape.errorMessage : null,
      checkedAt: iso(now),
    };

    const history = this.checks[monitorId] ?? [];
    const cutoff = now - HISTORY_SPAN_MS;
    const firstKept = history.findIndex((c) => Date.parse(c.checkedAt) >= cutoff);
    this.checks = {
      ...this.checks,
      [monitorId]: [...(firstKept > 0 ? history.slice(firstKept) : history), result],
    };

    if (shape) rt.failureStreak.push({ at: result.checkedAt, cause: shape.cause });
    else rt.failureStreak = [];

    const transition = evaluateCheck(rt.alert, result.isSuccess, monitor);
    rt.alert = transition.state;
    this.patchMonitor(monitorId, { currentStatus: transition.state.status });

    switch (transition.effect.type) {
      case 'INCIDENT_OPENED':
        this.openIncident(monitor, rt, now, shape?.cause ?? 'Check failed');
        break;
      case 'INCIDENT_RESOLVED':
        this.resolveIncident(monitor, rt, now);
        break;
      case 'DEGRADED':
      case 'NONE':
        break;
    }

    this.pulse = [
      ...this.pulse,
      {
        checkId: result.id,
        monitorId,
        isSuccess: result.isSuccess,
        latencyMs: result.latencyMs,
        degraded: transition.state.status === 'DEGRADED',
      },
    ].slice(-PULSE_LENGTH);

    return result;
  }

  private openIncident(monitor: Monitor, rt: Runtime, now: number, cause: string): void {
    const at = iso(now);
    const streak = rt.failureStreak.slice(-monitor.failureThreshold);
    const timeline: IncidentEvent[] = streak.map((f, i) => ({
      type: 'CHECK_FAILED',
      at: f.at,
      detail: `${f.cause} on check ${i + 1} of ${monitor.failureThreshold}`,
    }));
    timeline.push({ type: 'OPENED', at, detail: 'Threshold reached, monitor marked DOWN' });

    const cooling = (this.cooldownUntil.get(monitor.id) ?? 0) > now;
    const incident: Incident = {
      id: uuidFrom(this.rng),
      monitorId: monitor.id,
      monitorName: monitor.name,
      kind: 'AVAILABILITY',
      severity: 'CRITICAL',
      status: 'OPEN',
      summary: `${cause} — ${streak.length} consecutive failures`,
      cause,
      confirmedFailures: streak.length,
      failureThreshold: monitor.failureThreshold,
      startedAt: at,
      acknowledgedAt: null,
      resolvedAt: null,
      durationSec: null,
      timeline: [
        ...timeline,
        cooling
          ? { type: 'NOTIFIED', at, detail: 'Push suppressed, monitor is in alert cooldown' }
          : { type: 'NOTIFIED', at, detail: 'Critical push sent to 1 device' },
      ],
    };
    rt.openIncidentId = incident.id;
    this.incidents = [incident, ...this.incidents];

    if (!cooling) {
      this.cooldownUntil.set(monitor.id, now + this.alertCooldownMs);
      this.alert = {
        id: uuidFrom(this.rng),
        kind: 'critical',
        title: `${monitor.name} is down`,
        body: `${cause} on ${streak.length} of ${monitor.failureThreshold} checks`,
        incidentId: incident.id,
        at,
      };
    }
  }

  private resolveIncident(monitor: Monitor, rt: Runtime, now: number): void {
    const at = iso(now);
    const id = rt.openIncidentId;
    rt.openIncidentId = null;
    if (id === null) return;
    let resolved: Incident | undefined;
    this.incidents = this.incidents.map((incident) => {
      if (incident.id !== id) return incident;
      resolved = {
        ...incident,
        status: 'RESOLVED',
        resolvedAt: at,
        durationSec: Math.round((now - Date.parse(incident.startedAt)) / 1000),
        timeline: [
          ...incident.timeline,
          {
            type: 'RESOLVED',
            at,
            detail: `${monitor.recoveryThreshold} consecutive successful checks, monitor back UP`,
          },
        ],
      };
      return resolved;
    });
    if (resolved) {
      this.alert = {
        id: uuidFrom(this.rng),
        kind: 'recovered',
        title: `${monitor.name} recovered`,
        body: 'Service is responding normally again',
        incidentId: resolved.id,
        at,
      };
    }
  }

  private patchMonitor(monitorId: string, patch: Partial<Monitor>): void {
    this.monitors = this.monitors.map((m) => (m.id === monitorId ? { ...m, ...patch } : m));
  }

  private seedPulse(): PulseBeat[] {
    const recent = Object.values(this.checks)
      .flatMap((list) => list.slice(-12))
      .sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))
      .slice(-PULSE_LENGTH);
    return recent.map((c) => ({
      checkId: c.id,
      monitorId: c.monitorId,
      isSuccess: c.isSuccess,
      latencyMs: c.latencyMs,
      degraded: false,
    }));
  }

  /* -------------------------------- snapshot -------------------------------- */

  private summarize(monitor: Monitor, now: number): MonitorSummary {
    const history = this.checks[monitor.id] ?? [];
    const from = now - DAY;
    let start = history.length;
    while (start > 0 && Date.parse(history[start - 1]!.checkedAt) >= from) start--;
    const last24h = history.slice(start);
    const last = history[history.length - 1];
    return {
      ...monitor,
      uptime24h: uptimePercent(last24h),
      lastLatencyMs: last?.latencyMs ?? null,
      lastStatusCode: last?.statusCode ?? null,
      lastCheckedAt: last?.checkedAt ?? null,
      consecutiveFailures: this.runtime.get(monitor.id)?.alert.consecutiveFailures ?? 0,
      sparkline: history
        .slice(-SPARKLINE_LENGTH)
        .map((c) => ({ latencyMs: c.latencyMs, isSuccess: c.isSuccess })),
    };
  }

  private buildSnapshot(): PulseSnapshot {
    const now = this.clock();
    return {
      ready: this.ready,
      connection: 'demo',
      error: null,
      now,
      monitors: this.monitors.map((m) => this.summarize(m, now)),
      incidents: this.incidents,
      checks: this.checks,
      webhooks: this.webhooks,
      pulse: this.pulse,
      outageMonitorId: this.outageMonitorId,
      alert: this.alert,
    };
  }
}

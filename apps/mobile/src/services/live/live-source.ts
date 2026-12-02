import {
  createMonitorInputSchema,
  type CheckResult,
  type CreateMonitorInput,
  type Incident,
  type MetricsRange,
  type MonitorMetrics,
  type MonitorSummary,
  type StreamEvent,
  type WebhookEvent,
} from '@pulseops/shared';
import { ApiError, type ApiClient } from '../api/client';
import { openEventStream, type StreamState } from '../api/event-stream';
import { openedNotice, updatedNotice } from './notices';
import type {
  AlertNotice,
  ConnectionState,
  CreateMonitorResult,
  PulseBeat,
  PulseDataSource,
  PulseSnapshot,
} from '../data-source';

const SPARKLINE_LENGTH = 24;
const PULSE_LENGTH = 72;
const CHECK_HISTORY = 50;
const REFRESH_MS = 60_000;
const CLOCK_MS = 5_000;

export interface LiveDataSourceOptions {
  client: ApiClient;
  getToken: () => string | null;
  /** Session expired or revoked: the app signs out. */
  onUnauthorized: () => void;
}

type FieldErrors = Partial<Record<keyof CreateMonitorInput, string>>;

/** Maps an API error onto the add-monitor form's fields. */
function toFieldErrors(err: ApiError): { fieldErrors: FieldErrors; formError?: string } {
  if (err.code === 'TARGET_BLOCKED') return { fieldErrors: { url: err.message } };
  if (err.code === 'VALIDATION_ERROR') {
    const match = /^(\w+):\s*(.*)$/.exec(err.message);
    const field = match?.[1];
    if (field !== undefined && field in createMonitorInputSchema.shape) {
      return { fieldErrors: { [field]: match?.[2] ?? err.message } };
    }
  }
  return { fieldErrors: {}, formError: err.message };
}

/**
 * Live implementation of `PulseDataSource`: REST for the initial state and
 * mutations, SSE for real-time updates, plus a slow periodic refresh as a
 * safety net (uptime percentages, missed events while reconnecting).
 */
export class LiveDataSource implements PulseDataSource {
  readonly kind = 'live' as const;

  private readonly listeners = new Set<() => void>();
  private snapshot: PulseSnapshot;
  private closeStream: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private syntheticBeatId = -1;
  private alertSeq = 0;

  constructor(private readonly options: LiveDataSourceOptions) {
    this.snapshot = {
      ready: false,
      connection: 'connecting',
      error: null,
      now: Date.now(),
      monitors: [],
      incidents: [],
      checks: {},
      webhooks: [],
      pulse: [],
      outageMonitorId: null,
      alert: null,
    };
  }

  /* ------------------------------ store plumbing ----------------------------- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PulseSnapshot => this.snapshot;

  private set(patch: Partial<PulseSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, now: Date.now() };
    for (const listener of this.listeners) listener();
  }

  start(): void {
    if (this.closeStream !== null) return;
    void this.refresh();
    this.closeStream = openEventStream({
      url: `${this.options.client.baseUrl}/stream`,
      getToken: this.options.getToken,
      onEvent: (event) => this.apply(event),
      onState: (state: StreamState) => {
        const connection: ConnectionState = state;
        // Catch up on anything missed while the stream was down.
        if (state === 'live' && this.snapshot.connection === 'reconnecting') void this.refresh();
        this.set({ connection });
      },
      onUnauthorized: this.options.onUnauthorized,
    });
    this.refreshTimer = setInterval(() => void this.refresh(), REFRESH_MS);
    // Keeps "12s ago" labels moving between events.
    this.clockTimer = setInterval(() => this.set({}), CLOCK_MS);
  }

  stop(): void {
    this.closeStream?.();
    this.closeStream = null;
    if (this.refreshTimer !== null) clearInterval(this.refreshTimer);
    if (this.clockTimer !== null) clearInterval(this.clockTimer);
    this.refreshTimer = null;
    this.clockTimer = null;
  }

  /* --------------------------------- loading -------------------------------- */

  async refresh(): Promise<void> {
    const { client } = this.options;
    try {
      const [monitors, incidents, webhooks] = await Promise.all([
        client.listMonitors(),
        client.listIncidents({ limit: 100 }),
        client.listWebhooks({ limit: 100 }),
      ]);
      this.set({
        ready: true,
        error: null,
        monitors,
        incidents,
        webhooks: webhooks.items,
        pulse: this.snapshot.pulse.length > 0 ? this.snapshot.pulse : this.seedPulse(monitors),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return; // session handler signs out
      this.set({ ready: true, error: err instanceof Error ? err.message : 'Could not load data' });
    }
  }

  async loadChecks(monitorId: string): Promise<void> {
    const page = await this.options.client.listChecks(monitorId, { limit: CHECK_HISTORY });
    this.set({ checks: { ...this.snapshot.checks, [monitorId]: [...page.items].reverse() } });
  }

  loadMetrics(monitorId: string, range: MetricsRange): Promise<MonitorMetrics> {
    return this.options.client.getMetrics(monitorId, range);
  }

  /* --------------------------------- actions -------------------------------- */

  async runCheckNow(monitorId: string): Promise<CheckResult | null> {
    const check = await this.options.client.triggerCheck(monitorId);
    // The SSE echo of this check is de-duplicated by id in `addCheck`.
    this.addCheck(check);
    return check;
  }

  async acknowledgeIncident(incidentId: string): Promise<void> {
    const incident = await this.options.client.acknowledgeIncident(incidentId);
    this.upsertIncident(incident);
  }

  async createMonitor(input: CreateMonitorInput): Promise<CreateMonitorResult> {
    const parsed = createMonitorInputSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && key in createMonitorInputSchema.shape) {
          fieldErrors[key as keyof CreateMonitorInput] ??= issue.message;
        }
      }
      return { ok: false, fieldErrors };
    }
    try {
      const monitor = await this.options.client.createMonitor(parsed.data);
      const summary = await this.options.client.getMonitor(monitor.id);
      this.set({ monitors: [...this.snapshot.monitors, summary] });
      return { ok: true, monitor };
    } catch (err) {
      if (err instanceof ApiError) return { ok: false, ...toFieldErrors(err) };
      throw err;
    }
  }

  async setPaused(monitorId: string, paused: boolean): Promise<void> {
    const monitor = await this.options.client.updateMonitor(monitorId, { paused });
    this.patchMonitor(monitorId, { currentStatus: monitor.currentStatus });
  }

  /** The outage simulator only exists in demo mode. */
  setSimulatedOutage(): void {}

  dismissAlert(): void {
    if (this.snapshot.alert !== null) this.set({ alert: null });
  }

  /* ------------------------------ stream events ----------------------------- */

  private apply(event: StreamEvent): void {
    switch (event.type) {
      case 'ready':
        return;
      case 'check.created':
        this.addCheck(event.check);
        return;
      case 'monitor.status':
        this.patchMonitor(event.monitorId, { currentStatus: event.status });
        // Status changes are rare; refresh the summary so uptime reflects the outage now.
        this.options.client
          .getMonitor(event.monitorId)
          .then((summary) => this.patchMonitor(summary.id, summary))
          .catch(() => undefined);
        return;
      case 'monitor.ssl':
        this.patchMonitor(event.monitorId, {
          sslExpiresAt: event.sslExpiresAt,
          sslSubject: event.sslSubject,
          sslIssuer: event.sslIssuer,
          sslCheckedAt: event.sslCheckedAt,
        });
        return;
      case 'incident.opened':
        this.upsertIncident(event.incident);
        this.raise(openedNotice(event.incident));
        return;
      case 'incident.updated': {
        const before = this.snapshot.incidents.find((i) => i.id === event.incident.id);
        this.upsertIncident(event.incident);
        const notice = updatedNotice(before, event.incident);
        if (notice !== null) this.raise(notice);
        return;
      }
      case 'webhook.received':
        this.addWebhook(event.event);
        return;
    }
  }

  private raise(alert: Omit<AlertNotice, 'id'>): void {
    this.alertSeq += 1;
    this.set({ alert: { ...alert, id: `live-${this.alertSeq}` } });
  }

  private addCheck(check: CheckResult): void {
    const history = this.snapshot.checks[check.monitorId];
    if (history?.some((c) => c.id === check.id) === true) return;

    const monitors = this.snapshot.monitors.map((m): MonitorSummary => {
      if (m.id !== check.monitorId) return m;
      let consecutiveFailures = 0;
      if (!check.isSuccess) consecutiveFailures = m.consecutiveFailures + 1;
      return {
        ...m,
        lastLatencyMs: check.latencyMs,
        lastStatusCode: check.statusCode,
        lastCheckedAt: check.checkedAt,
        consecutiveFailures,
        sparkline: [...m.sparkline, { latencyMs: check.latencyMs, isSuccess: check.isSuccess }].slice(-SPARKLINE_LENGTH),
      };
    });
    const monitor = monitors.find((m) => m.id === check.monitorId);
    const beat: PulseBeat = {
      checkId: check.id,
      monitorId: check.monitorId,
      isSuccess: check.isSuccess,
      latencyMs: check.latencyMs,
      degraded: !check.isSuccess && monitor !== undefined && monitor.consecutiveFailures < monitor.failureThreshold,
    };
    this.set({
      monitors,
      checks:
        history === undefined
          ? this.snapshot.checks
          : { ...this.snapshot.checks, [check.monitorId]: [...history, check].slice(-CHECK_HISTORY) },
      pulse: [...this.snapshot.pulse, beat].slice(-PULSE_LENGTH),
    });
  }

  private patchMonitor(monitorId: string, patch: Partial<MonitorSummary>): void {
    this.set({ monitors: this.snapshot.monitors.map((m) => (m.id === monitorId ? { ...m, ...patch } : m)) });
  }

  private upsertIncident(incident: Incident): void {
    const exists = this.snapshot.incidents.some((i) => i.id === incident.id);
    this.set({
      incidents: exists
        ? this.snapshot.incidents.map((i) => (i.id === incident.id ? incident : i))
        : [incident, ...this.snapshot.incidents],
    });
  }

  private addWebhook(event: WebhookEvent): void {
    if (this.snapshot.webhooks.some((w) => w.id === event.id)) return;
    this.set({ webhooks: [event, ...this.snapshot.webhooks].slice(0, 200) });
  }

  /** Initial strip from each monitor's sparkline (no per-check ids yet, so synthetic ones). */
  private seedPulse(monitors: MonitorSummary[]): PulseBeat[] {
    const beats: PulseBeat[] = [];
    const longest = Math.max(0, ...monitors.map((m) => m.sparkline.length));
    for (let i = 0; i < longest; i++) {
      for (const m of monitors) {
        const point = m.sparkline[m.sparkline.length - longest + i];
        if (point === undefined) continue;
        beats.push({ checkId: this.syntheticBeatId--, monitorId: m.id, ...point, degraded: false });
      }
    }
    return beats.slice(-PULSE_LENGTH);
  }
}

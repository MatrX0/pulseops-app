import type {
  CheckResult,
  CreateMonitorInput,
  Incident,
  MetricsRange,
  Monitor,
  MonitorMetrics,
  MonitorSummary,
  WebhookEvent,
} from '@pulseops/shared';

/** One bar of the dashboard Pulse Strip (most recent checks across every monitor). */
export interface PulseBeat {
  checkId: number;
  monitorId: string;
  isSuccess: boolean;
  latencyMs: number;
  /** True when the check left the monitor DEGRADED (failed, but below threshold). */
  degraded: boolean;
}

/** In-app alert banner. Demo: simulated push. Live: driven by the SSE stream. */
export interface AlertNotice {
  id: string;
  kind: 'critical' | 'warning' | 'recovered';
  title: string;
  body: string;
  incidentId: string;
  at: string;
}

/** `demo`: local simulator. Live sources move between the other three. */
export type ConnectionState = 'demo' | 'connecting' | 'live' | 'reconnecting';

export interface PulseSnapshot {
  /** False until the first payload is available (drives skeleton loaders). */
  ready: boolean;
  connection: ConnectionState;
  /** Last load error worth showing (e.g. API unreachable); null when healthy. */
  error: string | null;
  now: number;
  monitors: MonitorSummary[];
  incidents: Incident[];
  /** Check history per monitor, oldest first. Live sources load it on demand. */
  checks: Readonly<Record<string, readonly CheckResult[]>>;
  webhooks: WebhookEvent[];
  pulse: PulseBeat[];
  /** Monitor currently forced to fail by the outage simulator (demo only). */
  outageMonitorId: string | null;
  alert: AlertNotice | null;
}

export type CreateMonitorResult =
  | { ok: true; monitor: Monitor }
  | { ok: false; fieldErrors: Partial<Record<keyof CreateMonitorInput, string>>; formError?: string };

/**
 * The single seam between UI hooks and data. `DemoDataSource` simulates
 * everything in memory; `LiveDataSource` talks to the Fastify API and its SSE
 * stream. Screens never know which one they are using.
 */
export interface PulseDataSource {
  readonly kind: 'demo' | 'live';
  subscribe(listener: () => void): () => void;
  getSnapshot(): PulseSnapshot;
  start(): void;
  stop(): void;
  /** Ensures recent checks for a monitor are in `snapshot.checks`. */
  loadChecks(monitorId: string): Promise<void>;
  loadMetrics(monitorId: string, range: MetricsRange): Promise<MonitorMetrics>;
  runCheckNow(monitorId: string): Promise<CheckResult | null>;
  acknowledgeIncident(incidentId: string): Promise<void>;
  createMonitor(input: CreateMonitorInput): Promise<CreateMonitorResult>;
  setPaused(monitorId: string, paused: boolean): Promise<void>;
  setSimulatedOutage(monitorId: string | null): void;
  dismissAlert(): void;
  /** Re-fetches everything (pull to refresh); a no-op for the demo. */
  refresh(): Promise<void>;
}

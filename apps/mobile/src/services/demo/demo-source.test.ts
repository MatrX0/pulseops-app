import { describe, expect, it } from 'vitest';
import { DemoDataSource } from './demo-source';

const AUTH_API = '3b1f6c2e-9d4a-4e7b-8c1d-2a5f0e9b7c01';
const LEGACY_REPORTS = '8b0d2f4a-6c8e-4a1b-93d5-0e2f4a6c8d07';

function makeSource() {
  let now = Date.parse('2026-12-01T12:00:00Z');
  const source = new DemoDataSource({
    clock: () => now,
    quiet: true,
    networkDelayMs: 0,
    readyDelayMs: 0,
  });
  const advance = (ms = 3000) => {
    now += ms;
    source.tick();
  };
  return { source, advance };
}

const monitor = (source: DemoDataSource, id: string) =>
  source.getSnapshot().monitors.find((m) => m.id === id)!;

describe('DemoDataSource', () => {
  it('seeds a week of history, one live critical incident and one SSL warning', () => {
    const { source } = makeSource();
    const snap = source.getSnapshot();
    expect(snap.monitors).toHaveLength(8);
    const open = snap.incidents.filter((i) => i.status !== 'RESOLVED');
    expect(open.map((i) => i.severity).sort()).toEqual(['CRITICAL', 'WARNING']);
    expect(monitor(source, LEGACY_REPORTS).currentStatus).toBe('DOWN');
    expect(snap.checks[AUTH_API]!.length).toBeGreaterThan(1500);
  });

  it('simulated outage degrades first, then opens a CRITICAL incident at the threshold', () => {
    const { source } = makeSource();
    const before = source.getSnapshot().incidents.length;

    source.setSimulatedOutage(AUTH_API);
    expect(monitor(source, AUTH_API).currentStatus).toBe('DEGRADED');
    expect(source.getSnapshot().alert).toBeNull();
    expect(source.getSnapshot().incidents).toHaveLength(before);

    advance(source);
    const snap = source.getSnapshot();
    expect(monitor(source, AUTH_API).currentStatus).toBe('DOWN');
    expect(snap.incidents).toHaveLength(before + 1);
    const incident = snap.incidents[0]!;
    expect(incident).toMatchObject({
      monitorId: AUTH_API,
      severity: 'CRITICAL',
      status: 'OPEN',
      cause: 'HTTP 503',
      confirmedFailures: 2,
      failureThreshold: 2,
    });
    expect(snap.alert).toMatchObject({ kind: 'critical', incidentId: incident.id });
  });

  it('turning the outage off resolves the incident after 2 good checks (recovery threshold)', () => {
    const { source, advance } = makeSource();
    source.setSimulatedOutage(AUTH_API);
    advance();
    const incidentId = source.getSnapshot().incidents[0]!.id;
    source.dismissAlert();

    source.setSimulatedOutage(null);
    // One success is not a recovery yet.
    expect(monitor(source, AUTH_API).currentStatus).toBe('DOWN');
    expect(source.getSnapshot().incidents.find((i) => i.id === incidentId)?.status).toBe('OPEN');
    expect(source.getSnapshot().alert).toBeNull();

    advance();
    const snap = source.getSnapshot();
    expect(monitor(source, AUTH_API).currentStatus).toBe('UP');
    expect(snap.incidents.find((i) => i.id === incidentId)?.status).toBe('RESOLVED');
    expect(snap.alert?.kind).toBe('recovered');
    expect(snap.incidents.find((i) => i.id === incidentId)?.durationSec).toBeGreaterThanOrEqual(0);
  });

  it('suppresses a second critical push inside the cooldown window', () => {
    const { source, advance } = makeSource();
    source.setSimulatedOutage(AUTH_API);
    advance();
    source.setSimulatedOutage(null);
    advance();
    source.dismissAlert();

    source.setSimulatedOutage(AUTH_API);
    advance();
    const snap = source.getSnapshot();
    expect(snap.incidents[0]!.status).toBe('OPEN');
    expect(snap.alert).toBeNull();
    expect(snap.incidents[0]!.timeline.at(-1)?.detail).toMatch(/cooldown/);
  });

  it('acknowledges an open incident', async () => {
    const { source } = makeSource();
    const open = source.getSnapshot().incidents.find((i) => i.status === 'OPEN')!;
    await source.acknowledgeIncident(open.id);
    const updated = source.getSnapshot().incidents.find((i) => i.id === open.id)!;
    expect(updated.status).toBe('ACKNOWLEDGED');
    expect(updated.acknowledgedAt).not.toBeNull();
  });

  it('validates new monitors with the shared schema and blocks SSRF targets', async () => {
    const { source } = makeSource();
    const bad = await source.createMonitor({ name: '', url: 'not a url' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fieldErrors).sort()).toEqual(['name', 'url']);

    const ssrf = await source.createMonitor({ name: 'Metadata', url: 'http://169.254.169.254/latest' });
    expect(ssrf.ok).toBe(false);

    const good = await source.createMonitor({ name: 'Docs', url: 'https://docs.example.com' });
    expect(good.ok).toBe(true);
    expect(source.getSnapshot().monitors).toHaveLength(9);
  });
});

function advance(source: DemoDataSource) {
  source.tick();
}

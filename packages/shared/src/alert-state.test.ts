import { describe, expect, it } from 'vitest';
import {
  evaluateCheck,
  INITIAL_ALERT_STATE,
  type AlertThresholds,
  type MonitorAlertState,
} from './alert-state';

const up: MonitorAlertState = { status: 'UP', consecutiveFailures: 0, consecutiveSuccesses: 3, hasOpenIncident: false };
const t3r2: AlertThresholds = { failureThreshold: 3, recoveryThreshold: 2 };

function run(start: MonitorAlertState, checks: boolean[], thresholds: AlertThresholds = t3r2) {
  let state = start;
  const effects: string[] = [];
  const statuses: string[] = [];
  for (const ok of checks) {
    const t = evaluateCheck(state, ok, thresholds);
    state = t.state;
    effects.push(t.effect.type);
    statuses.push(t.state.status);
  }
  return { state, effects, statuses };
}

describe('evaluateCheck (flap prevention)', () => {
  it('first failure only degrades — no incident', () => {
    const { state, effects } = run(up, [false]);
    expect(state.status).toBe('DEGRADED');
    expect(state.hasOpenIncident).toBe(false);
    expect(effects).toEqual(['DEGRADED']);
  });

  it('a transient blip followed by success never opens an incident', () => {
    const { statuses, effects } = run(up, [false, true, false, false, true]);
    expect(effects).not.toContain('INCIDENT_OPENED');
    expect(statuses).toEqual(['DEGRADED', 'UP', 'DEGRADED', 'DEGRADED', 'UP']);
  });

  it('opens exactly one incident at the failure threshold', () => {
    const { statuses, effects } = run(up, [false, false, false, false, false]);
    expect(statuses).toEqual(['DEGRADED', 'DEGRADED', 'DOWN', 'DOWN', 'DOWN']);
    expect(effects.filter((e) => e === 'INCIDENT_OPENED')).toHaveLength(1);
  });

  it('needs recoveryThreshold consecutive successes to resolve', () => {
    const { statuses, effects } = run(up, [false, false, false, true, false, true, true]);
    expect(statuses).toEqual(['DEGRADED', 'DEGRADED', 'DOWN', 'DOWN', 'DOWN', 'DOWN', 'UP']);
    expect(effects).toEqual([
      'DEGRADED',
      'DEGRADED',
      'INCIDENT_OPENED',
      'RECOVERING',
      'NONE',
      'RECOVERING',
      'INCIDENT_RESOLVED',
    ]);
  });

  it('threshold 1 alerts on the first failure and recovery 1 resolves on the first success', () => {
    const { effects } = run(up, [false, true], { failureThreshold: 1, recoveryThreshold: 1 });
    expect(effects).toEqual(['INCIDENT_OPENED', 'INCIDENT_RESOLVED']);
  });

  it('ignores checks while paused', () => {
    const paused: MonitorAlertState = { ...up, status: 'PAUSED' };
    const { state, effects } = run(paused, [false, false, false], { failureThreshold: 1, recoveryThreshold: 1 });
    expect(state).toEqual(paused);
    expect(effects).toEqual(['NONE', 'NONE', 'NONE']);
  });

  it('moves out of UNKNOWN on the first result', () => {
    expect(evaluateCheck(INITIAL_ALERT_STATE, true, t3r2).state.status).toBe('UP');
    expect(evaluateCheck(INITIAL_ALERT_STATE, false, t3r2).state.status).toBe('DEGRADED');
  });
});

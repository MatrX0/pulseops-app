import type { MonitorStatus } from './enums';

/**
 * Pure flap-prevention state machine (ARCHITECTURE_AND_ROADMAP §3.1).
 *
 *   UP ──fail──▶ DEGRADED ──fail × failureThreshold──▶ DOWN  (incident OPEN, critical alert)
 *   DEGRADED ──ok──▶ UP                                       (nothing was ever sent)
 *   DOWN ──ok × recoveryThreshold──▶ UP                       (incident RESOLVED, recovery alert)
 *
 * `decideTransition` takes counters that the caller already updated — the API
 * keeps them in Redis (atomic INCR), the mobile demo keeps them in memory via
 * `evaluateCheck`. Side effects (DB writes, notifications) are the caller's job.
 */

export interface AlertThresholds {
  /** Consecutive failures before an incident opens. */
  failureThreshold: number;
  /** Consecutive successes before an open incident resolves. */
  recoveryThreshold: number;
}

export const DEFAULT_THRESHOLDS: AlertThresholds = { failureThreshold: 3, recoveryThreshold: 2 };

export interface TransitionInput {
  status: MonitorStatus;
  hasOpenIncident: boolean;
  isSuccess: boolean;
  /** Streak lengths *including* the check being evaluated. */
  consecutiveFailures: number;
  consecutiveSuccesses: number;
}

export type AlertEffect =
  | { type: 'NONE' }
  | { type: 'DEGRADED'; consecutiveFailures: number }
  | { type: 'INCIDENT_OPENED'; consecutiveFailures: number }
  | { type: 'RECOVERING'; consecutiveSuccesses: number }
  | { type: 'INCIDENT_RESOLVED'; consecutiveSuccesses: number };

export interface Transition {
  status: MonitorStatus;
  hasOpenIncident: boolean;
  effect: AlertEffect;
}

const atLeastOne = (n: number) => Math.max(1, Math.floor(n));

export function decideTransition(input: TransitionInput, thresholds: AlertThresholds): Transition {
  const failureThreshold = atLeastOne(thresholds.failureThreshold);
  const recoveryThreshold = atLeastOne(thresholds.recoveryThreshold);
  const { status, hasOpenIncident } = input;

  if (status === 'PAUSED') return { status, hasOpenIncident, effect: { type: 'NONE' } };

  if (input.isSuccess) {
    if (!hasOpenIncident) return { status: 'UP', hasOpenIncident: false, effect: { type: 'NONE' } };
    if (input.consecutiveSuccesses >= recoveryThreshold) {
      return {
        status: 'UP',
        hasOpenIncident: false,
        effect: { type: 'INCIDENT_RESOLVED', consecutiveSuccesses: input.consecutiveSuccesses },
      };
    }
    // One good answer during an outage is not a recovery: stay DOWN until it holds.
    return {
      status: 'DOWN',
      hasOpenIncident: true,
      effect: { type: 'RECOVERING', consecutiveSuccesses: input.consecutiveSuccesses },
    };
  }

  if (hasOpenIncident) return { status: 'DOWN', hasOpenIncident: true, effect: { type: 'NONE' } };
  if (input.consecutiveFailures >= failureThreshold) {
    return {
      status: 'DOWN',
      hasOpenIncident: true,
      effect: { type: 'INCIDENT_OPENED', consecutiveFailures: input.consecutiveFailures },
    };
  }
  return {
    status: 'DEGRADED',
    hasOpenIncident: false,
    effect: { type: 'DEGRADED', consecutiveFailures: input.consecutiveFailures },
  };
}

/* ------------------------- in-memory convenience API ------------------------ */

export interface MonitorAlertState {
  status: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  hasOpenIncident: boolean;
}

export interface AlertTransition {
  state: MonitorAlertState;
  effect: AlertEffect;
}

export const INITIAL_ALERT_STATE: MonitorAlertState = {
  status: 'UNKNOWN',
  consecutiveFailures: 0,
  consecutiveSuccesses: 0,
  hasOpenIncident: false,
};

/** Updates the streak counters and applies `decideTransition` (used by the mobile demo). */
export function evaluateCheck(
  prev: MonitorAlertState,
  isSuccess: boolean,
  thresholds: AlertThresholds,
): AlertTransition {
  if (prev.status === 'PAUSED') return { state: prev, effect: { type: 'NONE' } };
  const consecutiveFailures = isSuccess ? 0 : prev.consecutiveFailures + 1;
  const consecutiveSuccesses = isSuccess ? prev.consecutiveSuccesses + 1 : 0;
  const t = decideTransition(
    { status: prev.status, hasOpenIncident: prev.hasOpenIncident, isSuccess, consecutiveFailures, consecutiveSuccesses },
    thresholds,
  );
  return {
    state: { status: t.status, hasOpenIncident: t.hasOpenIncident, consecutiveFailures, consecutiveSuccesses },
    effect: t.effect,
  };
}

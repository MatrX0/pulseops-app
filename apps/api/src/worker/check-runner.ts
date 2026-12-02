import { toCheckResult } from '../db/mappers';
import { checkResults, type CheckResultRow, type MonitorRow } from '../db/schema';
import type { Database } from '../db/client';
import type { AlertEngine } from '../services/alertEngine';
import type { EventBus } from '../services/redis-primitives';
import type { Prober } from './probe';

export interface CheckRunnerDeps {
  db: Database;
  probe: Prober;
  engine: AlertEngine;
  bus: EventBus;
}

/** Probes one monitor, stores the result, streams it, and feeds the alert engine. */
export async function runMonitorCheck(deps: CheckRunnerDeps, monitor: MonitorRow): Promise<CheckResultRow> {
  const result = await deps.probe({
    url: monitor.url,
    method: monitor.method,
    timeoutMs: monitor.timeoutMs,
    expectedStatus: monitor.expectedStatus,
  });

  const [row] = await deps.db
    .insert(checkResults)
    .values({
      monitorId: monitor.id,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      isSuccess: result.isSuccess,
      errorCategory: result.errorCategory,
      errorMessage: result.errorMessage,
      checkedAt: new Date(),
    })
    .returning();
  if (row === undefined) throw new Error(`Insert into check_results returned no row for monitor ${monitor.id}`);

  await deps.bus.publish(monitor.userId, { type: 'check.created', check: toCheckResult(row) });
  await deps.engine.process(monitor.id, row);
  return row;
}

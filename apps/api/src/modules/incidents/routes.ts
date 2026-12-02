import { and, desc, eq, ne, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { incidentIdParamsSchema, incidentListQuerySchema, incidentSchema, type IncidentEvent } from '@pulseops/shared';
import type { Database } from '../../db/client';
import { toIncident } from '../../db/mappers';
import { incidents, monitors } from '../../db/schema';
import { conflict, notFound } from '../../lib/http-error';
import type { EventBus } from '../../services/redis-primitives';
import { requireAuth } from '../auth/require-auth';

const monitorColumns = { name: monitors.name, failureThreshold: monitors.failureThreshold };

export const incidentRoutes: FastifyPluginAsyncZod<{ db: Database; bus: EventBus }> = async (app, { db, bus }) => {
  app.addHook('onRequest', requireAuth);

  async function findOwned(userId: string, incidentId: string) {
    const [row] = await db
      .select({ incident: incidents, monitor: monitorColumns })
      .from(incidents)
      .innerJoin(monitors, eq(monitors.id, incidents.monitorId))
      .where(and(eq(incidents.id, incidentId), eq(monitors.userId, userId)))
      .limit(1);
    if (row === undefined) throw notFound('Incident');
    return row;
  }

  app.get('/', { schema: { querystring: incidentListQuerySchema, response: { 200: z.array(incidentSchema) } } }, async (request) => {
    const q = request.query;
    const conditions: (SQL | undefined)[] = [eq(monitors.userId, request.user.sub)];
    if (q.status === 'active') conditions.push(ne(incidents.status, 'RESOLVED'));
    else if (q.status !== undefined) conditions.push(eq(incidents.status, q.status));
    if (q.severity !== undefined) conditions.push(eq(incidents.severity, q.severity));
    if (q.kind !== undefined) conditions.push(eq(incidents.kind, q.kind));
    if (q.monitorId !== undefined) conditions.push(eq(incidents.monitorId, q.monitorId));

    const rows = await db
      .select({ incident: incidents, monitor: monitorColumns })
      .from(incidents)
      .innerJoin(monitors, eq(monitors.id, incidents.monitorId))
      .where(and(...conditions))
      .orderBy(desc(incidents.startedAt))
      .limit(q.limit);
    return rows.map((r) => toIncident(r.incident, r.monitor));
  });

  app.get('/:id', { schema: { params: incidentIdParamsSchema, response: { 200: incidentSchema } } }, async (request) => {
    const { incident, monitor } = await findOwned(request.user.sub, request.params.id);
    return toIncident(incident, monitor);
  });

  app.post(
    '/:id/acknowledge',
    { schema: { params: incidentIdParamsSchema, response: { 200: incidentSchema } } },
    async (request) => {
      const { incident, monitor } = await findOwned(request.user.sub, request.params.id);
      if (incident.status === 'RESOLVED') throw conflict('INCIDENT_RESOLVED', 'This incident is already resolved');
      if (incident.status === 'ACKNOWLEDGED') return toIncident(incident, monitor); // idempotent

      const now = new Date();
      const event: IncidentEvent = { type: 'ACKNOWLEDGED', at: now.toISOString(), detail: `Acknowledged by ${request.user.email}` };
      const [row] = await db
        .update(incidents)
        .set({
          status: 'ACKNOWLEDGED',
          acknowledgedAt: now,
          timeline: sql`${incidents.timeline} || ${JSON.stringify([event])}::jsonb`,
        })
        .where(and(eq(incidents.id, incident.id), eq(incidents.status, 'OPEN')))
        .returning();
      // Lost a race with resolution or another acknowledgement: return the current state.
      if (row === undefined) {
        const latest = await findOwned(request.user.sub, incident.id);
        return toIncident(latest.incident, latest.monitor);
      }
      const dto = toIncident(row, monitor);
      await bus.publish(request.user.sub, { type: 'incident.updated', incident: dto });
      return dto;
    },
  );
};

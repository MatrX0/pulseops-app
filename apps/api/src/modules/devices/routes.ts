import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  deviceRegistrationSchema,
  registerPushTokenInputSchema,
  unregisterPushTokenInputSchema,
} from '@pulseops/shared';
import type { Database } from '../../db/client';
import { deviceTokens } from '../../db/schema';
import { requireAuth } from '../auth/require-auth';

export interface DeviceRouteDeps {
  db: Database;
  /** Per-user registrations per minute; the app registers once per launch. */
  rateLimitPerMinute: number;
}

/**
 * Push token registry (`/api/v1/devices`). A token belongs to exactly one
 * account: when a device signs into another account, re-registering moves it,
 * so the previous user stops receiving that phone's alerts.
 */
export const deviceRoutes: FastifyPluginAsyncZod<DeviceRouteDeps> = async (app, { db, rateLimitPerMinute }) => {
  app.addHook('onRequest', requireAuth);
  // Keyed per user by the global limiter's key generator (auth runs first).
  const rateLimit = { max: rateLimitPerMinute, timeWindow: '1 minute' };

  app.post(
    '/push-token',
    {
      config: { rateLimit },
      schema: { body: registerPushTokenInputSchema, response: { 200: deviceRegistrationSchema } },
    },
    async (request) => {
      const now = new Date();
      const [row] = await db
        .insert(deviceTokens)
        .values({ userId: request.user.sub, pushToken: request.body.pushToken, platform: request.body.platform })
        .onConflictDoUpdate({
          target: deviceTokens.pushToken,
          set: { userId: request.user.sub, platform: request.body.platform, updatedAt: now },
        })
        .returning();
      if (row === undefined) throw new Error('device token upsert returned no row');
      request.log.info({ deviceId: row.id, platform: row.platform }, 'push token registered');
      return { id: row.id, platform: row.platform, updatedAt: row.updatedAt.toISOString() };
    },
  );

  app.delete(
    '/push-token',
    {
      config: { rateLimit },
      schema: { body: unregisterPushTokenInputSchema, response: { 204: z.null() } },
    },
    async (request, reply) => {
      // Scoped to the caller: nobody can unregister someone else's device.
      await db
        .delete(deviceTokens)
        .where(and(eq(deviceTokens.pushToken, request.body.pushToken), eq(deviceTokens.userId, request.user.sub)));
      return reply.code(204).send(null);
    },
  );
};

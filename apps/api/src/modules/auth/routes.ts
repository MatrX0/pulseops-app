import { eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  authResponseSchema,
  authUserSchema,
  loginInputSchema,
  registerInputSchema,
  type AuthResponse,
} from '@pulseops/shared';
import type { Database } from '../../db/client';
import { toAuthUser } from '../../db/mappers';
import { users, type UserRow } from '../../db/schema';
import { conflict, HttpError, unauthorized } from '../../lib/http-error';
import { getDummyPasswordHash, hashPassword, verifyPassword } from '../../lib/password';
import { isUniqueViolation } from '../../lib/pg-errors';
import { requireAuth } from './require-auth';

export const authRoutes: FastifyPluginAsyncZod<{ db: Database; rateLimitPerMinute: number }> = async (
  app,
  { db, rateLimitPerMinute },
) => {
  /** Brute-force protection for credential endpoints. */
  const credentialRateLimit = { rateLimit: { max: rateLimitPerMinute, timeWindow: '1 minute' } };

  const issue = async (user: UserRow): Promise<AuthResponse> => ({
    // Without a callback, @fastify/jwt signs synchronously.
    token: app.jwt.sign({ sub: user.id, email: user.email }),
    user: toAuthUser(user),
  });

  app.post(
    '/register',
    {
      config: credentialRateLimit,
      schema: { body: registerInputSchema, response: { 201: authResponseSchema } },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      const passwordHash = await hashPassword(password);
      try {
        const [user] = await db.insert(users).values({ email, passwordHash }).returning();
        if (user === undefined) throw new Error('User insert returned no row');
        return reply.code(201).send(await issue(user));
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
        throw err;
      }
    },
  );

  app.post(
    '/login',
    {
      config: credentialRateLimit,
      schema: { body: loginInputSchema, response: { 200: authResponseSchema } },
    },
    async (request) => {
      const { email, password } = request.body;
      const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      // Always run scrypt so response time doesn't reveal whether the email exists.
      const valid = await verifyPassword(password, user?.passwordHash ?? (await getDummyPasswordHash()));
      if (user === undefined || !valid) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      }
      return issue(user);
    },
  );

  app.get(
    '/me',
    { onRequest: requireAuth, schema: { response: { 200: authUserSchema } } },
    async (request) => {
      const [user] = await db.select().from(users).where(eq(users.id, request.user.sub)).limit(1);
      if (user === undefined) throw unauthorized('This account no longer exists');
      return toAuthUser(user);
    },
  );
};

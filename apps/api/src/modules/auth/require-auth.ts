import type { FastifyRequest } from 'fastify';
import { unauthorized } from '../../lib/http-error';

export interface JwtClaims {
  /** User id. */
  sub: string;
  email: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtClaims;
    user: JwtClaims;
  }
}

/** `onRequest` hook for protected routes: verifies `Authorization: Bearer <jwt>`. */
export async function requireAuth(request: FastifyRequest): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    throw unauthorized();
  }
}

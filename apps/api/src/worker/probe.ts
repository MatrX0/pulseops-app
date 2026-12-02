import { performance } from 'node:perf_hooks';
import { Agent, request } from 'undici';
import type { CheckErrorCategory, HttpMethod } from '@pulseops/shared';
import { classifyProbeError } from './classify-error';
import { createGuardedLookup, inspectTarget, type GuardOptions, type TargetVerdict } from './ssrf';

export interface ProbeTarget {
  url: string;
  method: HttpMethod;
  timeoutMs: number;
  expectedStatus: number;
}

export interface ProbeResult {
  statusCode: number | null;
  /** Wall time from the first DNS check to the end of the (capped) body, redirects included. */
  latencyMs: number;
  isSuccess: boolean;
  errorCategory: CheckErrorCategory | null;
  errorMessage: string | null;
  finalUrl: string;
  redirects: number;
}

export type Prober = (target: ProbeTarget) => Promise<ProbeResult>;

export interface ProberOptions extends GuardOptions {
  /** CLAUDE.md guardrail: never follow unlimited redirects. */
  maxRedirects?: number;
  /** Bytes of body read before the connection is dropped (latency includes the read). */
  maxBodyBytes?: number;
  userAgent?: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

class DeadlineError extends Error {
  readonly code = 'ETIMEDOUT';
}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(`No answer within ${ms}ms`)), Math.max(0, ms));
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function rejectionToCategory(verdict: Extract<TargetVerdict, { ok: false }>): CheckErrorCategory {
  return verdict.reason === 'DNS' ? 'DNS_ERROR' : 'SSRF_BLOCKED';
}

/**
 * Creates an SSRF-safe HTTP prober. Each probe uses a fresh connection pool so
 * the measured latency includes DNS, TCP and TLS like a real first request.
 */
export function createProber(options: ProberOptions = {}): Prober {
  const maxRedirects = options.maxRedirects ?? 3;
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024;
  const userAgent = options.userAgent ?? 'PulseOps-Monitor/0.2';
  const guard: GuardOptions = { resolver: options.resolver, isBlocked: options.isBlocked };

  return async (target) => {
    const started = performance.now();
    const elapsed = () => Math.max(0, Math.round(performance.now() - started));
    const remaining = () => target.timeoutMs - (performance.now() - started);

    let url = target.url;
    let method: HttpMethod = target.method;
    let redirects = 0;

    const fail = (category: CheckErrorCategory, message: string, statusCode: number | null = null): ProbeResult => ({
      statusCode,
      latencyMs: elapsed(),
      isSuccess: false,
      errorCategory: category,
      errorMessage: message,
      finalUrl: url,
      redirects,
    });

    const agent = new Agent({
      connect: { lookup: createGuardedLookup(guard), timeout: target.timeoutMs },
      keepAliveTimeout: 1_000,
      pipelining: 0,
    });

    try {
      for (;;) {
        // Layer 1: validate this hop before any socket is opened.
        const verdict = await withDeadline(inspectTarget(url, guard), remaining());
        if (!verdict.ok) return fail(rejectionToCategory(verdict), verdict.message);

        const budget = remaining();
        if (budget <= 0) return fail('TIMEOUT', `No response within ${target.timeoutMs}ms`);

        // Layer 2: the guarded lookup re-validates the IP actually dialled.
        const response = await request(verdict.url, {
          method,
          dispatcher: agent,
          headers: { 'user-agent': userAgent, accept: '*/*' },
          headersTimeout: Math.ceil(budget),
          bodyTimeout: Math.ceil(budget),
          signal: AbortSignal.timeout(Math.ceil(budget)),
        });

        const status = response.statusCode;
        const location = response.headers.location;
        const expectsRedirect = target.expectedStatus >= 300 && target.expectedStatus < 400;

        if (REDIRECT_STATUSES.has(status) && !expectsRedirect && typeof location === 'string') {
          await response.body.dump();
          if (redirects >= maxRedirects) {
            return fail('TOO_MANY_REDIRECTS', `Stopped after ${maxRedirects} redirects`, status);
          }
          redirects += 1;
          url = new URL(location, verdict.url).toString();
          if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) method = 'GET';
          continue;
        }

        if (method === 'HEAD') {
          await response.body.dump();
        } else {
          let read = 0;
          for await (const chunk of response.body) {
            read += (chunk as Buffer).length;
            if (read >= maxBodyBytes) break; // leaving the loop destroys the stream
          }
        }

        const ok = status === target.expectedStatus;
        return {
          statusCode: status,
          latencyMs: elapsed(),
          isSuccess: ok,
          errorCategory: ok ? null : 'UNEXPECTED_STATUS',
          errorMessage: ok ? null : `Status ${status}`,
          finalUrl: url,
          redirects,
        };
      }
    } catch (err) {
      const { category, message } = classifyProbeError(err);
      return fail(category, message);
    } finally {
      await agent.destroy().catch(() => undefined);
    }
  };
}

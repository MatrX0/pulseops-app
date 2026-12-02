import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress, LookupOptions } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { isBlockedHostLiteral, isBlockedIp, isIpLiteral } from '@pulseops/shared';

/**
 * SSRF guard (ARCHITECTURE_AND_ROADMAP §3.2, CLAUDE.md guardrail 1).
 *
 * Two layers, both mandatory:
 *  1. `inspectTarget` — before every request *and every redirect hop*: only
 *     http(s), no embedded credentials, no internal hostnames, and every DNS
 *     answer must be public.
 *  2. `createGuardedLookup` — plugged into the socket's DNS lookup, so the IP
 *     actually dialled is re-checked at connect time. This closes the DNS
 *     rebinding gap between step 1 and the connection.
 */

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export const systemResolver: Resolver = async (hostname) => {
  const answers = await dnsLookup(hostname, { all: true, verbatim: true });
  return answers.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

export interface GuardOptions {
  resolver?: Resolver;
  /** Address policy; defaults to the shared `isBlockedIp`. Overridable only in tests. */
  isBlocked?: (ip: string) => boolean;
}

/** Raised when a destination is internal. `code` lets error classifiers spot it. */
export class SsrfBlockedError extends Error {
  readonly code = 'ESSRFBLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export type TargetRejection = 'INVALID_URL' | 'PROTOCOL' | 'CREDENTIALS' | 'BLOCKED_HOST' | 'BLOCKED_ADDRESS' | 'DNS';

export type TargetVerdict =
  | { ok: true; url: URL; addresses: ResolvedAddress[] }
  | { ok: false; reason: TargetRejection; message: string; code?: string };

const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, '');

export async function inspectTarget(target: string | URL, options: GuardOptions = {}): Promise<TargetVerdict> {
  const resolver = options.resolver ?? systemResolver;
  const isBlocked = options.isBlocked ?? isBlockedIp;

  let url: URL;
  try {
    url = typeof target === 'string' ? new URL(target) : target;
  } catch {
    return { ok: false, reason: 'INVALID_URL', message: 'Not a valid absolute URL' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'PROTOCOL', message: `Protocol ${url.protocol} is not allowed; use http or https` };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'CREDENTIALS', message: 'URLs with embedded credentials are not allowed' };
  }

  // WHATWG URL parsing already normalises tricks like http://2130706433 → 127.0.0.1.
  const host = stripBrackets(url.hostname);

  if (isIpLiteral(host)) {
    if (isBlocked(host)) {
      return { ok: false, reason: 'BLOCKED_ADDRESS', message: `${host} is a private, loopback or link-local address` };
    }
    return { ok: true, url, addresses: [{ address: host, family: host.includes(':') ? 6 : 4 }] };
  }

  if (isBlockedHostLiteral(host)) {
    return { ok: false, reason: 'BLOCKED_HOST', message: `${host} is an internal hostname` };
  }

  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(host);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return { ok: false, reason: 'DNS', message: `Could not resolve ${host}${code ? ` (${code})` : ''}`, code };
  }
  if (addresses.length === 0) {
    return { ok: false, reason: 'DNS', message: `${host} has no A/AAAA records`, code: 'ENODATA' };
  }

  // Reject if *any* answer is internal: attackers mix public and private records.
  const internal = addresses.find((a) => isBlocked(a.address));
  if (internal !== undefined) {
    return {
      ok: false,
      reason: 'BLOCKED_ADDRESS',
      message: `${host} resolves to ${internal.address}, a private, loopback or link-local address`,
    };
  }
  return { ok: true, url, addresses };
}

function wantsFamily(options: LookupOptions): 4 | 6 | 0 {
  const f = options.family;
  if (f === 4 || f === 'IPv4') return 4;
  if (f === 6 || f === 'IPv6') return 6;
  return 0;
}

/** `net`/`tls` compatible lookup that refuses to hand out internal addresses. */
export function createGuardedLookup(options: GuardOptions = {}): LookupFunction {
  const resolver = options.resolver ?? systemResolver;
  const isBlocked = options.isBlocked ?? isBlockedIp;

  return (hostname, lookupOptions, callback) => {
    resolver(hostname).then(
      (answers) => {
        const internal = answers.find((a) => isBlocked(a.address));
        if (internal !== undefined) {
          callback(new SsrfBlockedError(`${hostname} resolved to ${internal.address} at connect time`), '', 0);
          return;
        }
        const family = wantsFamily(lookupOptions);
        const usable = family === 0 ? answers : answers.filter((a) => a.family === family);
        const first = usable[0];
        if (first === undefined) {
          const err: NodeJS.ErrnoException = new Error(`No usable address for ${hostname}`);
          err.code = 'ENOTFOUND';
          callback(err, '', 0);
          return;
        }
        if (lookupOptions.all === true) {
          const all: LookupAddress[] = usable.map((a) => ({ address: a.address, family: a.family }));
          callback(null, all);
        } else {
          callback(null, first.address, first.family);
        }
      },
      (err: unknown) => callback(err as NodeJS.ErrnoException, '', 0),
    );
  };
}

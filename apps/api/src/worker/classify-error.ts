import type { CheckErrorCategory } from '@pulseops/shared';

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL', 'EAI_NODATA', 'ENODATA', 'ESERVFAIL']);
const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'EPROTO',
]);

interface ErrorLike {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  cause?: unknown;
}

/** Walks `error.cause` so wrapped undici / socket errors are classified by their root. */
function chain(err: unknown): ErrorLike[] {
  const out: ErrorLike[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 6 && typeof current === 'object' && current !== null; depth++) {
    out.push(current);
    current = (current as ErrorLike).cause;
  }
  return out;
}

export function classifyProbeError(err: unknown): { category: CheckErrorCategory; message: string } {
  const links = chain(err);
  const codes = links.map((e) => (typeof e.code === 'string' ? e.code : '')).filter(Boolean);
  const names = links.map((e) => (typeof e.name === 'string' ? e.name : ''));
  const root = links[links.length - 1] ?? {};
  const rootMessage = typeof root.message === 'string' ? root.message : String(err);
  const label = codes[codes.length - 1] ?? names.find((n) => n !== '' && n !== 'Error') ?? 'Error';
  const message = `${label}: ${rootMessage}`.slice(0, 300);

  const has = (set: Set<string>) => codes.some((c) => set.has(c));

  if (codes.includes('ESSRFBLOCKED') || names.includes('SsrfBlockedError')) {
    return { category: 'SSRF_BLOCKED', message };
  }
  if (has(TIMEOUT_CODES) || names.includes('TimeoutError') || names.includes('AbortError')) {
    return { category: 'TIMEOUT', message };
  }
  if (has(DNS_CODES)) return { category: 'DNS_ERROR', message };
  if (codes.includes('ECONNREFUSED')) return { category: 'CONNECTION_REFUSED', message };
  if (
    has(TLS_CODES) ||
    codes.some((c) => c.startsWith('ERR_TLS_') || c.startsWith('ERR_SSL_') || c.startsWith('CERT_'))
  ) {
    return { category: 'TLS_ERROR', message };
  }
  return { category: 'NETWORK_ERROR', message };
}

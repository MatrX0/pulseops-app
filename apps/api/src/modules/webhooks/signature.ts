import { createHmac, timingSafeEqual } from 'node:crypto';
import { WEBHOOK_TOLERANCE_SEC } from '@pulseops/shared';

/** `hex(HMAC-SHA256(secret, "<t>.<rawBody>"))` — the timestamp is signed so it can't be swapped. */
export function computeSignature(secret: string, timestampSec: number, rawBody: Buffer | string): string {
  return createHmac('sha256', secret).update(`${timestampSec}.`).update(rawBody).digest('hex');
}

/** Builds an `X-PulseOps-Signature` header value; used by senders, tests and docs. */
export function signatureHeader(secret: string, rawBody: Buffer | string, timestampSec = Math.floor(Date.now() / 1000)): string {
  return `t=${timestampSec},v1=${computeSignature(secret, timestampSec, rawBody)}`;
}

export type SignatureFailure = 'MISSING' | 'MALFORMED' | 'STALE' | 'MISMATCH';

export type SignatureVerdict = { ok: true; signature: string; timestampSec: number } | { ok: false; reason: SignatureFailure };

/** Parses `t=<unix>,v1=<hex>[,v1=<hex>]` (several v1 values allow secret rotation). */
function parseHeader(header: string): { timestampSec: number; signatures: string[] } | null {
  let timestampSec: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't' && value !== undefined && /^\d{1,12}$/.test(value)) timestampSec = Number(value);
    else if (key === 'v1' && value !== undefined && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  return timestampSec === null || signatures.length === 0 ? null : { timestampSec, signatures };
}

export function verifySignature(options: {
  secret: string;
  header: string | undefined;
  rawBody: Buffer;
  nowSec?: number;
  toleranceSec?: number;
}): SignatureVerdict {
  const { secret, header, rawBody } = options;
  if (header === undefined || header === '') return { ok: false, reason: 'MISSING' };
  const parsed = parseHeader(header);
  if (parsed === null) return { ok: false, reason: 'MALFORMED' };

  const now = options.nowSec ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSec ?? WEBHOOK_TOLERANCE_SEC;
  if (Math.abs(now - parsed.timestampSec) > tolerance) return { ok: false, reason: 'STALE' };

  const expected = Buffer.from(computeSignature(secret, parsed.timestampSec, rawBody), 'hex');
  for (const candidate of parsed.signatures) {
    const given = Buffer.from(candidate, 'hex');
    // Lengths are equal (both 32 bytes) after the regex check; compare in constant time.
    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      return { ok: true, signature: candidate, timestampSec: parsed.timestampSec };
    }
  }
  return { ok: false, reason: 'MISMATCH' };
}

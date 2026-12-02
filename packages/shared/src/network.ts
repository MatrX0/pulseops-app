/**
 * SSRF address rules (ARCHITECTURE_AND_ROADMAP §3.2).
 *
 * The worker applies `isBlockedIp` to every *resolved* address before opening
 * a socket. `isBlockedHostLiteral` is the cheap early check used when a monitor
 * is created, so users get immediate feedback for obvious internal targets.
 *
 * Pure TypeScript (no `node:net`) so the mobile client can share it.
 */

type Ipv4 = [number, number, number, number];

function parseIpv4(ip: string): Ipv4 | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => Number.isNaN(n) || n > 255)) return null;
  return nums as Ipv4;
}

function isBlockedOctets([a, b, c]: Ipv4): boolean {
  return (
    a === 0 || // "this" network 0.0.0.0/8
    a === 10 || // private 10.0.0.0/8
    a === 127 || // loopback 127.0.0.0/8
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT 100.64.0.0/10
    (a === 169 && b === 254) || // link-local incl. 169.254.169.254 cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private 172.16.0.0/12
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments 192.0.0.0/24
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) || // private 192.168.0.0/16
    (a === 198 && (b === 18 || b === 19)) || // benchmarking 198.18.0.0/15
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast 224/4, reserved 240/4, broadcast
  );
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4(ip);
  return octets === null ? false : isBlockedOctets(octets);
}

/** Expands any valid IPv6 text form (incl. `::` and embedded IPv4) to 8 groups. */
function expandIpv6(input: string): number[] | null {
  let ip = input.toLowerCase().replace(/^\[|\]$/g, '');
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);

  // Trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) becomes two hex groups.
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (v4 === null) return null;
    ip = `${ip.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0] ?? '');
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;

  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

const v4From = (hi: number, lo: number): Ipv4 => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];

export function isBlockedIpv6(ip: string): boolean {
  const g = expandIpv6(ip);
  if (g === null) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const zeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;

  if (zeroPrefix && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: and ::1
  if (zeroPrefix && g5 === 0xffff) return isBlockedOctets(v4From(g6, g7)); // IPv4-mapped
  if (zeroPrefix && g5 === 0) return isBlockedOctets(v4From(g6, g7)); // IPv4-compatible (deprecated)
  if (g0 === 0x64 && g1 === 0xff9b) return isBlockedOctets(v4From(g6, g7)); // NAT64 64:ff9b::/96
  if (g0 === 0x2002) return isBlockedOctets(v4From(g1, g2)); // 6to4 2002::/16
  return (
    (g0 & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (g0 & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g0 & 0xffc0) === 0xfec0 || // deprecated site-local fec0::/10
    (g0 & 0xff00) === 0xff00 || // multicast ff00::/8
    (g0 === 0x2001 && g1 === 0x0db8) // documentation 2001:db8::/32
  );
}

export function isIpLiteral(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '');
  return parseIpv4(h) !== null || (h.includes(':') && expandIpv6(h) !== null);
}

export function isBlockedIp(ip: string): boolean {
  return ip.includes(':') ? isBlockedIpv6(ip) : isBlockedIpv4(ip);
}

/** Rejects hostnames that are obviously internal before any DNS lookup. */
export function isBlockedHostLiteral(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.internal') || host.endsWith('.local')) return true;
  return isIpLiteral(host) && isBlockedIp(host);
}

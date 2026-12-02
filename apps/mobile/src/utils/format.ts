const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n: number) => String(n).padStart(2, '0');

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatUptime(pct: number | null | undefined): string {
  if (pct === null || pct === undefined) return '—';
  if (pct >= 100) return '100%';
  // Never round a degraded fleet up to 100%.
  const floored = Math.floor(pct * 100) / 100;
  return `${floored.toFixed(2)}%`;
}

export function formatDuration(ms: number): string {
  const abs = Math.max(0, ms);
  if (abs < MINUTE) return `${Math.max(1, Math.round(abs / SECOND))}s`;
  if (abs < HOUR) return `${Math.floor(abs / MINUTE)}m`;
  if (abs < DAY) {
    const h = Math.floor(abs / HOUR);
    const m = Math.floor((abs % HOUR) / MINUTE);
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  const d = Math.floor(abs / DAY);
  const h = Math.floor((abs % DAY) / HOUR);
  return h === 0 ? `${d}d` : `${d}d ${h}h`;
}

export function formatRelative(isoDate: string | null | undefined, now: number): string {
  if (isoDate === null || isoDate === undefined) return 'never';
  const diff = now - Date.parse(isoDate);
  if (diff < 5 * SECOND) return 'just now';
  return `${formatDuration(diff)} ago`;
}

/** 24h wall-clock time, e.g. `14:02:31`. */
export function formatClock(isoDate: string): string {
  const d = new Date(isoDate);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** `Dec 1, 14:02` */
export function formatDateTime(isoDate: string): string {
  const d = new Date(isoDate);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const REASONS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable',
  429: 'Too Many',
  500: 'Server Error',
  502: 'Bad Gateway',
  503: 'Unavailable',
  504: 'Gateway Timeout',
};

/** `200 OK`, `503 Unavailable`, `TIMEOUT`, `REFUSED`. */
export function formatStatusCode(statusCode: number | null, errorMessage: string | null = null): string {
  if (statusCode === null) {
    if (errorMessage !== null && /timeout|ETIMEDOUT/i.test(errorMessage)) return 'TIMEOUT';
    if (errorMessage !== null && /ECONNREFUSED/i.test(errorMessage)) return 'REFUSED';
    return 'ERROR';
  }
  const reason = REASONS[statusCode];
  return reason === undefined ? String(statusCode) : `${statusCode} ${reason}`;
}

/** Drops the scheme for compact display: `api.example.com/health`. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

export function formatInterval(sec: number): string {
  return sec < 60 ? `${sec}s` : `${sec / 60}m`;
}

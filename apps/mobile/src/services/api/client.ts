import { z } from 'zod';
import {
  apiErrorSchema,
  authResponseSchema,
  authUserSchema,
  checkResultSchema,
  checksPageSchema,
  deviceRegistrationSchema,
  incidentSchema,
  monitorMetricsSchema,
  monitorSchema,
  monitorSummarySchema,
  webhookPageSchema,
  type AuthResponse,
  type AuthUser,
  type CheckResult,
  type ChecksPage,
  type CreateMonitorInput,
  type DeviceRegistration,
  type DevicePlatform,
  type Incident,
  type MetricsRange,
  type Monitor,
  type MonitorMetrics,
  type MonitorSummary,
  type UpdateMonitorInput,
  type WebhookPage,
} from '@pulseops/shared';

/** A non-2xx answer from the API, carrying the server's `{ error: { code, message } }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null;
  /** Called on any 401 from an authenticated request (expired or revoked token). */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

type Query = Record<string, string | number | undefined>;

const toQuery = (q: Query = {}) => {
  const params = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return params.length === 0 ? '' : `?${params.join('&')}`;
};

/**
 * Typed client for the Fastify API. Every response is validated against the
 * shared Zod contract, so a server/client drift fails loudly in one place.
 */
export function createApiClient(options: ApiClientOptions) {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetchImpl ?? fetch;

  async function call<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    schema: z.ZodType<T> | null,
    init: { body?: unknown; query?: Query; auth?: boolean } = {},
  ): Promise<T> {
    const token = options.getToken();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.auth !== false && token !== null) headers.authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await doFetch(`${base}${path}${toQuery(init.query)}`, {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', `Couldn't reach ${base}. Check your connection and that the API is running.`);
    }

    if (response.status === 204) return undefined as T;
    const json: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const parsed = apiErrorSchema.safeParse(json);
      const error = parsed.success
        ? new ApiError(response.status, parsed.data.error.code, parsed.data.error.message)
        : new ApiError(response.status, 'HTTP_ERROR', `Request failed with status ${response.status}`);
      if (response.status === 401 && init.auth !== false) options.onUnauthorized?.();
      throw error;
    }
    if (schema === null) return undefined as T;
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(response.status, 'CONTRACT_MISMATCH', `Unexpected response from ${method} ${path}`);
    }
    return parsed.data;
  }

  return {
    baseUrl: base,
    login: (email: string, password: string): Promise<AuthResponse> =>
      call('POST', '/auth/login', authResponseSchema, { body: { email, password }, auth: false }),
    register: (email: string, password: string): Promise<AuthResponse> =>
      call('POST', '/auth/register', authResponseSchema, { body: { email, password }, auth: false }),
    me: (): Promise<AuthUser> => call('GET', '/auth/me', authUserSchema),

    listMonitors: (): Promise<MonitorSummary[]> => call('GET', '/monitors', z.array(monitorSummarySchema)),
    getMonitor: (id: string): Promise<MonitorSummary> => call('GET', `/monitors/${id}`, monitorSummarySchema),
    createMonitor: (input: CreateMonitorInput): Promise<Monitor> => call('POST', '/monitors', monitorSchema, { body: input }),
    updateMonitor: (id: string, patch: UpdateMonitorInput): Promise<Monitor> =>
      call('PATCH', `/monitors/${id}`, monitorSchema, { body: patch }),
    triggerCheck: (id: string): Promise<CheckResult> => call('POST', `/monitors/${id}/trigger`, checkResultSchema),
    listChecks: (id: string, query: { limit?: number; before?: string } = {}): Promise<ChecksPage> =>
      call('GET', `/monitors/${id}/checks`, checksPageSchema, { query }),
    getMetrics: (id: string, range: MetricsRange): Promise<MonitorMetrics> =>
      call('GET', `/monitors/${id}/metrics`, monitorMetricsSchema, { query: { range } }),

    listIncidents: (query: { status?: string; limit?: number } = {}): Promise<Incident[]> =>
      call('GET', '/incidents', z.array(incidentSchema), { query }),
    acknowledgeIncident: (id: string): Promise<Incident> => call('POST', `/incidents/${id}/acknowledge`, incidentSchema),

    listWebhooks: (query: { q?: string; severity?: string; limit?: number } = {}): Promise<WebhookPage> =>
      call('GET', '/webhooks', webhookPageSchema, { query }),

    registerPushToken: (pushToken: string, platform: DevicePlatform): Promise<DeviceRegistration> =>
      call('POST', '/devices/push-token', deviceRegistrationSchema, { body: { pushToken, platform } }),
    unregisterPushToken: (pushToken: string): Promise<void> =>
      call('DELETE', '/devices/push-token', null, { body: { pushToken } }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** `EXPO_PUBLIC_API_URL`, or null when the build has no backend configured (demo only). */
export function configuredApiUrl(): string | null {
  const url = process.env.EXPO_PUBLIC_API_URL;
  return url === undefined || url.trim() === '' ? null : url.trim();
}

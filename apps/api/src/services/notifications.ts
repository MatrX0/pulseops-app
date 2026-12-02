import { eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { PushCategory, PushData } from '@pulseops/shared';
import type { Database } from '../db/client';
import { deviceTokens } from '../db/schema';

/**
 * Alert delivery (ARCHITECTURE_AND_ROADMAP §1, "Bildirim").
 *
 *   CRITICAL  monitor DOWN, or a certificate ≤ 3 days from expiry
 *   WARNING   certificate expiring (≤ 14 days)
 *   RESOLVED  monitor back UP, or certificate renewed
 *
 * The engines only call `notify`; whether that becomes a real push (Expo Push
 * API → APNs / FCM) or a log line is decided once at boot by `PUSH_PROVIDER`.
 */
export interface AlertNotification {
  category: PushCategory;
  userId: string;
  monitorId: string;
  incidentId: string;
  title: string;
  body: string;
}

export interface AlertNotifier {
  /** Never throws: a delivery failure must not break incident bookkeeping. */
  notify(alert: AlertNotification): Promise<void>;
}

/** Local development default: logs the alert, sends nothing. */
export const createLogNotifier = (log: FastifyBaseLogger): AlertNotifier => ({
  async notify(alert) {
    log.warn({ alert }, `push (log only, PUSH_PROVIDER=log) ${alert.category}: ${alert.title}`);
  },
});

/* -------------------------------------------------------------------------- */
/* Expo Push API                                                              */
/* -------------------------------------------------------------------------- */

export const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
/** Expo accepts at most 100 messages per request. */
export const EXPO_PUSH_BATCH = 100;

/** Android notification channels; the app creates the same ids at startup. */
export const ANDROID_CHANNELS: Record<PushCategory, string> = {
  CRITICAL: 'critical',
  WARNING: 'warning',
  RESOLVED: 'resolved',
};

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data: PushData;
  sound: 'default' | null;
  priority: 'high' | 'normal';
  channelId: string;
  /** iOS 15+: time-sensitive alerts break through Focus modes. */
  interruptionLevel: 'time-sensitive' | 'active' | 'passive';
  /** Seconds the push service keeps retrying an offline device. */
  ttl: number;
}

const LOOK: Record<PushCategory, Pick<ExpoPushMessage, 'sound' | 'priority' | 'interruptionLevel' | 'ttl'>> = {
  CRITICAL: { sound: 'default', priority: 'high', interruptionLevel: 'time-sensitive', ttl: 60 * 60 },
  WARNING: { sound: 'default', priority: 'normal', interruptionLevel: 'active', ttl: 24 * 60 * 60 },
  RESOLVED: { sound: null, priority: 'normal', interruptionLevel: 'passive', ttl: 60 * 60 },
};

export function buildPushMessage(to: string, alert: AlertNotification): ExpoPushMessage {
  return {
    to,
    title: alert.title,
    body: alert.body,
    data: {
      category: alert.category,
      incidentId: alert.incidentId,
      monitorId: alert.monitorId,
      url: `pulseops://incident/${alert.incidentId}`,
    },
    channelId: ANDROID_CHANNELS[alert.category],
    ...LOOK[alert.category],
  };
}

type PushTicket =
  | { status: 'ok'; id: string }
  | { status: 'error'; message: string; details?: { error?: string } };

interface PushResponse {
  data?: PushTicket[];
  errors?: { code: string; message: string }[];
}

export interface ExpoNotifierOptions {
  db: Database;
  log: FastifyBaseLogger;
  /** Optional: required only when "enhanced push security" is enabled for the Expo project. */
  accessToken?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Sends to every device the user registered. Tickets that say
 * `DeviceNotRegistered` (app uninstalled, token rotated) delete the token so we
 * stop paying for dead sends. Delivery receipts are not polled: ticket errors
 * cover the actionable cases for a single-tenant MVP.
 */
export function createExpoPushNotifier(options: ExpoNotifierOptions): AlertNotifier {
  const { db, log } = options;
  const endpoint = options.endpoint ?? EXPO_PUSH_ENDPOINT;
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function send(batch: ExpoPushMessage[]): Promise<string[]> {
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
    if (options.accessToken !== undefined) headers.authorization = `Bearer ${options.accessToken}`;
    const response = await doFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await response.json().catch(() => ({}))) as PushResponse;
    if (!response.ok || json.errors !== undefined) {
      log.error({ status: response.status, errors: json.errors }, 'expo push request rejected');
      return [];
    }
    const dead: string[] = [];
    (json.data ?? []).forEach((ticket, i) => {
      if (ticket.status === 'ok') return;
      const token = batch[i]?.to;
      if (ticket.details?.error === 'DeviceNotRegistered' && token !== undefined) dead.push(token);
      else log.warn({ error: ticket.details?.error, message: ticket.message }, 'expo push ticket error');
    });
    return dead;
  }

  return {
    async notify(alert) {
      try {
        const devices = await db
          .select({ pushToken: deviceTokens.pushToken })
          .from(deviceTokens)
          .where(eq(deviceTokens.userId, alert.userId));
        if (devices.length === 0) {
          log.info({ userId: alert.userId, category: alert.category }, 'push skipped: user has no registered devices');
          return;
        }
        const messages = devices.map((d) => buildPushMessage(d.pushToken, alert));
        const dead: string[] = [];
        for (let i = 0; i < messages.length; i += EXPO_PUSH_BATCH) {
          dead.push(...(await send(messages.slice(i, i + EXPO_PUSH_BATCH))));
        }
        if (dead.length > 0) {
          await db.delete(deviceTokens).where(inArray(deviceTokens.pushToken, dead));
          log.info({ removed: dead.length }, 'pruned unregistered push tokens');
        }
        log.info(
          { category: alert.category, incidentId: alert.incidentId, devices: messages.length },
          'push dispatched',
        );
      } catch (err) {
        log.error({ err, category: alert.category, incidentId: alert.incidentId }, 'push dispatch failed');
      }
    },
  };
}

export type PushProvider = 'log' | 'expo';

export function createNotifier(config: {
  provider: PushProvider;
  db: Database;
  log: FastifyBaseLogger;
  expoAccessToken?: string;
}): AlertNotifier {
  if (config.provider === 'log') return createLogNotifier(config.log);
  return createExpoPushNotifier({ db: config.db, log: config.log, accessToken: config.expoAccessToken });
}

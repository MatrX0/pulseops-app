import { pushDataSchema, type PushCategory } from '@pulseops/shared';

export interface PushTarget {
  /** Expo Router path for the incident the notification is about. */
  route: `/incident/${string}`;
  category: PushCategory;
}

/**
 * Turns a tapped notification's `data` into an in-app route. Anything that is
 * not a well-formed PulseOps payload (a spoofed or foreign notification) is
 * ignored rather than navigated to. Kept free of React Native imports so it
 * is unit-tested in Node.
 */
export function pushTargetFrom(data: unknown): PushTarget | null {
  const parsed = pushDataSchema.safeParse(data);
  if (!parsed.success) return null;
  const { incidentId, url, category } = parsed.data;
  // The deep link must point at the same incident the ids describe.
  if (url !== `pulseops://incident/${incidentId}`) return null;
  return { route: `/incident/${incidentId}`, category };
}

/** Outcome of trying to register this device for push, shown in Console → Settings. */
export type PushStatus =
  | { state: 'idle' }
  | { state: 'registering' }
  | { state: 'registered'; token: string }
  | { state: 'denied' }
  | { state: 'unavailable'; reason: string }
  | { state: 'error'; message: string };

export function describePushStatus(status: PushStatus): { label: string; detail: string } {
  switch (status.state) {
    case 'idle':
      return { label: 'Off', detail: 'Push alerts are used with a live PulseOps server, not in demo mode.' };
    case 'registering':
      return { label: 'Registering', detail: 'Asking for permission and a push token…' };
    case 'registered':
      return { label: 'On', detail: 'This device receives CRITICAL, WARNING and RESOLVED alerts.' };
    case 'denied':
      return { label: 'Blocked', detail: 'Notifications are turned off for PulseOps in system settings.' };
    case 'unavailable':
      return { label: 'Unavailable', detail: status.reason };
    case 'error':
      return { label: 'Error', detail: status.message };
  }
}

/** Tiny external store so the settings screen can show registration progress. */
type Listener = () => void;
let current: PushStatus = { state: 'idle' };
const listeners = new Set<Listener>();

export const pushStatusStore = {
  get: (): PushStatus => current,
  set(next: PushStatus): void {
    current = next;
    for (const l of listeners) l();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** The registered token, if any (used to unregister on sign-out). */
  token: (): string | null => (current.state === 'registered' ? current.token : null),
};

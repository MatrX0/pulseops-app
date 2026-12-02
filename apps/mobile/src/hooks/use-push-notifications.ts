import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { registerForPush } from '@/services/push/registration';
import { pushStatusStore, pushTargetFrom } from '@/services/push/routing';
import { useSession } from '@/services/session';

/**
 * Live mode only: registers this device's Expo push token with the API and
 * re-registers when the OS rotates the underlying FCM / APNs token.
 */
export function usePushRegistration(): void {
  const { client, mode } = useSession();

  useEffect(() => {
    if (mode !== 'live' || client === null) return;
    let cancelled = false;

    const register = async () => {
      pushStatusStore.set({ state: 'registering' });
      const result = await registerForPush();
      if (cancelled) return;
      if (result.token === undefined) {
        pushStatusStore.set(result.status);
        return;
      }
      try {
        await client.registerPushToken(result.token, result.platform);
        if (!cancelled) pushStatusStore.set(result.status);
      } catch (err) {
        if (!cancelled) {
          pushStatusStore.set({ state: 'error', message: err instanceof Error ? err.message : 'Could not register this device' });
        }
      }
    };

    void register();
    const rotation = Notifications.addPushTokenListener(() => void register());
    return () => {
      cancelled = true;
      rotation.remove();
    };
  }, [client, mode]);
}

/**
 * Opens the incident a tapped notification is about, both when the tap
 * launches the app (cold start) and while it is running. Payloads are
 * validated against the shared contract before navigating.
 */
export function useNotificationRouting(): void {
  const router = useRouter();
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (lastResponse === undefined || lastResponse === null) return;
    if (lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const target = pushTargetFrom(lastResponse.notification.request.content.data);
    // Clear first so a re-render (or the next launch) doesn't navigate twice.
    Notifications.clearLastNotificationResponse();
    if (target !== null) router.push(target.route);
  }, [lastResponse, router]);
}


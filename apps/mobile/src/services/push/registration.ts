import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type { DevicePlatform } from '@pulseops/shared';
import type { PushStatus } from './routing';

/*
 * Push registration (expo-notifications + Expo Push Service).
 *
 * The server sends to the Expo Push API with Android channel ids
 * `critical` / `warning` / `resolved`; the same channels are created here so
 * users can tune each one in system settings.
 */

/**
 * While the app is open the SSE stream already shows an in-app banner, so a
 * push arriving in the foreground only goes to the notification list (no
 * duplicate banner or sound).
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Promise.all([
    Notifications.setNotificationChannelAsync('critical', {
      name: 'Critical: monitor down',
      description: 'A monitor crossed its failure threshold, or a certificate is about to expire.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 400, 200, 400],
      lightColor: '#F2545B',
      bypassDnd: false,
    }),
    Notifications.setNotificationChannelAsync('warning', {
      name: 'Warning: certificate expiring',
      description: 'An SSL certificate has 14 days or fewer left.',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#F5B342',
    }),
    Notifications.setNotificationChannelAsync('resolved', {
      name: 'Resolved',
      description: 'A monitor is back up or a certificate was renewed.',
      importance: Notifications.AndroidImportance.DEFAULT,
    }),
  ]);
}

function easProjectId(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)?.eas?.projectId;
  const id = typeof fromExtra === 'string' ? fromExtra : Constants.easConfig?.projectId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export type Registration = { status: PushStatus } & ({ token: string; platform: DevicePlatform } | { token?: undefined });

/** Asks for permission (once) and returns an Expo push token, or why there isn't one. */
export async function registerForPush(): Promise<Registration> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return { status: { state: 'unavailable', reason: 'Push notifications need the iOS or Android app.' } };
  }
  if (Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return {
      status: {
        state: 'unavailable',
        reason: 'Expo Go on Android cannot receive remote push. Use a development build (eas build --profile development).',
      },
    };
  }
  const projectId = easProjectId();
  if (projectId === null) {
    return {
      status: { state: 'unavailable', reason: 'No EAS project id. Run `eas init` or set EAS_PROJECT_ID, then rebuild.' },
    };
  }

  try {
    await ensureAndroidChannels();
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return { status: { state: 'denied' } };

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    return { status: { state: 'registered', token }, token, platform: Platform.OS };
  } catch (err) {
    return { status: { state: 'error', message: err instanceof Error ? err.message : 'Could not get a push token' } };
  }
}

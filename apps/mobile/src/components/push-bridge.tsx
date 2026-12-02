import { useNotificationRouting, usePushRegistration } from '@/hooks/use-push-notifications';

/** Mounted inside the live session only: wires push registration and notification taps. */
export function PushBridge() {
  usePushRegistration();
  useNotificationRouting();
  return null;
}

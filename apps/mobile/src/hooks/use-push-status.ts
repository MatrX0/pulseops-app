import { useSyncExternalStore } from 'react';
import { pushStatusStore, type PushStatus } from '@/services/push/routing';

/** Push registration state for the settings screen (no native imports: safe on web). */
export function usePushStatus(): PushStatus {
  return useSyncExternalStore(pushStatusStore.subscribe, pushStatusStore.get, pushStatusStore.get);
}

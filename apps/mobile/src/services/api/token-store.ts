import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'pulseops.jwt';

/**
 * JWT persistence: Keychain / Keystore via expo-secure-store on devices.
 * SecureStore has no web implementation, so the web preview falls back to
 * localStorage (wrapped: it can be unavailable in private windows).
 */
export const tokenStore = {
  async get(): Promise<string | null> {
    if (Platform.OS === 'web') {
      try {
        return globalThis.localStorage?.getItem(KEY) ?? null;
      } catch {
        return null;
      }
    }
    return SecureStore.getItemAsync(KEY);
  },
  async set(token: string): Promise<void> {
    if (Platform.OS === 'web') {
      try {
        globalThis.localStorage?.setItem(KEY, token);
      } catch {
        // storage blocked: the session simply won't survive a reload
      }
      return;
    }
    await SecureStore.setItemAsync(KEY, token, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
  },
  async clear(): Promise<void> {
    if (Platform.OS === 'web') {
      try {
        globalThis.localStorage?.removeItem(KEY);
      } catch {
        // nothing to clear
      }
      return;
    }
    await SecureStore.deleteItemAsync(KEY);
  },
};

/**
 * The bearer token for the running session, held in memory so every request
 * can read it synchronously. Kept outside React state on purpose: the API
 * client reads it at request time, never during render.
 */
let activeToken: string | null = null;
export const activeSession = {
  token: (): string | null => activeToken,
  setToken(token: string | null): void {
    activeToken = token;
  },
};

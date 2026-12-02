import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthResponse, AuthUser } from '@pulseops/shared';
import { ApiError, configuredApiUrl, createApiClient, type ApiClient } from './api/client';
import { activeSession, tokenStore } from './api/token-store';
import { pushStatusStore } from './push/routing';

export type SessionMode = 'demo' | 'live';

export type AuthResult = { ok: true } | { ok: false; message: string };

interface SessionValue {
  mode: SessionMode | null;
  /** Signed-in account (live mode only). */
  user: AuthUser | null;
  /** True while a saved token is being checked at launch. */
  restoring: boolean;
  /** Base URL from EXPO_PUBLIC_API_URL; null means this build is demo-only. */
  apiUrl: string | null;
  /** Authenticated API client, available in live mode. */
  client: ApiClient | null;
  getToken: () => string | null;
  /** Why the user was signed out (e.g. expired session), shown on the login screen. */
  notice: string | null;
  enterDemo: () => void;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  register: (email: string, password: string) => Promise<AuthResult>;
  signOut: () => void;
  /** Called by data sources on a 401: the token is no longer valid. */
  expire: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

const describe = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Something went wrong. Try again in a moment.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const apiUrl = useMemo(() => configuredApiUrl(), []);
  const [mode, setMode] = useState<SessionMode | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [restoring, setRestoring] = useState(apiUrl !== null);
  const [notice, setNotice] = useState<string | null>(null);

  const getToken = activeSession.token;

  const clearSession = useCallback((message: string | null) => {
    activeSession.setToken(null);
    void tokenStore.clear();
    setUser(null);
    setMode(null);
    setNotice(message);
  }, []);

  const expire = useCallback(() => clearSession('Your session expired. Sign in again.'), [clearSession]);

  const client = useMemo(
    () => (apiUrl === null ? null : createApiClient({ baseUrl: apiUrl, getToken, onUnauthorized: expire })),
    [apiUrl, getToken, expire],
  );

  // Restore a saved session once at launch.
  useEffect(() => {
    if (client === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const saved = await tokenStore.get();
        if (saved === null) return;
        activeSession.setToken(saved);
        const me = await client.me();
        if (cancelled) return;
        setUser(me);
        setMode('live');
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 0 && activeSession.token() !== null) {
          // Offline at launch: keep the session; the data source shows the connection error and retries.
          setMode('live');
        } else {
          activeSession.setToken(null);
          void tokenStore.clear();
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  const authenticate = useCallback(
    async (action: (c: ApiClient) => Promise<AuthResponse>): Promise<AuthResult> => {
      if (client === null) {
        return {
          ok: false,
          message: 'This build has no PulseOps server configured (EXPO_PUBLIC_API_URL). Enter demo mode to explore.',
        };
      }
      try {
        const { token, user: account } = await action(client);
        activeSession.setToken(token);
        await tokenStore.set(token);
        setUser(account);
        setNotice(null);
        setMode('live');
        return { ok: true };
      } catch (err) {
        return { ok: false, message: describe(err) };
      }
    },
    [client],
  );

  const value = useMemo<SessionValue>(
    () => ({
      mode,
      user,
      restoring,
      apiUrl,
      client: mode === 'live' ? client : null,
      getToken,
      notice,
      enterDemo: () => {
        setNotice(null);
        setMode('demo');
      },
      signIn: (email, password) => authenticate((c) => c.login(email, password)),
      register: (email, password) => authenticate((c) => c.register(email, password)),
      signOut: () => {
        // Stop this device's alerts for the account. The request captures the bearer token
        // synchronously, before clearSession wipes it; failure is fine (the token just goes stale).
        const pushToken = pushStatusStore.token();
        if (pushToken !== null && client !== null && mode === 'live') {
          client.unregisterPushToken(pushToken).catch(() => undefined);
        }
        pushStatusStore.set({ state: 'idle' });
        clearSession(null);
      },
      expire,
    }),
    [mode, user, restoring, apiUrl, client, getToken, notice, authenticate, clearSession, expire],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const ctx = use(SessionContext);
  if (ctx === null) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

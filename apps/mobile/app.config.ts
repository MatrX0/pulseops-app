import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Extends app.json with the two push settings that differ per developer and
 * must never be committed:
 *
 *  - EAS_PROJECT_ID: the Expo project UUID (from `eas init`). Needed for
 *    `getExpoPushTokenAsync`; without it the app runs fine and Console →
 *    Settings explains that push is unavailable.
 *  - GOOGLE_SERVICES_JSON: path to the Firebase Android config (project
 *    `pulseops-43a17`, package `dev.pulseops.app`). Android push delivery goes
 *    through FCM v1; the file is gitignored and only wired in when the variable is set
 *    (locally: GOOGLE_SERVICES_JSON=./google-services.json; on EAS: a file env var).
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EAS_PROJECT_ID?.trim();
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim() || undefined;

  return {
    ...config,
    name: config.name ?? 'PulseOps',
    slug: config.slug ?? 'pulseops',
    android: {
      ...config.android,
      ...(googleServicesFile === undefined ? {} : { googleServicesFile }),
    },
    extra: {
      ...config.extra,
      ...(projectId === undefined || projectId === '' ? {} : { eas: { projectId } }),
    },
  };
};

import { fileURLToPath } from 'node:url';

/**
 * `src/db/migrations` in development; `dist/migrations` after `pnpm build`
 * (tsup copies the folder next to the bundle).
 */
export const MIGRATIONS_FOLDER =
  process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('./migrations', import.meta.url));

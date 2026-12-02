import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // PGlite boots a WASM Postgres per suite; give it room on slow machines.
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});

import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts', 'src/db/migrate.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared package ships TypeScript source, so bundle it in.
  noExternal: ['@pulseops/shared'],
  // Bundled code resolves migrations relative to itself: dist/migrations.
  onSuccess: async () => {
    const { cpSync } = await import('node:fs');
    cpSync('src/db/migrations', 'dist/migrations', { recursive: true });
  },
});

import { defineConfig } from 'drizzle-kit';

// `db:generate` only diffs the TypeScript schema, so DATABASE_URL is optional here.
try {
  process.loadEnvFile('.env');
} catch {
  // no .env — fine for generate
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://pulseops:pulseops@localhost:5433/pulseops',
  },
  strict: true,
  verbose: true,
});

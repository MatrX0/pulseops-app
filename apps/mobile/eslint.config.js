// ESLint 10 flat config for the Expo app: Expo's preset (React, hooks, import
// resolution) plus the same TypeScript strictness as the server packages.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // eslint-plugin-react's version auto-detect calls an API removed in ESLint 10; pin it.
    settings: { react: { version: '19.3' } },
  },
  {
    ignores: ['dist/**', '.expo/**', 'node_modules/**', 'ios/**', 'android/**'],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      // CLAUDE.md guardrail 6: zero `any`.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'react-hooks/exhaustive-deps': 'error',
      // TypeScript already verifies namespace members; the import plugin cannot follow
      // `export *` into .d.ts enums (e.g. Notifications.AndroidImportance).
      'import/namespace': 'off',
    },
  },
]);

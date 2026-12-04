import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // Security tests boot the full app and hash real passwords (PBKDF2, 100k
    // iterations), which is slow when test files run in parallel.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ['./test/setup-database.ts'],
  },
});

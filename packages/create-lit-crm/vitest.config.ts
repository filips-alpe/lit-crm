import { defineConfig } from 'vitest/config';

// Own config so the app's vitest projects never pick these tests up (and vice versa).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    include: ['tests/js/**/*.test.js'],
    coverage: {
      provider: 'v8',
      exclude: ['resources/js/reader/*.min.js'],
      include: ['resources/js/**/*.js'],
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/js',
      // Coverage ratchet: raise the minimum as coverage grows, never lower it.
      thresholds: { lines: 90 },
    },
  },
});

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});

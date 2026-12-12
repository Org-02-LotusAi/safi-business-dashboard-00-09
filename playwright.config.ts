// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { defineConfig } from '@playwright/test';

// BASE_URL points the tests at a running Service that serves packages/web/dist; without it the Vite dev server is started (it proxies /v1 and /pages to the Service on 8180).
const baseURL = process.env.BASE_URL ?? 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: `"${process.execPath}" node_modules/vite/bin/vite.js packages/web --host 127.0.0.1 --strictPort`,
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Playwright settings for the proof on Lotus AI Works (tests/proof.spec.ts): one browser session, video on, no retries.
// Started by tests/proof-runner.ts (npm run proof), which sets BASE_URL and PROOF_DIR.
import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const proofDir = process.env.PROOF_DIR ?? resolve('evidence', 'proof-manual');

export default defineConfig({
  testDir: 'tests',
  testMatch: 'proof.spec.ts',
  timeout: 150 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: resolve(proofDir, 'playwright'),
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:8180',
    viewport: { width: 1440, height: 900 },
    video: { mode: 'on', size: { width: 1440, height: 900 } },
  },
});

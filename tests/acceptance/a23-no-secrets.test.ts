// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A23: no password is in the repository, the built pages, the logs or the Gateway. Every secret value of the root .env (variables
// named like PASSWORD, KEY, SECRET or TOKEN, values of 8 or more characters) is searched for as an exact substring in:
//   git-tracked files and the whole of git history, var/pages/*/ (built sites, data, sources), logs/ and the Service and Gateway
//   log files in var/, the Gateway stand-in store (var/gateway/), evidence/ (saved test output), and packages/web/dist.
// The Supabase anon key and URL are public by design: the web app needs them, so they are in the bundle on purpose. They are
// excluded from the packages/web/dist scan only (SUPABASE_ANON_KEY, SUPABASE_URL, and VITE_SUPABASE_ANON_KEY / VITE_SUPABASE_URL
// if present); the service-role key and every other value must still be absent there.
// Values are never printed: failures report counts and file paths only.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../helpers/env.ts';
import { envSecrets, historyHits, scanFiles, skippedSecretNames, trackedFiles, walk, type Secret } from '../helpers/scan.ts';

const PUBLIC_BY_DESIGN = new Set(['SUPABASE_ANON_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_URL']);
const secrets = envSecrets();
const report = (hits: { file: string; secrets: number }[]): string => `${hits.length} file(s) hold a secret value: ${JSON.stringify(hits)}`;
const underVar = (...parts: string[]): string[] => walk(resolve(repoRoot, 'var', ...parts));

// Scanning hundreds of megabytes on Windows with real-time protection can be slow: generous timeouts.
describe('A23: no secrets', { timeout: 10 * 60_000 }, () => {
  it('the scan has secrets to look for, and it finds one planted in a file (positive control)', () => {
    expect(secrets.length).toBeGreaterThanOrEqual(8);
    // A secret-looking variable with a value under 8 characters is not searched for; none may be silently skipped.
    expect(skippedSecretNames(), 'secret-looking .env variables too short to search for (names only)').toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'a23-'));
    try {
      const fake: Secret = { name: 'FAKE_PASSWORD', value: 'not-a-real-secret-0123456789' };
      writeFileSync(join(dir, 'planted.txt'), `before ${fake.value} after`);
      writeFileSync(join(dir, 'clean.txt'), 'nothing here');
      expect(scanFiles(walk(dir), [fake])).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('git-tracked files hold no secret value', () => {
    const files = trackedFiles();
    expect(files.length).toBeGreaterThan(50);
    const hits = scanFiles(files, secrets);
    expect(hits, report(hits)).toEqual([]);
  });

  it('git history holds no secret value', async () => {
    expect(await historyHits(secrets), 'commits that add or remove a secret value').toBe(0);
  });

  it('built pages, their data and sources (var/pages/*/) hold no secret value', () => {
    const files = underVar('pages');
    expect(files.length, 'at least one built page to scan').toBeGreaterThan(20);
    const hits = scanFiles(files, secrets);
    expect(hits, report(hits)).toEqual([]);
  });

  it('logs (logs/ and the Service and Gateway logs in var/) hold no secret value', () => {
    const logs = [...walk(resolve(repoRoot, 'logs')), ...underVar().filter((f) => /\.(out|log|err)$/.test(f))];
    const hits = scanFiles(logs, secrets);
    expect(hits, report(hits)).toEqual([]);
  });

  it('the Gateway stand-in store (var/gateway/) holds no secret value', () => {
    const files = underVar('gateway');
    expect(files.length).toBeGreaterThan(0);
    const hits = scanFiles(files, secrets);
    expect(hits, report(hits)).toEqual([]);
  });

  it('saved test output (evidence/) holds no secret value', () => {
    const hits = scanFiles(walk(resolve(repoRoot, 'evidence')), secrets);
    expect(hits, report(hits)).toEqual([]);
  });

  it('the built web app (packages/web/dist) holds no secret value except the public Supabase anon key and URL', () => {
    const files = walk(resolve(repoRoot, 'packages', 'web', 'dist'));
    expect(files.length, 'run npm run -w packages/web build first').toBeGreaterThan(0);
    const hits = scanFiles(files, secrets.filter((s) => !PUBLIC_BY_DESIGN.has(s.name)));
    expect(hits, report(hits)).toEqual([]);
  });
});

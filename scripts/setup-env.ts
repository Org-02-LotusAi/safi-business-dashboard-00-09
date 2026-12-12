// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Fills the empty or missing local-only variables in the gitignored root .env. Idempotent: a variable that already
// has a value is never touched. Generated secrets are written straight to the file and never printed.
// Supabase values come from `supabase status -o env`, so run this after `supabase start`.
// Run: node scripts/setup-env.ts   (Node 22)
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(root, '.env');

const hex = (bytes: number): string => randomBytes(bytes).toString('hex');

// Non-secret defaults (the fixed local ports from docs/plan.md constraint 7).
const defaults: Record<string, string> = {
  CLICKHOUSE_URL: 'http://localhost:8124',
  CLICKHOUSE_ADMIN_USER: 'safi_admin',
  LITELLM_BASE_URL: 'http://localhost:4001',
  GATEWAY_BASE_URL: 'http://localhost:8190',
  SERVICE_PORT: '8180',
  SERVICE_PUBLIC_URL: 'http://localhost:8180',
  TESTER_EMAIL: 'tester@lotus.test',
  SECOND_EMAIL: 'second@lotus.test',
};

// Local-only secrets, generated on demand.
const generators: Record<string, () => string> = {
  CLICKHOUSE_ADMIN_PASSWORD: () => hex(16),
  CLICKHOUSE_PASSWORD_DASH_LOTUS_AI_WORKS: () => hex(16),
  CLICKHOUSE_PASSWORD_DASH_HARBOUR_KETTLES: () => hex(16),
  CLICKHOUSE_PASSWORD_SAFI_DASHBOARD_WRITER: () => hex(16),
  CLICKHOUSE_PASSWORD_SAMPLE_WRITER: () => hex(16),
  LITELLM_MASTER_KEY: () => `sk-${hex(24)}`,
  PAGE_TICKET_SECRET: () => hex(32),
  TESTER_PASSWORD: () => hex(12),
  SECOND_PASSWORD: () => hex(12),
};

const text = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
const eol = text.includes('\r\n') ? '\r\n' : '\n';
const lines = text === '' ? [] : text.split(/\r?\n/);
if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

const indexOfKey = new Map<string, number>();
const present = new Map<string, string>();
lines.forEach((line, i) => {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
  if (m) {
    indexOfKey.set(m[1]!, i);
    present.set(m[1]!, m[2]!.trim());
  }
});

const added: string[] = [];
function setIfMissing(key: string, value: () => string): void {
  if ((present.get(key) ?? '') !== '') return;
  const line = `${key}=${value()}`;
  const at = indexOfKey.get(key);
  if (at !== undefined) lines[at] = line;
  else {
    indexOfKey.set(key, lines.length);
    lines.push(line);
  }
  present.set(key, 'set');
  added.push(key);
}

for (const [key, value] of Object.entries(defaults)) setIfMissing(key, () => value);
for (const [key, gen] of Object.entries(generators)) setIfMissing(key, gen);

// Supabase: only ask the CLI when something is missing.
const supabaseKeys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
if (supabaseKeys.some((k) => (present.get(k) ?? '') === '')) {
  const cli = resolve(root, 'node_modules', 'supabase', 'dist', 'supabase.js');
  let out: string;
  try {
    out = execFileSync(process.execPath, [cli, 'status', '-o', 'env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('`supabase status -o env` failed: run `supabase start` first (scripts/up.sh).');
  }
  const status = new Map<string, string>();
  for (const line of out.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (m) status.set(m[1]!, m[2]!);
  }
  const wanted: Record<(typeof supabaseKeys)[number], string> = {
    SUPABASE_URL: 'API_URL',
    SUPABASE_ANON_KEY: 'ANON_KEY',
    SUPABASE_SERVICE_ROLE_KEY: 'SERVICE_ROLE_KEY',
  };
  for (const key of supabaseKeys) {
    const v = status.get(wanted[key]);
    if (v === undefined || v === '') throw new Error(`supabase status did not report ${wanted[key]} (needed for ${key})`);
    setIfMissing(key, () => v);
  }
}

if (added.length > 0) writeFileSync(envPath, lines.join(eol) + eol, 'utf8');
console.log(added.length === 0 ? '.env already complete' : `.env: added ${added.length} variable(s): ${added.join(', ')}`);

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Creates the ClickHouse databases, `events` tables, users and grants (docs/plan.md decisions D1 and D2).
// Idempotent: safe to run any number of times. Passwords come from the root .env and are sent to ClickHouse only as
// SHA-256 hashes; nothing secret is printed.
// Run: node --env-file=.env infra/clickhouse/bootstrap.ts   (Node 22)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@clickhouse/client';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

interface BusinessesConfig {
  businesses: Record<string, { database: string; read_user: string; read_password_env: string }>;
  service_events: { database: string; write_user: string; write_password_env: string };
  sample_writer: { user: string; password_env: string };
}
const config = JSON.parse(readFileSync(resolve(root, 'config', 'businesses.json'), 'utf8')) as BusinessesConfig;
const eventsDdl = readFileSync(resolve(root, 'spec', 'events.clickhouse.sql'), 'utf8');

function need(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`bootstrap: ${name} is not set (run scripts/setup-env.ts)`);
  return v;
}

// Names are interpolated into DDL (identifiers cannot be query parameters), so they must be plain identifiers.
function ident(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`bootstrap: refusing unsafe identifier in config/businesses.json`);
  return name;
}

const adminUser = need('CLICKHOUSE_ADMIN_USER');
const adminPassword = need('CLICKHOUSE_ADMIN_PASSWORD');
const url = need('CLICKHOUSE_URL');

const admin = createClient({ url, username: adminUser, password: adminPassword });

async function run(sql: string): Promise<void> {
  await admin.command({ query: sql });
}

// Wait for the server (the container may have just started).
async function waitReady(): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await admin.ping();
      if (r.success) return;
      last = r.error;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`bootstrap: ClickHouse at ${url} did not become ready: ${String(last)}`);
}

// Create the user if absent, then (re)set its password hash so a changed .env value takes effect.
async function ensureUser(user: string, passwordEnv: string): Promise<void> {
  const hash = createHash('sha256').update(need(passwordEnv)).digest('hex');
  const u = ident(user);
  await run(`CREATE USER IF NOT EXISTS ${u} IDENTIFIED WITH sha256_hash BY '${hash}'`);
  await run(`ALTER USER ${u} IDENTIFIED WITH sha256_hash BY '${hash}'`);
}

async function ensureEventsTable(database: string): Promise<void> {
  const c = createClient({ url, username: adminUser, password: adminPassword, database });
  try {
    await c.command({ query: eventsDdl });
  } finally {
    await c.close();
  }
}

await waitReady();

// D1 + D2: one database per business, a SELECT-only read-only user per business.
for (const [id, b] of Object.entries(config.businesses)) {
  const db = ident(b.database);
  await run(`CREATE DATABASE IF NOT EXISTS ${db}`);
  await ensureEventsTable(db);
  await ensureUser(b.read_user, b.read_password_env);
  const u = ident(b.read_user);
  await run(`REVOKE ALL ON *.* FROM ${u}`);
  await run(`GRANT SELECT ON ${db}.events TO ${u}`);
  await run(`CREATE SETTINGS PROFILE IF NOT EXISTS profile_${u} SETTINGS readonly = 1 TO ${u}`);
  console.log(`business ${id}: database ${db}, read user ${u} ready`);
}

// The service's own events: insert + select on safi_dashboard.events only.
{
  const s = config.service_events;
  const db = ident(s.database);
  const u = ident(s.write_user);
  await run(`CREATE DATABASE IF NOT EXISTS ${db}`);
  await ensureEventsTable(db);
  await ensureUser(s.write_user, s.write_password_env);
  await run(`REVOKE ALL ON *.* FROM ${u}`);
  await run(`GRANT INSERT, SELECT ON ${db}.events TO ${u}`);
  console.log(`service events: database ${db}, writer ${u} ready`);
}

// Sample writer: INSERT and TRUNCATE on the business databases (test mode only; TRUNCATE lets the sample script re-run).
{
  const w = config.sample_writer;
  const u = ident(w.user);
  await ensureUser(w.user, w.password_env);
  await run(`REVOKE ALL ON *.* FROM ${u}`);
  for (const b of Object.values(config.businesses)) await run(`GRANT INSERT, TRUNCATE ON ${ident(b.database)}.events TO ${u}`);
  console.log(`sample writer ${u} ready`);
}

await admin.close();
console.log('bootstrap complete');

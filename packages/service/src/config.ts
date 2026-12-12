// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Service configuration: config/businesses.json plus the environment (the service's secret store, loaded from .env).
// Fails loudly, naming the missing setting (never its value). Passwords are only read through secret().
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export interface BusinessConfig {
  id: string;
  database: string;
  readUser: string;
  readPasswordEnv: string;
  descriptionFile: string;
}

export interface ServiceConfig {
  clickhouseUrl: string;
  businesses: Record<string, BusinessConfig>;
  serviceEvents: { database: string; writeUser: string; writePasswordEnv: string };
  sampleWriter: { user: string; passwordEnv: string };
}

const IDENT = /^[a-z][a-z0-9_]*$/;
const BUSINESS_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export class UnknownBusinessError extends Error {
  readonly business: string;
  constructor(business: string) {
    super(`config: business "${business}" is not configured`);
    this.name = 'UnknownBusinessError';
    this.business = business;
  }
}

/** The value of an environment variable. Throws, naming only the variable, when it is unset or empty. */
export function secret(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`config: ${name} is not set (see .env, scripts/setup-env.ts)`);
  return v;
}

/** True only when SAFI_TEST_MODE=1: the mode in which sample events may be loaded (and rewritten). */
export function isTestMode(): boolean {
  return process.env.SAFI_TEST_MODE === '1';
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v === '') throw new Error(`config: ${where} is missing or not a string`);
  return v;
}
function ident(v: unknown, where: string): string {
  const s = str(v, where);
  if (!IDENT.test(s)) throw new Error(`config: ${where} is not a plain lower-case identifier`);
  return s;
}

/** Parse and check a businesses.json document. Exported for tests. */
export function parseConfig(raw: unknown, clickhouseUrl: string): ServiceConfig {
  if (raw === null || typeof raw !== 'object') throw new Error('config: businesses file is not an object');
  const r = raw as Record<string, unknown>;
  const bs = r.businesses as Record<string, Record<string, unknown>> | undefined;
  if (bs === undefined || typeof bs !== 'object' || Object.keys(bs).length === 0) throw new Error('config: "businesses" is missing or empty');
  const businesses: Record<string, BusinessConfig> = {};
  for (const [id, b] of Object.entries(bs)) {
    if (!BUSINESS_ID.test(id)) throw new Error(`config: business id "${id}" is not a valid ID`);
    businesses[id] = {
      id,
      database: ident(b.database, `businesses.${id}.database`),
      readUser: ident(b.read_user, `businesses.${id}.read_user`),
      readPasswordEnv: str(b.read_password_env, `businesses.${id}.read_password_env`),
      descriptionFile: str(b.description_file, `businesses.${id}.description_file`),
    };
  }
  const se = r.service_events as Record<string, unknown> | undefined;
  const sw = r.sample_writer as Record<string, unknown> | undefined;
  if (se === undefined) throw new Error('config: "service_events" is missing');
  if (sw === undefined) throw new Error('config: "sample_writer" is missing');
  return {
    clickhouseUrl,
    businesses,
    serviceEvents: {
      database: ident(se.database, 'service_events.database'),
      writeUser: ident(se.write_user, 'service_events.write_user'),
      writePasswordEnv: str(se.write_password_env, 'service_events.write_password_env'),
    },
    sampleWriter: { user: ident(sw.user, 'sample_writer.user'), passwordEnv: str(sw.password_env, 'sample_writer.password_env') },
  };
}

let cached: ServiceConfig | undefined;

/**
 * The configuration. Reads config/businesses.json (or the file named by SAFI_BUSINESSES_FILE, used by tests that need a
 * business that is not in production config) and requires CLICKHOUSE_URL and every read/writer password to be set.
 */
export function getConfig(): ServiceConfig {
  if (cached) return cached;
  const file = process.env.SAFI_BUSINESSES_FILE ?? resolve(repoRoot, 'config', 'businesses.json');
  const cfg = parseConfig(JSON.parse(readFileSync(file, 'utf8')), secret('CLICKHOUSE_URL'));
  for (const b of Object.values(cfg.businesses)) secret(b.readPasswordEnv);
  secret(cfg.serviceEvents.writePasswordEnv);
  cached = cfg;
  return cfg;
}

/** Forget the cached configuration (tests that switch SAFI_BUSINESSES_FILE). */
export function resetConfig(): void {
  cached = undefined;
}

export function businessConfig(id: string): BusinessConfig {
  const b = getConfig().businesses[id];
  if (!b) throw new UnknownBusinessError(id);
  return b;
}

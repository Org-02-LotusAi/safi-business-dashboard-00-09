// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Reads the gitignored root .env for live tests. Values are returned to the caller and never printed.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

let cache: Map<string, string> | undefined;

function load(): Map<string, string> {
  if (cache) return cache;
  const map = new Map<string, string>();
  for (const line of readFileSync(resolve(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (m) map.set(m[1]!, m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2'));
  }
  cache = map;
  return map;
}

/** The value of a variable from .env (or the process environment). Throws, naming only the variable, when unset. */
export function env(name: string): string {
  const v = process.env[name] ?? load().get(name);
  if (v === undefined || v === '') throw new Error(`${name} is not set in .env`);
  return v;
}

/** Copy every .env variable that is not already in the process environment into process.env (for code that reads process.env). */
export function loadDotEnvIntoProcess(): void {
  for (const [k, v] of load()) if (process.env[k] === undefined) process.env[k] = v;
}

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Looks for secret values (exact substrings) in files. It reports counts and paths only, never a value.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { repoRoot } from './env.ts';

export interface Secret {
  name: string;
  value: string;
}

/** The secret values of the root .env: variables whose name holds PASSWORD, KEY, SECRET or TOKEN, with a value of 8 or more characters. */
export function envSecrets(): Secret[] {
  const out: Secret[] = [];
  for (const line of readFileSync(resolve(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m || !/PASSWORD|KEY|SECRET|TOKEN/i.test(m[1]!)) continue;
    const value = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value.length >= 8) out.push({ name: m[1]!, value });
  }
  return out;
}

/** Every file under a folder (not following links). Missing folders give an empty list. */
export function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Tracked files of the repo, as absolute paths. */
export function trackedFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
  return out.split('\0').filter(Boolean).map((f) => resolve(repoRoot, f)).filter((f) => existsSync(f) && statSync(f).isFile());
}

/** Files (repo-relative paths) in which any of the secrets occurs, with how many distinct secrets were found there. */
export function scanFiles(files: string[], secrets: Secret[]): { file: string; secrets: number }[] {
  const needles = secrets.map((s) => Buffer.from(s.value, 'utf8'));
  const hits: { file: string; secrets: number }[] = [];
  for (const f of files) {
    let data: Buffer;
    try {
      data = readFileSync(f);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; // a temporary file (a lock, a staging file) that went away since the listing
      throw e;
    }
    const n = needles.filter((needle) => data.includes(needle)).length;
    if (n > 0) hits.push({ file: relative(repoRoot, f).split(sep).join('/'), secrets: n });
  }
  return hits;
}

/** Commits in all of history whose changes add or remove one of the secrets (git log -S). Counts per secret, no values. */
export function historyHits(secrets: Secret[]): number {
  let total = 0;
  for (const s of secrets) {
    const out = execFileSync('git', ['log', '--all', '--format=%H', '-S', s.value], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
    total += out.split('\n').filter(Boolean).length;
  }
  return total;
}

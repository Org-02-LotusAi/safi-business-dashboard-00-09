// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Looks for secret values (exact substrings) in files. It reports counts and paths only, never a value.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { repoRoot } from './env.ts';

export interface Secret {
  name: string;
  value: string;
}

const MIN_SECRET_LENGTH = 8; // shorter values would give false hits as plain substrings

/** The secret values of the root .env: variables whose name holds PASSWORD, KEY, SECRET or TOKEN, with a value of 8 or more characters. */
export function envSecrets(): Secret[] {
  return readEnvSecrets().secrets;
}

/** Names (never values) of secret-looking .env variables that are skipped because the value is too short to search for safely. */
export function skippedSecretNames(): string[] {
  return readEnvSecrets().skipped;
}

function readEnvSecrets(): { secrets: Secret[]; skipped: string[] } {
  const out: Secret[] = [];
  const skipped: string[] = [];
  for (const line of readFileSync(resolve(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m || !/PASSWORD|KEY|SECRET|TOKEN/i.test(m[1]!)) continue;
    const value = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value.length >= MIN_SECRET_LENGTH) out.push({ name: m[1]!, value });
    else if (value.length > 0) skipped.push(m[1]!);
  }
  return { secrets: out, skipped };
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

/**
 * Commits in all of history whose changes add or remove one of the secrets. Counts per (commit, secret), no values.
 * The secret values never go on a command line: git writes the full history patch (no context lines) to a pipe and the search runs
 * in this process. Any failure is reported without the command line, so no error message can contain a value.
 */
export async function historyHits(secrets: Secret[]): Promise<number> {
  const needles = secrets.map((s) => Buffer.from(s.value, 'utf8'));
  let total = 0;
  let current: Buffer[] = [];
  const finish = (): void => {
    if (current.length === 0) return;
    const data = Buffer.concat(current);
    current = [];
    total += needles.filter((n) => data.includes(n)).length;
  };
  await new Promise<void>((resolveRun, reject) => {
    const child = spawn('git', ['log', '--all', '--no-ext-diff', '--no-color', '-p', '-U0', '--format=%x00%H'], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', (chunk: Buffer) => {
      let start = 0;
      for (let nul = chunk.indexOf(0, start); nul !== -1; nul = chunk.indexOf(0, start)) {
        current.push(chunk.subarray(start, nul));
        finish();
        start = nul + 1;
      }
      current.push(chunk.subarray(start));
    });
    child.on('error', () => reject(new Error('could not run git log over the history')));
    child.on('close', (code) => (code === 0 ? resolveRun() : reject(new Error(`git log over the history failed (exit code ${code})`))));
  });
  finish();
  return total;
}

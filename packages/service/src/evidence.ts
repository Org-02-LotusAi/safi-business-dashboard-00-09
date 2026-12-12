// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Running Evidence (the CLI of the pinned @evidence-dev/evidence in packages/pages-base, never modified) and moving its output.
// Evidence is run with the Service's own Node and a short allow-list of environment variables, so no secret of the Service can
// reach a build or a data file. Its output is kept only as the last lines, for the log when a run fails.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Environment variables an Evidence run may see (everything else, every secret included, is left out). */
const ENV_ALLOW = [
  'PATH', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'HOME',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL',
];

export class EvidenceError extends Error {
  /** The last lines Evidence printed (no secrets: it never sees one). */
  readonly tail: string;
  constructor(what: string, tail: string) {
    super(`evidence: ${what}`);
    this.name = 'EvidenceError';
    this.tail = tail;
  }
}

export interface RunOptions {
  /** The Evidence project folder (the process's working directory). */
  cwd: string;
  /** `sources` or `build`, with flags. */
  args: string[];
  /** Extra EVIDENCE_* variables. */
  env?: Record<string, string>;
  timeoutMs: number;
}

export interface EvidenceRunner {
  run(o: RunOptions): Promise<void>;
  /** Stop every run still going (service shutdown, tests). */
  killAll(): void;
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // `evidence build` starts `npx vite build` through a shell; only killing the tree stops it.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGKILL');
  }
}

/** Runs the Evidence CLI installed in `pagesBase` (packages/pages-base) with the Service's own Node. */
export class CliEvidenceRunner implements EvidenceRunner {
  readonly cli: string;
  readonly #children = new Set<ChildProcess>();
  constructor(pagesBase: string) {
    this.cli = join(pagesBase, 'node_modules', '@evidence-dev', 'evidence', 'cli.js');
  }

  installed(): boolean {
    return existsSync(this.cli);
  }

  run(o: RunOptions): Promise<void> {
    if (!this.installed()) {
      return Promise.reject(new EvidenceError('packages/pages-base is not installed (run: npm run pages:install)', ''));
    }
    const env: Record<string, string> = {};
    for (const k of ENV_ALLOW) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    Object.assign(env, o.env ?? {}, { NODE_ENV: 'production', CI: 'true', NO_COLOR: '1', FORCE_COLOR: '0' });
    // `evidence build` runs `npx vite build`; put this Node (and its npx) first so the same Node 22 runs it.
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    env[pathKey] = [dirname(process.execPath), env[pathKey] ?? ''].join(process.platform === 'win32' ? ';' : ':');
    return new Promise((resolvePromise, reject) => {
      const child = spawn(process.execPath, [this.cli, ...o.args], { cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      this.#children.add(child);
      const lines: string[] = [];
      const keep = (b: Buffer): void => {
        for (const l of b.toString('utf8').split(/\r?\n/)) if (l.trim() !== '') lines.push(l.slice(0, 300));
        if (lines.length > 40) lines.splice(0, lines.length - 40);
      };
      child.stdout!.on('data', keep);
      child.stderr!.on('data', keep);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, o.timeoutMs);
      child.on('error', (e) => {
        clearTimeout(timer);
        this.#children.delete(child);
        reject(new EvidenceError(`could not start (${e.name})`, lines.join('\n')));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        this.#children.delete(child);
        if (timedOut) reject(new EvidenceError(`${o.args[0]} took longer than ${o.timeoutMs} ms`, lines.join('\n')));
        else if (code !== 0) reject(new EvidenceError(`${o.args[0]} exited with code ${code}`, lines.join('\n')));
        else resolvePromise();
      });
    });
  }

  killAll(): void {
    for (const c of this.#children) killTree(c);
  }
}

/** Write a file so that a reader sees the old content or the new, never part of it. */
export async function writeFileAtomic(file: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, content);
  await renameRetry(tmp, file);
}

/** rename, retried a few times: on Windows a file being read by a request can refuse a rename for a moment. */
export async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (i >= 9 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
}

interface Manifest {
  renderedFiles: Record<string, string[]>;
}

/**
 * Copy the data Evidence wrote into `staging` to the folder the page reads (`data`), each file atomically and the manifest last,
 * then remove files the new manifest no longer names. Expects exactly figures.figure_1..figure_<figures>.
 * The manifest's entries (static/data/<source>/<table>/<table>.parquet) are kept as Evidence wrote them: the page resolves
 * them against its own data address, so they need no content hash, and the page is served with Cache-Control: no-store.
 */
export async function syncData(staging: string, data: string, figures: number): Promise<void> {
  const manifestText = await readFile(join(staging, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestText) as Manifest;
  const files = manifest.renderedFiles?.figures;
  const sources = Object.keys(manifest.renderedFiles ?? {});
  const want = Array.from({ length: figures }, (_, i) => `static/data/figures/figure_${i + 1}/figure_${i + 1}.parquet`);
  if (sources.length !== 1 || !Array.isArray(files) || [...files].sort().join() !== [...want].sort().join()) {
    throw new EvidenceError('the data Evidence wrote is not the figures this dashboard has', '');
  }
  const keep = new Set<string>(['manifest.json']);
  for (let n = 1; n <= figures; n++) {
    for (const name of [`figure_${n}.parquet`, `figure_${n}.schema.json`]) {
      const rel = join('figures', `figure_${n}`, name);
      const target = join(data, rel);
      await mkdir(dirname(target), { recursive: true });
      const tmp = `${target}.${randomUUID()}.tmp`;
      await copyFile(join(staging, rel), tmp);
      await renameRetry(tmp, target);
      keep.add(rel);
    }
  }
  await writeFileAtomic(join(data, 'manifest.json'), manifestText);
  await prune(data, data, keep);
}

async function prune(root: string, dir: string, keep: Set<string>): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      await prune(root, p, keep);
      if ((await readdir(p)).length === 0) await rm(p, { recursive: true, force: true });
    } else if (!keep.has(relative(root, p)) && !e.name.endsWith('.tmp')) {
      await rm(p, { force: true });
    }
  }
}

/** Copy a built site (Evidence's build/ folder) to `to`, leaving out its top-level data/ folder (data is served separately). */
export async function copySite(from: string, to: string): Promise<void> {
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      const rel = relative(from, p);
      if (rel === 'data' || rel.startsWith(`data${sep}`)) continue;
      if (e.isDirectory()) {
        await mkdir(join(to, rel), { recursive: true });
        await walk(p);
      } else {
        await copyFile(p, join(to, rel));
      }
    }
  };
  await mkdir(to, { recursive: true });
  await walk(from);
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** `child` resolved inside `root`, or null if it would leave it. */
export function inside(root: string, child: string): string | null {
  const r = resolve(root);
  const p = resolve(r, child);
  return p === r || p.startsWith(r + sep) ? p : null;
}

/**
 * Run `fn` holding a lock file (created exclusively, holding this process's pid). Another Service process on the same machine
 * waits for it; a lock left by a process that is gone is taken over. Keeps two Services from building in pages-base at once.
 */
export async function withFileLock<T>(lockFile: string, fn: () => Promise<T>, pollMs = 2000): Promise<T> {
  await mkdir(dirname(lockFile), { recursive: true });
  for (;;) {
    try {
      await writeFile(lockFile, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== 'EEXIST') throw e;
      const pid = Number(await readFile(lockFile, 'utf8').catch(() => ''));
      let alive = false;
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          alive = true;
        } catch (k) {
          alive = (k as { code?: string }).code === 'EPERM';
        }
      }
      if (!alive) await rm(lockFile, { force: true });
      else await new Promise((r) => setTimeout(r, pollMs));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lockFile, { force: true });
  }
}

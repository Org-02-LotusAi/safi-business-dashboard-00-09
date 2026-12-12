// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Running Evidence (the CLI of the pinned @evidence-dev/evidence in packages/pages-base, never modified) and moving its output.
// Evidence is run with the Service's own Node and a short allow-list of environment variables, so no secret of the Service can
// reach a build or a data file. Its output is kept only as the last lines, for the log when a run fails.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { copyFile, link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

const execFileAsync = promisify(execFile);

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
 * Copy the data Evidence wrote into `staging` to the folder the page reads (`data`): each file is replaced by an atomic rename
 * (a reader sees one file's old or new content, never part of it) and the manifest is replaced last, then files the new manifest
 * no longer names are removed. The sync as a whole is NOT atomic: a reader that loads files while it runs may briefly see some
 * figures from the old cycle and some from the new one. The next page load (on the next last_refreshed_at) is consistent. Expects exactly figures.figure_1..figure_<figures>.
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

const OWN_START_MS = Date.now() - process.uptime() * 1000;
/** How far a recorded process start time may differ from the operating system's before the pid is a different process. */
const START_TOLERANCE_MS = 5000;
/** A lock file that is not ours in format is stale once it is this old. */
const UNREADABLE_LOCK_STALE_MS = 30_000;

/** When process `pid` started (ms since epoch), or null if it cannot be found out. */
export async function processStartMs(pid: number): Promise<number | null> {
  if (pid === process.pid) return OWN_START_MS;
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const [cmd, args] =
      process.platform === 'win32'
        ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`]]
        : ['ps', ['-o', 'lstart=', '-p', String(pid)]];
    const { stdout } = await execFileAsync(cmd as string, args as string[], { timeout: 10_000, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } });
    const ms = Date.parse(stdout.trim());
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  }
}

interface LockInfo {
  token: string;
  pid: number;
  start: number;
}

function parseLock(text: string): LockInfo | null {
  try {
    const o = JSON.parse(text) as Partial<LockInfo>;
    return typeof o.token === 'string' && Number.isInteger(o.pid) && (o.pid as number) > 0 && typeof o.start === 'number'
      ? { token: o.token, pid: o.pid as number, start: o.start }
      : null;
  } catch {
    return null;
  }
}

/** True when the process that wrote the lock is gone, or its pid now belongs to a process that started at another time. */
async function holderIsGone(info: LockInfo): Promise<boolean> {
  try {
    process.kill(info.pid, 0);
  } catch (k) {
    if ((k as { code?: string }).code !== 'EPERM') return true;
  }
  const started = await processStartMs(info.pid);
  return started !== null && Math.abs(started - info.start) > START_TOLERANCE_MS;
}

/**
 * Run `fn` holding a lock file. The lock is created complete (a unique token, the pid and the process start time, written to a
 * temporary file and hard-linked into place, which fails if the lock exists), so no one ever sees a half-written lock. Another
 * process on the same machine waits for it. A lock whose holder is gone (no such pid, or the pid now belongs to a process that
 * started at another time) is taken over atomically: a waiter first renames the stale lock to a name of its own, and only one
 * renamer can win; it then checks that what it moved is what it judged stale (if it moved a live lock someone made in between,
 * it puts it back) and retries the exclusive create. Keeps two Services from building in pages-base at once.
 */
export async function withFileLock<T>(
  lockFile: string,
  fn: () => Promise<T>,
  pollMs = 2000,
  hooks: { onTakeover?: () => void } = {},
): Promise<T> {
  await mkdir(dirname(lockFile), { recursive: true });
  const token = randomUUID();
  const content = JSON.stringify({ token, pid: process.pid, start: Math.round(OWN_START_MS) } satisfies LockInfo);
  const wait = (): Promise<void> => new Promise((r) => setTimeout(r, pollMs));
  for (;;) {
    const tmp = `${lockFile}.${randomUUID()}.tmp`;
    let created = false;
    try {
      await writeFile(tmp, content);
      try {
        await link(tmp, lockFile);
        created = true;
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code !== 'EEXIST') {
          // the file system cannot hard-link: create exclusively instead
          try {
            await writeFile(lockFile, content, { flag: 'wx' });
            created = true;
          } catch (e2) {
            if ((e2 as { code?: string }).code !== 'EEXIST') throw e2;
          }
        }
      }
    } finally {
      await rm(tmp, { force: true });
    }
    if (created) break;

    const text = await readFile(lockFile, 'utf8').catch(() => null);
    if (text === null) continue; // released while we looked: try again at once
    const info = parseLock(text);
    let stale: boolean;
    if (info) stale = await holderIsGone(info);
    else stale = Date.now() - (await stat(lockFile).then((s) => s.mtimeMs, () => Date.now())) > UNREADABLE_LOCK_STALE_MS;
    if (!stale) {
      await wait();
      continue;
    }
    const mine = `${lockFile}.stale.${randomUUID()}`;
    try {
      await rename(lockFile, mine);
    } catch (e) {
      if ((e as { code?: string }).code !== 'ENOENT') await wait(); // ENOENT: another waiter won the takeover
      continue;
    }
    const moved = await readFile(mine, 'utf8').catch(() => null);
    if (moved === text) {
      hooks.onTakeover?.();
    } else {
      // between our read and our rename the stale lock was taken over and a live one made: put the live one back if we can
      await link(mine, lockFile).catch(() => undefined);
    }
    await rm(mine, { force: true });
  }
  try {
    return await fn();
  } finally {
    const now = await readFile(lockFile, 'utf8').catch(() => null);
    if (now === content) await rm(lockFile, { force: true }); // never remove a lock that someone else holds
  }
}

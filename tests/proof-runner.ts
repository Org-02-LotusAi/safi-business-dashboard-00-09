// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Runs the proof on Lotus AI Works (SOW 00-09 steps 1 to 9, tests/proof.spec.ts) from a clean state and saves it under
// evidence/proof-<ISO timestamp>/: the video, the step log (proof-steps.md and .json), the printed table, the refusal, screenshots.
// Run from the repo root with Node 22:  npm run proof          (about 30 to 45 minutes: three page builds of about 5 minutes each)
//
// What it does, in order (each step's output goes to its own file in the proof folder):
//   1  checks the stack is up (ClickHouse, Supabase, LiteLLM) and that nothing already listens on the Service and Gateway ports
//   2  resets THIS project's state so the recording is clean: Supabase database reset (supabase CLI), test users seeded again,
//      the Gateway stand-in's store (var/gateway/store.json) and every built page (var/pages/*) removed
//   3  builds the web app, starts the Gateway stand-in (port 8190) and the Service (port 8180, SAFI_TEST_MODE=1, SAFI_EAGER_BUILD=0)
//   4  runs Playwright on tests/proof.spec.ts (one browser session, video on)
//   5  stops the Service and the Gateway by the PIDs it started (with their child processes), copies the video, scans the proof
//      folder for secret values
// ClickHouse is not reset here: step 1 of the proof (the sample script) truncates and rewrites both business databases.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { env, loadDotEnvIntoProcess, repoRoot } from './helpers/env.ts';
import { envSecrets, scanFiles, walk } from './helpers/scan.ts';

loadDotEnvIntoProcess();
const node = process.execPath;
const npmCli = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = resolve(repoRoot, 'evidence', `proof-${stamp}`);
mkdirSync(outDir, { recursive: true });
const BASE = (process.env.SERVICE_PUBLIC_URL || 'http://127.0.0.1:8180').replace(/\/+$/, '');
const t0 = Date.now();
const say = (m: string): void => console.log(`[proof-runner +${Math.round((Date.now() - t0) / 1000)}s] ${m}`);

/** Run `node args` in the repo root, tee its output to the console and to the proof folder. Returns the exit code. */
function run(name: string, file: string, args: string[], extraEnv: Record<string, string> = {}): Promise<number> {
  return new Promise((done) => {
    say(`start: ${name}`);
    const log = createWriteStream(join(outDir, file));
    log.write(`# ${name}\n# started ${new Date().toISOString()}\n\n`);
    const child = spawn(node, args, { cwd: repoRoot, env: { ...process.env, ...extraEnv, FORCE_COLOR: '0', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const tee = (chunk: Buffer): void => {
      log.write(chunk);
      process.stdout.write(chunk);
    };
    child.stdout!.on('data', tee);
    child.stderr!.on('data', tee);
    child.on('close', (code) => {
      log.end(`\n# exit code ${code}\n`);
      say(`${code === 0 ? 'ok' : 'FAILED'}: ${name}`);
      done(code ?? 1);
    });
  });
}

/** Stop a process we started, with the processes it started (the Service starts Evidence builds). */
function stopTree(name: string, child: ChildProcess | undefined): void {
  if (!child?.pid || child.exitCode !== null) return;
  say(`stopping ${name} (pid ${child.pid})`);
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
  } catch {
    child.kill();
  }
}

/** Start a long-lived process of ours (logging to the proof folder) and wait until `url` answers. */
async function start(name: string, file: string, args: string[], url: string, extraEnv: Record<string, string> = {}): Promise<ChildProcess> {
  const log = createWriteStream(join(outDir, file));
  const child = spawn(node, args, { cwd: repoRoot, env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.pipe(log, { end: false });
  child.stderr!.pipe(log, { end: false });
  say(`started ${name} (pid ${child.pid})`);
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) throw new Error(`${name} exited early with code ${child.exitCode}; see ${file}`);
    try {
      if ((await fetch(url)).status < 500) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  stopTree(name, child);
  await exited;
  throw new Error(`${name} did not answer on ${url}`);
}

async function answers(url: string, init?: RequestInit): Promise<boolean> {
  try {
    return (await fetch(url, { ...init, signal: AbortSignal.timeout(5000) })).status < 500;
  } catch {
    return false;
  }
}

async function checkStack(): Promise<void> {
  const state: Record<string, boolean> = {
    clickhouse: await answers(`${env('CLICKHOUSE_URL')}/ping`),
    supabase: await answers(`${env('SUPABASE_URL')}/auth/v1/health`, { headers: { apikey: env('SUPABASE_ANON_KEY') } }),
    litellm: await answers(`${env('LITELLM_BASE_URL').replace(/\/v1\/?$/, '')}/health/liveliness`),
  };
  const down = Object.entries(state).filter(([, v]) => !v).map(([k]) => k);
  writeFileSync(join(outDir, '00-stack.txt'), `${Object.entries(state).map(([k, v]) => `${k}: ${v ? 'up' : 'DOWN'}`).join('\n')}\nnode ${process.version}\n`);
  if (down.length) throw new Error(`the stack is not up (${down.join(', ')}): run npm run up and try again`);
  // The proof starts its own Service and Gateway: refuse to run when something else already listens on their ports.
  for (const [name, url] of [['Service', BASE], ['Gateway', env('GATEWAY_BASE_URL')]] as const) {
    if (await answers(`${url}/`)) throw new Error(`something already answers on ${url} (${name} port): stop it first, the proof must start its own`);
  }
}

/** Remove everything the Service and the Gateway stand-in saved, so the recording starts from nothing. Only this project's files. */
function resetFiles(): string {
  const notes: string[] = [];
  const gatewayDir = resolve(repoRoot, 'var', 'gateway');
  if (existsSync(gatewayDir)) {
    for (const f of readdirSync(gatewayDir)) rmSync(join(gatewayDir, f), { force: true });
    notes.push('removed the Gateway stand-in store (var/gateway)');
  }
  const pagesDir = resolve(repoRoot, 'var', 'pages');
  if (existsSync(pagesDir)) {
    const n = readdirSync(pagesDir).length;
    for (const f of readdirSync(pagesDir)) rmSync(join(pagesDir, f), { recursive: true, force: true });
    notes.push(`removed ${n} old dashboard page folders (var/pages)`);
  }
  return notes.join('; ');
}

async function main(): Promise<number> {
  await checkStack();
  writeFileSync(join(outDir, '00-env.txt'), `node ${process.version}\nplatform ${process.platform}\nstarted ${new Date(t0).toISOString()}\n`);

  // ---- reset: the Supabase database (migrations again, no dashboards), the test users, the Gateway store, the old pages
  const supabaseCli = resolve(repoRoot, 'node_modules', 'supabase', 'dist', 'supabase.js');
  if ((await run('supabase db reset', '01-db-reset.txt', [supabaseCli, 'db', 'reset'])) !== 0) throw new Error('supabase db reset failed; see 01-db-reset.txt');
  if ((await run('seed the test users', '02-seed-users.txt', ['--env-file=.env', 'scripts/seed-users.ts'])) !== 0) throw new Error('seeding the test users failed; see 02-seed-users.txt');
  const cleaned = resetFiles();
  say(cleaned);
  writeFileSync(join(outDir, '03-reset-files.txt'), `${cleaned}\n`);

  if ((await run('build the web app', '04-web-build.txt', [npmCli, 'run', '-w', 'packages/web', 'build'])) !== 0) throw new Error('the web app did not build; see 04-web-build.txt');

  let gateway: ChildProcess | undefined;
  let service: ChildProcess | undefined;
  let code = 1;
  try {
    gateway = await start('Gateway stand-in', '05-gateway-standin.txt', ['--env-file=.env', 'packages/gateway-standin/src/main.ts'], `${env('GATEWAY_BASE_URL')}/`);
    service = await start('Service', '06-service.txt', ['--env-file=.env', 'packages/service/src/main.ts'], `${BASE}/`, { SAFI_TEST_MODE: '1', SAFI_EAGER_BUILD: '0' });
    code = await run('the proof (Playwright, video on)', '10-proof.txt', ['node_modules/@playwright/test/cli.js', 'test', '-c', 'playwright.proof.config.ts', '--reporter=list'], {
      BASE_URL: BASE,
      PROOF_DIR: outDir,
    });
  } finally {
    stopTree('Service', service);
    stopTree('Gateway stand-in', gateway);
  }

  // ---- the video: Playwright saves it inside its own output folder; keep one copy at the top of the proof folder
  const videos = existsSync(join(outDir, 'playwright')) ? walk(join(outDir, 'playwright')).filter((f) => f.endsWith('.webm')) : [];
  if (videos.length > 0) {
    const biggest = videos.sort((a, b) => statSync(b).size - statSync(a).size)[0]!;
    copyFileSync(biggest, join(outDir, 'proof-video.webm'));
    say(`video: evidence/proof-${stamp}/proof-video.webm (${Math.round(statSync(biggest).size / 1024)} KB)`);
  } else {
    say('no video was recorded');
    code = 1;
  }

  // ---- the summary: the step table the spec wrote, with where everything is
  const stepsFile = join(outDir, 'proof-steps.md');
  const steps = existsSync(stepsFile) ? readFileSync(stepsFile, 'utf8') : '(the proof wrote no step log)\n';
  writeFileSync(
    join(outDir, 'summary.md'),
    [
      `# Proof run ${stamp}`,
      '',
      `Started ${new Date(t0).toISOString()}, took ${Math.round((Date.now() - t0) / 60000)} min. Node ${process.version}. Result: ${code === 0 ? 'ALL STEPS PASS' : 'FAILED (see below)'}.`,
      '',
      'Files: proof-video.webm (the recording), proof-steps.md and proof-steps.json (each step: what was done, what was seen, PASS or FAIL),',
      'step1-sample-table.txt, step8-refusal.txt, screenshots (step*.png), logs (01 to 10). The Service log is 06-service.txt.',
      '',
      steps,
    ].join('\n'),
  );

  // ---- final self-check: no secret value in anything saved (counts and paths only)
  const hits = scanFiles(walk(outDir), envSecrets());
  if (hits.length > 0) {
    console.log(`SECRET FOUND in the proof folder: ${JSON.stringify(hits)}`);
    return 1;
  }
  say(`proof saved in evidence/proof-${stamp}`);
  return code === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`proof runner failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  },
);

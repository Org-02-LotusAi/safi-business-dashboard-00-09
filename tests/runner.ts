// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Runs the whole suite live and saves every suite's full output under evidence/<ISO timestamp>/ with a summary table A01-A23.
// Run from the repo root with Node 22:  npm run test:all
//
// Order (each step's output goes to its own file; a failing step does not stop the run, so the evidence is complete):
//   1  stack check (ClickHouse, Supabase, LiteLLM; the Docker stack is started if ClickHouse or LiteLLM is down)
//   2  validate the spec files; build the web app (packages/web/dist)
//   3  start the Gateway stand-in (a process of this runner, stopped by its PID at the end)
//   4  unit tests (packages/*/test), then load the sample events (both businesses) and print the table
//   5  live Vitest acceptance tests that run the Service in process: A01-A06 A17 A21, A11 A13 A14 A19 A22, A17 A18, A02 A15 A16 (API,
//      model calls), A12 (builds or reuses a Lotus page). One file at a time: they share the events tables.
//   6  start the Service (SAFI_TEST_MODE=1, port 8180, serves the built web app); reload the sample events
//   7  tests against the running Service: A20 (builds a Harbour page), A07 (a model call), then Playwright: A02 (UI), A10, A11,
//      A15 and A16 (UI, model calls) and the web checks, against the real built pages
//   8  A23 (secrets) last, so it scans everything the run wrote; stop the Service and the Gateway; final scan of evidence/
// The summary maps each SOW test id to the tests that prove it. Credentials come from .env and are never printed.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { env, loadDotEnvIntoProcess, repoRoot } from './helpers/env.ts';
import { envSecrets, scanFiles, walk } from './helpers/scan.ts';

loadDotEnvIntoProcess();
const node = process.execPath;
const npmCli = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = resolve(repoRoot, 'evidence', stamp);
mkdirSync(outDir, { recursive: true });
const BASE = (process.env.SERVICE_PUBLIC_URL || 'http://127.0.0.1:8180').replace(/\/+$/, '');
const t0 = Date.now();
const say = (m: string): void => console.log(`[runner +${Math.round((Date.now() - t0) / 1000)}s] ${m}`);

interface StepResult {
  name: string;
  code: number;
  seconds: number;
  file: string;
}
const steps: StepResult[] = [];

/** Run `node args` in the repo root, tee its output to the console and to evidence/<stamp>/<file>. */
function run(name: string, file: string, args: string[], extraEnv: Record<string, string> = {}): Promise<StepResult> {
  return new Promise((done) => {
    const start = Date.now();
    say(`start: ${name}`);
    const log = createWriteStream(join(outDir, file));
    log.write(`# ${name}\n# node ${args.map((a) => (a.includes('/') || a.includes('\\') ? a.replace(repoRoot, '.') : a)).join(' ')}\n# started ${new Date().toISOString()}\n\n`);
    const child = spawn(node, args, { cwd: repoRoot, env: { ...process.env, ...extraEnv, FORCE_COLOR: '0', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const tee = (chunk: Buffer): void => {
      log.write(chunk);
      process.stdout.write(chunk);
    };
    child.stdout!.on('data', tee);
    child.stderr!.on('data', tee);
    child.on('close', (code) => {
      log.end(`\n# exit code ${code} after ${Math.round((Date.now() - start) / 1000)} s\n`);
      const r = { name, code: code ?? 1, seconds: Math.round((Date.now() - start) / 1000), file };
      steps.push(r);
      say(`${code === 0 ? 'ok' : 'FAILED'}: ${name} (${r.seconds} s)`);
      done(r);
    });
  });
}

const vitest = (name: string, file: string, files: string[], json: string): Promise<StepResult> =>
  run(name, file, ['node_modules/vitest/vitest.mjs', 'run', ...files, '--reporter=default', '--reporter=json', `--outputFile.json=${join(outDir, json)}`]);

/** Start a long-lived process of ours (logging to evidence/<stamp>/<file>) and wait until `url` answers. */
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
  // Never leave the half-started server on its port: stop it and wait until it has exited before failing.
  if (child.exitCode === null) {
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    child.kill();
    await exited;
  }
  throw new Error(`${name} did not answer on ${url}`);
}

async function up(url: string, init?: RequestInit): Promise<boolean> {
  try {
    return (await fetch(url, { ...init, signal: AbortSignal.timeout(5000) })).status < 500;
  } catch {
    return false;
  }
}

async function stackCheck(): Promise<void> {
  const checks = async (): Promise<Record<string, boolean>> => ({
    clickhouse: await up(`${env('CLICKHOUSE_URL')}/ping`),
    supabase: await up(`${env('SUPABASE_URL')}/auth/v1/health`, { headers: { apikey: env('SUPABASE_ANON_KEY') } }),
    litellm: await up(`${env('LITELLM_BASE_URL').replace(/\/v1\/?$/, '')}/health/liveliness`),
  });
  let state = await checks();
  if (!state.clickhouse || !state.litellm) {
    say('starting the Docker stack (ClickHouse, LiteLLM)');
    await run('docker compose up', '00-docker-up.txt', ['-e', 'process.exit(require("node:child_process").spawnSync("docker",["compose","--env-file",".env","-f","infra/docker-compose.yml","up","-d","--wait"],{stdio:"inherit"}).status??1)']);
    state = await checks();
  }
  const text = Object.entries(state).map(([k, v]) => `${k}: ${v ? 'up' : 'DOWN'}`).join('\n');
  writeFileSync(join(outDir, '00-stack.txt'), `${text}\nnode ${process.version}\n`);
  const down = Object.entries(state).filter(([, v]) => !v).map(([k]) => k);
  if (down.length) throw new Error(`the stack is not up (${down.join(', ')}): start it with scripts/up.sh and run again`);
}

// ---- which tests prove which SOW test --------------------------------------------------------------------------------------
interface Hit {
  file: string;
  title: RegExp;
}
const A = 'tests/acceptance/';
const E = 'tests/e2e/';
const PROOF: Record<string, Hit[]> = {
  A01: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A01:/ }],
  A02: [{ file: `${A}a02-a15-a16-ask.test.ts`, title: /^A02 \(API level\)/ }, { file: `${E}a02-ui.spec.ts`, title: /^A02:/ }],
  A03: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A03/ }],
  A04: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A04/ }],
  A05: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A05/ }],
  A06: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A06/ }],
  A07: [
    { file: `${A}a07-break-rules.test.ts`, title: /^A07 \(a\)/ },
    { file: `${A}a07-break-rules.test.ts`, title: /^A07 \(b\)/ },
    { file: `${A}a07-break-rules.test.ts`, title: /^A07 \(c\)/ },
  ],
  A10: [{ file: `${E}a10-a11.spec.ts`, title: /^A10:/ }],
  A11: [{ file: `${A}a11-a22-counting.test.ts`, title: /^A11 \(function level\)/ }, { file: `${E}a10-a11.spec.ts`, title: /^A11:/ }],
  A12: [{ file: `${A}a12-refresh-page.test.ts`, title: /^A12/ }],
  A13: [{ file: `${A}a11-a22-counting.test.ts`, title: /^A13/ }],
  A14: [{ file: `${A}a11-a22-counting.test.ts`, title: /^A14/ }],
  A15: [{ file: `${A}a02-a15-a16-ask.test.ts`, title: /^A15/ }, { file: `${E}a15-a16-ui.spec.ts`, title: /^A15:/ }],
  A16: [{ file: `${A}a02-a15-a16-ask.test.ts`, title: /^A16/ }, { file: `${E}a15-a16-ui.spec.ts`, title: /^A16:/ }],
  A17: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A17/ }, { file: `${A}a17-a18.test.ts`, title: /^A17/ }],
  A18: [{ file: `${A}a17-a18.test.ts`, title: /^A18/ }],
  A19: [{ file: `${A}a11-a22-counting.test.ts`, title: /^A19/ }],
  A20: [{ file: `${A}a20-second-template.test.ts`, title: /^A20/ }],
  A21: [{ file: `${A}a01-a06-a21-service.test.ts`, title: /^A21/ }],
  A22: [{ file: `${A}a11-a22-counting.test.ts`, title: /^A22/ }],
  A23: [{ file: `${A}a23-no-secrets.test.ts`, title: /^A23/ }],
};
const NOT_IN_SOW = new Set(['A08', 'A09']);

type Status = 'passed' | 'failed' | 'skipped';
interface Outcome {
  file: string;
  title: string;
  status: Status;
}

function readJson(file: string): any | undefined {
  const p = join(outDir, file);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : undefined;
}

function vitestOutcomes(json: string): Outcome[] {
  const j = readJson(json);
  if (!j) return [];
  return j.testResults.flatMap((f: any) =>
    f.assertionResults.map((a: any) => ({
      file: String(f.name).replaceAll('\\', '/').replace(`${repoRoot.replaceAll('\\', '/')}/`, ''),
      title: String(a.fullName),
      status: a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped',
    })),
  );
}

function playwrightOutcomes(json: string): Outcome[] {
  const j = readJson(json);
  if (!j) return [];
  const out: Outcome[] = [];
  const visit = (suite: any, file: string): void => {
    for (const spec of suite.specs ?? []) {
      const t = spec.tests?.[0];
      const status: Status = t?.status === 'skipped' ? 'skipped' : spec.ok ? 'passed' : 'failed';
      out.push({ file: `${E}${file}`, title: String(spec.title), status });
    }
    for (const s of suite.suites ?? []) visit(s, file);
  };
  for (const s of j.suites ?? []) visit(s, String(s.file ?? s.title));
  return out;
}

function summarise(outcomes: Outcome[]): { rows: { id: string; status: string; proof: string }[]; allPass: boolean } {
  const rows: { id: string; status: string; proof: string }[] = [];
  let allPass = true;
  for (let n = 1; n <= 23; n++) {
    const id = `A${String(n).padStart(2, '0')}`;
    if (NOT_IN_SOW.has(id)) {
      rows.push({ id, status: 'n/a', proof: 'the SOW has no A08 or A09 (A07 is three tests, A07 (a) to (c))' });
      continue;
    }
    const hits = PROOF[id]!;
    const matched = hits.map((h) => ({ h, found: outcomes.filter((o) => o.file === h.file && h.title.test(o.title)) }));
    const all = matched.flatMap((m) => m.found);
    const missing = matched.some((m) => m.found.length === 0);
    const ok = !missing && all.every((o) => o.status === 'passed');
    if (!ok) allPass = false;
    const files = [...new Set(hits.map((h) => h.file))].join(', ');
    rows.push({ id, status: ok ? 'PASS' : missing ? 'FAIL (not run)' : 'FAIL', proof: `${files} (${all.filter((o) => o.status === 'passed').length}/${all.length} tests)` });
  }
  return { rows, allPass };
}

async function main(): Promise<number> {
  await stackCheck();
  writeFileSync(join(outDir, '00-env.txt'), `node ${process.version}\nplatform ${process.platform}\nstarted ${new Date(t0).toISOString()}\n`);

  await run('validate spec files', '01-validate-spec.txt', ['scripts/validate-spec.mjs']);
  await run('build the web app', '02-web-build.txt', [npmCli, 'run', '-w', 'packages/web', 'build']);

  let gateway: ChildProcess | undefined;
  let service: ChildProcess | undefined;
  try {
    gateway = await start('Gateway stand-in', '03-gateway-standin.txt', ['--env-file=.env', 'packages/gateway-standin/src/main.ts'], `${env('GATEWAY_BASE_URL')}/`);

    await vitest('unit tests (packages)', '04-unit.txt', ['packages'], '04-unit.json');
    await run('sample events', '05-sample-events.txt', ['--env-file=.env', 'scripts/sample-events.ts']);

    const inProcess: [string, string][] = [
      ['a01-a06-a21-service', 'A01-A06, A17 (part 1), A21'],
      ['a11-a22-counting', 'A11, A13, A14, A19, A22'],
      ['a17-a18', 'A17, A18'],
      ['a02-a15-a16-ask', 'A02 (API), A15, A16 (model)'],
      ['a12-refresh-page', 'A12 (page)'],
    ];
    let n = 10;
    for (const [f, what] of inProcess) {
      await vitest(`live acceptance ${what}`, `${n}-${f}.txt`, [`tests/acceptance/${f}.test.ts`], `${n}-${f}.json`);
      n += 1;
    }

    service = await start('Service', '30-service.txt', ['--env-file=.env', 'packages/service/src/main.ts'], `${BASE}/`, { SAFI_TEST_MODE: '1', SAFI_EAGER_BUILD: '0' });
    await run('sample events (reload)', '31-sample-events.txt', ['--env-file=.env', 'scripts/sample-events.ts']);
    await vitest('live acceptance A20 (second Template, built page)', '32-a20.txt', ['tests/acceptance/a20-second-template.test.ts'], '32-a20.json');
    await vitest('live acceptance A07 (three rule-breaking tests)', '33-a07.txt', ['tests/acceptance/a07-break-rules.test.ts'], '33-a07.json');
    await run('browser tests (Playwright): A02, A10, A11, A15, A16, web', '34-e2e.txt', ['node_modules/@playwright/test/cli.js', 'test', '--reporter=list,json'], {
      BASE_URL: BASE,
      RUN_PAGES: '1',
      EVIDENCE_DIR: outDir,
      PLAYWRIGHT_JSON_OUTPUT_NAME: join(outDir, '34-e2e.json'),
    });
  } catch (e) {
    say(`ABORTED: ${e instanceof Error ? e.message : String(e)}`);
    steps.push({ name: `aborted: ${e instanceof Error ? e.message : String(e)}`, code: 1, seconds: 0, file: '' });
  }

  // A23 last: it scans the logs and outputs written above (the processes are still running, so their logs are complete up to now).
  await vitest('live acceptance A23 (no secrets)', '40-a23.txt', ['tests/acceptance/a23-no-secrets.test.ts'], '40-a23.json');
  for (const [name, child] of [['Service', service], ['Gateway stand-in', gateway]] as const) {
    if (child?.pid && child.exitCode === null) {
      say(`stopping ${name} (pid ${child.pid})`);
      child.kill();
    }
  }

  // The outcomes of every suite, then the table.
  const outcomes = [
    ...['04-unit', '10-a01-a06-a21-service', '11-a11-a22-counting', '12-a17-a18', '13-a02-a15-a16-ask', '14-a12-refresh-page', '32-a20', '33-a07', '40-a23'].flatMap((j) => vitestOutcomes(`${j}.json`)),
    ...playwrightOutcomes('34-e2e.json'),
  ];
  const { rows, allPass } = summarise(outcomes);
  const failedTests = outcomes.filter((o) => o.status === 'failed').length;
  const lines = [
    `# Test run ${stamp}`,
    '',
    `Started ${new Date(t0).toISOString()}, took ${Math.round((Date.now() - t0) / 60000)} min. Node ${process.version}.`,
    '',
    '| Test | Result | Proved by |',
    '|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.status} | ${r.proof} |`),
    '',
    `Tests run: ${outcomes.length} (${outcomes.filter((o) => o.status === 'passed').length} passed, ${failedTests} failed, ${outcomes.filter((o) => o.status === 'skipped').length} skipped).`,
    '',
    '| Step | Exit code | Seconds | Output |',
    '|---|---|---|---|',
    ...steps.map((s) => `| ${s.name} | ${s.code} | ${s.seconds} | ${s.file} |`),
    '',
  ];
  writeFileSync(join(outDir, 'summary.md'), lines.join('\n'));
  console.log(`\n${lines.join('\n')}`);

  // Final self-check: no secret value in anything saved (counts and paths only).
  const hits = scanFiles(walk(outDir), envSecrets());
  if (hits.length > 0) {
    console.log(`SECRET FOUND in evidence: ${JSON.stringify(hits)}`);
    return 1;
  }
  say(`evidence saved in evidence/${stamp}`);
  return allPass && failedTests === 0 && steps.every((s) => s.code === 0) ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`runner failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  },
);

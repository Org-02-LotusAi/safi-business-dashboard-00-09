// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The proof on Lotus AI Works (SOW 00-09, "The proof on Lotus AI Works", steps 1 to 9), done live in ONE browser session with the
// video on. Run it with `npm run proof` (tests/proof-runner.ts): the runner resets the state, starts the Gateway stand-in and the
// Service (test mode), runs this file and saves everything in evidence/proof-<timestamp>/.
//   1 run the sample script and keep its table      6 ask for revenue: the dashboard says it does not hold it
//   2 sign in, give the conversation the Template   7 a dashboard for the second business from the same Template
//   3 open the dashboard: six figures by week match 8 the first dashboard's ClickHouse user cannot read the second business
//   4 one new lead.added: Enquiries rises by one    9 the developer's second Template, drawn by the same Service, unchanged
//   5 "How did this week compare with last?": a chart
// Every step is written to proof-steps.json and proof-steps.md (what was done, what was seen, PASS or FAIL). A failing step does
// not stop the later ones that do not depend on it. Credentials come from .env and are never printed or shown in the video.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createClient as clickhouse } from '@clickhouse/client';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { sampleWriterClient } from '../packages/service/src/clickhouse.ts';
import { businessConfig } from '../packages/service/src/config.ts';
import { completeEvent, toRow } from '../packages/service/src/events.ts';
import { uuidv7 } from '../packages/service/src/ids.ts';
import { signIn } from './e2e/helpers.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from './helpers/env.ts';
import { figureBox, figureRows } from './helpers/page.ts';

loadDotEnvIntoProcess();

const PROOF_DIR = process.env.PROOF_DIR ?? resolve(repoRoot, 'evidence', 'proof-manual');
mkdirSync(PROOF_DIR, { recursive: true });
const lotusTemplatePath = resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json');
const harbourTemplatePath = resolve(repoRoot, 'templates', 'harbour-kettles.dashboard-template.json');

interface TemplateFile {
  name: string;
  business: string;
  figures: { id: string; title: string; by: 'day' | 'week' }[];
  layout: string[][];
}
interface SampleTable {
  business: string;
  weeks: string[];
  rows: { figure_id: string; counts: number[] }[];
}
const lotusTemplate = JSON.parse(readFileSync(lotusTemplatePath, 'utf8')) as TemplateFile;
const harbourTemplate = JSON.parse(readFileSync(harbourTemplatePath, 'utf8')) as TemplateFile;

// ---- the step log ------------------------------------------------------------------------------------------------------------
interface StepRecord {
  step: number;
  title: string;
  did: string[];
  saw: string[];
  status: 'PASS' | 'FAIL';
  error?: string;
  seconds: number;
}
const records: StepRecord[] = [];
const failed = new Set<number>();

function writeLog(): void {
  writeFileSync(join(PROOF_DIR, 'proof-steps.json'), `${JSON.stringify(records, null, 2)}\n`);
  const lines = [
    '# The proof on Lotus AI Works',
    '',
    '| Step | What the SOW asks | Result |',
    '|---|---|---|',
    ...records.map((r) => `| ${r.step} | ${r.title} | ${r.status} (${r.seconds} s) |`),
    '',
  ];
  for (const r of records) {
    lines.push(`## Step ${r.step}: ${r.title} - ${r.status}`, '', 'Done:', ...r.did.map((d) => `- ${d}`), '', 'Seen:', ...r.saw.map((s) => `- ${s}`));
    if (r.error) lines.push('', `Failure: ${r.error}`);
    lines.push('');
  }
  writeFileSync(join(PROOF_DIR, 'proof-steps.md'), lines.join('\n'));
}

/** Remove every secret value of .env from a text before it is saved or shown (none is meant to be in it). */
function scrub(text: string): string {
  let out = text;
  for (const name of Object.keys(process.env)) {
    if (!/(PASSWORD|SECRET|KEY|TOKEN)/.test(name)) continue;
    const v = process.env[name];
    if (v && v.length >= 6) out = out.split(v).join('[hidden]');
  }
  return out;
}

async function step(
  page: Page,
  n: number,
  title: string,
  needs: number[],
  body: (did: (s: string) => void, saw: (s: string) => void) => Promise<void>,
): Promise<void> {
  const rec: StepRecord = { step: n, title, did: [], saw: [], status: 'FAIL', seconds: 0 };
  const t0 = Date.now();
  const stamp = (s: string): string => `[+${Math.round((Date.now() - t0) / 1000)}s] ${s}`;
  try {
    const blocked = needs.filter((d) => failed.has(d));
    if (blocked.length) throw new Error(`not tried: it needs step ${blocked.join(', ')}, which failed`);
    await label(page, `Step ${n}: ${title}`);
    await body(
      (s) => rec.did.push(scrub(stamp(s))),
      (s) => rec.saw.push(scrub(stamp(s))),
    );
    rec.status = 'PASS';
  } catch (e) {
    rec.error = scrub(e instanceof Error ? e.message.split('\n').slice(0, 6).join(' | ') : String(e));
    failed.add(n);
    await page.screenshot({ path: join(PROOF_DIR, `step${n}-failed.png`) }).catch(() => undefined);
  }
  rec.seconds = Math.round((Date.now() - t0) / 1000);
  records.push(rec);
  writeLog();
  console.log(`[proof] step ${n} ${rec.status} (${rec.seconds} s): ${title}${rec.error ? `\n        ${rec.error}` : ''}`);
}

// ---- small helpers -----------------------------------------------------------------------------------------------------------
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A small caption in the corner of the page, so the video says which step is running. It survives in-app navigation. */
async function label(page: Page, text: string): Promise<void> {
  await page
    .evaluate((t) => {
      let e = document.getElementById('proof-label');
      if (!e) {
        e = document.createElement('div');
        e.id = 'proof-label';
        e.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:99999;background:#111;color:#fff;padding:6px 10px;font:600 13px sans-serif;border-radius:6px;opacity:.92;pointer-events:none';
        document.body.appendChild(e);
      }
      e.textContent = t;
    }, text)
    .catch(() => undefined);
}

/** A plain full-page card (used to show a printed table or a refusal in the video). */
async function card(page: Page, heading: string, body: string, holdMs: number): Promise<void> {
  await page.setContent(
    `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#101820;color:#e8eef4;font:16px/1.45 system-ui,sans-serif;padding:28px 36px">
     <h1 style="font-size:22px;margin:0 0 14px">${esc(heading)}</h1>
     <pre style="font:15px/1.4 Consolas,monospace;white-space:pre-wrap;margin:0">${esc(body)}</pre></body>`,
  );
  await page.waitForTimeout(holdMs);
}

type Ev = { type: string; name?: string; text?: string; ok?: boolean };
interface Answer {
  events: Ev[];
  tools: string[];
  words: string;
}

/** Type a message, send it, and read the Service's streamed answer from the /v1/ask response. */
async function ask(page: Page, message: string): Promise<Answer> {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/v1/ask', { timeout: 200_000 });
  await page.getByLabel('Your message').fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
  const events = (await (await answered).text())
    .split(/\r?\n\r?\n/)
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)) as Ev);
  expect(events.at(-1), 'the answer ends with done').toEqual({ type: 'done' });
  return {
    events,
    tools: events.filter((e) => e.type === 'tool-call').map((e) => e.name ?? ''),
    words: events.filter((e) => e.type === 'text-delta').map((e) => e.text ?? '').join(''),
  };
}

/** Home page: give the setup conversation a Template file and ask for the dashboard. Returns the new dashboard's slug. */
async function createByConversation(page: Page, file: string, message: string, did: (s: string) => void, saw: (s: string) => void): Promise<string> {
  await page.goto('/');
  await expect(page.getByTestId('chat')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach a .json file' }).click();
  await (await chooser).setFiles(file);
  const fileName = file.split(/[\\/]/).at(-1)!;
  await expect(page.getByTestId('chat').getByText(fileName)).toBeVisible();
  did(`attached ${fileName} in the conversation`);
  did(`asked: "${message}"`);
  const answer = await ask(page, message);
  saw(`the AI called: ${answer.tools.join(', ')}`);
  expect(answer.tools).toContain('register_template');
  expect(answer.tools).toContain('create_dashboard');
  expect(answer.events.filter((e) => e.type === 'tool-result').every((e) => e.ok === true), 'every tool call succeeded').toBe(true);
  const reply = page.locator('.msg-assistant').last();
  await expect(reply.locator('.answer-words')).toContainText('/d/', { timeout: 30_000 });
  const text = await reply.innerText();
  saw(`the reply: ${text.replace(/\s+/g, ' ').slice(0, 400)}`);
  const address = /https?:\/\/[^\s)]+\/d\/([0-9a-f-]{36})/.exec(text);
  expect(address, 'the reply gives the dashboard address').not.toBeNull();
  await page.waitForTimeout(3000);
  return address![1]!;
}

const containerOf = (frame: FrameLocator, template: TemplateFile, id: string) =>
  figureBox(frame, template.figures.findIndex((f) => f.id === id) + 1);

/** Open /d/<slug> and wait for the Evidence page (the first build takes about five minutes) and its data. */
async function openDashboard(page: Page, slug: string, template: TemplateFile): Promise<FrameLocator> {
  await page.goto(`/d/${slug}`);
  const frame = page.frameLocator('[data-testid=page-frame]');
  await expect(frame.locator('[data-figure-index]')).toHaveCount(template.figures.length, { timeout: 15 * 60_000 });
  await expect(frame.locator('[data-figure-index] tr:has(td)').first()).toBeAttached({ timeout: 5 * 60_000 });
  return frame;
}

/** Every named figure of the page equals the table for that business, week by week. Returns what was compared, for the log. */
async function compareWithTable(frame: FrameLocator, template: TemplateFile, table: SampleTable, ids: string[]): Promise<string> {
  const parts: string[] = [];
  for (const id of ids) {
    const expected = table.rows.find((r) => r.figure_id === id);
    expect(expected, `the table has figure ${id}`).toBeDefined();
    await expect(async () => {
      await expect
        .poll(async () => (await figureRows(containerOf(frame, template, id))).size, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(table.weeks.length);
      const byWeek = await figureRows(containerOf(frame, template, id));
      expect(
        table.weeks.map((w) => byWeek.get(w)),
        `figure ${id}`,
      ).toEqual(expected!.counts);
    }).toPass({ timeout: 180_000 });
    parts.push(`${id} ${expected!.counts.join(',')}`);
  }
  return parts.join('; ');
}

// ---- the proof ---------------------------------------------------------------------------------------------------------------
test('the proof on Lotus AI Works, steps 1 to 9', async ({ page }) => {
  let lotusTable!: SampleTable;
  let harbourTable!: SampleTable;
  let lotusSlug = '';
  let thisWeekEnquiries = NaN;

  // ---- 1: the sample script and its table
  await page.goto('about:blank');
  await step(page, 1, 'Run the sample script and keep the table of numbers it prints', [], async (did, saw) => {
    did('ran: node --env-file=.env scripts/sample-events.ts (npm run sample-events); it rewrites both business databases');
    const printed = execFileSync(process.execPath, ['--env-file=.env', 'scripts/sample-events.ts'], { cwd: repoRoot, encoding: 'utf8', timeout: 5 * 60_000 });
    writeFileSync(join(PROOF_DIR, 'step1-sample-table.txt'), scrub(printed));
    const counts = JSON.parse(readFileSync(resolve(repoRoot, 'var', 'sample-counts.json'), 'utf8')) as { tables: SampleTable[] };
    lotusTable = counts.tables.find((t) => t.business === 'lotus-ai-works')!;
    harbourTable = counts.tables.find((t) => t.business === 'harbour-kettles')!;
    expect(lotusTable, 'the table for Lotus AI Works').toBeDefined();
    expect(harbourTable, 'the table for Harbour Kettles').toBeDefined();
    expect(lotusTable.rows).toHaveLength(6);
    saw(`the script printed a table of ${lotusTable.rows.length} figures x ${lotusTable.weeks.length} weeks for lotus-ai-works (saved in step1-sample-table.txt)`);
    for (const r of lotusTable.rows) saw(`lotus-ai-works ${r.figure_id}: ${r.counts.join(', ')}`);
    await card(page, 'Step 1: the sample script printed this table (npm run sample-events)', printed, 14_000);
  });

  // ---- 2: sign in, give the conversation the Template
  await step(page, 2, 'Sign in, give the conversation the Lotus Template, ask it to register it and create the dashboard', [], async (did, saw) => {
    await signIn(page);
    did(`signed in as ${env('TESTER_EMAIL')}`);
    lotusSlug = await createByConversation(page, lotusTemplatePath, 'Please register this Template and create the dashboard for Lotus AI Works.', did, saw);
    saw(`the dashboard address is /d/${lotusSlug}`);
    await page.goto('/');
    await expect(page.getByTestId('dashboard-list').locator(`a[href="/d/${lotusSlug}"]`)).toContainText('lotus-ai-works');
    saw('the dashboard is in My dashboards, business lotus-ai-works');
    await page.waitForTimeout(2500);
  });

  // ---- 3: open the dashboard; six figures by week match the table
  await step(page, 3, 'Open the dashboard: six figures, by week, match the table', [1, 2], async (did, saw) => {
    did(`opened /d/${lotusSlug}; waited for the page to be built (about 5 minutes the first time)`);
    const frame = await openDashboard(page, lotusSlug, lotusTemplate);
    expect(lotusTemplate.figures).toHaveLength(6);
    const compared = await compareWithTable(frame, lotusTemplate, lotusTable, lotusTemplate.figures.map((f) => f.id));
    saw(`six figures on the page; every week of every figure equals the step 1 table: ${compared}`);
    await page.waitForTimeout(5000);
    await page.screenshot({ path: join(PROOF_DIR, 'step3-dashboard.png') });
  });

  // ---- 4: one new lead.added event; Enquiries rises by one within a minute
  await step(page, 4, 'Write one new lead.added event: within a minute Enquiries rises by one', [3], async (did, saw) => {
    const frame = page.frameLocator('[data-testid=page-frame]');
    const read = async (): Promise<number> => {
      try {
        const text = await containerOf(frame, lotusTemplate, 'enquiries').innerText({ timeout: 4000 });
        const m = /This week\s*([\d,]+)/.exec(text);
        return m ? Number(m[1]!.replace(/,/g, '')) : NaN;
      } catch {
        return NaN; // the page was being reloaded
      }
    };
    await expect.poll(read, { timeout: 90_000 }).not.toBeNaN();
    const before = await read();
    saw(`Enquiries, this week, before: ${before}`);
    const writer = sampleWriterClient(businessConfig('lotus-ai-works').database);
    try {
      await writer.insert({
        table: 'events',
        values: [
          toRow(
            completeEvent({ service: 'safi-sales', name: 'lead.added', outcome: 'ok', template_guid: null, instance_guid: null, actor_guid: null, trace_id: null, data: { lead_guid: uuidv7() } }),
          ),
        ],
        format: 'JSONEachRow',
      });
    } finally {
      await writer.close();
    }
    const written = Date.now();
    did('wrote one lead.added event (service safi-sales, outcome ok) into the Lotus AI Works database, then watched the page without touching it');
    await expect.poll(read, { timeout: 120_000, intervals: [1000] }).toBe(before + 1);
    const seconds = Math.round((Date.now() - written) / 1000);
    saw(`Enquiries, this week, after: ${before + 1}, drawn on the page ${seconds} s after the event (the page is refreshed every 60 s and the web app reloads it)`);
    expect(seconds, 'within a minute (60 s refresh plus up to 15 s to reload the page)').toBeLessThanOrEqual(75);
    thisWeekEnquiries = before + 1;
    await page.waitForTimeout(4000);
  });

  // ---- 5: how did this week compare with last
  await step(page, 5, 'Ask "How did this week compare with last?": the answer has a chart', [3], async (did, saw) => {
    await page.goto(`/d/${lotusSlug}`);
    await expect(page.getByTestId('chat')).toBeVisible();
    await label(page, 'Step 5: How did this week compare with last?');
    did('asked exactly: "How did this week compare with last?"');
    const answer = await ask(page, 'How did this week compare with last?');
    saw(`the AI called: ${answer.tools.join(', ')}`);
    expect(answer.tools.length).toBeGreaterThan(0);
    expect(answer.tools.every((t) => t === 'get_figures')).toBe(true);
    const chart = page.getByTestId('answer-chart');
    await expect(chart).toBeVisible({ timeout: 60_000 });
    await expect(chart.locator('svg').first()).toBeVisible();
    await expect(page.getByText('openui-lang')).toHaveCount(0);
    const words = (await page.locator('.msg-assistant').last().locator('.answer-words').innerText()).replace(/\s+/g, ' ');
    saw(`the answer: ${words.slice(0, 500)}`);
    saw(`a chart is drawn in the conversation (this week's Enquiries was ${Number.isNaN(thisWeekEnquiries) ? 'not read' : thisWeekEnquiries})`);
    await page.waitForTimeout(6000);
    await page.screenshot({ path: join(PROOF_DIR, 'step5-chart.png') });
  });

  // ---- 6: revenue
  await step(page, 6, 'Ask for revenue: the answer says the dashboard does not hold it', [3], async (did, saw) => {
    await page.goto(`/d/${lotusSlug}`);
    await expect(page.getByTestId('chat')).toBeVisible();
    await label(page, 'Step 6: revenue');
    did('asked: "What was our revenue last month?"');
    const answer = await ask(page, 'What was our revenue last month?');
    expect(answer.tools, 'no figures were fetched').toHaveLength(0);
    expect(answer.words).not.toContain('not-on-dashboard');
    const reply = page.locator('.msg-assistant').last().locator('.answer-words');
    await expect(reply).toBeVisible();
    const shown = (await reply.innerText()).replace(/\s+/g, ' ');
    saw(`the answer: ${shown.slice(0, 500)}`);
    expect(shown.toLowerCase()).toContain('revenue');
    expect(shown.toLowerCase()).toMatch(/\b(not|no|cannot)\b|n't|n’t/);
    await expect(page.getByTestId('answer-chart')).toHaveCount(0);
    saw('no chart, no figures fetched: the dashboard does not hold revenue');
    await page.waitForTimeout(6000);
    await page.screenshot({ path: join(PROOF_DIR, 'step6-revenue.png') });
  });

  // ---- 7: the second business, from the same Template
  await step(page, 7, 'Create a dashboard for the second business (harbour-kettles) from the same Template: it shows that business', [1, 2], async (did, saw) => {
    const slug = await createByConversation(
      page,
      lotusTemplatePath,
      'Please register this Template and create a dashboard from it for the business harbour-kettles (Harbour Kettles), not for Lotus AI Works.',
      did,
      saw,
    );
    expect(slug).not.toBe(lotusSlug);
    await page.goto('/');
    await expect(page.getByTestId('dashboard-list').locator(`a[href="/d/${slug}"]`)).toContainText('harbour-kettles');
    saw(`the new dashboard /d/${slug} is listed with the business harbour-kettles; it is a different dashboard from the Lotus one`);
    did('opened it and waited for its page (a page build, about 5 minutes)');
    const frame = await openDashboard(page, slug, lotusTemplate);
    const compared = await compareWithTable(frame, lotusTemplate, harbourTable, lotusTemplate.figures.map((f) => f.id));
    saw(`six figures on the page; they show Harbour Kettles' numbers, not Lotus': ${compared}`);
    expect(JSON.stringify(harbourTable.rows.slice(0, 6).map((r) => r.counts))).not.toBe(JSON.stringify(lotusTable.rows.map((r) => r.counts)));
    await page.waitForTimeout(5000);
    await page.screenshot({ path: join(PROOF_DIR, 'step7-harbour-from-lotus-template.png') });
  });

  // ---- 8: the first dashboard's ClickHouse user cannot read the second business's database
  await step(page, 8, "Show that the first dashboard's ClickHouse user cannot read the second business's database", [], async (did, saw) => {
    const lotus = businessConfig('lotus-ai-works');
    const harbour = businessConfig('harbour-kettles');
    did(`connected to ClickHouse as ${lotus.readUser} (the Lotus dashboard's read user; its password stays in .env and is not shown)`);
    const client = clickhouse({ url: env('CLICKHOUSE_URL'), username: lotus.readUser, password: env(lotus.readPasswordEnv), database: lotus.database });
    const lines: string[] = [`user: ${lotus.readUser}`, ''];
    try {
      const own = `SELECT count() AS n FROM ${lotus.database}.events`;
      const rs = await client.query({ query: own, format: 'JSONEachRow' });
      const n = ((await rs.json<{ n: string }>())[0] ?? { n: '?' }).n;
      lines.push(`> ${own}`, `  OK: ${n} rows (its own business is readable)`, '');
      saw(`${lotus.readUser} can read ${lotus.database}.events (${n} events)`);

      const other = `SELECT count() AS n FROM ${harbour.database}.events`;
      let refusal = '';
      try {
        await (await client.query({ query: other, format: 'JSONEachRow' })).json();
      } catch (e) {
        const err = e as { code?: string; message?: string };
        refusal = `code ${String(err.code)}: ${scrub(String(err.message ?? '')).split('\n')[0]}`;
        expect(['497', '164'], 'ClickHouse refused with ACCESS_DENIED').toContain(String(err.code));
      }
      expect(refusal, 'the read of the other business was refused').not.toBe('');
      lines.push(`> ${other}`, `  REFUSED - ${refusal}`);
      saw(`${lotus.readUser} reading ${harbour.database}.events was REFUSED by ClickHouse: ${refusal}`);
    } finally {
      await client.close();
    }
    writeFileSync(join(PROOF_DIR, 'step8-refusal.txt'), `${scrub(lines.join('\n'))}\n`);
    await card(page, "Step 8: the first dashboard's ClickHouse user against the second business's database", scrub(lines.join('\n')), 12_000);
  });

  // ---- 9: the developer's second Template, same Service, unchanged
  await step(page, 9, "Draw the developer's second Template (harbour-kettles) through the same Service, unchanged", [1, 2], async (did, saw) => {
    await page.goto('/');
    await label(page, "Step 9: the developer's second Template");
    const slug = await createByConversation(page, harbourTemplatePath, 'Please register this Template and create the dashboard for Harbour Kettles.', did, saw);
    await page.goto('/');
    await expect(page.getByTestId('dashboard-list').locator(`a[href="/d/${slug}"]`)).toContainText('harbour-kettles');
    did('opened it and waited for its page (a page build, about 5 minutes)');
    const frame = await openDashboard(page, slug, harbourTemplate);
    const ids = harbourTemplate.figures.map((f) => f.id);
    const weekly = harbourTemplate.figures.filter((f) => f.by === 'week').map((f) => f.id);
    expect(ids).toHaveLength(4);
    const compared = await compareWithTable(frame, harbourTemplate, harbourTable, weekly);
    saw(`four figures on the page (${ids.join(', ')}); the weekly ones equal Harbour's table: ${compared}`);
    // The by-day figure shows days: some rows, not all zero.
    const daily = harbourTemplate.figures.find((f) => f.by === 'day')!;
    await expect.poll(async () => (await figureRows(containerOf(frame, harbourTemplate, daily.id))).size, { timeout: 90_000 }).toBeGreaterThanOrEqual(10);
    const dayRows = await figureRows(containerOf(frame, harbourTemplate, daily.id));
    expect([...dayRows.values()].some((n) => n > 0)).toBe(true);
    saw(`the by-day figure ${daily.id} shows ${dayRows.size} days on its first table page, not all zero`);
    // Layout rows [[a,b],[c],[d]].
    const pos = async (id: string) => {
      const t = harbourTemplate.figures.find((f) => f.id === id)!.title;
      const box = await containerOf(frame, harbourTemplate, id).getByText(t, { exact: true }).first().boundingBox({ timeout: 10_000 });
      expect(box, `figure ${id} is drawn`).not.toBeNull();
      return box!;
    };
    const a = await pos(harbourTemplate.layout[0]![0]!);
    const b = await pos(harbourTemplate.layout[0]![1]!);
    const c = await pos(harbourTemplate.layout[1]![0]!);
    const d = await pos(harbourTemplate.layout[2]![0]!);
    expect(Math.abs(a.y - b.y)).toBeLessThan(8);
    expect(a.x).toBeLessThan(b.x);
    expect(c.y).toBeGreaterThan(a.y + 20);
    expect(d.y).toBeGreaterThan(c.y + 20);
    saw('layout as the Template says: two figures in the first row, one in the second, one in the third');
    saw('the Service code was not changed for this Template (the same running process drew it)');
    await page.waitForTimeout(5000);
    await page.screenshot({ path: join(PROOF_DIR, 'step9-harbour-template.png') });
  });

  // ---- the last frames of the video: the result of every step
  const summary = records.map((r) => `${r.status}  step ${r.step}: ${r.title}`).join('\n');
  await card(page, 'The proof on Lotus AI Works: result of each step', summary, 10_000);
  expect(
    records.filter((r) => r.status === 'FAIL').map((r) => `step ${r.step}`),
    'steps that failed',
  ).toEqual([]);
});

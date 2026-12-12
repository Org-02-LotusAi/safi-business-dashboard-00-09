// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A15 and A16 in the browser, on the tester's newest Lotus dashboard (made by a02-ui.spec.ts just before), against the Service on
// BASE_URL and the real model (one call each).
//   A15: the SOW's own words "How did this week compare with last?" -> a chart is drawn in the conversation by OpenUI and its
//        numbers equal get_figures. A few current-week events are written first so this week is not 0.
//   A16: "What was our revenue last month?" -> the answer says the dashboard does not hold it; no chart; no get_figures call.
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { splitAnswer } from '../../packages/chat-ui-lib/src/answer.ts';
import { sampleWriterClient } from '../../packages/service/src/clickhouse.ts';
import { businessConfig } from '../../packages/service/src/config.ts';
import { completeEvent, toRow } from '../../packages/service/src/events.ts';
import { uuidv7 } from '../../packages/service/src/ids.ts';
import { env, loadDotEnvIntoProcess } from '../helpers/env.ts';
import { signIn } from './helpers.ts';

loadDotEnvIntoProcess();
const DAY = 86_400_000;
const mondayOf = (ms: number): number => {
  const d = new Date(ms);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};
const fmt = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

let token: string;
let dashboard: { guid: string; slug: string };

test.beforeAll(async () => {
  const c = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: env('TESTER_EMAIL'), password: env('TESTER_PASSWORD') });
  if (error || !data.session) throw new Error('sign-in failed for the seeded tester');
  token = data.session.access_token;
  const { data: rows } = await c.from('dashboards').select('instance_guid, slug').eq('business', 'lotus-ai-works').order('created_at', { ascending: false }).limit(1);
  if (!rows?.length) throw new Error('the tester has no Lotus dashboard');
  dashboard = { guid: rows[0]!.instance_guid, slug: rows[0]!.slug };
  // Current-week ok events (sample writer, test mode): Visits x5, Enquiries x3, so "this week" is not 0.
  const writer = sampleWriterClient(businessConfig('lotus-ai-works').database);
  const mk = (service: string, name: string, data: Record<string, string>) =>
    toRow(completeEvent({ service, name, outcome: 'ok', template_guid: null, instance_guid: null, actor_guid: null, trace_id: null, data }));
  try {
    await writer.insert({
      table: 'events',
      values: [
        ...Array.from({ length: 5 }, () => mk('safi-spa', 'page.viewed', { page_id: 'home' })),
        ...Array.from({ length: 3 }, () => mk('safi-sales', 'lead.added', { lead_guid: uuidv7() })),
      ],
      format: 'JSONEachRow',
    });
  } finally {
    await writer.close();
  }
});

async function openChat(page: Page): Promise<void> {
  await signIn(page);
  await page.goto(`/d/${dashboard.slug}`);
  await expect(page.getByTestId('chat')).toBeVisible();
}

type Ev = { type: string; name?: string; text?: string; ok?: boolean };
async function askAndRead(page: Page, question: string): Promise<{ events: Ev[]; answer: string }> {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/v1/ask', { timeout: 170_000 });
  await page.getByLabel('Your message').fill(question);
  await page.getByRole('button', { name: 'Send' }).click();
  const events = (await (await answered).text())
    .split(/\r?\n\r?\n/)
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)) as Ev);
  return { events, answer: events.filter((e) => e.type === 'text-delta').map((e) => e.text).join('') };
}

test('A15: "How did this week compare with last?" draws a chart in the conversation and its numbers equal get_figures', async ({ page }) => {
  test.setTimeout(240_000);
  await openChat(page);
  const { events, answer } = await askAndRead(page, 'How did this week compare with last?');
  expect(events.at(-1)).toEqual({ type: 'done' });
  expect(events.filter((e) => e.type === 'tool-call').every((e) => e.name === 'get_figures')).toBe(true);
  expect(events.some((e) => e.type === 'tool-call')).toBe(true);

  // OpenUI drew a chart inside the conversation.
  const chart = page.getByTestId('answer-chart');
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect(chart.locator('svg').first()).toBeVisible();
  await expect(page.getByText('openui-lang')).toHaveCount(0);
  if (process.env.EVIDENCE_DIR) await page.screenshot({ path: join(process.env.EVIDENCE_DIR, 'a15-chart.png') });

  // The numbers in the chart definition equal get_figures for the same weeks.
  const thisMonday = mondayOf(Date.now());
  const weeks = { this: fmt(thisMonday), last: fmt(thisMonday - 7 * DAY) };
  const { code } = splitAnswer(answer);
  expect(code, 'the answer holds a chart').not.toBeNull();
  const chartCalls = [...code!.matchAll(/(?:BarChart|LineChart|AreaChart)\(\s*\[([^\]]*)\]/g)];
  expect(chartCalls.length).toBeGreaterThan(0);
  const labels = [...chartCalls[0]![1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
  // A week is named by a YYYY-MM-DD date anywhere in the label, else by "this" / "last" / "prev".
  const weekOf = (label: string): string | undefined => {
    const date = /\d{4}-\d{2}-\d{2}/.exec(label);
    return date ? date[0] : /this/i.test(label) ? weeks.this : /last|prev/i.test(label) ? weeks.last : undefined;
  };

  const truth = await fetch(new URL(`/v1/dashboards/${dashboard.guid}/figures?from=${weeks.last}&to=${fmt(thisMonday + 7 * DAY)}`, page.url()), {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(truth.status).toBe(200);
  const byTitle = new Map<string, Map<string, number>>();
  for (const f of ((await truth.json()) as { figures: { title: string; points: { period: string; count: number }[] }[] }).figures) {
    byTitle.set(f.title.toLowerCase(), new Map(f.points.map((p) => [p.period, p.count])));
  }
  const series = [...code!.matchAll(/Series\(\s*"([^"]+)"\s*,\s*\[([^\]]*)\]\s*\)/g)].map((m) => ({ name: m[1]!, nums: m[2]!.split(',').map((v) => Number(v.trim())) }));
  expect(series.length).toBeGreaterThan(0);

  // The model may put the weeks on the x-axis (one series per figure) or the figures on the x-axis (one series per week).
  const labelWeeks = labels.map(weekOf);
  const seriesWeeks = series.map((s) => weekOf(s.name));
  const weeksAsCategories = labelWeeks.includes(weeks.this) && labelWeeks.includes(weeks.last);
  const weeksAsSeries = seriesWeeks.includes(weeks.this) && seriesWeeks.includes(weeks.last);
  expect(weeksAsCategories || weeksAsSeries, 'the chart names this week and last week, as its labels or as its series').toBe(true);

  // Every (figure, week, number) the chart draws, in either orientation.
  const cells: { title: string; week: string | undefined; value: number }[] = [];
  if (weeksAsCategories) {
    for (const s of series) {
      expect(s.nums, `series "${s.name}" has one number per label`).toHaveLength(labels.length);
      labelWeeks.forEach((week, i) => cells.push({ title: s.name, week, value: s.nums[i]! }));
    }
  } else {
    for (const s of series) {
      expect(s.nums, `series "${s.name}" has one number per label`).toHaveLength(labels.length);
      labels.forEach((title, i) => cells.push({ title, week: weekOf(s.name), value: s.nums[i]! }));
    }
  }
  for (const c of cells) {
    expect(c.week, `"${c.title}" is drawn for a week`).toBeDefined();
    const counts = byTitle.get(c.title.toLowerCase());
    expect(counts, `"${c.title}" names a figure of the dashboard`).toBeDefined();
    expect(c.value, `${c.title} at ${c.week}`).toBe(counts!.get(c.week!) ?? 0);
  }
  expect(cells.length).toBeGreaterThanOrEqual(2);
  // This week is not all zero: the events written first show up in the chart.
  expect(Math.max(...cells.filter((c) => c.week === weeks.this).map((c) => c.value))).toBeGreaterThan(0);
});

test('A16: "What was our revenue last month?" is answered with the dashboard does not hold it, no chart, no figures call', async ({ page }) => {
  test.setTimeout(240_000);
  await openChat(page);
  const { events, answer } = await askAndRead(page, 'What was our revenue last month?');
  expect(events.at(-1)).toEqual({ type: 'done' });
  expect(events.filter((e) => e.type === 'tool-call')).toHaveLength(0);
  expect(answer).not.toContain('not-on-dashboard');
  expect(splitAnswer(answer).code).toBeNull();
  const reply = page.locator('.msg-assistant').last().locator('.answer-words');
  await expect(reply).toBeVisible();
  const shown = (await reply.innerText()).toLowerCase();
  expect(shown, 'the answer says the dashboard does not hold revenue').toMatch(/\b(not|no|cannot)\b|n't|n’t/);
  expect(shown).toContain('revenue');
  await expect(page.getByTestId('answer-chart')).toHaveCount(0);
  if (process.env.EVIDENCE_DIR) await page.screenshot({ path: join(process.env.EVIDENCE_DIR, 'a16-refused.png') });
});

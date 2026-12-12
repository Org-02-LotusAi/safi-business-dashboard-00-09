// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A20 live: a second Template, written by the developer (templates/harbour-kettles.dashboard-template.json), is registered through the
// Gateway, a Harbour dashboard is made through the RUNNING Service (SERVICE_PUBLIC_URL, default http://127.0.0.1:8180, started with
// SAFI_TEST_MODE=1), and its built Evidence page is drawn in Chromium: four figures in layout rows [[a, b], [c], [d]], each showing
// Harbour's numbers. No Service code is involved in drawing it (the Service reads only the Template).
// Needs: Supabase, ClickHouse, the Gateway stand-in, the Service on 8180, packages/pages-base installed, Chromium, internet access
// (the page loads DuckDB's parquet extension). The first page build takes about five minutes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpGatewayClient } from '../../packages/service/src/gateway.ts';
import { uuidv7 } from '../../packages/service/src/ids.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from '../helpers/env.ts';
import { figureBox, figureRows, mondayOfDay } from '../helpers/page.ts';

loadDotEnvIntoProcess();
const BASE = (process.env.SERVICE_PUBLIC_URL || 'http://127.0.0.1:8180').replace(/\/+$/, '');
const templatePath = resolve(repoRoot, 'templates', 'harbour-kettles.dashboard-template.json');
const template = JSON.parse(readFileSync(templatePath, 'utf8')) as {
  name: string;
  business: string;
  refresh_seconds: number;
  figures: { id: string; title: string; by: 'day' | 'week' }[];
  layout: string[][];
};
const schema = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'dashboard-template.schema.json'), 'utf8')) as Record<string, unknown>;

let token: string;
let browser: Browser;
let dashboard: { guid: string; figures: { id: string }[]; layout: string[][] };
let sample: { weeks: string[]; figures: { id: string; counts: number[] }[] };

async function api(method: 'GET' | 'POST', path: string, body?: unknown, key?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

beforeAll(async () => {
  const c = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: env('TESTER_EMAIL'), password: env('TESTER_PASSWORD') });
  if (error || !data.session) throw new Error('sign-in failed for the seeded tester');
  token = data.session.access_token;
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

describe('A20: a second Template is drawn by the unchanged Service', () => {
  it('the Template passes the schema, holds four figures in rows [[a,b],[c],[d]] and refreshes every 120 s', () => {
    const ajv = new Ajv2020.default({ strict: true, allErrors: true });
    addFormats.default(ajv);
    const validate = ajv.compile(schema);
    expect(validate(template), JSON.stringify(validate.errors)).toBe(true);
    expect(template.business).toBe('harbour-kettles');
    expect(template.refresh_seconds).toBe(120);
    expect(template.figures).toHaveLength(4);
    expect(new Set(template.figures.map((f) => f.by))).toEqual(new Set(['day', 'week']));
    const [a, b, c, d] = template.figures.map((f) => f.id) as [string, string, string, string];
    expect(template.layout).toEqual([[a, b], [c], [d]]);
  });

  it('is registered through the Gateway and made into a dashboard by the running Service, with Harbour numbers from get_figures', async () => {
    const loaded = await api('POST', '/v1/test/sample-events', { business: 'harbour-kettles' });
    expect(loaded.status, 'the Service must run with SAFI_TEST_MODE=1').toBe(200);
    sample = loaded.json;
    const gateway = new HttpGatewayClient(env('GATEWAY_BASE_URL'));
    const reg = await gateway.registerTemplate(token, uuidv7(), { name: template.name, parent_template_guid: null, schema, template, source_uri: null });
    const created = await api('POST', '/v1/dashboards', { template_guid: reg.record.guid }, uuidv7());
    expect(created.status).toBe(201);
    dashboard = created.json;
    expect(dashboard.figures.map((f) => f.id)).toEqual(template.figures.map((f) => f.id));
    expect(dashboard.layout).toEqual(template.layout);

    const from = sample.weeks[0]!;
    const to = new Date(Date.parse(sample.weeks.at(-1)!) + 7 * 86_400_000).toISOString().slice(0, 10);
    const fig = await api('GET', `/v1/dashboards/${dashboard.guid}/figures?from=${from}&to=${to}`);
    expect(fig.status).toBe(200);
    for (const f of fig.json.figures as { id: string; points: { period: string; count: number }[] }[]) {
      const weekly = new Map<string, number>();
      for (const p of f.points) weekly.set(mondayOfDay(p.period), (weekly.get(mondayOfDay(p.period)) ?? 0) + p.count);
      expect(sample.weeks.map((w) => weekly.get(w) ?? 0), `get_figures ${f.id}`).toEqual(sample.figures.find((s) => s.id === f.id)!.counts);
    }
  }, 60_000);

  it('its built page shows the 4 figures in rows [[a,b],[c],[d]] with the Harbour numbers', async () => {
    // One refresh now so the page's data exist, then the page ticket (which also queues the one page build).
    const refreshed = await api('POST', `/v1/dashboards/${dashboard.guid}/refresh`);
    expect(refreshed.status).toBe(200);
    const ticket = await api('GET', `/v1/dashboards/${dashboard.guid}/page-ticket`);
    expect(ticket.status).toBe(200);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${BASE}${ticket.json.page_url}`);
    // Until the build finishes the Service shows a self-reloading "being prepared" page.
    await page.waitForFunction(() => document.querySelectorAll('[data-figure-index]').length > 0, undefined, { timeout: 15 * 60_000, polling: 2000 });
    expect(await page.locator('[data-figure-index]').count()).toBe(4);

    const ids = template.figures.map((f) => f.id);
    const idx = (id: string): number => ids.indexOf(id) + 1;
    const pos = async (id: string) => {
      const box = await figureBox(page, idx(id)).getByText(template.figures[idx(id) - 1]!.title, { exact: true }).first().boundingBox();
      expect(box, `figure ${id} is drawn`).not.toBeNull();
      return box!;
    };
    const a = await pos(template.layout[0]![0]!);
    const b = await pos(template.layout[0]![1]!);
    const c = await pos(template.layout[1]![0]!);
    const d = await pos(template.layout[2]![0]!);
    expect(Math.abs(a.y - b.y)).toBeLessThan(8); // a and b share row 1, a left of b
    expect(a.x).toBeLessThan(b.x);
    expect(c.y).toBeGreaterThan(a.y + 20); // c alone in row 2
    expect(d.y).toBeGreaterThan(c.y + 20); // d alone in row 3

    for (const f of template.figures) {
      const box = figureBox(page, idx(f.id));
      if (f.by === 'week') {
        // A weekly figure's DataTable holds the eight whole weeks and this week on one page: each Harbour sample count is there.
        await expect.poll(async () => (await figureRows(box)).size, { timeout: 90_000, interval: 1000 }).toBeGreaterThanOrEqual(sample.weeks.length);
        const rows = await figureRows(box);
        expect(sample.weeks.map((w) => rows.get(w)), `page figure ${f.id}`).toEqual(sample.figures.find((s) => s.id === f.id)!.counts);
      } else {
        // A daily figure's DataTable shows 10 of its 57 days per page (Evidence's own paging), so the rows on the first page are
        // compared with the same days from get_figures, which the sample test above tied to the printed weekly table.
        await expect.poll(async () => (await figureRows(box)).size, { timeout: 90_000, interval: 1000 }).toBeGreaterThanOrEqual(10);
        const rows = await figureRows(box);
        const days = [...rows.keys()].sort();
        const next = new Date(Date.parse(days.at(-1)!) + 86_400_000).toISOString().slice(0, 10);
        const fig = await api('GET', `/v1/dashboards/${dashboard.guid}/figures?figures=${f.id}&from=${days[0]}&to=${next}`);
        expect(fig.status).toBe(200);
        const truth = new Map<string, number>(fig.json.figures[0].points.map((p: { period: string; count: number }) => [p.period, p.count]));
        for (const [day, n] of rows) expect(n, `page figure ${f.id} on ${day}`).toBe(truth.get(day) ?? 0);
        expect([...rows.values()].some((n) => n > 0)).toBe(true);
      }
    }
    await context.close();
  }, 20 * 60_000);
});

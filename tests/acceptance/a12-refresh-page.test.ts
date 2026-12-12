// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A12 live: one new lead.added event, and within refresh_seconds (60) the Enquiries figure for this week rises by one, both in
// get_figures and in the served Evidence page (Chromium loading /pages/<slug>/ with the owner's page cookie).
// Needs: the stack (Supabase, ClickHouse), the Gateway stand-in (npm run gateway:standin), packages/pages-base installed
// (npm run pages:install) and Chromium for Playwright. The viewer's browser loads DuckDB's parquet extension from
// extensions.duckdb.org, so this test needs internet access.
// The first run builds the tester's Lotus dashboard page (about 5 minutes); later runs reuse a dashboard whose page is built.
// The Service runs in process (buildApp + listen on a free port) with a real PageService. It writes one ok lead.added
// event into lotus-ai-works (sample_writer, test mode); it truncates nothing. Credentials come from .env and are never printed.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../packages/service/src/app.ts';
import { supabaseAuthenticator } from '../../packages/service/src/auth.ts';
import { canonicalJson, sha256Hex } from '../../packages/service/src/canonical.ts';
import { sampleWriterClient } from '../../packages/service/src/clickhouse.ts';
import { businessConfig } from '../../packages/service/src/config.ts';
import { completeEvent, toRow } from '../../packages/service/src/events.ts';
import { HttpGatewayClient } from '../../packages/service/src/gateway.ts';
import { uuidv7 } from '../../packages/service/src/ids.ts';
import { PageService } from '../../packages/service/src/pages.ts';
import { pageWindow } from '../../packages/service/src/schedule.ts';
import { ServiceRoleStore, SupabaseDashboardStore, type DashboardRow } from '../../packages/service/src/store.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from '../helpers/env.ts';

loadDotEnvIntoProcess();
process.env.SAFI_TEST_MODE = '1';
const SUPABASE_URL = env('SUPABASE_URL');
const ANON = env('SUPABASE_ANON_KEY');
const lotusTemplate = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as Record<string, any>;
const templateSchema = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'dashboard-template.schema.json'), 'utf8')) as Record<string, unknown>;
const ENQUIRIES_INDEX = 2; // figure_2: the second figure of the Lotus Template

const t0 = Date.now();
const note = (msg: string): void => console.log(`[A12 +${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);
const log = {
  info: (o: object, m: string) => note(`${m} ${JSON.stringify(o)}`),
  warn: (o: object, m: string) => note(`WARN ${m} ${JSON.stringify(o)}`),
  error: (o: object, m: string) => note(`ERROR ${m} ${JSON.stringify(o)}`),
};

let app: FastifyInstance;
let pages: PageService;
let base: string;
let token: string;
let browser: Browser;
let row: DashboardRow;

async function api(method: 'GET' | 'POST', path: string, body?: unknown, key?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const r = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

/** This week's Enquiries count from get_figures. */
async function figuresNow(): Promise<number> {
  const w = pageWindow('week', new Date());
  const r = await api('GET', `/v1/dashboards/${row.instance_guid}/figures?figures=enquiries&from=${w.from}&to=${w.to}`);
  expect(r.status).toBe(200);
  const points = r.json.figures[0].points as { period: string; count: number }[];
  return points[points.length - 1]!.count;
}

/** The Enquiries BigValue ("This week") as the page draws it, waiting for the browser to run the page's queries. */
async function pageValue(page: Page): Promise<number> {
  const sel = `[data-figure-index="${ENQUIRIES_INDEX}"]`;
  const handle = await page.waitForFunction(
    (s) => {
      const el = document.querySelector(s) as HTMLElement | null;
      const m = el ? /This week\s*([\d,]+)/.exec(el.innerText) : null;
      return m ? m[1] : null;
    },
    sel,
    { timeout: 60_000, polling: 250 },
  );
  return Number(String(await handle.jsonValue()).replace(/,/g, ''));
}

beforeAll(async () => {
  const c = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: env('TESTER_EMAIL'), password: env('TESTER_PASSWORD') });
  if (error || !data.session) throw new Error('sign-in failed for the seeded tester');
  token = data.session.access_token;

  const serviceStore = new ServiceRoleStore(SUPABASE_URL, env('SUPABASE_SERVICE_ROLE_KEY'));
  pages = new PageService({ store: serviceStore, log, eagerBuild: true });
  const gateway = new HttpGatewayClient(env('GATEWAY_BASE_URL'));
  app = buildApp({
    authenticate: supabaseAuthenticator(SUPABASE_URL, ANON),
    gateway,
    store: new SupabaseDashboardStore(SUPABASE_URL, ANON, env('SUPABASE_SERVICE_ROLE_KEY')),
    publicUrl: 'http://127.0.0.1:8180',
    pages,
    pageTicketSecret: env('PAGE_TICKET_SECRET'),
    testMode: () => true,
    logger: false,
  }).app;
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  // Reuse the tester's Lotus dashboard whose page is already built, else make one (its page is then built: ~5 minutes).
  const { data: mine, error: e2 } = await c
    .from('dashboards')
    .select('instance_guid, slug, created_at')
    .eq('business', 'lotus-ai-works')
    .eq('template_sha256', sha256Hex(canonicalJson(lotusTemplate)))
    .order('created_at', { ascending: false });
  if (e2) throw new Error('reading the tester dashboards failed');
  const built = (mine ?? []).find((d: { slug: string }) => existsSync(join(pages.root, d.slug, 'site.json')));
  let guid: string;
  if (built) {
    guid = built.instance_guid;
    note(`reusing dashboard ${guid} (page already built)`);
  } else {
    const reg = await gateway.registerTemplate(token, uuidv7(), { name: lotusTemplate.name, parent_template_guid: null, schema: templateSchema, template: lotusTemplate, source_uri: null });
    const created = await api('POST', '/v1/dashboards', { template_guid: reg.record.guid }, uuidv7());
    expect(created.status).toBe(201);
    guid = created.json.guid;
    note(`created dashboard ${guid}; its page is being built`);
  }
  const r = await serviceStore.get(guid);
  if (!r) throw new Error('dashboard row missing');
  row = r;
  pages.track(row, 0);
  await pages.requestPage(row.slug);
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await pages?.stop();
});

describe('A12 It changes', () => {
  it('one new lead.added: within refresh_seconds Enquiries rises by one in get_figures and in the served page', async () => {
    expect(row.refresh_seconds).toBe(60);
    // Wait for the page's one build (only the first run builds).
    while (!(await pages.siteDir(row.slug))) {
      if (Date.now() - t0 > 20 * 60_000) throw new Error('the page was not built within 20 minutes');
      await new Promise((r) => setTimeout(r, 5000));
    }
    note('page site is ready');
    // One cycle now so the page's data are current (and the data folder exists).
    const first = await api('POST', `/v1/dashboards/${row.instance_guid}/refresh`);
    expect(first.status).toBe(200);
    note(`refresh_dashboard took ${first.json.ms} ms`);

    const context = await browser.newContext();
    const page = await context.newPage();
    const external = new Set<string>();
    page.on('request', (q) => {
      if (!q.url().startsWith(base)) external.add(new URL(q.url()).host);
    });
    const ticket = await api('GET', `/v1/dashboards/${row.instance_guid}/page-ticket`);
    expect(ticket.status).toBe(200);
    await page.goto(`${base}${ticket.json.page_url}`);
    expect(new URL(page.url()).search).toBe(''); // the ticket was swapped for the cookie
    const before = await figuresNow();
    const pageBefore = await pageValue(page);
    note(`before: get_figures ${before}, page ${pageBefore}`);
    expect(pageBefore).toBe(before);

    // Write one ok lead.added event now.
    const writer = sampleWriterClient(businessConfig('lotus-ai-works').database);
    const event = completeEvent({
      service: 'safi-sales', name: 'lead.added', outcome: 'ok', template_guid: null, instance_guid: null, actor_guid: null, trace_id: null,
      data: { lead_guid: uuidv7() },
    });
    await writer.insert({ table: 'events', values: [toRow(event)], format: 'JSONEachRow' });
    await writer.close();
    const written = Date.now();
    note('one lead.added written');

    expect(await figuresNow()).toBe(before + 1);
    note(`get_figures shows ${before + 1} after ${Date.now() - written} ms`);

    // As the web view does: watch last_refreshed_at, reload the page when it changes, read the figure.
    let last = (await api('GET', `/v1/dashboards/${row.instance_guid}`)).json.last_refreshed_at as string | null;
    let shown = pageBefore;
    let dataAt = 0;
    let drawnAt = 0;
    while (shown !== before + 1 && Date.now() - written < 90_000) {
      await new Promise((r) => setTimeout(r, 500));
      const now = (await api('GET', `/v1/dashboards/${row.instance_guid}`)).json.last_refreshed_at as string | null;
      if (now === last) continue;
      last = now;
      await page.reload();
      shown = await pageValue(page);
      if (shown === before + 1) {
        dataAt = Date.parse(now!) - written;
        drawnAt = Date.now() - written; // the figure as drawn in Chromium
      }
      note(`last_refreshed_at changed; page shows ${shown}`);
    }
    const renderedAfter = Date.now() - written;
    note(`page shows ${shown}: data refreshed ${dataAt} ms after the event, drawn ${renderedAfter} ms after it`);
    note(`external hosts the page loaded from: ${[...external].join(', ') || 'none'}`);
    expect(shown).toBe(before + 1);
    expect(dataAt).toBeGreaterThan(0);
    expect(dataAt).toBeLessThanOrEqual(row.refresh_seconds * 1000);
    // The drawn figure, not just the data, is within refresh_seconds of the event (the schedule keeps RENDER_MARGIN_S for drawing).
    expect(drawnAt).toBeGreaterThan(0);
    expect(drawnAt).toBeLessThanOrEqual(row.refresh_seconds * 1000);
    await context.close();
  }, 25 * 60_000);
});

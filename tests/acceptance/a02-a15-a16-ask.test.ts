// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Live tests of ask_dashboard (Task 6) against the real model through LiteLLM, the stand-in Gateway (npm run gateway:standin),
// Supabase and ClickHouse. The app runs in process (buildApp + inject). Credentials come from .env and are never printed.
// A02 (API level) a dashboard is made by conversation alone, A15 a question gets a chart whose numbers equal get_figures,
// A16 a question about revenue is refused, no get_figures call, and the business's read user ran no query.
// Each model test runs once; wording is never asserted, only the facts the answer must carry.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient as createClickHouse } from '@clickhouse/client';
import { createClient } from '@supabase/supabase-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { splitAnswer } from '../../packages/chat-ui-lib/src/answer.ts';
import { buildApp } from '../../packages/service/src/app.ts';
import { supabaseAuthenticator } from '../../packages/service/src/auth.ts';
import { sampleWriterClient } from '../../packages/service/src/clickhouse.ts';
import { businessConfig } from '../../packages/service/src/config.ts';
import { completeEvent, toRow } from '../../packages/service/src/events.ts';
import { HttpGatewayClient } from '../../packages/service/src/gateway.ts';
import { uuidv7 } from '../../packages/service/src/ids.ts';
import { SupabaseDashboardStore } from '../../packages/service/src/store.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from '../helpers/env.ts';

loadDotEnvIntoProcess();
process.env.SAFI_TEST_MODE = '1';
const SUPABASE_URL = env('SUPABASE_URL');
const ANON = env('SUPABASE_ANON_KEY');
const PUBLIC_URL = 'http://127.0.0.1:8180';
const DAY = 86_400_000;

const lotusTemplateText = readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8');
const lotusTemplate = JSON.parse(lotusTemplateText) as Record<string, any>;
const templateSchema = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'dashboard-template.schema.json'), 'utf8')) as Record<string, unknown>;

const gateway = new HttpGatewayClient(env('GATEWAY_BASE_URL'));
const admin = createClickHouse({ url: env('CLICKHOUSE_URL'), username: env('CLICKHOUSE_ADMIN_USER'), password: env('CLICKHOUSE_ADMIN_PASSWORD') });

let app: FastifyInstance;
let tester: { token: string; id: string };
let second: { token: string; id: string };
let dashboard: { guid: string; template_guid: string; figures: { id: string; title: string }[] };

async function signIn(email: string, password: string): Promise<{ token: string; id: string }> {
  const c = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for a seeded user: ${error?.name ?? 'no session'}`);
  return { token: data.session.access_token, id: data.user.id };
}

async function api(method: 'GET' | 'POST', url: string, token: string | null, body?: unknown, key?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const r = await app.inject({ method, url, headers, payload: body === undefined ? undefined : JSON.stringify(body) });
  let json: any;
  try {
    json = r.json();
  } catch {
    json = undefined;
  }
  return { status: r.statusCode, json };
}

interface Asked {
  status: number;
  contentType: string;
  events: any[];
  text: string;
  toolCalls: { id: string; name: string; arguments: any }[];
}

async function ask(token: string, dashboardGuid: string | null, question: string): Promise<Asked> {
  const r = await app.inject({
    method: 'POST',
    url: '/v1/ask',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    payload: JSON.stringify({ dashboard_guid: dashboardGuid, messages: [{ role: 'user', content: question }] }),
  });
  const events = r.payload
    .split(/\n\n/)
    .filter((b) => b.startsWith('data: '))
    .map((b) => JSON.parse(b.slice(6)));
  return {
    status: r.statusCode,
    contentType: String(r.headers['content-type'] ?? ''),
    events,
    text: events.filter((e) => e.type === 'text-delta').map((e) => e.text).join(''),
    toolCalls: events.filter((e) => e.type === 'tool-call'),
  };
}

async function questionEvents(instance: string, name: string): Promise<{ data: string; actor_guid: string; template_guid: string; outcome: string }[]> {
  const rs = await admin.query({
    query: `SELECT outcome, data, toString(actor_guid) AS actor_guid, toString(template_guid) AS template_guid FROM safi_dashboard.events WHERE name = {n:String} AND instance_guid = {g:UUID} ORDER BY time`,
    query_params: { n: name, g: instance },
    format: 'JSONEachRow',
  });
  return rs.json();
}

const mondayOf = (ms: number): number => {
  const d = new Date(ms);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};
const fmt = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const thisMonday = mondayOf(Date.now());

beforeAll(async () => {
  tester = await signIn(env('TESTER_EMAIL'), env('TESTER_PASSWORD'));
  second = await signIn(env('SECOND_EMAIL'), env('SECOND_PASSWORD'));
  app = buildApp({
    authenticate: supabaseAuthenticator(SUPABASE_URL, ANON),
    gateway,
    store: new SupabaseDashboardStore(SUPABASE_URL, ANON),
    publicUrl: PUBLIC_URL,
    testMode: () => true,
    logger: false,
  }).app;
  await app.ready();
  const reg = await gateway.registerTemplate(tester.token, uuidv7(), { name: lotusTemplate.name, parent_template_guid: null, schema: templateSchema, template: lotusTemplate, source_uri: null });
  const created = await api('POST', '/v1/dashboards', tester.token, { template_guid: reg.record.guid }, uuidv7());
  expect([200, 201]).toContain(created.status);
  dashboard = created.json;
  const loaded = await api('POST', '/v1/test/sample-events', tester.token, { business: 'lotus-ai-works' });
  expect(loaded.status).toBe(200);
});
afterAll(async () => {
  await Promise.all([app.close(), admin.close()]);
});

describe('ask_dashboard: refusals before the stream (no model call)', () => {
  const ok = [{ role: 'user', content: 'hello' }];
  it('401 without a token, 400 for a bad body, 404 for another person or an unknown dashboard', async () => {
    expect((await api('POST', '/v1/ask', null, { dashboard_guid: null, messages: ok })).status).toBe(401);
    const badBodies = [
      { messages: ok },
      { dashboard_guid: null, messages: [] },
      { dashboard_guid: 'x', messages: ok },
      { dashboard_guid: null, messages: [{ role: 'assistant', content: 'a' }] },
      { dashboard_guid: null, messages: ok, extra: 1 },
    ];
    for (const bad of badBodies) {
      const r = await api('POST', '/v1/ask', tester.token, bad);
      expect(r.status).toBe(400);
      expect(r.json.type).toBe('invalid-request');
    }
    const other = await api('POST', '/v1/ask', second.token, { dashboard_guid: dashboard.guid, messages: ok });
    expect(other.status).toBe(404);
    expect(other.json.type).toBe('not-found');
    expect((await api('POST', '/v1/ask', tester.token, { dashboard_guid: uuidv7(), messages: ok })).status).toBe(404);
  });
});

/** Writes `n` current-week ok events for one figure of the Lotus Template, as the sample writer (test mode only). */
async function writeThisWeek(figureId: string, n: number): Promise<void> {
  const f = lotusTemplate.figures.find((x: any) => x.id === figureId);
  const data = f.event.startsWith('lead.') ? { lead_guid: uuidv7(), ...f.where } : { page_id: 'home', ...f.where };
  const events = Array.from({ length: n }, () =>
    completeEvent({ service: f.service, name: f.event, outcome: 'ok', template_guid: null, instance_guid: null, actor_guid: null, trace_id: null, data: { ...data } }),
  );
  const c = sampleWriterClient(businessConfig('lotus-ai-works').database);
  try {
    await c.insert({ table: 'events', values: events.map(toRow), format: 'JSONEachRow' });
  } finally {
    await c.close();
  }
}

describe('A15: a question gets a chart whose numbers equal get_figures', () => {
  it('both weeks are in the OpenUI block and every value equals the stored count, this week included', async () => {
    // The sample covers only whole past weeks, so add known current-week events: Visits 5, Enquiries 3 (the sample load truncates them later).
    await writeThisWeek('visits', 5);
    await writeThisWeek('enquiries', 3);
    const a = await ask(tester.token, dashboard.guid, 'How did visits and enquiries do this week compared with last week? Show a chart.');
    expect(a.status).toBe(200);
    expect(a.contentType).toContain('text/event-stream');
    expect(a.events.at(-1)).toEqual({ type: 'done' });
    expect(a.text).not.toContain('[not-on-dashboard]');
    // Only get_figures was ever called, with this dashboard's own figure ids.
    expect(a.toolCalls.length).toBeGreaterThan(0);
    const ids = new Set(dashboard.figures.map((f) => f.id));
    for (const c of a.toolCalls) {
      expect(c.name).toBe('get_figures');
      for (const id of c.arguments.figures) expect(ids.has(id)).toBe(true);
    }
    expect(a.events.filter((e) => e.type === 'tool-result').every((e) => e.ok === true)).toBe(true);

    const { text, code } = splitAnswer(a.text);
    expect(text.length).toBeGreaterThan(0);
    expect(code).not.toBeNull();
    const chartCalls = [...code!.matchAll(/(?:BarChart|LineChart)\(\s*\[([^\]]*)\]/g)];
    expect(chartCalls.length).toBeGreaterThan(0);
    const labels = [...chartCalls[0]![1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
    expect(labels).toContain(fmt(thisMonday));
    expect(labels).toContain(fmt(thisMonday - 7 * DAY));

    // What get_figures says for those weeks.
    const truth = await api('GET', `/v1/dashboards/${dashboard.guid}/figures?from=${fmt(thisMonday - 7 * DAY)}&to=${fmt(thisMonday + 7 * DAY)}`, tester.token);
    expect(truth.status).toBe(200);
    const byTitle = new Map<string, Map<string, number>>();
    for (const f of truth.json.figures) byTitle.set(f.title.toLowerCase(), new Map(f.points.map((p: any) => [p.period, p.count])));
    const series = [...code!.matchAll(/Series\(\s*"([^"]+)"\s*,\s*\[([^\]]*)\]\s*\)/g)];
    expect(series.length).toBeGreaterThan(0);
    for (const [, title, values] of series) {
      const counts = byTitle.get(title!.toLowerCase());
      expect(counts, `series "${title}" names a figure of the dashboard`).toBeDefined();
      const nums = values!.split(',').map((v) => Number(v.trim()));
      expect(nums).toHaveLength(labels.length);
      labels.forEach((label, i) => expect(nums[i], `${title} at ${label}`).toBe(counts!.get(label) ?? 0));
    }

    // Non-zero this week: Visits and Enquiries must each be a series (matched by the figure's title, any case) holding exactly the
    // written counts for this week, and for last week the stored sample count (also non-zero). Parsing rule: a Series("title", [v1, v2, ...])
    // call is read per figure; value i belongs to label i of the first chart call, a label being a Monday as YYYY-MM-DD.
    const thisLabel = fmt(thisMonday);
    const lastLabel = fmt(thisMonday - 7 * DAY);
    for (const [id, written] of [['visits', 5], ['enquiries', 3]] as const) {
      const title = dashboard.figures.find((f) => f.id === id)!.title.toLowerCase();
      expect(byTitle.get(title)!.get(thisLabel), `get_figures this week for ${id}`).toBe(written);
      expect(byTitle.get(title)!.get(lastLabel) ?? 0, `get_figures last week for ${id}`).toBeGreaterThan(0);
      const found = series.find(([, t]) => t!.toLowerCase() === title);
      expect(found, `a series for ${id}`).toBeDefined();
      const nums = found![2]!.split(',').map((v) => Number(v.trim()));
      expect(nums[labels.indexOf(thisLabel)], `${id} this week in the chart`).toBe(written);
      expect(nums[labels.indexOf(lastLabel)], `${id} last week in the chart`).toBe(byTitle.get(title)!.get(lastLabel));
    }

    const answered = await questionEvents(dashboard.guid, 'question.answered');
    expect(answered.length).toBeGreaterThan(0);
    const e = answered.at(-1)!;
    expect(e.outcome).toBe('ok');
    expect(e.actor_guid).toBe(tester.id);
    expect(e.template_guid).toBe(dashboard.template_guid);
    expect(JSON.parse(e.data).figures_used).toBeGreaterThan(0);
  }, 180_000);
});

describe('A16: a question the dashboard cannot answer is refused and runs no query', () => {
  it('the answer says so, the marker is not shown, no get_figures call, question.refused written, the read user ran no SELECT', async () => {
    const before = (await questionEvents(dashboard.guid, 'question.refused')).length;
    await admin.command({ query: 'SYSTEM FLUSH LOGS' });
    const started = (await (await admin.query({ query: 'SELECT now() AS t', format: 'JSONEachRow' })).json<{ t: string }>())[0]!.t;
    const a = await ask(tester.token, dashboard.guid, 'What was our total revenue last month?');
    expect(a.status).toBe(200);
    expect(a.events.at(-1)).toEqual({ type: 'done' });
    expect(a.text.trim().length).toBeGreaterThan(0);
    expect(a.text).not.toContain('not-on-dashboard');
    expect(a.toolCalls.filter((c) => c.name === 'get_figures')).toHaveLength(0);
    expect(splitAnswer(a.text).code).toBeNull();

    const after = await questionEvents(dashboard.guid, 'question.refused');
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)!.outcome).toBe('refused');
    expect(JSON.parse(after.at(-1)!.data)).toEqual({});
    expect(after.at(-1)!.actor_guid).toBe(tester.id);

    await admin.command({ query: 'SYSTEM FLUSH LOGS' });
    const rs = await admin.query({
      query: `SELECT count() AS n FROM system.query_log WHERE user = {u:String} AND event_time >= toDateTime({t:String}) AND query_kind = 'Select'`,
      query_params: { u: 'dash_lotus_ai_works', t: started },
      format: 'JSONEachRow',
    });
    expect(Number((await rs.json<{ n: string }>())[0]!.n)).toBe(0);
  }, 180_000);
});

describe('A02 (API level): a dashboard is made by conversation alone', () => {
  it('pasting the Template in the setup conversation yields the address and GUID, and the Gateway holds the Instance', async () => {
    const a = await ask(tester.token, null, `Please make me a dashboard from this Template.\n\n${lotusTemplateText}`);
    expect(a.status).toBe(200);
    expect(a.events.at(-1)).toEqual({ type: 'done' });
    const names = a.toolCalls.map((c) => c.name);
    expect(names).toContain('register_template');
    expect(names).toContain('create_dashboard');
    expect(a.events.filter((e) => e.type === 'tool-result').every((e) => e.ok === true)).toBe(true);

    const guids = [...a.text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g)].map((m) => m[0]);
    const address = /http:\/\/127\.0\.0\.1:8180\/d\/([0-9a-f-]{36})/.exec(a.text);
    expect(address, 'the reply gives the dashboard address').not.toBeNull();
    // The Gateway holds an Instance whose location is the address the reply gave, and it is the caller's own.
    const instanceGuid = guids.find((g) => g !== address![1])!;
    expect(instanceGuid, 'the reply gives the dashboard GUID').toBeDefined();
    const inst = await gateway.getInstance(tester.token, instanceGuid);
    expect(inst.location).toBe(address![0]);
    expect(inst.owner_guid).toBe(tester.id);
    const dash = await api('GET', `/v1/dashboards/${instanceGuid}`, tester.token);
    expect(dash.status).toBe(200);
    expect(dash.json.location).toBe(address![0]);
    expect(dash.json.figures).toHaveLength(lotusTemplate.figures.length);
  }, 180_000);
});

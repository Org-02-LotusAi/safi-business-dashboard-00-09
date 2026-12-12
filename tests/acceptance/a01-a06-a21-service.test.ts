// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Live tests of the Service HTTP (Task 5 part A) against the running stand-in Gateway (npm run gateway:standin), Supabase and ClickHouse.
// The app runs in process (buildApp + inject); every dependency is the real one except where a test says it substitutes the Gateway.
// Credentials come from .env and are never printed.
// A01 create via the Gateway, A03 repeat key, A04 new Template version, A05 owner only, A06 secret refused,
// A21 refusals (all one Problem shape), A17 (part 1) a dashboard shows its own business's numbers.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient as createClickHouse } from '@clickhouse/client';
import { createClient } from '@supabase/supabase-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../packages/service/src/app.ts';
import { supabaseAuthenticator } from '../../packages/service/src/auth.ts';
import { canonicalJson, sha256Hex } from '../../packages/service/src/canonical.ts';
import { GatewayError, HttpGatewayClient, type GatewayClient, type TemplateRecord } from '../../packages/service/src/gateway.ts';
import { uuidv7 } from '../../packages/service/src/ids.ts';
import { StoreError, SupabaseDashboardStore, type DashboardStore } from '../../packages/service/src/store.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from '../helpers/env.ts';

loadDotEnvIntoProcess();
process.env.SAFI_TEST_MODE = '1'; // loadSampleEvents has its own guard; the app's testMode dependency decides the route
const SUPABASE_URL = env('SUPABASE_URL');
const ANON = env('SUPABASE_ANON_KEY');
const GATEWAY = env('GATEWAY_BASE_URL');
const PUBLIC_URL = 'http://127.0.0.1:8180';

const lotusTemplate = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as Record<string, any>;
const templateSchema = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'dashboard-template.schema.json'), 'utf8')) as Record<string, unknown>;

/** The window the sample events cover: eight whole weeks before this week and the current week (from and to are required). */
function weekWindow(now = new Date()): string {
  const day = 86_400_000;
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monday = d.getTime() - ((d.getUTCDay() + 6) % 7) * day;
  const f = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  return `from=${f(monday - 56 * day)}&to=${f(monday + 7 * day)}`;
}
const WINDOW = weekWindow();

const gateway = new HttpGatewayClient(GATEWAY);
const store = new SupabaseDashboardStore(SUPABASE_URL, ANON, env('SUPABASE_SERVICE_ROLE_KEY'));
const authenticate = supabaseAuthenticator(SUPABASE_URL, ANON);
const service = createClient(SUPABASE_URL, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
const eventsReader = createClickHouse({
  url: env('CLICKHOUSE_URL'),
  username: 'safi_dashboard_writer',
  password: env('CLICKHOUSE_PASSWORD_SAFI_DASHBOARD_WRITER'),
  database: 'safi_dashboard',
});

const PROBLEM_TYPES = new Set([
  'invalid-request', 'template-fails-schema', 'hash-mismatch', 'secret-found', 'not-signed-in', 'not-allowed', 'not-found',
  'internal', 'layout-names-nothing', 'not-on-dashboard', 'test-mode-only', 'upstream-failed',
]);

async function signIn(email: string, password: string): Promise<{ token: string; id: string }> {
  const c = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for a seeded user: ${error?.name ?? 'no session'}`);
  return { token: data.session.access_token, id: data.user.id };
}

let tester: { token: string; id: string };
let second: { token: string; id: string };
let app: FastifyInstance;
let nonTestApp: FastifyInstance;

beforeAll(async () => {
  tester = await signIn(env('TESTER_EMAIL'), env('TESTER_PASSWORD'));
  second = await signIn(env('SECOND_EMAIL'), env('SECOND_PASSWORD'));
  app = buildApp({ authenticate, gateway, store, publicUrl: PUBLIC_URL, testMode: () => true, logger: false }).app;
  nonTestApp = buildApp({ authenticate, gateway, store, publicUrl: PUBLIC_URL, testMode: () => false, logger: false }).app;
  await Promise.all([app.ready(), nonTestApp.ready()]);
});
afterAll(async () => {
  await Promise.all([app.close(), nonTestApp.close(), eventsReader.close()]);
});

interface Res {
  status: number;
  type: string;
  json: any;
  text: string;
}
async function call(a: FastifyInstance, method: 'GET' | 'POST', url: string, token: string | null, body?: unknown, key?: string | null): Promise<Res> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const r = await a.inject({ method, url, headers, payload: body === undefined ? undefined : JSON.stringify(body) });
  let json: any;
  try {
    json = r.json();
  } catch {
    json = undefined;
  }
  return { status: r.statusCode, type: String(r.headers['content-type'] ?? ''), json, text: r.payload };
}

function expectProblem(r: Res, status: number, type: string): void {
  expect(r.status).toBe(status);
  expect(r.type).toContain('application/problem+json');
  expect(Object.keys(r.json).every((k) => ['type', 'title', 'status', 'errors'].includes(k))).toBe(true);
  expect(r.json.type).toBe(type);
  expect(PROBLEM_TYPES.has(r.json.type)).toBe(true);
  expect(typeof r.json.title).toBe('string');
  expect(r.json.status).toBe(status);
}

function expectDashboardShape(d: any): void {
  expect(Object.keys(d).sort()).toEqual(
    ['business', 'figures', 'guid', 'last_refreshed_at', 'layout', 'location', 'name', 'refresh_seconds', 'template_guid'],
  );
  expect(d.figures.every((f: any) => Object.keys(f).sort().join() === 'by,id,title')).toBe(true);
}

async function registerTemplate(template: Record<string, any>, parent: string | null = null, token = tester.token): Promise<TemplateRecord> {
  const r = await gateway.registerTemplate(token, uuidv7(), { name: template.name, parent_template_guid: parent, schema: templateSchema, template, source_uri: null });
  return r.record;
}

async function createDashboard(templateGuid: string, token = tester.token, key = uuidv7(), business?: string): Promise<{ res: Res; key: string }> {
  const body = business ? { template_guid: templateGuid, business } : { template_guid: templateGuid };
  return { res: await call(app, 'POST', '/v1/dashboards', token, body, key), key };
}

async function createdEvents(instanceGuid: string): Promise<{ outcome: string; data: string; actor_guid: string | null; template_guid: string | null }[]> {
  const rs = await eventsReader.query({
    query: `SELECT outcome, data, toString(actor_guid) AS actor_guid, toString(template_guid) AS template_guid FROM events WHERE name = 'dashboard.created' AND instance_guid = {g:UUID}`,
    query_params: { g: instanceGuid },
    format: 'JSONEachRow',
  });
  return rs.json();
}

let lotusRecord: TemplateRecord;
let first: any; // the first dashboard (six figures)
let firstKey: string;

describe('A01: create_dashboard registers the Instance through the Gateway', () => {
  it('201 with the Dashboard shape; the Gateway holds the Instance with the right location and hash; the event is written', async () => {
    lotusRecord = await registerTemplate(lotusTemplate);
    const { res, key } = await createDashboard(lotusRecord.guid);
    expect(res.status).toBe(201);
    expect(res.type).toContain('application/json');
    expectDashboardShape(res.json);
    first = res.json;
    firstKey = key;
    expect(first.template_guid).toBe(lotusRecord.guid);
    expect(first.business).toBe('lotus-ai-works');
    expect(first.name).toBe(lotusTemplate.name);
    expect(first.location).toBe(`${PUBLIC_URL}/d/${key}`);
    expect(first.refresh_seconds).toBe(lotusTemplate.refresh_seconds);
    expect(first.last_refreshed_at).toBeNull();
    expect(first.figures).toHaveLength(6);
    expect(first.layout).toEqual(lotusTemplate.layout);

    const inst = await gateway.getInstance(tester.token, first.guid);
    expect(inst.location).toBe(first.location);
    expect(inst.template_guid).toBe(lotusRecord.guid);
    expect(inst.owner_guid).toBe(tester.id);
    const configuration = { business: 'lotus-ai-works', template_guid: lotusRecord.guid, refresh_seconds: lotusTemplate.refresh_seconds };
    expect(inst.configuration).toEqual(configuration);
    expect(inst.configuration_hash).toBe(sha256Hex(canonicalJson(configuration)));

    const ev = await createdEvents(first.guid);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.outcome).toBe('ok');
    expect(JSON.parse(ev[0]!.data)).toEqual({ figures: 6 });
    expect(ev[0]!.actor_guid).toBe(tester.id);
    expect(ev[0]!.template_guid).toBe(lotusRecord.guid);
  });

  it('get_dashboard returns the same Dashboard', async () => {
    const r = await call(app, 'GET', `/v1/dashboards/${first.guid}`, tester.token);
    expect(r.status).toBe(200);
    expect(r.json).toEqual(first);
  });
});

describe('A03: the same Idempotency-Key makes one dashboard', () => {
  it('repeat returns 200 with the same Dashboard, one row, one event', async () => {
    const again = await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid }, firstKey);
    expect(again.status).toBe(200);
    expect(again.json).toEqual(first);
    const { data, error } = await service.from('dashboards').select('instance_guid').eq('instance_guid', first.guid);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(await createdEvents(first.guid)).toHaveLength(1);
  });
});

describe('A03 (stored row wins): a repeat answers from the stored row, not the new body', () => {
  it('same key with a different business returns the original dashboard unchanged', async () => {
    const again = await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid, business: 'harbour-kettles' }, firstKey);
    expect(again.status).toBe(200);
    expect(again.json).toEqual(first);
    expect(again.json.business).toBe('lotus-ai-works');
  });

  it('recovery: the Gateway stored the Instance but the Supabase insert failed; a retry with the same key stores the row once', async () => {
    let inserts = 0;
    const failingStore: DashboardStore = {
      forCaller: (token) => {
        const real = store.forCaller(token);
        return {
          ...real,
          insertOrGet: async (row, ownerId) => {
            inserts += 1;
            if (inserts === 1) throw new StoreError('saving a dashboard failed', 'injected');
            return real.insertOrGet(row, ownerId);
          },
        };
      },
    };
    const { app: a } = buildApp({ authenticate, gateway, store: failingStore, publicUrl: PUBLIC_URL, logger: false });
    const key = uuidv7();
    const body = { template_guid: lotusRecord.guid };
    const failed = await call(a, 'POST', '/v1/dashboards', tester.token, body, key);
    expectProblem(failed, 502, 'upstream-failed');
    const retry = await call(a, 'POST', '/v1/dashboards', tester.token, body, key);
    expect([200, 201]).toContain(retry.status);
    expectDashboardShape(retry.json);
    expect(retry.json.location).toBe(`${PUBLIC_URL}/d/${key}`);
    const { data, error } = await service.from('dashboards').select('instance_guid, template_sha256, template').eq('instance_guid', retry.json.guid);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0]!.template_sha256).toBe(sha256Hex(canonicalJson(data![0]!.template)));
    expect(await createdEvents(retry.json.guid)).toHaveLength(1);
    const third = await call(a, 'POST', '/v1/dashboards', tester.token, body, key);
    expect(third.status).toBe(200);
    expect(third.json).toEqual(retry.json);
    await a.close();
  });

  it('get_dashboard and get_figures make no Gateway call (the snapshot is in the row)', async () => {
    let calls = 0;
    const counting: GatewayClient = {
      getTemplate: async (...a) => (calls++, gateway.getTemplate(...a)),
      registerTemplate: async (...a) => (calls++, gateway.registerTemplate(...a)),
      registerInstance: async (...a) => (calls++, gateway.registerInstance(...a)),
      getInstance: async (...a) => (calls++, gateway.getInstance(...a)),
    };
    const { app: a } = buildApp({ authenticate, gateway: counting, store, publicUrl: PUBLIC_URL, logger: false });
    expect((await call(a, 'GET', `/v1/dashboards/${first.guid}`, tester.token)).json).toEqual(first);
    expect((await call(a, 'GET', `/v1/dashboards/${first.guid}/figures?${WINDOW}`, tester.token)).status).toBe(200);
    expect(calls).toBe(0);
    await a.close();
  });

  it('create_dashboard asks the Gateway with the caller token every time: after one user created from a Template, a user the Gateway refuses is still refused (no cache)', async () => {
    const tokens: string[] = [];
    const refusing: GatewayClient = {
      ...gateway,
      getTemplate: async (token, guid) => {
        tokens.push(token);
        if (token === second.token) throw new GatewayError(403, 'not-allowed', 'You may not read this Template.');
        return gateway.getTemplate(token, guid);
      },
      registerTemplate: (t, k, b) => gateway.registerTemplate(t, k, b),
      registerInstance: (t, k, b) => gateway.registerInstance(t, k, b),
      getInstance: (t, g) => gateway.getInstance(t, g),
    };
    const { app: a } = buildApp({ authenticate, gateway: refusing, store, publicUrl: PUBLIC_URL, logger: false });
    expect((await call(a, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid }, uuidv7())).status).toBe(201);
    expectProblem(await call(a, 'POST', '/v1/dashboards', second.token, { template_guid: lotusRecord.guid }, uuidv7()), 403, 'not-allowed');
    expect(tokens).toEqual([tester.token, second.token]);
    await a.close();
  });
});

describe('A04: a new Template version leaves the first dashboard alone', () => {
  it('the seven-figure Template makes a seven-figure dashboard; the first still shows six', async () => {
    const seven = structuredClone(lotusTemplate);
    seven.name = 'Lotus AI Works dashboard v2';
    seven.figures.push({ id: 'won', title: 'Deals won', service: 'safi-sales', event: 'lead.moved', where: { to_stage: 'won' }, by: 'week' });
    seven.layout.push(['won']);
    const rec = await registerTemplate(seven, lotusRecord.guid);
    expect(rec.parent_template_guid).toBe(lotusRecord.guid);
    const { res } = await createDashboard(rec.guid);
    expect(res.status).toBe(201);
    expect(res.json.figures).toHaveLength(7);

    const old = await call(app, 'GET', `/v1/dashboards/${first.guid}`, tester.token);
    expect(old.json.figures).toHaveLength(6);
    const fig = await call(app, 'GET', `/v1/dashboards/${first.guid}/figures?${WINDOW}`, tester.token);
    expect(fig.status).toBe(200);
    expect(fig.json.figures).toHaveLength(6);
    const fresh = await call(app, 'GET', `/v1/dashboards/${res.json.guid}/figures?figures=won&from=2026-01-05&to=2026-01-12`, tester.token);
    expect(fresh.status).toBe(200);
    expect(fresh.json.figures.map((f: any) => f.id)).toEqual(['won']);
  });
});

describe('A05: only the owner reads a dashboard', () => {
  it('another signed-in user gets 404 not-found; no token gets 401', async () => {
    expectProblem(await call(app, 'GET', `/v1/dashboards/${first.guid}`, second.token), 404, 'not-found');
    expectProblem(await call(app, 'GET', `/v1/dashboards/${first.guid}/figures`, second.token), 404, 'not-found');
    expectProblem(await call(app, 'GET', `/v1/dashboards/${first.guid}`, null), 401, 'not-signed-in');
    expectProblem(await call(app, 'GET', `/v1/dashboards/${first.guid}`, 'not.a.token'), 401, 'not-signed-in');
    expectProblem(await call(app, 'GET', `/v1/dashboards/${uuidv7()}`, tester.token), 404, 'not-found');
    expect((await call(app, 'GET', `/v1/dashboards/${first.guid}`, tester.token)).status).toBe(200);
  });

  it('a signed-in user cannot insert a dashboard row directly with the public anon key (only create_dashboard can)', async () => {
    const c = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${tester.token}` } } });
    const guid = uuidv7();
    const forged = { instance_guid: guid, owner_id: tester.id, template_guid: lotusRecord.guid, business: 'lotus-ai-works', slug: guid, name: 'forged', location: `${PUBLIC_URL}/d/${guid}`, refresh_seconds: 60, template: lotusRecord.template, template_sha256: 'x'.repeat(64) };
    const direct = await c.from('dashboards').insert(forged);
    expect(direct.error).not.toBeNull();
    expect(direct.status).toBeGreaterThanOrEqual(400);
    const anon = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await anon.from('dashboards').insert(forged)).error).not.toBeNull();
    const { data, error } = await service.from('dashboards').select('instance_guid').eq('instance_guid', guid);
    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });
});

describe('A06: a Template that holds a ClickHouse password is refused', () => {
  const password = env('CLICKHOUSE_PASSWORD_DASH_LOTUS_AI_WORKS');
  const withSecret = (): Record<string, any> => {
    const t = structuredClone(lotusTemplate);
    t.figures[0].where = { password };
    return t;
  };

  it('register_template at the Gateway refuses it (secret-found) and the answer does not repeat the password', async () => {
    const err = await gateway
      .registerTemplate(tester.token, uuidv7(), { name: 'bad', parent_template_guid: null, schema: templateSchema, template: withSecret(), source_uri: null })
      .then(() => null, (e: any) => e);
    expect(err).not.toBeNull();
    expect([err.status, err.problemType]).toEqual([400, 'secret-found']);
    expect((JSON.stringify(err.errors) + err.title).includes(password)).toBe(false);
  });

  it('create_dashboard refuses it on its own check, registers no Instance, and writes a refused event', async () => {
    const record: TemplateRecord = { ...lotusRecord, guid: uuidv7(), template: withSecret() };
    let registered = 0;
    const stub: GatewayClient = {
      getTemplate: async () => record,
      registerTemplate: (t, k, b) => gateway.registerTemplate(t, k, b),
      registerInstance: async (t, k, b) => {
        registered += 1;
        return gateway.registerInstance(t, k, b);
      },
      getInstance: (t, g) => gateway.getInstance(t, g),
    };
    const { app: a } = buildApp({ authenticate, gateway: stub, store, publicUrl: PUBLIC_URL, logger: false });
    const r = await call(a, 'POST', '/v1/dashboards', tester.token, { template_guid: record.guid }, uuidv7());
    expectProblem(r, 400, 'secret-found');
    expect(r.text.includes(password)).toBe(false);
    expect(registered).toBe(0);
    const rs = await eventsReader.query({
      query: `SELECT outcome, data FROM events WHERE name = 'dashboard.created' AND template_guid = {g:UUID}`,
      query_params: { g: record.guid },
      format: 'JSONEachRow',
    });
    const rows = await rs.json<{ outcome: string; data: string }>();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.outcome).toBe('refused');
    expect(JSON.parse(rows[0]!.data)).toEqual({ figures: 6, reason: 'secret-found' });
    await a.close();
  });

  it('create_dashboard also refuses the password as a key, under a normal key and inside a title, without repeating it', async () => {
    const variants: [string, (t: Record<string, any>) => void][] = [
      ['a normal key', (t) => { t.figures[0].where = { to_stage: password }; }],
      ['a key', (t) => { t.figures[0].where = { [password]: 1 }; }],
      ['a title', (t) => { t.figures[0].title = `Won (${password})`; }],
    ];
    for (const [what, mutate] of variants) {
      const t = structuredClone(lotusTemplate);
      mutate(t);
      const record: TemplateRecord = { ...lotusRecord, guid: uuidv7(), template: t };
      let registered = 0;
      const stub: GatewayClient = {
        getTemplate: async () => record,
        registerTemplate: (tk, k, b) => gateway.registerTemplate(tk, k, b),
        registerInstance: async (tk, k, b) => {
          registered += 1;
          return gateway.registerInstance(tk, k, b);
        },
        getInstance: (tk, g) => gateway.getInstance(tk, g),
      };
      const { app: a } = buildApp({ authenticate, gateway: stub, store, publicUrl: PUBLIC_URL, logger: false });
      const r = await call(a, 'POST', '/v1/dashboards', tester.token, { template_guid: record.guid }, uuidv7());
      expectProblem(r, 400, 'secret-found');
      expect(r.text.includes(password), `the answer for ${what} repeats the password`).toBe(false);
      expect(registered).toBe(0);
      await a.close();
    }
  });
});

describe('A21: every refusal is one Problem shape', () => {
  it('create_dashboard refusals', async () => {
    // no Idempotency-Key, bad key, bad body, unknown field, no token, unknown Template, unknown business, layout names nothing
    expectProblem(await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid }, null), 400, 'invalid-request');
    expectProblem(await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid }, 'nope'), 400, 'invalid-request');
    expectProblem(await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: 'x' }, uuidv7()), 400, 'invalid-request');
    expectProblem(await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: lotusRecord.guid, owner: 'me' }, uuidv7()), 400, 'invalid-request');
    expectProblem(await call(app, 'POST', '/v1/dashboards', null, { template_guid: lotusRecord.guid }, uuidv7()), 401, 'not-signed-in');
    expectProblem(await call(app, 'POST', '/v1/dashboards', tester.token, { template_guid: uuidv7() }, uuidv7()), 404, 'not-found');
    const unknownBusiness = await createDashboard(lotusRecord.guid, tester.token, uuidv7(), 'no-such-business');
    expectProblem(unknownBusiness.res, 404, 'not-found');

    const record: TemplateRecord = { ...lotusRecord, guid: uuidv7(), template: { ...lotusTemplate, layout: [['visits', 'proposls']] } };
    const stub: GatewayClient = {
      getTemplate: async () => record,
      registerTemplate: (t, k, b) => gateway.registerTemplate(t, k, b),
      registerInstance: (t, k, b) => gateway.registerInstance(t, k, b),
      getInstance: (t, g) => gateway.getInstance(t, g),
    };
    const { app: a } = buildApp({ authenticate, gateway: stub, store, publicUrl: PUBLIC_URL, logger: false });
    const lay = await call(a, 'POST', '/v1/dashboards', tester.token, { template_guid: record.guid }, uuidv7());
    expectProblem(lay, 400, 'layout-names-nothing');
    expect(lay.json.errors[0].path).toBe('/layout/0/1');
    await a.close();
  });

  it('get_figures refusals: not-on-dashboard, bad dates, bad ids', async () => {
    const base = `/v1/dashboards/${first.guid}/figures`;
    const nod = await call(app, 'GET', `${base}?figures=visits,nope`, tester.token);
    expectProblem(nod, 400, 'not-on-dashboard');
    expect(nod.json.errors[0].path).toBe('/figures/1');
    expectProblem(await call(app, 'GET', `${base}?from=2026-12-07&to=2026-12-07`, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', `${base}?from=2026-12-14&to=2026-12-07`, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', `${base}?from=2026-02-30&to=2026-12-07`, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', `${base}?from=yesterday`, tester.token), 400, 'invalid-request');
    const noFrom = await call(app, 'GET', `${base}?to=2026-12-07`, tester.token);
    expectProblem(noFrom, 400, 'invalid-request');
    expect(noFrom.json.errors.map((e: any) => e.path)).toEqual(['/from']);
    expectProblem(await call(app, 'GET', `${base}?from=2026-12-07`, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', base, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', `${base}?figures=BAD%20ID`, tester.token), 400, 'invalid-request');
    expectProblem(await call(app, 'GET', `${base}?from=2020-01-01&to=2026-12-07`, tester.token), 400, 'invalid-request');
  });

  it('load_sample_events is 404 test-mode-only unless the Service is in test mode; bad body is 400', async () => {
    expectProblem(await call(nonTestApp, 'POST', '/v1/test/sample-events', tester.token, { business: 'lotus-ai-works' }), 404, 'test-mode-only');
    expectProblem(await call(nonTestApp, 'POST', '/v1/test/sample-events', null, { business: 'lotus-ai-works' }), 404, 'test-mode-only');
    expectProblem(await call(app, 'POST', '/v1/test/sample-events', null, { business: 'lotus-ai-works' }), 401, 'not-signed-in');
    expectProblem(await call(app, 'POST', '/v1/test/sample-events', tester.token, {}), 400, 'invalid-request');
    expectProblem(await call(app, 'POST', '/v1/test/sample-events', tester.token, { business: 'no-such-business' }), 400, 'invalid-request');
  });

  it('an unknown route is a Problem too', async () => {
    expectProblem(await call(app, 'GET', '/v1/nothing-here', tester.token), 404, 'not-found');
  });
});

describe('A17 (part 1): a dashboard shows its own business', () => {
  it('sample events load; get_figures equals the printed table for lotus, and the harbour dashboard shows harbour numbers', async () => {
    const lot = await call(app, 'POST', '/v1/test/sample-events', tester.token, { business: 'lotus-ai-works' });
    const har = await call(app, 'POST', '/v1/test/sample-events', tester.token, { business: 'harbour-kettles' });
    expect(lot.status).toBe(200);
    expect(har.status).toBe(200);
    expect(lot.json.weeks).toHaveLength(8);
    expect(har.json.figures.length).toBe(7); // six Template figures plus "won"

    const lotusFigs = await call(app, 'GET', `/v1/dashboards/${first.guid}/figures?${WINDOW}`, tester.token);
    expect(lotusFigs.status).toBe(200);
    expect(lotusFigs.json.figures).toHaveLength(6);
    for (const row of lot.json.figures) {
      const f = lotusFigs.json.figures.find((x: any) => x.id === row.id);
      expect(f.points).toHaveLength(9); // eight whole weeks and the current week
      expect(f.points.slice(0, 8).map((p: any) => p.count)).toEqual(row.counts);
      expect(f.points.slice(0, 8).map((p: any) => p.period)).toEqual(lot.json.weeks);
    }

    const harbour = await createDashboard(lotusRecord.guid, tester.token, uuidv7(), 'harbour-kettles');
    expect(harbour.res.status).toBe(201);
    expect(harbour.res.json.business).toBe('harbour-kettles');
    expect(harbour.res.json.name).toBe(`${lotusTemplate.name} — Harbour Kettles`);
    const hf = await call(app, 'GET', `/v1/dashboards/${harbour.res.json.guid}/figures?${WINDOW}`, tester.token);
    expect(hf.status).toBe(200);
    for (const row of har.json.figures) {
      const f = hf.json.figures.find((x: any) => x.id === row.id);
      if (!f) continue; // "won" is not on the Lotus Template
      expect(f.points.slice(0, 8).map((p: any) => p.count)).toEqual(row.counts);
    }
    const lotusEnq = lotusFigs.json.figures.find((x: any) => x.id === 'enquiries').points.slice(0, 8).map((p: any) => p.count);
    const harbourEnq = hf.json.figures.find((x: any) => x.id === 'enquiries').points.slice(0, 8).map((p: any) => p.count);
    expect(harbourEnq).not.toEqual(lotusEnq);

    // explicit window and day-free selection of one figure
    const one = await call(app, 'GET', `/v1/dashboards/${harbour.res.json.guid}/figures?figures=enquiries&from=${har.json.weeks[0]}&to=${har.json.weeks[1]}`, tester.token);
    expect(one.json.figures).toHaveLength(1);
    expect(one.json.figures[0].points).toEqual([{ period: har.json.weeks[0], count: har.json.figures.find((x: any) => x.id === 'enquiries').counts[0] }]);
  });
});

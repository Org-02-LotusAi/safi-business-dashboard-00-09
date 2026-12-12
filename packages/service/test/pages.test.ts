// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests for refresh timing, page generation, page tickets, CSV and data sync, the refresh cycle (with a fake Evidence and
// a fake store) and the page routes. No network, no Evidence run. The live check is tests/acceptance/a12-refresh-page.test.ts.
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { EvidenceRunner, RunOptions } from '../src/evidence.ts';
import { syncData, withFileLock } from '../src/evidence.ts';
import { figureCsv, pageMarkdown, pageText } from '../src/page-gen.ts';
import { safeRest } from '../src/page-routes.ts';
import { PageService, RefreshFailed } from '../src/pages.ts';
import { MIN_DELAY_MS, nextDelayMs, overran, pageWindow, RENDER_MARGIN_S, targetStalenessMs } from '../src/schedule.ts';
import type { DashboardRow, DashboardStore, RefreshStore } from '../src/store.ts';
import { signTicket, verifyTicket } from '../src/ticket.ts';
import type { DashboardTemplate, Figure } from '../src/types.ts';

const fig = (id: string, title: string, by: 'day' | 'week' = 'week', where: Record<string, string> = {}): Figure => ({
  id, title, service: 'svc-secret-service', event: 'ev.secretname', where, by,
});

const ABCD: DashboardTemplate = {
  schema_version: '1.0.0',
  name: 'Four figures',
  business: 'lotus-ai-works',
  refresh_seconds: 60,
  figures: [fig('a', 'Alpha'), fig('b', 'Beta {x} <b>*y*</b> & `z`', 'day', { stage: "won' OR 1=1" }), fig('c', 'Gamma'), fig('d', 'Delta')],
  layout: [['a', 'b'], ['c'], ['d']],
};

describe('refresh timing', () => {
  it('targets staleness refresh_seconds − RENDER_MARGIN_S, at least one second away', () => {
    expect(RENDER_MARGIN_S).toBe(10);
    expect(targetStalenessMs(60)).toBe(50_000);
    expect(targetStalenessMs(11)).toBe(1000);
    expect(targetStalenessMs(5)).toBe(MIN_DELAY_MS); // never below 1 s
    // started at 0, took 10 s, refresh 60 s (target 50 s): next start at 40 s, now is 10 s → 30 s away
    expect(nextDelayMs(0, 10_000, 60, 10_000)).toBe(30_000);
    expect(nextDelayMs(1_000, 0, 60, 1_000)).toBe(50_000);
    // a cycle as long as the target (or longer) means: start again almost at once
    expect(nextDelayMs(0, 50_000, 60, 50_000)).toBe(MIN_DELAY_MS);
    expect(nextDelayMs(0, 90_000, 60, 90_000)).toBe(MIN_DELAY_MS);
    expect(nextDelayMs(0, 0, 5, 0)).toBe(MIN_DELAY_MS);
    // an event written just after a cycle started is shown at the next cycle's end: start + target when durations are steady,
    // which leaves RENDER_MARGIN_S of the refresh for the browser to draw it
    const start = 5_000, d = 12_000, R = 60;
    const nextStart = start + d + nextDelayMs(start, d, R, start + d);
    expect(nextStart + d - start).toBe(targetStalenessMs(R));
    expect(nextStart + d - start + RENDER_MARGIN_S * 1000).toBe(R * 1000);
  });
  it('says a cycle overran only when it took longer than the refresh', () => {
    expect(overran(60_000, 60)).toBe(false);
    expect(overran(60_001, 60)).toBe(true);
  });
  it('shows the eight whole weeks before this week plus this week, or 56 days plus today', () => {
    const now = new Date('2026-12-12T10:00:00Z'); // a Saturday; its Monday is 2026-12-07
    expect(pageWindow('week', now)).toEqual({ from: '2026-10-12', to: '2026-12-14' });
    expect(pageWindow('day', now)).toEqual({ from: '2026-10-17', to: '2026-12-13' });
  });
});

describe('page generation', () => {
  const md = pageMarkdown('Name <with> {braces}', ABCD);

  it('has one Grid per layout row in Template order, with the right number of columns and figures', () => {
    const grids = [...md.matchAll(/<Grid cols=(\d+)>([\s\S]*?)<\/Grid>/g)].map((m) => ({
      cols: Number(m[1]),
      figures: [...m[2]!.matchAll(/data-figure-index="(\d+)"/g)].map((x) => Number(x[1])),
    }));
    expect(grids).toEqual([{ cols: 2, figures: [1, 2] }, { cols: 1, figures: [3] }, { cols: 1, figures: [4] }]);
  });
  it('draws every figure with a title, a BigValue of the latest period, a BarChart and a DataTable', () => {
    for (let n = 1; n <= 4; n++) {
      expect(md).toContain(`<BigValue data={f${n}_latest} value=count fmt=num0`);
      expect(md).toContain(`<BarChart data={f${n}} x=period y=count />`);
      expect(md).toContain(`<DataTable data={f${n}} />`);
    }
    expect(md).toContain('title="Today"'); // b is by day
    expect(md.startsWith('---\n# Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.\nsidebar: never\n')).toBe(true);
  });
  it('has page SQL that names only figures.figure_<n> and the page input, never a Template value', () => {
    const sql = [...md.matchAll(/```sql (\w+)\n([^\n]*)\n```/g)].map((m) => ({ name: m[1], text: m[2] }));
    expect(sql.map((s) => s.name)).toEqual(['f1', 'f1_latest', 'f2', 'f2_latest', 'f3', 'f3_latest', 'f4', 'f4_latest']);
    for (const s of sql) {
      expect(s.text).toMatch(/^select (period, count|count) from figures\.figure_[1-4] where \$\{inputs\.live\.sql\} is not null order by period( desc limit 1)?$/);
    }
    for (const v of ['svc-secret-service', 'ev.secretname', "won' OR 1=1", 'stage']) expect(md.includes(v)).toBe(false);
  });
  it('renders the name and titles as text only: every ASCII sign is a character reference inside a raw HTML element', () => {
    expect(md).toContain('<h3 style="font-size:1.15rem;font-weight:600;margin:0.25rem 0">Beta &#123;x&#125; &#60;b&#62;&#42;y&#42;&#60;&#47;b&#62; &#38; &#96;z&#96;</h3>');
    expect(md).toContain('>Name &#60;with&#62; &#123;braces&#125;</h1>');
    expect(md.includes('{x}')).toBe(false);
    expect(pageText('Café — 3 ok')).toBe('Café — 3 ok');
    expect(pageText('a\nb')).toBe('a&#10;b');
  });
  it('refuses a layout that names a figure the Template does not have', () => {
    expect(() => pageMarkdown('x', { ...ABCD, layout: [['a', 'zz']] })).toThrow();
  });
});

describe('figure CSV', () => {
  it('writes period,count rows oldest first', () => {
    expect(figureCsv([{ period: '2026-11-30', count: 0 }, { period: '2026-12-07', count: 12 }])).toBe('period,count\n2026-11-30,0\n2026-12-07,12\n');
  });
  it('refuses anything that is not a date and a whole count', () => {
    expect(() => figureCsv([{ period: 'x,1', count: 1 }])).toThrow();
    expect(() => figureCsv([{ period: '2026-12-07', count: 1.5 }])).toThrow();
  });
});

describe('page tickets', () => {
  const secret = 'unit-test-secret-0123456789';
  const now = Date.UTC(2026, 11, 12);
  const exp = now / 1000 + 120;
  const t = signTicket({ k: 'ticket', sub: 'user-1', slug: 'slug-1', exp }, secret);
  it('verifies owner, slug, kind and expiry', () => {
    expect(verifyTicket(t, secret, { kind: 'ticket', slug: 'slug-1' }, now)).toEqual({ k: 'ticket', sub: 'user-1', slug: 'slug-1', exp });
    expect(verifyTicket(t, secret, { kind: 'ticket', slug: 'slug-2' }, now)).toBeNull();
    expect(verifyTicket(t, secret, { kind: 'session', slug: 'slug-1' }, now)).toBeNull();
    expect(verifyTicket(t, secret, { kind: 'ticket', slug: 'slug-1' }, exp * 1000)).toBeNull();
  });
  it('refuses a ticket signed with another secret, a changed payload and garbage', () => {
    expect(verifyTicket(t, 'another-secret-0123456789', { kind: 'ticket', slug: 'slug-1' }, now)).toBeNull();
    const [p, s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ k: 'ticket', sub: 'user-2', slug: 'slug-1', exp })).toString('base64url');
    expect(verifyTicket(`${forged}.${s}`, secret, { kind: 'ticket', slug: 'slug-1' }, now)).toBeNull();
    expect(verifyTicket(`${p}.`, secret, { kind: 'ticket', slug: 'slug-1' }, now)).toBeNull();
    for (const g of ['', '.', 'a.b.c', 'x'.repeat(3000)]) expect(verifyTicket(g, secret, { kind: 'ticket', slug: 'slug-1' }, now)).toBeNull();
  });
});

describe('safeRest', () => {
  it('allows plain paths and refuses traversal', () => {
    expect(safeRest('_app/x.js')).toBe('_app/x.js');
    expect(safeRest('')).toBe('');
    for (const bad of ['../x', 'a/../../x', '%2e%2e/x', 'a\\b', '%00', '/etc/passwd', '%E0%A4%A']) expect(safeRest(bad)).toBeNull();
  });
});

// ---- the refresh cycle and the page routes, with a fake Evidence ----

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'safi-pages-'));
  dirs.push(d);
  return d;
}

/** Pretends to be Evidence: `sources` writes a manifest and parquet-named files from the CSVs, `build` writes a tiny site. */
class FakeEvidence implements EvidenceRunner {
  runs: RunOptions[] = [];
  buildGate: Promise<void> = Promise.resolve();
  async run(o: RunOptions): Promise<void> {
    this.runs.push(o);
    const dataDir = o.env?.EVIDENCE_DATA_DIR ?? join(o.cwd, '.evidence', 'template', 'static', 'data');
    if (o.args[0] === 'sources') {
      const csvs = readdirSync(join(o.cwd, 'sources', 'figures')).filter((f) => f.endsWith('.csv')).sort();
      const files: string[] = [];
      for (const c of csvs) {
        const t = c.replace('.csv', '');
        mkdirSync(join(dataDir, 'figures', t), { recursive: true });
        writeFileSync(join(dataDir, 'figures', t, `${t}.parquet`), readFileSync(join(o.cwd, 'sources', 'figures', c)));
        writeFileSync(join(dataDir, 'figures', t, `${t}.schema.json`), '{}');
        files.push(`static/data/figures/${t}/${t}.parquet`);
      }
      writeFileSync(join(dataDir, 'manifest.json'), JSON.stringify({ renderedFiles: { figures: files } }));
    } else {
      await this.buildGate;
      mkdirSync(join(o.cwd, 'build', 'data'), { recursive: true });
      mkdirSync(join(o.cwd, 'build', '_app', 'immutable'), { recursive: true });
      writeFileSync(join(o.cwd, 'build', 'index.html'), '<html>site</html>');
      writeFileSync(join(o.cwd, 'build', '_app', 'immutable', 'a.js'), 'x');
      writeFileSync(join(o.cwd, 'build', 'data', 'leftover.parquet'), 'other dashboard');
    }
  }
  killAll(): void {}
}

const OWNER = '11111111-1111-4111-8111-111111111111';
function makeRow(t: DashboardTemplate = ABCD, refresh = 60): DashboardRow {
  return {
    instance_guid: '0193a000-0000-7000-8000-000000000001', owner_id: OWNER, template_guid: '0193a000-0000-7000-8000-0000000000ff',
    business: 'lotus-ai-works', slug: '0193a000-0000-7000-8000-0000000000aa', name: 'Four', location: 'x', refresh_seconds: refresh,
    template: t, template_sha256: 'h', created_at: '2026-12-12T00:00:00Z',
  };
}

interface Rec { guid: string; at: string | null; ok: boolean }
function harness(opts: { refresh?: number; countDelayMs?: number; countThrows?: boolean } = {}) {
  const row = makeRow(ABCD, opts.refresh ?? 60);
  const records: Rec[] = [];
  const events: { outcome: string; data: Record<string, unknown>; actor: string | null }[] = [];
  let active = 0;
  let maxActive = 0;
  let bump = 0;
  const store: RefreshStore = {
    listAll: async () => [row],
    get: async () => row,
    recordRefresh: async (guid, at, ok) => void records.push({ guid, at, ok }),
  };
  const evidence = new FakeEvidence();
  const root = tempDir();
  const base = tempDir();
  const log = { info() {}, warn() {}, error() {} };
  const pages = new PageService({
    store, root, pagesBase: base, eagerBuild: true, log, evidence,
    count: async (_b, f, from, to) => {
      if (opts.countThrows) throw new Error('count boom secret-detail');
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, opts.countDelayMs ?? 1));
      active--;
      return [{ period: from, count: 0 }, { period: to, count: f.id === 'b' ? 100 + bump : 1 }];
    },
    writeEvent: async (e) => void events.push({ outcome: e.outcome, data: e.data, actor: e.actor_guid }),
  });
  return { row, records, events, pages, evidence, root, base, max: () => maxActive, setBump: (n: number) => (bump = n) };
}

describe('refresh cycle', () => {
  it('counts every figure, writes figure_<n>.csv, records the refresh and writes dashboard.refreshed ok {figures, ms}', async () => {
    const h = harness();
    h.pages.track(h.row, 60_000);
    const r = await h.pages.refreshNow(h.row.instance_guid, OWNER);
    expect(r.figures).toBe(4);
    expect(r.dashboard_guid).toBe(h.row.instance_guid);
    for (let n = 1; n <= 4; n++) expect(existsSync(join(h.root, h.row.slug, 'sources', 'figures', `figure_${n}.csv`))).toBe(true);
    expect(h.records).toEqual([{ guid: h.row.instance_guid, at: r.last_refreshed_at, ok: true }]);
    expect(h.events).toEqual([{ outcome: 'ok', data: { figures: 4, ms: r.ms }, actor: OWNER }]);
    // not wanted: no Evidence run at all
    expect(h.evidence.runs).toEqual([]);
    await h.pages.stop();
  });

  it('never overlaps cycles of one dashboard, and requests that arrive while one is waiting join it', async () => {
    const h = harness({ countDelayMs: 40 });
    h.pages.track(h.row, 60_000);
    const first = h.pages.refreshNow(h.row.instance_guid, null); // runs now
    await new Promise((r) => setTimeout(r, 10));
    const joined = [1, 2, 3, 4].map(() => h.pages.refreshNow(h.row.instance_guid, null)); // one waiting cycle, shared
    const results = await Promise.all([first, ...joined]);
    expect(h.max()).toBeLessThanOrEqual(4); // the four figures of one cycle at once, never two cycles
    expect(h.records.length).toBe(2);
    expect(results[1]).toBe(results[2]);
    expect(results[3]).toEqual(results[1]);
    await h.pages.stop();
  });

  it('writes dashboard.refreshed failed with data keys exactly {figures, ms} when counting throws, and refresh fails', async () => {
    const h = harness({ countThrows: true });
    h.pages.track(h.row, 60_000);
    const err = await h.pages.refreshNow(h.row.instance_guid, OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(RefreshFailed);
    expect((err as RefreshFailed).late).toBe(false);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]!.outcome).toBe('failed');
    expect(Object.keys(h.events[0]!.data).sort()).toEqual(['figures', 'ms']);
    expect(h.records).toEqual([{ guid: h.row.instance_guid, at: null, ok: false }]);
    await h.pages.stop();
  });

  it('writes dashboard.refreshed failed and records ok=false when a cycle takes longer than refresh_seconds', async () => {
    const h = harness({ refresh: 0.01, countDelayMs: 30 });
    h.pages.track(h.row, 60_000);
    const err = await h.pages.refreshNow(h.row.instance_guid, null).catch((e) => e);
    expect(err).toBeInstanceOf(RefreshFailed);
    expect((err as RefreshFailed).late).toBe(true);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]!.outcome).toBe('failed');
    expect(Object.keys(h.events[0]!.data).sort()).toEqual(['figures', 'ms']);
    expect(h.events[0]!.data.figures).toBe(4);
    expect(h.records).toHaveLength(1);
    expect(h.records[0]!.ok).toBe(false);
    expect(h.records[0]!.at).not.toBeNull(); // the data are new, so the page still reloads
    await h.pages.stop();
  });

  it('builds a wanted page once in pages-base, serves no build data, and syncs refreshed data while a build is still running', async () => {
    const h = harness();
    let release!: () => void;
    h.evidence.buildGate = new Promise<void>((r) => (release = r));
    await h.pages.dashboardCreated(h.row); // eager: wanted + build queued
    expect(h.pages.building(h.row.slug)).toBe(true);
    // a refresh of this (or any) dashboard runs while the build waits
    h.setBump(1);
    await h.pages.refreshNow(h.row.instance_guid, null);
    const manifest = JSON.parse(readFileSync(join(h.root, h.row.slug, 'data', 'manifest.json'), 'utf8'));
    expect(manifest.renderedFiles.figures).toHaveLength(4);
    expect(readFileSync(join(h.root, h.row.slug, 'data', 'figures', 'figure_2', 'figure_2.parquet'), 'utf8')).toContain(',101');
    expect(await h.pages.siteDir(h.row.slug)).toBeNull();
    release();
    for (let i = 0; i < 500 && (h.pages.building(h.row.slug) || !(await h.pages.siteDir(h.row.slug))); i++) await new Promise((r) => setTimeout(r, 20));
    const site = (await h.pages.siteDir(h.row.slug))!;
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain('site');
    expect(existsSync(join(site, 'data'))).toBe(false);
    expect(readFileSync(join(h.base, 'evidence.config.yaml'), 'utf8')).toContain(`basePath: '/pages/${h.row.slug}'`);
    expect(readFileSync(join(h.base, 'evidence.settings.json'), 'utf8')).toContain('"send_anonymous_usage_stats": "no"');
    const sourcing = h.evidence.runs.filter((r) => r.args[0] === 'sources' && r.cwd !== h.base);
    expect(sourcing.every((r) => r.env?.EVIDENCE_DATA_DIR === join(h.root, h.row.slug, 'staging'))).toBe(true);
    expect(h.evidence.runs.filter((r) => r.args[0] === 'build')).toHaveLength(1);
    // asking again does not build again
    await h.pages.requestPage(h.row.slug);
    expect(h.pages.building(h.row.slug)).toBe(false);
    await h.pages.stop();
  });
});

describe('data sync', () => {
  it('copies the figures, writes the manifest and prunes files the manifest no longer names', async () => {
    const staging = tempDir();
    const data = tempDir();
    const manifest = { renderedFiles: { figures: ['static/data/figures/figure_1/figure_1.parquet', 'static/data/figures/figure_2/figure_2.parquet'] } };
    for (const n of [1, 2]) {
      mkdirSync(join(staging, 'figures', `figure_${n}`), { recursive: true });
      writeFileSync(join(staging, 'figures', `figure_${n}`, `figure_${n}.parquet`), `p${n}`);
      writeFileSync(join(staging, 'figures', `figure_${n}`, `figure_${n}.schema.json`), '{}');
    }
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest));
    mkdirSync(join(data, 'figures', 'figure_7', 'abc'), { recursive: true });
    writeFileSync(join(data, 'figures', 'figure_7', 'abc', 'figure_7.parquet'), 'stale');
    await syncData(staging, data, 2);
    expect(readFileSync(join(data, 'figures', 'figure_2', 'figure_2.parquet'), 'utf8')).toBe('p2');
    expect(JSON.parse(readFileSync(join(data, 'manifest.json'), 'utf8'))).toEqual(manifest);
    expect(existsSync(join(data, 'figures', 'figure_7'))).toBe(false);
    await expect(syncData(staging, data, 3)).rejects.toThrow();
  });
});

describe('withFileLock', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('makes a second waiter wait until the first has released', async () => {
    const lock = join(tempDir(), 'x.lock');
    const order: string[] = [];
    const a = withFileLock(lock, async () => {
      order.push('a-start');
      await sleep(150);
      order.push('a-end');
    }, 10);
    await sleep(30);
    const b = withFileLock(lock, async () => void order.push('b'), 10);
    await Promise.all([a, b]);
    expect(order).toEqual(['a-start', 'a-end', 'b']);
    expect(existsSync(lock)).toBe(false);
  });

  it('is taken over from a holder whose pid now belongs to a process that started at another time, by exactly one of two waiters', async () => {
    const lock = join(tempDir(), 'y.lock');
    // this very pid, recorded with a start time long before this process started: the pid was reused
    writeFileSync(lock, JSON.stringify({ token: 'old-holder', pid: process.pid, start: Date.now() - 10 * 86_400_000 }));
    let takeovers = 0;
    let active = 0;
    let maxActive = 0;
    let ran = 0;
    const waiter = () =>
      withFileLock(lock, async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await sleep(40);
        active--;
        ran++;
      }, 5, { onTakeover: () => void takeovers++ });
    await Promise.all([waiter(), waiter()]);
    expect(takeovers).toBe(1);
    expect(ran).toBe(2);
    expect(maxActive).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });

  it('is not taken over while its holder (this process, same start time) is alive', async () => {
    const lock = join(tempDir(), 'z.lock');
    let takeovers = 0;
    let other!: Promise<string>;
    let gotEarly = false;
    await withFileLock(lock, async () => {
      other = withFileLock(lock, async () => ((gotEarly = true), 'got'), 10, { onTakeover: () => void takeovers++ });
      await sleep(150);
    }, 10);
    expect(gotEarly).toBe(false); // it waited the whole time the holder held the lock
    expect(await other).toBe('got');
    expect(takeovers).toBe(0);
  });
});

describe('page routes', () => {
  const secret = 'unit-test-secret-0123456789';
  const noStore: DashboardStore = {
    forCaller: () => ({
      get: async () => makeRow(),
      insertOrGet: async () => { throw new Error('no'); },
      lastRefreshedAt: async () => null,
    }),
  };
  async function appWith(testMode: boolean) {
    const h = harness();
    const { app } = buildApp({
      authenticate: async (token) => (token === 'owner-token' ? OWNER : token === 'other-token' ? '22222222-2222-4222-8222-222222222222' : null),
      gateway: {} as never,
      store: noStore,
      publicUrl: 'http://127.0.0.1:8180',
      pages: h.pages,
      pageTicketSecret: secret,
      testMode: () => testMode,
      logger: false,
      webDist: join(tempDir(), 'none'),
    });
    h.pages.track(h.row, 60_000);
    return { app, h };
  }

  it('refuses refresh_dashboard outside test mode with test-mode-only', async () => {
    const { app, h } = await appWith(false);
    const r = await app.inject({ method: 'POST', url: `/v1/dashboards/${h.row.instance_guid}/refresh`, headers: { authorization: 'Bearer owner-token' } });
    expect([r.statusCode, r.json().type]).toEqual([404, 'test-mode-only']);
    await h.pages.stop();
  });

  it('runs one cycle for the owner in test mode and returns the RefreshResult', async () => {
    const { app, h } = await appWith(true);
    const r = await app.inject({ method: 'POST', url: `/v1/dashboards/${h.row.instance_guid}/refresh`, headers: { authorization: 'Bearer owner-token' } });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json()).sort()).toEqual(['dashboard_guid', 'figures', 'last_refreshed_at', 'ms']);
    await h.pages.stop();
  });

  it('gives a ticket, swaps it for an HttpOnly cookie on the page path, and serves data with no-store and the right type', async () => {
    const { app, h } = await appWith(true);
    const t = await app.inject({ method: 'GET', url: `/v1/dashboards/${h.row.instance_guid}/page-ticket`, headers: { authorization: 'Bearer owner-token' } });
    expect(t.statusCode).toBe(200);
    const body = t.json();
    expect(body.page_url).toBe(`/pages/${h.row.slug}/?ticket=${body.ticket}`);

    // no cookie, no ticket: refused
    const none = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/` });
    expect([none.statusCode, none.json().type]).toEqual([401, 'not-signed-in']);

    const r = await app.inject({ method: 'GET', url: body.page_url });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe(`/pages/${h.row.slug}/`);
    const setCookie = String(r.headers['set-cookie']);
    expect(setCookie).toMatch(new RegExp(`^safi_page=[^;]+; Path=/pages/${h.row.slug}/; Max-Age=3600; HttpOnly; SameSite=Strict$`));
    const cookie = setCookie.split(';')[0]!;

    // the ticket itself is not a cookie, and another slug's cookie does not open this page
    const asCookie = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/`, headers: { cookie: `safi_page=${body.ticket}` } });
    expect(asCookie.statusCode).toBe(401);

    // while the page is being prepared
    const prep = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/`, headers: { cookie } });
    expect(prep.statusCode).toBe(200);
    expect(prep.body).toContain('being prepared');
    expect(prep.headers['cache-control']).toBe('no-store');

    await h.pages.refreshNow(h.row.instance_guid, null); // wanted now (the ticket asked for the page): data are synced
    const m = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/data/manifest.json`, headers: { cookie } });
    expect([m.statusCode, m.headers['cache-control'], m.headers['content-type']]).toEqual([200, 'no-store', 'application/json; charset=utf-8']);
    const p = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/data/figures/figure_1/figure_1.parquet`, headers: { cookie } });
    expect([p.statusCode, p.headers['content-type']]).toEqual([200, 'application/vnd.apache.parquet']);
    const trav = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/data/..%2F..%2Fsite.json`, headers: { cookie } });
    expect(trav.statusCode).toBe(404);
    await h.pages.stop();
  });

  it('refuses a valid page cookie for another owner or another slug', async () => {
    const { app, h } = await appWith(true);
    const exp = Math.floor(Date.now() / 1000) + 600;
    const OTHER = '22222222-2222-4222-8222-222222222222';
    const forOtherOwner = signTicket({ k: 'session', sub: OTHER, slug: h.row.slug, exp }, secret);
    const forOtherSlug = signTicket({ k: 'session', sub: OWNER, slug: '0193a000-0000-7000-8000-0000000000bb', exp }, secret);
    const get = (url: string, c: string) => app.inject({ method: 'GET', url, headers: { cookie: `safi_page=${c}` } });
    expect((await get(`/pages/${h.row.slug}/`, forOtherOwner)).statusCode).toBe(401);
    expect((await get(`/pages/${h.row.slug}/data/manifest.json`, forOtherOwner)).statusCode).toBe(401);
    expect((await get(`/pages/${h.row.slug}/`, forOtherSlug)).statusCode).toBe(401);
    // a page that is not this Service's dashboard at all: 404, whatever the cookie
    expect((await get('/pages/0193a000-0000-7000-8000-0000000000bb/', forOtherSlug)).statusCode).toBe(404);
    await h.pages.stop();
  });

  it('rebuilds the ticket redirect from validated segments and never echoes raw input', async () => {
    const { app, h } = await appWith(true);
    const ticket = signTicket({ k: 'ticket', sub: OWNER, slug: h.row.slug, exp: Math.floor(Date.now() / 1000) + 100 }, secret);
    const ok = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/a%20b/c?ticket=${ticket}` });
    expect([ok.statusCode, ok.headers.location]).toEqual([303, `/pages/${h.row.slug}/a%20b/c`]);
    for (const bad of ['..%2f..%2fx', 'a%5cb']) {
      const r = await app.inject({ method: 'GET', url: `/pages/${h.row.slug}/${bad}?ticket=${ticket}` });
      expect(r.statusCode).toBe(404);
      expect(r.headers.location).toBeUndefined();
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    await h.pages.stop();
  });

  it('answers a refresh that overran with a 500 internal Problem and a refresh that threw with a 502 upstream-failed Problem', async () => {
    const late = harness({ refresh: 0.01, countDelayMs: 30 });
    const throws = harness({ countThrows: true });
    for (const [h, status, type, title] of [
      [late, 500, 'internal', 'The refresh took longer than refresh_seconds.'],
      [throws, 502, 'upstream-failed', 'The refresh failed. It was recorded as failed.'],
    ] as const) {
      const { app } = buildApp({
        authenticate: async () => OWNER, gateway: {} as never, store: { forCaller: () => ({ get: async () => h.row, insertOrGet: async () => { throw new Error('no'); }, lastRefreshedAt: async () => null }) },
        publicUrl: 'http://x', pages: h.pages, pageTicketSecret: secret, testMode: () => true, logger: false,
      });
      const r = await app.inject({ method: 'POST', url: `/v1/dashboards/${h.row.instance_guid}/refresh`, headers: { authorization: 'Bearer owner-token' } });
      expect([r.statusCode, r.json().type, r.json().title]).toEqual([status, type, title]);
      expect(r.body).not.toContain('secret-detail');
      await h.pages.stop();
    }
  });

  it('gives no ticket to someone who does not own the dashboard', async () => {
    const h = harness();
    const { app } = buildApp({
      authenticate: async () => '22222222-2222-4222-8222-222222222222',
      gateway: {} as never,
      store: { forCaller: () => ({ get: async () => null, insertOrGet: async () => { throw new Error('no'); }, lastRefreshedAt: async () => null }) },
      publicUrl: 'http://127.0.0.1:8180', pages: h.pages, pageTicketSecret: secret, logger: false,
    });
    const t = await app.inject({ method: 'GET', url: `/v1/dashboards/${h.row.instance_guid}/page-ticket`, headers: { authorization: 'Bearer x' } });
    expect([t.statusCode, t.json().type]).toEqual([404, 'not-found']);
    await h.pages.stop();
  });

  it('serves the web app with SPA fallback only when it is built, and keeps /v1 404s as Problems', async () => {
    const dist = tempDir();
    writeFileSync(join(dist, 'index.html'), '<html>web</html>');
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'a.js'), 'x');
    const { app } = buildApp({ authenticate: async () => null, gateway: {} as never, store: noStore, publicUrl: 'http://x', logger: false, webDist: dist });
    const root = await app.inject({ method: 'GET', url: '/' });
    expect([root.statusCode, root.body]).toEqual([200, '<html>web</html>']);
    const deep = await app.inject({ method: 'GET', url: '/d/0193a000-0000-7000-8000-0000000000aa' });
    expect([deep.statusCode, deep.headers['content-type']]).toEqual([200, 'text/html; charset=utf-8']);
    const asset = await app.inject({ method: 'GET', url: '/assets/a.js' });
    expect([asset.statusCode, asset.headers['content-type'], asset.headers['cache-control']]).toEqual([200, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable']);
    expect((await app.inject({ method: 'GET', url: '/assets/missing.js' })).statusCode).toBe(404);
    const api = await app.inject({ method: 'GET', url: '/v1/nothing' });
    expect([api.statusCode, api.json().type]).toEqual([404, 'not-found']);
    const { app: bare } = buildApp({ authenticate: async () => null, gateway: {} as never, store: noStore, publicUrl: 'http://x', logger: false, webDist: join(dist, 'none') });
    expect((await bare.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });
});

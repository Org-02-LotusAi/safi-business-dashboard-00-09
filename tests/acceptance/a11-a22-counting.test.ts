// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Live tests of the Service core against the running ClickHouse (scripts/up.sh). Credentials come from .env, never printed.
// A11 (at function level): getFigures equals the table the sample script prints, for every figure and every week.
// A13: only ok is counted.  A14: where works.  A19: a where value that looks like SQL counts zero and changes nothing.
// A22: an empty database gives zeros, not errors.  Also: writeEvent, and load_sample_events refused outside test mode.
// The A22 empty business is created here (database, read-only user) and dropped afterwards; config/businesses.json is untouched.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createClient } from '@clickhouse/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeClients, readClient } from '../../packages/service/src/clickhouse.ts';
import { resetConfig } from '../../packages/service/src/config.ts';
import { getFigures } from '../../packages/service/src/counting.ts';
import { writeEvent } from '../../packages/service/src/events.ts';
import { loadSampleEvents, sampleFigures, TestModeOnlyError } from '../../packages/service/src/sample.ts';
import { checkTemplate } from '../../packages/service/src/template.ts';
import type { DashboardTemplate, SampleTable } from '../../packages/service/src/types.ts';
import { env, loadDotEnvIntoProcess, repoRoot } from '../helpers/env.ts';

const DAY_MS = 86_400_000;
const lotusTemplate = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as DashboardTemplate;
const tables: Record<string, SampleTable> = {};

function range(t: SampleTable): { from: string; to: string } {
  const last = Date.parse(`${t.weeks[7]}T00:00:00Z`) + 7 * DAY_MS;
  return { from: t.weeks[0]!, to: new Date(last).toISOString().slice(0, 10) };
}

async function rowCount(business: string, sql = 'SELECT count() AS n FROM events'): Promise<number> {
  const rs = await readClient(business).query({ query: sql, format: 'JSONEachRow' });
  return Number((await rs.json<{ n: string }>())[0]!.n);
}

beforeAll(async () => {
  loadDotEnvIntoProcess();
  delete process.env.SAFI_BUSINESSES_FILE;
  resetConfig();
  // Outside test mode, loading sample events is refused.
  delete process.env.SAFI_TEST_MODE;
  await expect(loadSampleEvents('lotus-ai-works')).rejects.toBeInstanceOf(TestModeOnlyError);
  process.env.SAFI_TEST_MODE = '1';
  for (const b of ['lotus-ai-works', 'harbour-kettles']) tables[b] = await loadSampleEvents(b);
});

afterAll(async () => {
  await closeClients();
});

describe('A11 (function level): getFigures equals the printed table', () => {
  for (const business of ['lotus-ai-works', 'harbour-kettles']) {
    it(`${business}: every figure, every one of the eight weeks`, async () => {
      const t = tables[business]!;
      const { from, to } = range(t);
      const figures = sampleFigures(business).map((s) => s.figure);
      const series = await getFigures(business, figures, from, to);
      expect(series.map((s) => s.id)).toEqual(t.rows.map((r) => r.figure_id));
      for (const s of series) {
        expect(s.points.map((p) => p.period)).toEqual(t.weeks);
        expect(s.points.map((p) => p.count), `figure ${s.id}`).toEqual(t.rows.find((r) => r.figure_id === s.id)!.counts);
      }
    });
  }
  it('the two businesses print different numbers', () => {
    expect(tables['lotus-ai-works']!.rows[0]!.counts).not.toEqual(tables['harbour-kettles']!.rows[0]!.counts);
  });
  it('the Lotus table follows D10: 3*i + w', async () => {
    const t = tables['lotus-ai-works']!;
    t.rows.forEach((r, k) => expect(r.counts).toEqual(Array.from({ length: 8 }, (_, w) => 3 * (k + 1) + w + 1)));
  });
  it('by day totals the same as by week', async () => {
    const t = tables['lotus-ai-works']!;
    const { from, to } = range(t);
    const f = lotusTemplate.figures[0]!;
    const [byDay] = await getFigures('lotus-ai-works', [{ ...f, by: 'day' }], from, to);
    expect(byDay!.points).toHaveLength(56);
    expect(byDay!.points.reduce((a, p) => a + p.count, 0)).toBe(t.rows[0]!.counts.reduce((a, b) => a + b, 0));
  });
});

describe('A13: only ok is counted', () => {
  for (const business of ['lotus-ai-works', 'harbour-kettles']) {
    it(`${business}: refused and failed events exist but are in no figure`, async () => {
      const t = tables[business]!;
      expect(await rowCount(business, "SELECT count() AS n FROM events WHERE outcome = 'refused'")).toBe(t.written.refused);
      expect(await rowCount(business, "SELECT count() AS n FROM events WHERE outcome = 'failed'")).toBe(t.written.failed);
      expect(t.written.refused).toBeGreaterThan(0);
      const { from, to } = range(t);
      const series = await getFigures(business, sampleFigures(business).map((s) => s.figure), from, to);
      const counted = series.reduce((a, s) => a + s.points.reduce((b, p) => b + p.count, 0), 0);
      const okTotal = t.rows.reduce((a, r) => a + r.counts.reduce((b, c) => b + c, 0), 0);
      expect(counted).toBe(okTotal);
      expect(counted).toBe(t.written.ok);
    });
  }
});

describe('A14: where works', () => {
  it('Proposals counts only moves to proposal, Engagements only to consulting', async () => {
    const t = tables['lotus-ai-works']!;
    const { from, to } = range(t);
    const [proposals, engagements] = await getFigures('lotus-ai-works', [lotusTemplate.figures[3]!, lotusTemplate.figures[4]!], from, to);
    expect(proposals!.points.map((p) => p.count)).toEqual(t.rows[3]!.counts);
    expect(engagements!.points.map((p) => p.count)).toEqual(t.rows[4]!.counts);
    // All lead.moved ok rows are far more than either figure: other stages exist and are left out.
    const all = await rowCount('lotus-ai-works', "SELECT count() AS n FROM events WHERE name = 'lead.moved' AND outcome = 'ok'");
    const sum = (r: number[]): number => r.reduce((a, b) => a + b, 0);
    expect(all).toBe(sum(t.rows[3]!.counts) + sum(t.rows[4]!.counts) + t.written.other_stage_moves);
  });
  it('a where on the "building" stage counts exactly the other-stage moves', async () => {
    const t = tables['lotus-ai-works']!;
    const { from, to } = range(t);
    const f = { ...lotusTemplate.figures[3]!, id: 'building', where: { to_stage: 'building' } };
    const [s] = await getFigures('lotus-ai-works', [f], from, to);
    expect(s!.points.map((p) => p.count)).toEqual(Array(8).fill(3));
  });
  it('a where on a key the events do not have counts zero', async () => {
    const t = tables['lotus-ai-works']!;
    const { from, to } = range(t);
    const [s] = await getFigures('lotus-ai-works', [{ ...lotusTemplate.figures[0]!, where: { no_such_key: 'x' } }], from, to);
    expect(s!.points.every((p) => p.count === 0)).toBe(true);
  });
});

describe('A19: a value that looks like SQL counts zero and nothing else happens', () => {
  it('counts 0 and leaves the events table unchanged', async () => {
    const t = clone(lotusTemplate);
    t.figures[3]!.where = { to_stage: "proposal' OR 1=1 --" };
    const checked = checkTemplate(t);
    expect(checked.ok).toBe(true);
    const before = await rowCount('lotus-ai-works');
    const beforeOther = await rowCount('harbour-kettles');
    const { from, to } = range(tables['lotus-ai-works']!);
    const evil = [
      t.figures[3]!,
      { ...t.figures[3]!, id: 'evil2', where: { "x') OR 1=1 --": "y" } },
      { ...t.figures[3]!, id: 'evil3', where: { to_stage: "'; DROP TABLE events; --" } },
      { ...t.figures[3]!, id: 'evil4', service: "safi-sales' OR '1'='1", event: 'lead.moved' },
    ];
    const series = await getFigures('lotus-ai-works', evil, from, to);
    for (const s of series) expect(s.points.every((p) => p.count === 0), s.id).toBe(true);
    expect(await rowCount('lotus-ai-works')).toBe(before);
    expect(await rowCount('harbour-kettles')).toBe(beforeOther);
    // The positive control: the honest Template still counts.
    const [honest] = await getFigures('lotus-ai-works', [lotusTemplate.figures[3]!], from, to);
    expect(honest!.points.some((p) => p.count > 0)).toBe(true);
  });
});

describe('Service events (D7)', () => {
  it('writeEvent validates then inserts into safi_dashboard.events with the writer user', async () => {
    const instance = '01a25e41-0c5e-7a10-9d2b-4f6a8c0e1b23';
    const e = await writeEvent({
      service: 'safi-dashboard',
      name: 'dashboard.refreshed',
      outcome: 'ok',
      template_guid: null,
      instance_guid: instance,
      actor_guid: null,
      trace_id: null,
      data: { figures: 6, ms: 12 },
    });
    const { eventsWriter } = await import('../../packages/service/src/clickhouse.ts');
    const rs = await eventsWriter().query({
      query: 'SELECT toString(event_guid) AS g, data FROM events WHERE event_guid = {g:UUID}',
      query_params: { g: e.event_guid },
      format: 'JSONEachRow',
    });
    const rows = await rs.json<{ g: string; data: string }>();
    expect(rows).toEqual([{ g: e.event_guid, data: '{"figures":6,"ms":12}' }]);
    await expect(writeEvent({ ...e, name: 'Not A Name' })).rejects.toThrow(/event.schema.json/);
  });
});

describe('A22: an empty database shows zeros, not errors', () => {
  const db = 'biz_empty_test';
  const user = 'dash_empty_test';
  const pwEnv = 'EMPTY_TEST_PASSWORD';
  const pw = `empty-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const admin = (): ReturnType<typeof createClient> =>
    createClient({ url: env('CLICKHOUSE_URL'), username: env('CLICKHOUSE_ADMIN_USER'), password: env('CLICKHOUSE_ADMIN_PASSWORD') });

  beforeAll(async () => {
    const a = admin();
    try {
      const hash = createHash('sha256').update(pw).digest('hex');
      await a.command({ query: `CREATE DATABASE IF NOT EXISTS ${db}` });
      await a.command({ query: `CREATE TABLE IF NOT EXISTS ${db}.events (event_guid UUID, time DateTime64(3, 'UTC'), service LowCardinality(String), name LowCardinality(String), outcome LowCardinality(String), template_guid Nullable(UUID), instance_guid Nullable(UUID), actor_guid Nullable(UUID), trace_id Nullable(String), data String) ENGINE = MergeTree ORDER BY (service, name, time)` });
      await a.command({ query: `TRUNCATE TABLE ${db}.events` });
      await a.command({ query: `CREATE USER IF NOT EXISTS ${user} IDENTIFIED WITH sha256_hash BY '${hash}'` });
      await a.command({ query: `ALTER USER ${user} IDENTIFIED WITH sha256_hash BY '${hash}'` });
      await a.command({ query: `REVOKE ALL ON *.* FROM ${user}` });
      await a.command({ query: `GRANT SELECT ON ${db}.events TO ${user}` });
      await a.command({ query: `CREATE SETTINGS PROFILE IF NOT EXISTS profile_${user} SETTINGS readonly = 1 TO ${user}` });
    } finally {
      await a.close();
    }
    // A temporary businesses file: the real two businesses plus the empty one. The real file is not touched.
    const real = JSON.parse(readFileSync(resolve(repoRoot, 'config', 'businesses.json'), 'utf8')) as { businesses: Record<string, unknown> };
    real.businesses['empty-test'] = { database: db, read_user: user, read_password_env: pwEnv, description_file: 'config/business/harbour-kettles.business.json' };
    const file = join(mkdtempSync(join(tmpdir(), 'safi-a22-')), 'businesses.json');
    writeFileSync(file, JSON.stringify(real));
    process.env[pwEnv] = pw;
    process.env.SAFI_BUSINESSES_FILE = file;
    await closeClients();
    resetConfig();
  });

  afterAll(async () => {
    delete process.env.SAFI_BUSINESSES_FILE;
    delete process.env[pwEnv];
    await closeClients();
    resetConfig();
    const a = admin();
    try {
      await a.command({ query: `DROP DATABASE IF EXISTS ${db}` });
      await a.command({ query: `DROP USER IF EXISTS ${user}` });
      await a.command({ query: `DROP SETTINGS PROFILE IF EXISTS profile_${user}` });
    } finally {
      await a.close();
    }
  });

  it('every figure of the Lotus Template returns a zero for every week, by week and by day', async () => {
    const from = '2026-10-12';
    const to = '2026-12-07';
    const weekly = await getFigures('empty-test', lotusTemplate.figures, from, to);
    expect(weekly).toHaveLength(6);
    for (const s of weekly) {
      expect(s.points).toHaveLength(8);
      expect(s.points.every((p) => p.count === 0)).toBe(true);
    }
    const daily = await getFigures('empty-test', lotusTemplate.figures.map((f) => ({ ...f, by: 'day' as const })), from, to);
    for (const s of daily) {
      expect(s.points).toHaveLength(56);
      expect(s.points.every((p) => p.count === 0)).toBe(true);
    }
  });
});

function clone<T>(v: T): T {
  return structuredClone(v);
}

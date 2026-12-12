// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests for the Service core: zero-fill, week labels, canonical JSON, secret check, Template and layout checks,
// events, sample formulas and config parsing. No network.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../src/canonical.ts';
import { getConfig, parseConfig, repoRoot, resetConfig } from '../src/config.ts';
import { DateRangeError, mondayMs, parseDay, periodLabels, zeroFill } from '../src/counting.ts';
import { completeEvent, InvalidEventError, toRow } from '../src/events.ts';
import { isGuid, uuidv7 } from '../src/ids.ts';
import { buildSample, sampleCount, sampleWeeks } from '../src/sample.ts';
import { findSecrets, heldPasswords } from '../src/secrets.ts';
import { checkTemplate } from '../src/template.ts';

const lotus = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as Record<string, any>;
const clone = (): Record<string, any> => structuredClone(lotus);

describe('week labels and zero-fill', () => {
  it('labels a week by its Monday (UTC)', () => {
    expect(mondayMs(parseDay('2026-12-13'))).toBe(parseDay('2026-12-07')); // Sunday
    expect(mondayMs(parseDay('2026-12-07'))).toBe(parseDay('2026-12-07')); // Monday
    expect(mondayMs(parseDay('2026-12-09'))).toBe(parseDay('2026-12-07')); // Wednesday
  });
  it('week labels cover every week touched by [from, to)', () => {
    expect(periodLabels('week', '2026-11-30', '2026-12-14')).toEqual(['2026-11-30', '2026-12-07']);
    expect(periodLabels('week', '2026-12-02', '2026-12-08')).toEqual(['2026-11-30', '2026-12-07']); // starts mid-week
  });
  it('day labels are every day, to exclusive', () => {
    expect(periodLabels('day', '2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(periodLabels('day', '2026-12-30', '2026-12-30')).toEqual([]);
  });
  it('zero-fills missing periods and keeps counts', () => {
    const out = zeroFill([{ period: '2026-12-07', count: 5 }], 'week', '2026-11-23', '2026-12-14');
    expect(out).toEqual([
      { period: '2026-11-23', count: 0 },
      { period: '2026-11-30', count: 0 },
      { period: '2026-12-07', count: 5 },
    ]);
  });
  it('zero-fills an empty result completely', () => {
    expect(zeroFill([], 'day', '2026-12-01', '2026-12-04').map((p) => p.count)).toEqual([0, 0, 0]);
  });
  it('refuses bad, reversed and oversized ranges', () => {
    expect(() => periodLabels('day', '2026-13-01', '2026-12-01')).toThrow(DateRangeError);
    expect(() => periodLabels('day', '2026-02-30', '2026-03-05')).toThrow(DateRangeError);
    expect(() => periodLabels('day', '2026-12-02', '2026-12-01')).toThrow(DateRangeError);
    expect(() => periodLabels('day', '2020-01-01', '2026-01-01')).toThrow(DateRangeError);
    expect(() => periodLabels('day', "2026-12-01'; DROP", '2026-12-02')).toThrow(DateRangeError);
  });
});

describe('canonical JSON (RFC 8785)', () => {
  it('sorts members, drops whitespace and undefined', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'], c: undefined })).toBe('{"a":[true,null,"x"],"b":1}');
  });
  it('is independent of key order', () => {
    expect(canonicalJson({ x: { b: 2, a: 1 }, y: 0 })).toBe(canonicalJson({ y: 0, x: { a: 1, b: 2 } }));
  });
  it('serializes numbers the ECMAScript way and refuses non-finite', () => {
    expect(canonicalJson([1e21, 0.5, -0, 100])).toBe('[1e+21,0.5,0,100]');
    expect(() => canonicalJson(NaN)).toThrow();
  });
  it('sorts keys by UTF-16 code units', () => {
    expect(canonicalJson({ 'é': 1, z: 2, '😀': 3 })).toBe('{"z":2,"é":1,"😀":3}');
  });
});

describe('secret check', () => {
  it('finds secret-looking keys and values, by path', () => {
    expect(findSecrets({ a: { password: 'hunter2' } })).toEqual(['/a/password']);
    expect(findSecrets({ list: ['fine', 'sk-ant-abcdefghijklmnopqrstu'] })).toEqual(['/list/1']);
    expect(findSecrets({ k: '-----BEGIN RSA PRIVATE KEY-----' })).toEqual(['/k']);
  });
  it('finds nothing in the Lotus Template', () => {
    expect(findSecrets(lotus)).toEqual([]);
  });
  it('does not flag an empty secret-named key', () => {
    expect(findSecrets({ token: '' })).toEqual([]);
  });
  it('finds a held password under any key, inside any string, and as a key; ignores empty held values', () => {
    const held = ['fake-held-pw-0123456789'];
    expect(findSecrets({ where: { to_stage: 'fake-held-pw-0123456789' } }, '', held)).toEqual(['/where/to_stage']);
    expect(findSecrets({ title: 'Won (fake-held-pw-0123456789) deals' }, '', held)).toEqual(['/title']);
    expect(findSecrets({ list: ['ok', 'x fake-held-pw-0123456789'] }, '', held)).toEqual(['/list/1']);
    expect(findSecrets({ 'fake-held-pw-0123456789': 1 }, '', held)).toEqual(['/<key>']);
    expect(findSecrets({ a: { 'x/fake-held-pw-0123456789': { deep: 1 } } }, '', held)).toEqual(['/a/<key>']);
    expect(findSecrets({ 'sk-ant-abcdefghijklmnopqrstu': 1 })).toEqual(['/<key>']);
    expect(findSecrets({ n: 123456789012 }, '', ['123456789'])).toEqual(['/n']);
    expect(findSecrets({ n: true }, '', ['true'])).toEqual([]);
    expect(findSecrets({ n: true }, '', ['truetrue1'])).toEqual([]);
    expect(findSecrets({ title: 'has short pw inside' }, '', ['pw'])).toEqual([]);
    for (const doc of [{ 'fake-held-pw-0123456789': 1 }, { title: 'Won (fake-held-pw-0123456789)' }, { where: { to_stage: 'fake-held-pw-0123456789' } }]) {
      expect(JSON.stringify(findSecrets(doc, '', held))).not.toContain('fake-held-pw-0123456789');
    }
    expect(findSecrets({ title: 'plain' }, '', held)).toEqual([]);
    expect(findSecrets({ title: 'plain' }, '', [''])).toEqual([]);
  });
  it('heldPasswords reads the configured password variables, skips empty ones, and never invents values', () => {
    const saved = { ...process.env };
    try {
      process.env.CLICKHOUSE_URL = 'http://localhost:1';
      const cfg = (resetConfig(), (() => { for (const k of ['CLICKHOUSE_PASSWORD_DASH_LOTUS_AI_WORKS', 'CLICKHOUSE_PASSWORD_DASH_HARBOUR_KETTLES', 'CLICKHOUSE_PASSWORD_SAFI_DASHBOARD_WRITER']) process.env[k] ||= `fake-${k}`; process.env.CLICKHOUSE_PASSWORD_SAMPLE_WRITER = ''; return getConfig(); })());
      const held = heldPasswords();
      expect(held).toContain(process.env[cfg.serviceEvents.writePasswordEnv]);
      expect(held).not.toContain('');
      expect(held).not.toContain(undefined);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      resetConfig();
    }
  });
});

describe('Template check', () => {
  it('accepts the supplied Template', () => {
    const r = checkTemplate(lotus);
    expect(r.ok).toBe(true);
  });
  it('refuses a Template with figures removed (schema)', () => {
    const t = clone();
    delete t.figures;
    const r = checkTemplate(t);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problem.type).toBe('template-fails-schema');
      expect(r.problem.errors?.some((e) => e.message.includes('figures'))).toBe(true);
    }
  });
  it('refuses unknown fields, naming the path', () => {
    const t = clone();
    t.figures[0].sql = 'select 1';
    const r = checkTemplate(t);
    expect(!r.ok && r.problem.errors?.map((e) => e.path)).toContain('/figures/0/sql');
  });
  it('refuses a layout naming a figure that does not exist', () => {
    const t = clone();
    t.layout[1][2] = 'revenue';
    const r = checkTemplate(t);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problem.type).toBe('layout-names-nothing');
      expect(r.problem.errors).toEqual([{ path: '/layout/1/2', message: 'names a figure that is not in figures' }]);
    }
  });
  it('refuses repeated figure IDs', () => {
    const t = clone();
    t.figures[1].id = 'visits';
    const r = checkTemplate(t);
    expect(!r.ok && r.problem.type).toBe('template-fails-schema');
  });
  it('refuses a Template with a secret and never echoes it', () => {
    const t = clone();
    t.figures[0].title = 'sk-ant-abcdefghijklmnopqrstuvwxyz';
    const r = checkTemplate(t);
    expect(!r.ok && r.problem.type).toBe('secret-found');
    expect(JSON.stringify(r)).not.toContain('abcdefghijklmnop');
  });
  it('refuses a Template holding a held password under a normal key or in a title, and never echoes it', () => {
    const held = ['fake-held-pw-0123456789'];
    const a = clone();
    a.figures[3].where = { to_stage: held[0] };
    const b = clone();
    b.figures[0].title = `Visits ${held[0]}`;
    for (const t of [a, b]) {
      const r = checkTemplate(t, held);
      expect(!r.ok && r.problem.type).toBe('secret-found');
      expect(JSON.stringify(r)).not.toContain(held[0]);
    }
    expect(checkTemplate(clone(), held).ok).toBe(true);
  });
  it('accepts a where value that looks like SQL (it is only ever a parameter)', () => {
    const t = clone();
    t.figures[3].where = { to_stage: "proposal' OR 1=1 --" };
    expect(checkTemplate(t).ok).toBe(true);
  });
  it('does not throw on non-objects', () => {
    for (const v of [null, 1, 'x', [], undefined]) expect(checkTemplate(v).ok).toBe(false);
  });
});

describe('events', () => {
  const base = {
    service: 'safi-dashboard',
    name: 'dashboard.created',
    outcome: 'ok' as const,
    template_guid: null,
    instance_guid: uuidv7(),
    actor_guid: null,
    trace_id: null,
    data: { figures: 6 },
  };
  it('fills event_guid (v7) and time, and validates', () => {
    const e = completeEvent(base);
    expect(isGuid(e.event_guid)).toBe(true);
    expect(e.event_guid[14]).toBe('7');
    expect(e.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
  it('refuses an event that fails the schema', () => {
    expect(() => completeEvent({ ...base, name: 'Bad Name' })).toThrow(InvalidEventError);
    expect(() => completeEvent({ ...base, outcome: 'maybe' as never })).toThrow(InvalidEventError);
    expect(() => completeEvent({ ...base, data: { nested: { a: 1 } } as never })).toThrow(InvalidEventError);
  });
  it('turns an event into a ClickHouse row', () => {
    const row = toRow(completeEvent({ ...base, time: '2026-12-10T14:05:09.120Z' }));
    expect(row.time).toBe('2026-12-10 14:05:09.120');
    expect(row.data).toBe('{"figures":6}');
  });
  it('uuid v7 values are unique and increasing', () => {
    const a = Array.from({ length: 50 }, () => uuidv7());
    expect(new Set(a).size).toBe(50);
    expect([...a].sort()).toEqual(a);
  });
});

describe('sample events (D10)', () => {
  it('uses the exact formulas', () => {
    expect(sampleCount('lotus-ai-works', 1, 1)).toBe(4);
    expect(sampleCount('lotus-ai-works', 6, 8)).toBe(26);
    expect(sampleCount('harbour-kettles', 1, 1)).toBe(5);
    expect(sampleCount('harbour-kettles', 4, 3)).toBe(15);
    expect(() => sampleCount('nope', 1, 1)).toThrow();
  });
  it('picks the eight whole weeks before the current one', () => {
    const w = sampleWeeks(new Date('2026-12-12T10:00:00Z')); // Saturday; this week starts 2026-12-07
    expect(w).toHaveLength(8);
    expect(w[7]).toBe('2026-11-30');
    expect(w[0]).toBe('2026-10-12');
    expect(sampleWeeks(new Date('2026-12-07T00:00:00Z'))[7]).toBe('2026-11-30'); // on a Monday
    expect(sampleWeeks(new Date('2026-12-13T23:59:59Z'))[7]).toBe('2026-11-30'); // Sunday night
  });
  it('builds events whose ok counts equal the table, plus uncounted ones, all valid and in the past', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const { events, table } = buildSample('lotus-ai-works', now);
    expect(table.rows.map((r) => r.figure_id)).toEqual(['visits', 'enquiries', 'consultations', 'proposals', 'engagements', 'calls']);
    expect(table.rows[3]!.counts).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
    const ok = events.filter((e) => e.outcome === 'ok' && e.name === 'page.viewed');
    expect(ok).toHaveLength(table.rows[0]!.counts.reduce((a, b) => a + b, 0));
    expect(events.filter((e) => e.outcome === 'refused')).toHaveLength(6 * 8 * 2);
    expect(events.filter((e) => e.outcome === 'failed')).toHaveLength(6 * 8);
    expect(events.filter((e) => e.data.to_stage === 'building')).toHaveLength(3 * 8);
    expect(events.every((e) => new Date(e.time) < new Date('2026-12-07T00:00:00Z'))).toBe(true);
    expect(events.every((e) => new Date(e.time) >= new Date('2026-10-12T00:00:00Z'))).toBe(true);
  });
  it('gives Harbour its won figure', () => {
    const { table } = buildSample('harbour-kettles', new Date('2026-12-12T10:00:00Z'));
    expect(table.rows.map((r) => r.figure_id)).toContain('won');
    expect(table.rows.find((r) => r.figure_id === 'won')!.counts[0]).toBe(2 * 4 + 2 + 1);
  });
});

describe('config parsing', () => {
  const good = JSON.parse(readFileSync(resolve(repoRoot, 'config', 'businesses.json'), 'utf8')) as Record<string, any>;
  it('parses the real file', () => {
    const c = parseConfig(good, 'http://localhost:8124');
    expect(Object.keys(c.businesses)).toEqual(['lotus-ai-works', 'harbour-kettles']);
    expect(c.businesses['harbour-kettles']!.database).toBe('biz_harbour_kettles');
  });
  it('fails loudly on a missing or unsafe value, naming the setting', () => {
    const bad = structuredClone(good);
    delete bad.businesses['harbour-kettles'].read_user;
    expect(() => parseConfig(bad, 'x')).toThrow(/harbour-kettles\.read_user/);
    const unsafe = structuredClone(good);
    unsafe.businesses['lotus-ai-works'].database = 'x; DROP';
    expect(() => parseConfig(unsafe, 'x')).toThrow(/identifier/);
    expect(() => parseConfig({}, 'x')).toThrow(/businesses/);
  });
});

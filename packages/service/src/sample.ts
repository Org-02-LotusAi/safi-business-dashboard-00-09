// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Sample events (docs/plan.md D10). Deterministic: weeks W1..W8 are the eight whole Mon-Sun UTC weeks before the current
// week (W1 oldest). For figure index i (1..6 of the Lotus Template) and week w: lotus = 3*i + w, harbour = 2*i + 2*w + 1.
// Each figure also gets, every week, 2 refused and 1 failed events, and every week there are 3 lead.moved events to the
// stage "building" (counted by no Template figure). Harbour has one more figure (D9): lead.moved to "won", i = 4.
// Writing is for test mode only (SAFI_TEST_MODE=1) and re-running truncates then rewrites the business's events table.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sampleWriterClient } from './clickhouse.ts';
import { businessConfig, isTestMode, repoRoot } from './config.ts';
import { formatDay, mondayMs, parseDay } from './counting.ts';
import { completeEvent, toRow } from './events.ts';
import { uuidv7 } from './ids.ts';
import type { DashboardTemplate, EventOutcome, Figure, SampleRow, SampleTable, ServiceEvent } from './types.ts';

export const SAMPLE_WEEKS = 8;
const DAY_MS = 86_400_000;

export class TestModeOnlyError extends Error {
  constructor() {
    super('sample events can only be loaded when SAFI_TEST_MODE=1');
    this.name = 'TestModeOnlyError';
  }
}

export interface SampleFigure {
  /** 1-based figure index used by the D10 formulas. */
  index: number;
  figure: Figure;
}

/** The sample figures for a business: the six figures of the Lotus Template; Harbour also has "won" (index 4's formula). */
export function sampleFigures(business: string): SampleFigure[] {
  const lotus = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as DashboardTemplate;
  const list = lotus.figures.map((figure, k) => ({ index: k + 1, figure }));
  if (business === 'harbour-kettles') {
    list.push({
      index: 4,
      figure: { id: 'won', title: 'Deals won', service: 'safi-sales', event: 'lead.moved', where: { to_stage: 'won' }, by: 'week' },
    });
  }
  return list;
}

/** D10: the number of ok events for figure index i in week w (1..8). */
export function sampleCount(business: string, i: number, w: number): number {
  if (business === 'harbour-kettles') return 2 * i + 2 * w + 1;
  if (business === 'lotus-ai-works') return 3 * i + w;
  throw new Error(`sample: no sample formula for business "${business}"`);
}

/** Mondays (YYYY-MM-DD, UTC) of the eight whole weeks before the week containing `now`, oldest first. */
export function sampleWeeks(now: Date = new Date()): string[] {
  const thisMonday = mondayMs(parseDay(formatDay(now.getTime())));
  return Array.from({ length: SAMPLE_WEEKS }, (_, k) => formatDay(thisMonday - (SAMPLE_WEEKS - k) * 7 * DAY_MS));
}

function detail(name: string, where: Record<string, string>): ServiceEvent['data'] {
  if (name.startsWith('lead.')) return { lead_guid: uuidv7(), ...where };
  if (name.startsWith('call.')) return { call_guid: uuidv7(), ...where };
  return { page_id: 'home', ...where };
}

/** Fixed time of the k-th event of a week: day k mod 7, then a fixed hour and minute. */
function timeOf(mondayDay: string, k: number): string {
  const ms = parseDay(mondayDay) + (k % 7) * DAY_MS + (8 + ((k * 5) % 12)) * 3_600_000 + ((k * 7) % 60) * 60_000;
  return new Date(ms).toISOString();
}

/** Every sample event for one business, validated against event.schema.json, plus the table of ok counts. */
export function buildSample(business: string, now: Date = new Date()): { events: ServiceEvent[]; table: SampleTable } {
  const weeks = sampleWeeks(now);
  const events: ServiceEvent[] = [];
  const written = { ok: 0, refused: 0, failed: 0, other_stage_moves: 0 };
  const push = (service: string, name: string, outcome: EventOutcome, where: Record<string, string>, monday: string, k: number): void => {
    events.push(
      completeEvent({
        time: timeOf(monday, k),
        service,
        name,
        outcome,
        template_guid: null,
        instance_guid: null,
        actor_guid: null,
        trace_id: null,
        data: detail(name, where),
      }),
    );
  };

  const rows: SampleRow[] = [];
  for (const { index, figure } of sampleFigures(business)) {
    const counts: number[] = [];
    weeks.forEach((monday, k) => {
      const n = sampleCount(business, index, k + 1);
      counts.push(n);
      for (let j = 0; j < n; j++) push(figure.service, figure.event, 'ok', figure.where, monday, j);
      for (let j = 0; j < 2; j++) push(figure.service, figure.event, 'refused', figure.where, monday, n + j);
      push(figure.service, figure.event, 'failed', figure.where, monday, n + 2);
      written.ok += n;
      written.refused += 2;
      written.failed += 1;
    });
    rows.push({ figure_id: figure.id, title: figure.title, counts });
  }
  weeks.forEach((monday) => {
    for (let j = 0; j < 3; j++) push('safi-sales', 'lead.moved', 'ok', { to_stage: 'building' }, monday, j + 3);
    written.other_stage_moves += 3;
  });
  return { events, table: { business, weeks, rows, written } };
}

/** A printable table: figures down, weeks across. */
export function formatSampleTable(t: SampleTable): string {
  const idW = Math.max(...t.rows.map((r) => r.figure_id.length), 'figure'.length);
  const head = `${'figure'.padEnd(idW)}  ${t.weeks.map((w, k) => `W${k + 1} ${w.slice(5)}`).join('  ')}`;
  const lines = t.rows.map((r) => `${r.figure_id.padEnd(idW)}  ${r.counts.map((c, k) => String(c).padStart(`W${k + 1} ${t.weeks[k]!.slice(5)}`.length)).join('  ')}`);
  return [`${t.business}`, head, ...lines].join('\n');
}

/**
 * Rewrite one business's events with the sample events and return the table of counts. Test mode only.
 * Uses the sample_writer user (INSERT and TRUNCATE on the business databases, nothing else); read users never get a write right.
 */
export async function loadSampleEvents(business: string, now: Date = new Date()): Promise<SampleTable> {
  if (!isTestMode()) throw new TestModeOnlyError();
  const b = businessConfig(business);
  const { events, table } = buildSample(business, now);
  const c = sampleWriterClient(b.database);
  try {
    await c.command({ query: 'TRUNCATE TABLE events' });
    await c.insert({ table: 'events', values: events.map(toRow), format: 'JSONEachRow' });
  } finally {
    await c.close();
  }
  return table;
}

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Counting a figure from ClickHouse (docs/plan.md D3). The query text below is fixed; every value from a Template travels
// as a query parameter. The two variants differ only in how the period is labelled.
import { readClient } from './clickhouse.ts';
import type { Figure, FigureSeries, Point } from './types.ts';

const BODY = `
FROM events
WHERE service = {service:String} AND name = {name:String} AND outcome = 'ok'
  AND time >= {from:DateTime64(3,'UTC')} AND time < {to:DateTime64(3,'UTC')}
  AND arrayAll((k, v) -> JSONExtractString(data, k) = v, {keys:Array(String)}, {vals:Array(String)})
GROUP BY period ORDER BY period`;
const SQL_WEEK = `SELECT toString(toStartOfWeek(time, 1)) AS period, count() AS n${BODY}`;
const SQL_DAY = `SELECT toString(toDate(time)) AS period, count() AS n${BODY}`;

/** Longest range a caller may ask for; keeps zero-filling bounded. */
export const MAX_DAYS = 731;

const DAY_MS = 86_400_000;

/** A malformed or oversized date range. */
export class DateRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DateRangeError';
  }
}

export function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Parse YYYY-MM-DD (a real calendar date) to UTC midnight milliseconds. */
export function parseDay(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new DateRangeError(`date "${s}" is not YYYY-MM-DD`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (formatDay(ms) !== s) throw new DateRangeError(`date "${s}" is not a real date`);
  return ms;
}

/** The Monday (UTC) on or before the day, as milliseconds. */
export function mondayMs(dayMs: number): number {
  const dow = new Date(dayMs).getUTCDay(); // 0 = Sunday
  return dayMs - ((dow + 6) % 7) * DAY_MS;
}

/** Every period label with at least one day in [from, to): each day, or the Monday of each week touched. */
export function periodLabels(by: 'day' | 'week', from: string, to: string): string[] {
  const a = parseDay(from);
  const b = parseDay(to);
  if (b < a) throw new DateRangeError('"to" is before "from"');
  if ((b - a) / DAY_MS > MAX_DAYS) throw new DateRangeError(`range is longer than ${MAX_DAYS} days`);
  const labels: string[] = [];
  if (by === 'day') {
    for (let t = a; t < b; t += DAY_MS) labels.push(formatDay(t));
  } else {
    for (let t = mondayMs(a); t < b; t += 7 * DAY_MS) labels.push(formatDay(t));
  }
  return labels;
}

/** Zero-fill: one point per label, taking the count from the rows where the period matches, else 0. */
export function zeroFill(rows: Point[], by: 'day' | 'week', from: string, to: string): Point[] {
  const have = new Map(rows.map((r) => [r.period, r.count]));
  return periodLabels(by, from, to).map((period) => ({ period, count: have.get(period) ?? 0 }));
}

/** Count one figure for [from, to) (dates YYYY-MM-DD, UTC) in one business, zero-filled. */
export async function countFigure(business: string, figure: Figure, from: string, to: string): Promise<Point[]> {
  periodLabels(figure.by, from, to); // validates the range before any query is sent
  const keys = Object.keys(figure.where).sort();
  const rs = await readClient(business).query({
    query: figure.by === 'week' ? SQL_WEEK : SQL_DAY,
    format: 'JSONEachRow',
    query_params: {
      service: figure.service,
      name: figure.event,
      from: `${from} 00:00:00.000`,
      to: `${to} 00:00:00.000`,
      keys,
      vals: keys.map((k) => figure.where[k]!),
    },
  });
  const rows = (await rs.json<{ period: string; n: string }>()).map((r) => ({ period: r.period, count: Number(r.n) }));
  return zeroFill(rows, figure.by, from, to);
}

/** The series for each figure, in the order given. */
export async function getFigures(business: string, figures: Figure[], from: string, to: string): Promise<FigureSeries[]> {
  return Promise.all(
    figures.map(async (f) => ({ id: f.id, title: f.title, by: f.by, points: await countFigure(business, f, from, to) })),
  );
}

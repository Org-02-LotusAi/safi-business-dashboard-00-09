// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Reading an Evidence dashboard page's DOM (shared by A10, A11 and A20). Every figure sits in <div data-figure-index="n"> (n = 1-based
// position in the Template's figures). Its DataTable draws one row per period: a date cell and a count cell (Evidence leaves the
// <tr> rows without a <tbody>, and also keeps a hidden measuring table with no rows).
import type { FrameLocator, Locator, Page } from '@playwright/test';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Normalise a period label from the page to YYYY-MM-DD. Accepted formats, tried in this order:
 * ISO `2026-10-12` (optionally followed by a time), `12 Oct 2026` / `12 Oct 26`, `Oct 12, 2026`. Anything else fails loudly.
 */
export function weekLabel(text: string): string {
  const t = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{2}|\d{4})$/.exec(t);
  let day: string | undefined, mon: string | undefined, year: string | undefined;
  if (m) [, day, mon, year] = m;
  else if ((m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2}|\d{4})$/.exec(t))) [, mon, day, year] = m;
  const month = mon ? MONTHS.indexOf(mon.toLowerCase()) + 1 : 0;
  if (!day || !year || month === 0) throw new Error(`Unrecognised period label on the page: "${text}"`);
  return `${year.length === 2 ? '20' + year : year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/** The container of figure n (1-based) on a page or inside the dashboard iframe. */
export const figureBox = (scope: Page | FrameLocator, n: number): Locator => scope.locator(`[data-figure-index="${n}"]`);

/** period (YYYY-MM-DD) -> count, from the DataTable rows of one figure's container. */
export async function figureRows(box: Locator): Promise<Map<string, number>> {
  const rows = await box.locator('tr').evaluateAll((trs) =>
    trs
      .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim()))
      .filter((cells) => cells.length >= 2),
  );
  return new Map(rows.map((cells) => [weekLabel(cells[0]!), Number(cells[1]!.replace(/[^0-9.-]/g, ''))]));
}

/** The Monday (UTC) of an ISO date, as YYYY-MM-DD. */
export function mondayOfDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d);
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

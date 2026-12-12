// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A10 (six figures, two rows of three, Template order) and A11 (every figure x 8 weeks equals var/sample-counts.json),
// both read from the Evidence page's DOM inside the dashboard iframe. They need the Service to serve the pages, so they run only with RUN_PAGES=1.
// Optional: DASHBOARD_SLUG picks the dashboard; otherwise the newest lotus-ai-works dashboard of the tester is used.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { repoRoot } from '../helpers/env.ts';
import { signIn } from './helpers.ts';

test.skip(process.env.RUN_PAGES !== '1', 'needs the Service serving Evidence pages: set RUN_PAGES=1');

interface DashboardJson {
  guid: string;
  business: string;
  figures: { id: string; title: string }[];
  layout: string[][];
}
interface SampleCounts {
  tables: { business: string; weeks: string[]; rows: { figure_id: string; title: string; counts: number[] }[] }[];
}

async function openDashboard(page: Page): Promise<{ dash: DashboardJson; frame: FrameLocator }> {
  await signIn(page);
  const slug = process.env.DASHBOARD_SLUG;
  const link = slug
    ? page.locator(`a[href="/d/${slug}"]`)
    : page.getByTestId('dashboard-list').locator('a', { hasText: /^Lotus AI Works dashboard\s*lotus-ai-works$/ }).first();
  const response = page.waitForResponse((r) => /\/v1\/dashboards\/[0-9a-f-]{36}$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET');
  await link.click();
  const dash = (await (await response).json()) as DashboardJson;
  const frame = page.frameLocator('[data-testid=page-frame]');
  await expect(frame.locator('table')).toHaveCount(dash.figures.length, { timeout: 60_000 });
  return { dash, frame };
}

test('A10: six figures in two rows of three, in Template order', async ({ page }) => {
  const { dash, frame } = await openDashboard(page);
  expect(dash.figures).toHaveLength(6);
  expect(dash.layout.map((r) => r.length)).toEqual([3, 3]);
  const titleOf = new Map(dash.figures.map((f) => [f.id, f.title]));
  const boxes: { x: number; y: number }[][] = [];
  for (const row of dash.layout) {
    const rowBoxes: { x: number; y: number }[] = [];
    for (const id of row) {
      const box = await frame.getByText(titleOf.get(id)!, { exact: true }).first().boundingBox();
      expect(box, `figure ${id} is on the page`).not.toBeNull();
      rowBoxes.push({ x: box!.x, y: box!.y });
    }
    boxes.push(rowBoxes);
  }
  for (const row of boxes) {
    expect(Math.max(...row.map((b) => b.y)) - Math.min(...row.map((b) => b.y))).toBeLessThan(8);
    expect(row[0]!.x).toBeLessThan(row[1]!.x);
    expect(row[1]!.x).toBeLessThan(row[2]!.x);
  }
  expect(boxes[1]![0]!.y).toBeGreaterThan(boxes[0]![0]!.y + 20);
});

test('A11: every figure over 8 weeks equals var/sample-counts.json', async ({ page }) => {
  const { dash, frame } = await openDashboard(page);
  const sample = JSON.parse(readFileSync(resolve(repoRoot, 'var', 'sample-counts.json'), 'utf8')) as SampleCounts;
  const table = sample.tables.find((t) => t.business === dash.business);
  expect(table, `sample counts for ${dash.business}`).toBeDefined();
  const order = dash.layout.flat();
  for (const [i, id] of order.entries()) {
    const expected = table!.rows.find((r) => r.figure_id === id);
    expect(expected, `sample counts for figure ${id}`).toBeDefined();
    // Each figure has one data table of all periods (period, count); tables follow the page order checked by A10.
    const rows = await frame.locator('table').nth(i).locator('tbody tr').evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim())),
    );
    const byWeek = table!.weeks.map((week, w) => {
      const hit = rows.find((cells) => (cells[0] ?? '').includes(week));
      // The page may format the date; when no row carries the ISO date, fall back to the row's position (oldest first).
      const cells = hit ?? rows[w];
      return Number((cells?.[1] ?? '').replace(/[^0-9.-]/g, ''));
    });
    expect(byWeek, `figure ${id}`).toEqual(expected!.counts);
  }
});

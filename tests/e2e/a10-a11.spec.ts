// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// A10 (six figures, two rows of three, Template order) and A11 (every figure x 8 weeks equals var/sample-counts.json),
// both read from the Evidence page's DOM inside the dashboard iframe. They need the Service to serve the pages, so they run only with RUN_PAGES=1.
// Optional: DASHBOARD_SLUG picks the dashboard; otherwise the newest lotus-ai-works dashboard of the tester is used.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { repoRoot } from '../helpers/env.ts';
import { figureRows } from '../helpers/page.ts';
import { signIn } from './helpers.ts';

// The expected figures and their order come from the Template file, not from the Service's answer.
const template = JSON.parse(readFileSync(resolve(repoRoot, 'spec', 'lotus-dashboard.dashboard-template.json'), 'utf8')) as TemplateFile;
// The page puts each figure in a container numbered by its position in the Template's figures (1-based): data-figure-index.
const containerOf = (frame: FrameLocator, id: string) => frame.locator(`[data-figure-index="${template.figures.findIndex((f) => f.id === id) + 1}"]`);

test.skip(process.env.RUN_PAGES !== '1', 'needs the Service serving Evidence pages: set RUN_PAGES=1');
// The newest Lotus dashboard may still be waiting for its one page build (about 5 minutes, one build at a time).
test.describe.configure({ timeout: 15 * 60_000 });

interface DashboardJson {
  guid: string;
  business: string;
}
interface TemplateFile {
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
  // The first build of a page takes about five minutes; the Service shows a self-reloading "being prepared" page until then.
  await expect(frame.locator('[data-figure-index]')).toHaveCount(template.figures.length, { timeout: 12 * 60_000 });
  await expect(frame.locator('[data-figure-index] tr:has(td)').first()).toBeAttached({ timeout: 60_000 });
  return { dash, frame };
}

test('A10: six figures in two rows of three, in Template order', async ({ page }) => {
  const { frame } = await openDashboard(page);
  expect(template.figures).toHaveLength(6);
  expect(template.layout.map((r) => r.length)).toEqual([3, 3]);
  const titleOf = new Map(template.figures.map((f) => [f.id, f.title]));
  // The web app reloads the page when a refresh has finished (every refresh_seconds), so a read that lands in a reload is repeated.
  await expect(async () => {
    const boxes: { x: number; y: number }[][] = [];
    for (const row of template.layout) {
      const rowBoxes: { x: number; y: number }[] = [];
      for (const id of row) {
        const box = await containerOf(frame, id).getByText(titleOf.get(id)!, { exact: true }).first().boundingBox({ timeout: 5000 });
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
  }).toPass({ timeout: 120_000 });
});

test('A11: every figure over 8 weeks equals var/sample-counts.json', async ({ page }) => {
  const { dash, frame } = await openDashboard(page);
  const sample = JSON.parse(readFileSync(resolve(repoRoot, 'var', 'sample-counts.json'), 'utf8')) as SampleCounts;
  const table = sample.tables.find((t) => t.business === dash.business);
  expect(table, `sample counts for ${dash.business}`).toBeDefined();
  for (const id of template.layout.flat()) {
    const expected = table!.rows.find((r) => r.figure_id === id);
    expect(expected, `sample counts for figure ${id}`).toBeDefined();
    // Each figure's container holds one data table of all periods (period, count); rows are matched by week label (the Monday date), never by position.
    // A read that lands in a page reload (after a refresh) is repeated.
    await expect(async () => {
      await expect.poll(async () => (await figureRows(containerOf(frame, id))).size, { timeout: 30_000 }).toBeGreaterThanOrEqual(table!.weeks.length);
      const countByWeek = await figureRows(containerOf(frame, id));
      expect(table!.weeks.map((week) => countByWeek.get(week)), `figure ${id}`).toEqual(expected!.counts);
    }).toPass({ timeout: 120_000 });
  }
});

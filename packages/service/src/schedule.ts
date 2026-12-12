// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Refresh timing (docs/plan.md D6). A cycle counts at its start and shows the counts at its end, so an event written just after
// a cycle starts is shown at the end of the next one, and the browser then needs time to reload and draw it. So the schedule
// targets an end-to-end data staleness of refresh_seconds − RENDER_MARGIN_S: starting the next cycle at
// `last start + target − last duration` keeps the figure DRAWN in the browser within refresh_seconds while durations stay steady.
import { formatDay, mondayMs } from './counting.ts';

export const MIN_DELAY_MS = 1000;
/** Seconds of the refresh period kept for the browser to reload and draw the page after the data are refreshed. */
export const RENDER_MARGIN_S = 10;
const DAY_MS = 86_400_000;

/** The data staleness the schedule aims for: refresh_seconds − RENDER_MARGIN_S, never below one second. */
export function targetStalenessMs(refreshSeconds: number): number {
  return Math.max(MIN_DELAY_MS, (refreshSeconds - RENDER_MARGIN_S) * 1000);
}

/** Milliseconds from `nowMs` until the next cycle should start (at least one second). */
export function nextDelayMs(lastStartMs: number, lastDurationMs: number, refreshSeconds: number, nowMs: number): number {
  const nextStart = lastStartMs + targetStalenessMs(refreshSeconds) - lastDurationMs;
  return Math.max(MIN_DELAY_MS, nextStart - nowMs);
}

/** True when a cycle took longer than the refresh (Open point 3: the refresh must then be longer). */
export function overran(durationMs: number, refreshSeconds: number): boolean {
  return durationMs > refreshSeconds * 1000;
}

/**
 * The window a page shows for a figure: the eight whole weeks before this week plus the current week (by week), or the
 * 56 days before today plus today (by day). `from` inclusive, `to` exclusive, YYYY-MM-DD UTC.
 */
export function pageWindow(by: 'day' | 'week', now: Date): { from: string; to: string } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (by === 'day') return { from: formatDay(today - 56 * DAY_MS), to: formatDay(today + DAY_MS) };
  const monday = mondayMs(today);
  return { from: formatDay(monday - 56 * DAY_MS), to: formatDay(monday + 7 * DAY_MS) };
}

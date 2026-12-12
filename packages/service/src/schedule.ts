// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Refresh timing (docs/plan.md D6). A cycle counts at its start and shows the counts at its end, so an event written just after
// a cycle starts is shown at the end of the next one. Starting the next cycle at `last start + refresh − last duration` keeps
// that end-to-end staleness within refresh_seconds while durations stay steady.
import { formatDay, mondayMs } from './counting.ts';

export const MIN_DELAY_MS = 1000;
const DAY_MS = 86_400_000;

/** Milliseconds from `nowMs` until the next cycle should start (at least one second). */
export function nextDelayMs(lastStartMs: number, lastDurationMs: number, refreshSeconds: number, nowMs: number): number {
  const nextStart = lastStartMs + refreshSeconds * 1000 - lastDurationMs;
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

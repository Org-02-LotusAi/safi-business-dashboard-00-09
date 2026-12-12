// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests of the text handling behind ask_dashboard (no model, no network).
import { describe, expect, it } from 'vitest';
import { splitAnswer } from '../../chat-ui-lib/src/answer.ts';
import { createKeyFor, dashboardSystemPrompt } from '../src/ask.ts';
import { MarkerStripper, NOT_ON_DASHBOARD, SseReader, sseFrame } from '../src/ask-text.ts';
import { isGuid } from '../src/ids.ts';

function strip(chunks: string[]): { text: string; seen: boolean } {
  const s = new MarkerStripper();
  let text = '';
  for (const c of chunks) text += s.push(c);
  text += s.flush();
  return { text, seen: s.seen };
}

describe('MarkerStripper', () => {
  it('removes the marker and the space after it, however the chunks fall', () => {
    const whole = `${NOT_ON_DASHBOARD} The dashboard does not hold revenue.`;
    for (let cut = 1; cut < whole.length; cut++) {
      const r = strip([whole.slice(0, cut), whole.slice(cut)]);
      expect(r.text).toBe('The dashboard does not hold revenue.');
      expect(r.seen).toBe(true);
    }
    expect(strip([...whole]).text).toBe('The dashboard does not hold revenue.');
  });
  it('passes ordinary text, including a lone bracket, through unchanged', () => {
    expect(strip(['There were ', '[3] enquiries', ' [not']).text).toBe('There were [3] enquiries [not');
    expect(strip(['hello']).seen).toBe(false);
  });
});

describe('SSE framing', () => {
  it('writes and reads data lines', () => {
    const r = new SseReader();
    const frames = sseFrame({ type: 'text-delta', text: 'a' }) + sseFrame({ type: 'done' });
    expect(r.push(frames.slice(0, 10))).toEqual([]);
    expect(r.push(frames.slice(10)).map((p) => JSON.parse(p))).toEqual([{ type: 'text-delta', text: 'a' }, { type: 'done' }]);
  });
});

describe('splitAnswer', () => {
  it('separates the words from the openui-lang program', () => {
    const a = 'This week 5, last week 3.\n\n```openui-lang\nroot = Card([])\n```\n\nThat is up.';
    expect(splitAnswer(a)).toEqual({ text: 'This week 5, last week 3.\n\n\n\nThat is up.', code: 'root = Card([])' });
    expect(splitAnswer('Just words.')).toEqual({ text: 'Just words.', code: null });
    expect(splitAnswer('Words\n```openui-lang\nroot = Ca').code).toBeNull();
  });
});

describe('setup conversation keys', () => {
  it('repeat in one conversation gives the same v7 key; another template or person gives another', () => {
    const t = '01a25e40-1b2c-7d3e-8f40-5a6b7c8d9e0f';
    const a = createKeyFor('u1', 'first', t, undefined);
    expect(isGuid(a)).toBe(true);
    expect(a[14]).toBe('7');
    expect(createKeyFor('u1', 'first', t, undefined)).toBe(a);
    expect(createKeyFor('u2', 'first', t, undefined)).not.toBe(a);
    expect(createKeyFor('u1', 'first', t, 'harbour-kettles')).not.toBe(a);
    expect(createKeyFor('u1', 'other conversation', t, undefined)).not.toBe(a);
  });
});

describe('dashboard system prompt', () => {
  it('carries today, the week rule, the figure list, the marker and the chart format', () => {
    const p = dashboardSystemPrompt('Lotus', [{ id: 'enquiries-received', title: 'Enquiries received', by: 'week' }], new Date('2026-12-12T10:00:00Z'));
    expect(p).toContain('Today is 2026-12-12');
    expect(p).toContain('This week started 2026-12-07');
    expect(p).toContain('from 2026-11-30 and to 2026-12-14');
    expect(p).toContain('- enquiries-received: "Enquiries received" (counted by week)');
    expect(p).toContain(NOT_ON_DASHBOARD);
    expect(p).toContain('```openui-lang');
  });
});

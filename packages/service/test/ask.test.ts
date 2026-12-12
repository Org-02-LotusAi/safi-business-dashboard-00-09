// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Unit tests of the text handling behind ask_dashboard (no model, no network).
import { describe, expect, it, vi } from 'vitest';
import { splitAnswer } from '../../chat-ui-lib/src/answer.ts';
import { buildApp } from '../src/app.ts';
import { MAX_STEPS, createKeyFor, dashboardSystemPrompt } from '../src/ask.ts';
import { MarkerStripper, NOT_ON_DASHBOARD, SseReader, sseFrame } from '../src/ask-text.ts';
import { isGuid } from '../src/ids.ts';
import * as llm from '../src/llm.ts';
import * as events from '../src/events.ts';

// The loop test stubs the model and the event writer; nothing else in this file touches them.
vi.mock('../src/llm.ts', async (orig) => ({ ...(await orig<typeof import('../src/llm.ts')>()), chatStep: vi.fn() }));
vi.mock('../src/events.ts', async (orig) => ({ ...(await orig<typeof import('../src/events.ts')>()), writeEvent: vi.fn(async () => ({})) }));

function strip(chunks: string[]): { text: string; seen: boolean } {
  const s = new MarkerStripper();
  let text = '';
  for (const c of chunks) text += s.push(c);
  text += s.flush();
  return { text, seen: s.seen };
}

describe('MarkerStripper', () => {
  it('removes the marker and the space after it at the start of the answer, however the chunks fall', () => {
    const whole = `${NOT_ON_DASHBOARD} The dashboard does not hold revenue.`;
    for (let cut = 1; cut < whole.length; cut++) {
      const r = strip([whole.slice(0, cut), whole.slice(cut)]);
      expect(r.text).toBe('The dashboard does not hold revenue.');
      expect(r.seen).toBe(true);
    }
    expect(strip([...whole]).text).toBe('The dashboard does not hold revenue.');
  });
  it('accepts leading whitespace before the marker, in any split', () => {
    const whole = `
  ${NOT_ON_DASHBOARD}

No revenue here.`;
    for (let cut = 1; cut < whole.length; cut++) {
      const r = strip([whole.slice(0, cut), whole.slice(cut)]);
      expect(r.text).toBe('No revenue here.');
      expect(r.seen).toBe(true);
    }
  });
  it('passes ordinary text, including a lone bracket, through unchanged', () => {
    expect(strip(['There were ', '[3] enquiries', ' [not']).text).toBe('There were [3] enquiries [not');
    expect(strip(['hello']).seen).toBe(false);
    expect(strip(['[not', '-on-', 'dash']).text).toBe('[not-on-dash');
  });
  it('treats the marker anywhere but the start as ordinary text, left as it is', () => {
    const whole = `There were 5. ${NOT_ON_DASHBOARD} Then more.`;
    for (let cut = 1; cut < whole.length; cut++) {
      const r = strip([whole.slice(0, cut), whole.slice(cut)]);
      expect(r.text).toBe(whole);
      expect(r.seen).toBe(false);
    }
    // After a first step of text, a marker in a later step is not at the start either.
    const s = new MarkerStripper();
    let t = s.push('Fetching. ') + s.flush();
    t += s.push(`${NOT_ON_DASHBOARD} x`) + s.flush();
    expect(t).toBe(`Fetching. ${NOT_ON_DASHBOARD} x`);
    expect(s.seen).toBe(false);
  });
  it('flushes a held-back start between steps, and a marker split by a step keeps its place only before any text', () => {
    const s = new MarkerStripper();
    expect(s.push('[not')).toBe('');
    expect(s.flush()).toBe('[not'); // step ended: it was not the marker
    expect(s.push(NOT_ON_DASHBOARD)).toBe(NOT_ON_DASHBOARD); // so a later marker is ordinary text
    expect(s.seen).toBe(false);
    const w = new MarkerStripper();
    expect(w.push('  ') + w.flush()).toBe('  '); // whitespace only in step one: the start is still open
    expect(w.push(`${NOT_ON_DASHBOARD} no`)).toBe('no');
    expect(w.seen).toBe(true);
  });
});

describe('ask tool loop', () => {
  const GUID = '01a25e40-1b2c-7d3e-8f40-5a6b7c8d9e0f';
  const row = { instance_guid: GUID, owner_id: 'u1', template_guid: GUID, business: 'lotus-ai-works', slug: 's', name: 'Lotus', template: { figures: [{ id: 'visits', title: 'Visits', by: 'week' }] } };
  function app() {
    const { app } = buildApp({
      authenticate: async () => 'u1',
      gateway: {} as never,
      store: { forCaller: () => ({ get: async () => row }) } as never,
      publicUrl: 'http://x',
      testMode: () => false,
      logger: false,
    });
    return app;
  }
  const askIt = async (a: ReturnType<typeof app>) => {
    const r = await a.inject({
      method: 'POST',
      url: '/v1/ask',
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
      payload: JSON.stringify({ dashboard_guid: GUID, messages: [{ role: 'user', content: 'hi' }] }),
    });
    return r.payload.split(/\n\n/).filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)));
  };

  it('stops at MAX_STEPS when the model keeps asking for tools: no tool runs after the last step, an error event, no question event', async () => {
    const chat = vi.mocked(llm.chatStep);
    const write = vi.mocked(events.writeEvent);
    chat.mockReset();
    write.mockClear();
    chat.mockImplementation(async () => ({ text: '', toolCalls: [{ id: 'c', name: 'get_figures', arguments: '{}' }] }));
    const a = app();
    const evs = await askIt(a);
    await a.close();
    expect(chat).toHaveBeenCalledTimes(MAX_STEPS);
    expect(chat.mock.calls.map((c) => c[2])).toEqual([...Array(MAX_STEPS - 1).fill('auto'), 'none']);
    expect(evs.filter((e) => e.type === 'tool-call')).toHaveLength(MAX_STEPS - 1);
    expect(evs.at(-1)).toEqual({ type: 'error', message: 'The AI did not finish its answer.' });
    expect(evs.some((e) => e.type === 'done')).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('a mid-answer marker is an answered question, not a refusal; a marker at the start is refused', async () => {
    const chat = vi.mocked(llm.chatStep);
    const write = vi.mocked(events.writeEvent);
    for (const [chunks, name] of [
      [['Five ', NOT_ON_DASHBOARD, ' ok'], 'question.answered'],
      [['[not-on-', 'dashboard] Nope.'], 'question.refused'],
    ] as const) {
      chat.mockReset();
      write.mockClear();
      chat.mockImplementation(async (_m, _t, _c, onText) => {
        chunks.forEach((c) => onText(c));
        return { text: chunks.join(''), toolCalls: [] };
      });
      const a = app();
      const evs = await askIt(a);
      await a.close();
      expect(evs.at(-1)).toEqual({ type: 'done' });
      expect(write.mock.calls[0]![0].name).toBe(name);
      const text = evs.filter((e) => e.type === 'text-delta').map((e) => e.text).join('');
      expect(text).toBe(name === 'question.answered' ? `Five ${NOT_ON_DASHBOARD} ok` : 'Nope.');
    }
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

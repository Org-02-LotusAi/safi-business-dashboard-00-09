// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import type { ChatModelAdapter, ChatModelRunResult } from '@assistant-ui/react';
import { problemMessage } from './api.ts';
import { accessToken } from './supabase.ts';

type AskEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; id: string; name: string; arguments: object }
  | { type: 'tool-result'; id: string; ok: boolean }
  | { type: 'done' }
  | { type: 'error'; message: string };

const WORKING: Record<string, string> = {
  get_figures: 'Looking up the figures',
  register_template: 'Registering the template',
  create_dashboard: 'Making the dashboard',
  get_dashboard: 'Reading the dashboard',
};

/** The JSON of one SSE frame (its `data:` lines), or null when the frame carries no data. A bad payload becomes a readable error. */
function parseFrame(frame: string): AskEvent | null {
  const data = frame
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trimStart())
    .join('\n');
  if (!data) return null;
  try {
    return JSON.parse(data) as AskEvent;
  } catch {
    throw new Error('The answer could not be read: the Service sent something unexpected. Try asking again.');
  }
}

/** Split an SSE byte stream into the JSON of each `data:` frame. Frames end with a blank line (LF or CRLF); a last frame without one is still read. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AskEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    for (let m = /\r?\n\r?\n/.exec(buffer); m; m = /\r?\n\r?\n/.exec(buffer)) {
      const frame = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      const ev = parseFrame(frame);
      if (ev) yield ev;
    }
    if (done) {
      const ev = parseFrame(buffer);
      if (ev) yield ev;
      return;
    }
  }
}

/** The text of a thread message, with any attached file's text inlined after the typed words. */
function messageText(m: { role: string; content: readonly { type: string; text?: string }[]; attachments?: readonly { content?: readonly { type: string; text?: string }[] }[] }): string {
  const parts = m.content.filter((c) => c.type === 'text').map((c) => c.text ?? '');
  if (m.role === 'user') {
    for (const a of m.attachments ?? []) {
      for (const c of a.content ?? []) if (c.type === 'text') parts.push(c.text ?? '');
    }
  }
  return parts.join('\n\n');
}

/** Sends the conversation to POST /v1/ask and yields the streamed answer text. dashboardGuid null is the setup conversation. */
export function askAdapter(dashboardGuid: string | null): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void> {
      const token = await accessToken();
      if (!token) throw new Error('You are signed out. Sign in again.');
      const res = await fetch('/v1/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        body: JSON.stringify({
          dashboard_guid: dashboardGuid,
          messages: messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({ role: m.role, content: messageText(m as never) }))
            .filter((m) => m.content.length > 0),
        }),
        signal: abortSignal,
      });
      if (!res.ok || !res.body) throw new Error(await problemMessage(res));

      let answer = '';
      let working: string | null = 'Thinking';
      const snapshot = (): ChatModelRunResult => ({
        content: [{ type: 'text', text: answer }],
        metadata: { custom: { working } },
      });
      yield snapshot();
      for await (const ev of readEvents(res.body)) {
        if (ev.type === 'text-delta') {
          answer += ev.text;
          working = null;
        } else if (ev.type === 'tool-call') {
          working = WORKING[ev.name] ?? 'Working';
        } else if (ev.type === 'tool-result') {
          working = 'Thinking';
        } else if (ev.type === 'error') {
          throw new Error(ev.message);
        } else if (ev.type === 'done') {
          working = null;
        }
        yield snapshot();
      }
      yield snapshot();
    },
  };
}

// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Parts of ask_dashboard that are plain text handling: the not-on-dashboard marker and the SSE wire format.

/** The AI begins an answer with this when the dashboard does not hold what was asked. The Service removes it from the stream. */
export const NOT_ON_DASHBOARD = '[not-on-dashboard]';

/**
 * Honours the marker only at the very start of the whole answer (after optional leading whitespace), even when it arrives
 * split across chunks, removes it with the whitespace after it, and remembers that it was seen. Anywhere else the marker is
 * ordinary text and is passed through unchanged. While the start of the answer could still become the marker it is held back.
 */
export class MarkerStripper {
  seen = false;
  #buf = '';
  /** True once the start of the answer is settled (marker found, or the answer began with something else). */
  #decided = false;
  #skipSpace = false;

  push(chunk: string): string {
    if (this.#decided) {
      if (!this.#skipSpace) return chunk;
      const rest = chunk.replace(/^\s+/, '');
      if (rest !== '') this.#skipSpace = false;
      return rest;
    }
    this.#buf += chunk;
    const head = this.#buf.replace(/^\s+/, '');
    if (head === '') return '';
    if (head.startsWith(NOT_ON_DASHBOARD)) {
      this.seen = true;
      this.#decided = true;
      this.#buf = '';
      const rest = head.slice(NOT_ON_DASHBOARD.length).replace(/^\s+/, '');
      this.#skipSpace = rest === '';
      return rest;
    }
    if (NOT_ON_DASHBOARD.startsWith(head)) return '';
    this.#decided = true;
    const out = this.#buf;
    this.#buf = '';
    return out;
  }

  /**
   * The text held back at the start of the answer. Call it at the end of every model step and at the end of the answer:
   * what was held turned out not to be the marker. After a step that ended with only whitespace the start stays open.
   */
  flush(): string {
    const rest = this.#buf;
    this.#buf = '';
    if (rest.trim() !== '') this.#decided = true;
    return rest;
  }
}

/** One server-sent event: a `data:` line holding the event as JSON, then a blank line. */
export function sseFrame(event: unknown): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Splits an SSE byte stream into the payloads of its `data:` lines (events are separated by a blank line). */
export class SseReader {
  #buf = '';
  push(chunk: string): string[] {
    this.#buf += chunk;
    const out: string[] = [];
    for (;;) {
      const m = /\r?\n\r?\n/.exec(this.#buf);
      if (!m) return out;
      const block = this.#buf.slice(0, m.index);
      this.#buf = this.#buf.slice(m.index + m[0].length);
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data !== '') out.push(data);
    }
  }
}

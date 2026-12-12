// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Parts of ask_dashboard that are plain text handling: the not-on-dashboard marker and the SSE wire format.

/** The AI begins an answer with this when the dashboard does not hold what was asked. The Service removes it from the stream. */
export const NOT_ON_DASHBOARD = '[not-on-dashboard]';

/**
 * Removes the marker from streamed text, even when it arrives split across chunks, and remembers that it was seen.
 * Text that might be the start of the marker is held back until the next chunk shows what it is.
 */
export class MarkerStripper {
  seen = false;
  #buf = '';
  #skipSpace = false;

  push(chunk: string): string {
    this.#buf += chunk;
    let out = '';
    for (;;) {
      if (this.#skipSpace) {
        this.#buf = this.#buf.replace(/^\s+/, '');
        if (this.#buf === '') return out;
        this.#skipSpace = false;
      }
      const i = this.#buf.indexOf(NOT_ON_DASHBOARD);
      if (i >= 0) {
        out += this.#buf.slice(0, i);
        this.#buf = this.#buf.slice(i + NOT_ON_DASHBOARD.length);
        this.seen = true;
        this.#skipSpace = true;
        continue;
      }
      // Hold back the longest tail that could still become the marker.
      let keep = 0;
      for (let n = Math.min(this.#buf.length, NOT_ON_DASHBOARD.length - 1); n > 0; n--) {
        if (NOT_ON_DASHBOARD.startsWith(this.#buf.slice(this.#buf.length - n))) {
          keep = n;
          break;
        }
      }
      out += this.#buf.slice(0, this.#buf.length - keep);
      this.#buf = this.#buf.slice(this.#buf.length - keep);
      return out;
    }
  }

  /** The held-back tail at the end of the answer (it turned out not to be the marker). */
  flush(): string {
    const rest = this.#skipSpace ? '' : this.#buf;
    this.#buf = '';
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

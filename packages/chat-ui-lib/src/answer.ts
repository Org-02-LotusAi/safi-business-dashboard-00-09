// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The shape of a chart answer: plain words, then the chart as OpenUI Lang inside a fenced block, then optionally more words.
// This is the "inline mode" of @openuidev/lang-core, so the same fence is what its parser and Renderer already understand.
export const ANSWER_FENCE_OPEN = '```openui-lang';
export const ANSWER_FENCE_CLOSE = '```';

export interface SplitAnswer {
  /** The words outside the fence, joined (before first). */
  text: string;
  /** The OpenUI Lang program inside the first fence, or null when the answer has no chart (or its fence is still open). */
  code: string | null;
}

/** Split an answer into its words and its chart program. A fence that is not closed yet (still streaming) gives code null. */
export function splitAnswer(answer: string): SplitAnswer {
  const open = answer.indexOf(ANSWER_FENCE_OPEN);
  if (open < 0) return { text: answer.trim(), code: null };
  const bodyStart = answer.indexOf('\n', open);
  if (bodyStart < 0) return { text: answer.slice(0, open).trim(), code: null };
  const close = answer.indexOf(ANSWER_FENCE_CLOSE, bodyStart);
  if (close < 0) return { text: answer.slice(0, open).trim(), code: null };
  const text = `${answer.slice(0, open)}${answer.slice(close + ANSWER_FENCE_CLOSE.length)}`.trim();
  return { text, code: answer.slice(bodyStart + 1, close).trim() };
}

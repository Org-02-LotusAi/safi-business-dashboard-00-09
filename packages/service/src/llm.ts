// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Client for LiteLLM's OpenAI-compatible /chat/completions (streaming). The Service only ever asks for the model profile `standard`.
// The master key is read from the environment per call and never logged or put in an error message.
import { secret } from './config.ts';
import { SseReader } from './ask-text.ts';

export interface ChatToolCall {
  id: string;
  name: string;
  /** The arguments as the model wrote them (JSON text, not yet parsed). */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** LiteLLM could not be reached, refused, or answered something unreadable. The message never carries a secret. */
export class LlmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface ChatStep {
  text: string;
  toolCalls: ChatToolCall[];
}

const STEP_TIMEOUT_MS = 120_000;

/**
 * One model call, streamed. `onText` gets each piece of text as it arrives; the result holds the whole text and any tool calls.
 * toolChoice 'none' makes the model answer in words even though tools are defined.
 */
export async function chatStep(
  messages: ChatMessage[],
  tools: ChatTool[],
  toolChoice: 'auto' | 'none',
  onText: (t: string) => void,
  signal: AbortSignal,
): Promise<ChatStep> {
  const base = secret('LITELLM_BASE_URL').replace(/\/+$/, '');
  const key = secret('LITELLM_MASTER_KEY');
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({
        model: 'standard',
        stream: true,
        messages,
        ...(tools.length > 0
          ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: toolChoice }
          : {}),
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_TIMEOUT_MS)]),
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new LlmError(`the AI service could not be reached (${e instanceof Error ? e.name : 'error'})`);
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    throw new LlmError(`the AI service refused the request (status ${res.status})`);
  }

  let text = '';
  const calls = new Map<number, ChatToolCall>();
  const reader = new SseReader();
  const decoder = new TextDecoder();
  const handle = (payload: string): void => {
    if (payload === '[DONE]') return;
    let j: any;
    try {
      j = JSON.parse(payload);
    } catch {
      throw new LlmError('the AI service sent something that is not JSON');
    }
    if (j?.error) throw new LlmError('the AI service reported an error');
    const delta = j?.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === 'string' && delta.content !== '') {
      text += delta.content;
      onText(delta.content);
    }
    for (const tc of delta.tool_calls ?? []) {
      const idx = typeof tc.index === 'number' ? tc.index : 0;
      const cur = calls.get(idx) ?? { id: '', name: '', arguments: '' };
      if (typeof tc.id === 'string' && tc.id !== '') cur.id = tc.id;
      if (typeof tc.function?.name === 'string') cur.name += tc.function.name;
      if (typeof tc.function?.arguments === 'string') cur.arguments += tc.function.arguments;
      calls.set(idx, cur);
    }
  };
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      for (const payload of reader.push(decoder.decode(chunk, { stream: true }))) handle(payload);
    }
  } catch (e) {
    if (e instanceof LlmError || signal.aborted) throw e;
    throw new LlmError(`the AI service stream broke (${e instanceof Error ? e.name : 'error'})`);
  }
  const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c], i) => ({ ...c, id: c.id || `call_${i}` }));
  return { text, toolCalls };
}

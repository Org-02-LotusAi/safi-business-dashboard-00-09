// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useLocalRuntime,
} from '@assistant-ui/react';
import { useMemo } from 'react';
import { Answer } from './Answer.tsx';
import { askAdapter } from './ask-adapter.ts';
import { jsonAttachmentAdapter } from './attachment.ts';

function AttachmentChip() {
  const name = useAuiState((s) => (s as unknown as { attachment?: { name?: string } }).attachment?.name);
  return <div className="chip">{name ?? 'file'}</div>;
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className="msg msg-user">
      <MessagePrimitive.Attachments>{() => <AttachmentChip />}</MessagePrimitive.Attachments>
      <div className="bubble">
        <MessagePrimitive.Parts />
      </div>
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  const working = useAuiState((s) => (s.message.metadata as { custom?: { working?: string | null } }).custom?.working ?? null);
  const status = useAuiState((s) => s.message.status);
  const failed = status?.type === 'incomplete' && status.reason === 'error';
  const raw = failed ? (status as { error?: unknown }).error : undefined;
  const error = typeof raw === 'string' ? raw : ((raw as { message?: string } | undefined)?.message ?? '');
  return (
    <MessagePrimitive.Root className="msg msg-assistant">
      <div className="bubble">
        {working && !failed ? (
          <div className="working" role="status" data-testid="working">
            <span className="dots" aria-hidden="true" />
            {working}
          </div>
        ) : null}
        <MessagePrimitive.Parts
          components={{ Text: ({ text, status: s }) => <Answer text={text} streaming={s.type === 'running'} /> }}
        />
        {failed ? (
          <p className="error" role="alert">
            {error || 'The answer could not be finished. Ask again.'}
          </p>
        ) : null}
      </div>
    </MessagePrimitive.Root>
  );
}

export function Chat({ dashboardGuid, hint }: { dashboardGuid: string | null; hint: string }) {
  const adapter = useMemo(() => askAdapter(dashboardGuid), [dashboardGuid]);
  const runtime = useLocalRuntime(adapter, { adapters: { attachments: jsonAttachmentAdapter } });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="thread" data-testid="chat">
        <ThreadPrimitive.Viewport className="viewport">
          <ThreadPrimitive.Empty>
            <p className="empty">{hint}</p>
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages>
            {({ message }) => (message.role === 'user' ? <UserMessage /> : <AssistantMessage />)}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        <ComposerPrimitive.Root className="composer">
          <ComposerPrimitive.Attachments>{() => <AttachmentChip />}</ComposerPrimitive.Attachments>
          <div className="composer-row">
            {dashboardGuid === null ? (
              <ComposerPrimitive.AddAttachment className="btn btn-quiet" aria-label="Attach a .json file">
                Attach .json
              </ComposerPrimitive.AddAttachment>
            ) : null}
            <ComposerPrimitive.Input className="input" rows={1} placeholder="Ask a question" aria-label="Your message" />
            <ComposerPrimitive.Send className="btn btn-primary">Send</ComposerPrimitive.Send>
          </div>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

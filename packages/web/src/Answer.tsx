// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { Renderer } from '@openuidev/react-lang';
import { answerLibrary, splitAnswer } from '@safi/chat-ui-lib';
import ReactMarkdown from 'react-markdown';

/** An assistant answer: the words as markdown, then the chart (OpenUI block) when its fence has closed. */
export function Answer({ text, streaming }: { text: string; streaming: boolean }) {
  const { text: words, code } = splitAnswer(text);
  return (
    <div className="answer">
      {words ? (
        <div className="answer-words">
          <ReactMarkdown>{words}</ReactMarkdown>
        </div>
      ) : null}
      {code ? (
        <div className="answer-chart" data-testid="answer-chart">
          <Renderer response={code} library={answerLibrary} isStreaming={streaming} />
        </div>
      ) : null}
    </div>
  );
}

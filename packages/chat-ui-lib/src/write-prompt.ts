// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// Writes packages/service/src/openui-prompt.txt from the answer library (the fence format is our own: lang-core inline mode tells the AI not to draw when asked a question). Run: npm run -w packages/chat-ui-lib prompt (Node 22).
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWER_FENCE_OPEN } from './answer.ts';
import { answerLibrary } from './library.ts';

const PREAMBLE = `You can draw a chart in your answer with openui-lang, a small declarative language. Your answer is plain words, then the chart program in a fenced block (the rules at the end say exactly how). Only the program inside the fence is openui-lang; the words around it are ordinary text.`;

const RULES = [
  `Write your answer in plain words first. Then, when a chart helps, add ONE fenced block that starts with the line ${ANSWER_FENCE_OPEN} and ends with a line of three backticks. You may add a sentence after the block.`,
  `Chart values must be numbers you got from get_figures, copied exactly. Never invent, estimate, round or total a value. A label is the period exactly as get_figures returned it (a week is its Monday date).`,
  `Use BarChart to compare periods or figures and LineChart for a trend over many periods. Put the periods in labels and one Series per figure, named with the figure's title.`,
  `Always give the chart a CardHeader with a short title. Do not use any other component.`,
  `If the question is not answered by figures, or you have no numbers, do not draw a chart.`,
];

const EXAMPLE = `Example of an answer that compares two weeks of one figure:

This week there were 12 enquiries against 9 last week.

${ANSWER_FENCE_OPEN}
root = Card([header, chart])
header = CardHeader("Enquiries, this week and last")
chart = BarChart(["2026-12-07", "2026-11-30"], [s1])
s1 = Series("Enquiries received", [12, 9])
\`\`\``;

const text = answerLibrary.prompt({ preamble: PREAMBLE, additionalRules: RULES, examples: [EXAMPLE] });
const out = resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'service', 'src', 'openui-prompt.txt');
writeFileSync(out, `${text}\n`, 'utf8');
console.log(`wrote ${out} (${text.length} characters)`);

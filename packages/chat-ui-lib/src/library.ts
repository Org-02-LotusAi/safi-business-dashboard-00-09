// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
// The OpenUI component library that draws a dashboard answer in chat: bar and line charts inside a Card.
// The components are react-ui's own (taken from its chat library, unmodified); only the choice of which ones are offered is ours.
// Shared by the Service (its prompt is generated from this library) and by the web app (it renders with this library).
import { createLibrary } from '@openuidev/react-lang';
import { openuiChatLibrary } from '@openuidev/react-ui/genui-lib';

const pick = (name: string) => {
  const c = openuiChatLibrary.components[name];
  if (!c) throw new Error(`@openuidev/react-ui has no component named ${name}`);
  return c;
};

export const answerLibrary = createLibrary({
  root: 'Card',
  components: ['Card', 'CardHeader', 'BarChart', 'LineChart', 'Series'].map(pick),
});

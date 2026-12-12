// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import type { AttachmentAdapter } from '@assistant-ui/react';

const MAX_BYTES = 200_000;

/** Accepts one .json file; its text goes into the message the person sends (the setup conversation reads it as a Template). */
export const jsonAttachmentAdapter: AttachmentAdapter = {
  accept: '.json,application/json',
  async add({ file }) {
    if (!file.name.toLowerCase().endsWith('.json')) throw new Error('Only .json files can be attached.');
    if (file.size > MAX_BYTES) throw new Error('That file is too large to send (200 KB at most).');
    return {
      id: `${file.name}-${file.size}-${file.lastModified}`,
      type: 'document',
      name: file.name,
      contentType: 'application/json',
      file,
      status: { type: 'requires-action', reason: 'composer-send' },
    };
  },
  async send(attachment) {
    const text = await attachment.file.text();
    try {
      JSON.parse(text);
    } catch {
      throw new Error(`${attachment.name} is not valid JSON.`);
    }
    return {
      ...attachment,
      status: { type: 'complete' },
      content: [{ type: 'text', text: `Attached file ${attachment.name}:\n${text}` }],
    };
  },
  async remove() {},
};

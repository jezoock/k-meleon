// `plain`: the only type of the core. One paragraph per line, no marks, no escapes: the value is the text.

import type { TextType } from '../../../src/core';

export const plain = {
  name: 'plain',
  label: 'Plain text',
  mimeType: 'text/plain',
  schema: { blocks: { paragraph: { marks: 'none' } } },
  syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
  clipboard: { write: { 'text/plain': 'source' }, read: [{ format: 'text/plain', as: 'source' }] },
} satisfies TextType;

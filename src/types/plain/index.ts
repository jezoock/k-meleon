// `plain`: the text type of the core, always available. One paragraph per line, no marks, no escapes: the value is the
// text. It is data only: its syntax (a default block and a line separator) is read and written by the declarative syntax
// engine of the core (src/core/format.ts), which KM-10 completes with rules; no codec.

import type { TextType } from '../../core';

export const plain = {
  name: 'plain',
  label: 'Plain text',
  mimeType: 'text/plain',
  schema: { blocks: { paragraph: { marks: 'none' } } },
  syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
  // Copy writes the text; paste reads the text only, so rich content (HTML) pastes as its text.
  // Undo and redo, with the key bindings every editor has (the labels are the standard vocabulary's).
  toolbar: [
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
  clipboard: { write: { 'text/plain': 'source' }, read: [{ format: 'text/plain', as: 'source' }] },
  // Its rich view is its source (one paragraph per line, no marks): there is nothing more to show in a source view.
  sourceView: false,
} satisfies TextType;

export default plain;

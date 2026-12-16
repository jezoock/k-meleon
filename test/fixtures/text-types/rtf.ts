// A subset of RTF: bold, italic, underline, paragraphs, line breaks, Unicode escapes, the document wrapper. This syntax
// writes RTF and reads what it writes; reading RTF from word processors (font and colour tables, `\*` destinations,
// nested groups) needs a codec, which KM-13 adds as `codec.parse` on top of this syntax. Data only.

import type { TextType } from '../../../src/core';
import { atoms, commands, labels, marks } from './rich-text';

export const rtf = {
  name: 'rtf',
  label: 'RTF',
  mimeType: 'text/rtf',
  schema: {
    blocks: { paragraph: { label: 'paragraph' } },
    marks: { bold: marks.bold, italic: marks.italic, underline: marks.underline },
    atoms,
  },
  syntax: {
    document: { open: '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}\n', close: '}' },
    defaultBlock: 'paragraph',
    // `\par` ends every paragraph, the last one too; it ends at a space or at the next non-letter.
    blockSeparator: { write: '\\par\n', read: '\\\\par(?![a-z]) ?', terminates: true },
    marks: [
      { kind: 'template', mark: 'bold', open: '{\\b ', close: '}', alternatives: [{ open: '\\b ', close: '\\b0 ' }] },
      { kind: 'template', mark: 'italic', open: '{\\i ', close: '}', alternatives: [{ open: '\\i ', close: '\\i0 ' }] },
      { kind: 'template', mark: 'underline', open: '{\\ul ', close: '}', alternatives: [{ open: '\\ul ', close: '\\ulnone ' }] },
    ],
    atoms: [{ kind: 'template', atom: 'hardBreak', template: '\\line ' }],
    escapes: {
      // `é` is written `\u233?`: a signed 16-bit code unit, then `?`, the fallback character of old readers.
      text: { prefix: { char: '\\', chars: '\\{}', when: 'always' }, unicode: { above: 127, template: '\\u{code}?', units: 'utf16', signed: true } },
    },
    // Line ends in RTF source are not content.
    whitespace: { ignoreNewlines: true },
  },
  commands: [
    ...commands.filter(command => ['bold', 'italic', 'hard-break'].includes(command.id)),
    { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  ],
  keymap: { 'Mod-b': 'bold', 'Mod-i': 'italic', 'Mod-u': 'underline', 'Shift-Enter': 'hard-break' },
  toolbar: [
    {
      label: 'formatting',
      items: [
        { command: 'bold', icon: 'bold' },
        { command: 'italic', icon: 'italic' },
        { command: 'underline', icon: 'underline' },
      ],
    },
    'separator',
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
  labels,
  clipboard: {
    write: { 'text/plain': 'text', 'text/html': 'html', 'text/rtf': 'source' },
    read: [
      { format: 'text/rtf', as: 'source' },
      { format: 'text/html', as: 'html' },
      { format: 'text/plain', as: 'text' },
    ],
  },
} satisfies TextType;

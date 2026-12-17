// A subset of Markdown (CommonMark): headings, paragraphs, bold, italic, inline code, links, lists, blockquotes, fenced
// code, hard breaks. Data only.

import type { TextType } from '../../../src/core';
import { atoms, blocks, commands, keymap, labels, marks, toolbar } from './rich-text';

export const markdown = {
  name: 'markdown',
  label: 'Markdown',
  mimeType: 'text/markdown',
  schema: {
    blocks,
    marks: { bold: marks.bold, italic: marks.italic, code: marks.code, link: marks.link },
    atoms,
  },
  syntax: {
    defaultBlock: 'paragraph',
    // One blank line written; any number read.
    blockSeparator: { write: '\n\n', read: '\\n(?:[ \\t]*\\n)+' },
    blocks: [
      { kind: 'prefix', block: 'heading', prefix: '# ', repeat: { attr: 'level', min: 1, max: 6 }, inputRule: true },
      { kind: 'prefix', block: 'blockquote', prefix: '> ', content: 'blocks', continuation: '> ', inputRule: true },
      {
        kind: 'prefix',
        block: 'listItem',
        prefix: '- ',
        alternatives: ['* ', '+ '],
        content: 'blocks',
        continuation: '  ',
        // The blocks of an item on the lines that follow: a nested list right under its paragraph.
        separator: '\n',
        container: { block: 'bulletList', separator: '\n' },
        inputRule: true,
      },
      {
        kind: 'prefix',
        block: 'listItem',
        prefix: '{n}. ',
        alternatives: ['{n}) '],
        content: 'blocks',
        continuation: '   ',
        separator: '\n',
        container: { block: 'orderedList', separator: '\n', numbering: 'start' },
        inputRule: true,
      },
      { kind: 'fence', block: 'codeBlock', fence: '```', alternatives: ['~~~'], info: 'language', inputRule: true },
    ],
    marks: [
      // Tried first: nothing inside inline code is syntax.
      { kind: 'delimiter', mark: 'code', delimiter: '`', content: 'raw', priority: 1 },
      { kind: 'delimiter', mark: 'bold', delimiter: '**', alternatives: ['__'], inputRule: true },
      { kind: 'delimiter', mark: 'italic', delimiter: '*', alternatives: ['_'], inputRule: true },
      { kind: 'template', mark: 'link', open: '[', close: ']({href})', patterns: { href: '[^\\s)]+' } },
    ],
    atoms: [{ kind: 'template', atom: 'hardBreak', template: '\\\n', alternatives: ['  \n'] }],
    escapes: {
      text: { prefix: { char: '\\', chars: '\\`*_[]#+-.!>~' } },
      attribute: { prefix: { char: '\\', chars: '\\()[]' } },
    },
    whitespace: { softBreak: 'newline' },
  },
  commands,
  keymap,
  toolbar,
  labels,
  // Copying from the rich view gives the Markdown source as plain text, and HTML for rich targets.
  clipboard: {
    write: { 'text/plain': 'source', 'text/html': 'html' },
    read: [
      { format: 'text/html', as: 'html' },
      { format: 'text/plain', as: 'source' },
    ],
  },
} satisfies TextType;

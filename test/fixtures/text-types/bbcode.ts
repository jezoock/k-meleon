// A custom type, as an integrator would write it (requirement 6): BBCode, `[b]…[/b]`, with templates only. Data only:
// it could come from a JSON file.

import type { TextType } from '../../../src/core';
import { blocks, marks } from './rich-text';

export const bbcode = {
  name: 'bbcode',
  label: 'BBCode',
  schema: {
    blocks: {
      paragraph: blocks.paragraph,
      blockquote: blocks.blockquote,
      codeBlock: blocks.codeBlock,
      bulletList: blocks.bulletList,
      // One line per item: a textblock, unlike the `listItem` of Markdown and HTML.
      listItem: { label: 'listItem' },
    },
    marks: {
      bold: marks.bold,
      italic: marks.italic,
      underline: marks.underline,
      strike: marks.strike,
      // `format: 'url'`: a URL may have `MAX_URL_LENGTH` characters, and an unsafe one is no link.
      link: { ...marks.link, attrs: { href: { type: 'string', format: 'url' } } },
    },
  },
  syntax: {
    defaultBlock: 'paragraph',
    blockSeparator: '\n',
    blocks: [
      { kind: 'template', block: 'blockquote', open: '[quote]\n', close: '\n[/quote]', content: 'blocks' },
      { kind: 'template', block: 'codeBlock', open: '[code]\n', close: '\n[/code]', content: 'raw' },
      { kind: 'template', block: 'bulletList', open: '[list]\n', close: '\n[/list]', content: 'blocks' },
      { kind: 'prefix', block: 'listItem', prefix: '[*]' },
    ],
    marks: [
      { kind: 'template', mark: 'bold', open: '[b]', close: '[/b]', alternatives: [{ open: '[B]', close: '[/B]' }] },
      { kind: 'template', mark: 'italic', open: '[i]', close: '[/i]', alternatives: [{ open: '[I]', close: '[/I]' }] },
      { kind: 'template', mark: 'underline', open: '[u]', close: '[/u]', alternatives: [{ open: '[U]', close: '[/U]' }] },
      { kind: 'template', mark: 'strike', open: '[s]', close: '[/s]', alternatives: [{ open: '[S]', close: '[/S]' }] },
      { kind: 'template', mark: 'link', open: '[url={href}]', close: '[/url]', patterns: { href: '[^\\]]+' } },
    ],
  },
  commands: [
    { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
    { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
    { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
    { id: 'strike', label: 'strike', run: [{ op: 'toggleMark', mark: 'strike' }] },
    { id: 'link', label: 'link', run: [{ op: 'toggleMark', mark: 'link' }] },
    { id: 'blockquote', label: 'blockquote', run: [{ op: 'toggleWrap', block: 'blockquote' }] },
    { id: 'bullet-list', label: 'bulletList', run: [{ op: 'toggleWrap', block: 'bulletList' }] },
  ],
  keymap: { 'Mod-b': 'bold', 'Mod-i': 'italic', 'Mod-u': 'underline' },
  toolbar: [
    { command: 'bold', icon: 'bold' },
    { command: 'italic', icon: 'italic' },
    { command: 'underline', icon: 'underline' },
    { command: 'strike', icon: 'strikethrough' },
    'separator',
    { command: 'link', icon: 'link' },
    { command: 'blockquote', icon: 'blockquote' },
    { command: 'bullet-list', icon: 'list-bullet' },
  ],
  labels: {
    paragraph: 'Paragraph',
    blockquote: 'Quote',
    codeBlock: 'Code',
    bulletList: 'Bulleted list',
    listItem: 'List item',
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strike: 'Strikethrough',
    link: 'Link',
  },
} satisfies TextType;

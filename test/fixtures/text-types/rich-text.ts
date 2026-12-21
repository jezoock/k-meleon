// The pieces that Markdown, HTML, RTF and BBCode share: the standard blocks and marks, their commands, keys and toolbar.
// One model, several syntaxes: each type picks what it allows and adds its own syntax.

import type { AtomSpec, BlockSpec, CommandSpec, KeyBindings, MarkSpec, ToolbarItem } from '../../../src/core';

const level = { type: 'number', default: 1, values: [1, 2, 3, 4, 5, 6] } as const;

export const blocks = {
  paragraph: { label: 'paragraph' },
  heading: { attrs: { level }, label: 'heading' },
  blockquote: { content: 'block+', label: 'blockquote' },
  bulletList: { content: 'listItem+', groups: ['list'], label: 'bulletList' },
  orderedList: { content: 'listItem+', groups: ['list'], attrs: { start: { type: 'number', default: 1 } }, label: 'orderedList' },
  listItem: { content: 'paragraph block*', label: 'listItem' },
  codeBlock: { code: true, attrs: { language: { type: 'string', default: null } }, label: 'codeBlock' },
} satisfies Record<string, BlockSpec>;

export const marks = {
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  underline: { label: 'underline' },
  strike: { label: 'strike' },
  code: { excludes: 'all', label: 'code' },
  link: { attrs: { href: { type: 'string' } }, inclusive: false, label: 'link' },
} satisfies Record<string, MarkSpec>;

export const atoms = {
  hardBreak: { text: '\n', label: 'hardBreak' },
} satisfies Record<string, AtomSpec>;

export const commands = [
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'code', label: 'code', run: [{ op: 'toggleMark', mark: 'code' }] },
  // `exec('link', { href })`: the arguments become the attributes of the mark, which replaces the link that is there; from the
  // interface, without them, a prompt asks for the URL (`url` and `title` are labels of the standard vocabulary).
  {
    id: 'link',
    label: 'link',
    run: [{ op: 'addMark', mark: 'link', extend: true }],
    isActive: { mark: 'link' },
    prompt: { fields: [{ name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } }], remove: { command: 'unlink', label: 'removeLink' } },
  },
  { id: 'unlink', label: 'removeLink', run: [{ op: 'removeMark', mark: 'link', extend: true }] },
  { id: 'paragraph', label: 'paragraph', run: [{ op: 'setBlock', block: 'paragraph' }] },
  { id: 'heading-1', label: 'heading1', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 1 } }] },
  { id: 'heading-2', label: 'heading2', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 2 } }] },
  { id: 'heading-3', label: 'heading3', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 3 } }] },
  { id: 'bullet-list', label: 'bulletList', run: [{ op: 'toggleWrap', block: 'bulletList' }] },
  { id: 'ordered-list', label: 'orderedList', run: [{ op: 'toggleWrap', block: 'orderedList' }] },
  { id: 'blockquote', label: 'blockquote', run: [{ op: 'toggleWrap', block: 'blockquote' }] },
  { id: 'code-block', label: 'codeBlock', run: [{ op: 'toggleBlock', block: 'codeBlock' }] },
  { id: 'hard-break', label: 'hardBreak', run: [{ op: 'insertNode', node: { type: 'hardBreak' } }] },
  { id: 'sink-list-item', run: [{ op: 'sink' }], isEnabled: { within: 'listItem' } },
  { id: 'lift-list-item', run: [{ op: 'lift' }], isEnabled: { within: 'listItem' } },
] satisfies CommandSpec[];

export const keymap = {
  'Mod-b': 'bold',
  'Mod-i': 'italic',
  'Mod-e': 'code',
  'Mod-k': 'link',
  'Mod-Alt-0': 'paragraph',
  'Mod-Alt-1': 'heading-1',
  'Mod-Alt-2': 'heading-2',
  'Mod-Alt-3': 'heading-3',
  'Mod-Shift-8': 'bullet-list',
  'Mod-Shift-7': 'ordered-list',
  'Mod-Shift-b': 'blockquote',
  'Shift-Enter': 'hard-break',
  'Tab': 'sink-list-item',
  'Shift-Tab': 'lift-list-item',
} satisfies KeyBindings;

// The icons are those of dot-stash 0.4.0 (the editing icons, and `link`): `<km-toolbar>` draws them.
export const toolbar = [
  {
    label: 'formatting',
    items: [
      { command: 'bold', icon: 'bold' },
      { command: 'italic', icon: 'italic' },
      { command: 'code', icon: 'code' },
    ],
  },
  'separator',
  {
    label: 'blockType',
    icon: 'heading',
    display: 'menu',
    items: [{ command: 'paragraph' }, { command: 'heading-1' }, { command: 'heading-2' }, { command: 'heading-3' }],
  },
  {
    label: 'blocks',
    items: [
      { command: 'bullet-list', icon: 'list-bullet' },
      { command: 'ordered-list', icon: 'list-ordered' },
      { command: 'blockquote', icon: 'blockquote' },
      { command: 'code-block', icon: 'code-block' },
    ],
  },
  'separator',
  { command: 'link', icon: 'link' },
  { command: 'unlink', icon: 'unlink' },
  'separator',
  { command: 'undo', icon: 'undo' },
  { command: 'redo', icon: 'redo' },
  { command: 'toggle-source', icon: 'source-code' },
] satisfies ToolbarItem[];

export const labels = {
  paragraph: 'Paragraph',
  heading: 'Heading',
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  heading3: 'Heading 3',
  blockquote: 'Quote',
  bulletList: 'Bulleted list',
  orderedList: 'Numbered list',
  listItem: 'List item',
  codeBlock: 'Code block',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  code: 'Inline code',
  link: 'Link',
  removeLink: 'Remove link',
  hardBreak: 'Line break',
  formatting: 'Formatting',
  blockType: 'Block type',
  blocks: 'Blocks',
};

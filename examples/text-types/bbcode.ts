// BBCode, as forums write it: `[b]`, `[i]`, `[u]`, `[s]`, `[url=…]…[/url]` and `[url]…[/url]`, `[quote]`, `[code]`, `[list]`
// or `[list=1]` with `[*]` items. An example of a tag syntax written with `template` rules, with a small `codec.parse` for
// what rules cannot say: tags are read whatever their case, and block tags anywhere on a line.
//
// The canonical form written: lowercase tags, block tags on their own lines, `[url=…]…[/url]` for every link.
// Guide: docs/guides/custom-text-types.md

import { defineTextType } from 'k-meleon';
import type { CodecContext } from 'k-meleon';

const TAG = /\[(\/?)(b|i|u|s|url|quote|code|list|\*)(=[^\]\n]*)?\]/gi;
const BLOCK_TAG = /^(quote|list|\*)$/;

/**
 * The source as the syntax rules read it: tags in lowercase, `[quote]`, `[list]` and `[*]` on their own lines. What is
 * between `[code]` and `[/code]` is left as it is.
 */
const normalize = (source: string): string => {
  let out = '';
  let last = 0;
  let inCode = false;
  let lists = 0;
  // Whether the next text must start on a new line.
  let breakAfter = false;
  const append = (text: string) => {
    if (!text) return;
    if (breakAfter && !text.startsWith('\n')) out += '\n';
    breakAfter = false;
    out += text;
  };
  // Nothing but indentation on the line: the tag already starts it (a nested list is written indented).
  const newLine = () => {
    if (out && !/(?:^|\n)[ \t]*$/.test(out)) out += '\n';
  };
  for (const match of source.replace(/\r\n?/g, '\n').matchAll(TAG)) {
    const [tag, slash, rawName, value = ''] = match;
    const name = rawName.toLowerCase();
    if (inCode && !(slash && name === 'code')) continue;
    append(match.input.slice(last, match.index));
    last = match.index + tag.length;
    const written = `[${slash}${name}${value}]`;
    if (name === 'code') {
      inCode = !slash;
      // The line ends inside the tags belong to them (the rules take one off on each side).
      if (!slash) newLine();
      append(written);
      breakAfter = !!slash;
    } else if (BLOCK_TAG.test(name) && (name !== '*' || lists > 0)) {
      if (name === 'list') lists = Math.max(0, lists + (slash ? -1 : 1));
      newLine();
      breakAfter = false;
      append(written);
      // What follows `[*]` is the text of the item, on the same line.
      breakAfter = name !== '*';
    } else {
      append(written);
    }
  }
  append(source.replace(/\r\n?/g, '\n').slice(last));
  return out;
};

const url = { type: 'string', format: 'url' } as const;

export const bbcode = defineTextType({
  name: 'bbcode',
  label: 'BBCode',
  mimeType: 'text/x-bbcode',
  schema: {
    blocks: {
      paragraph: { label: 'paragraph' },
      blockquote: { content: 'block+', label: 'blockquote' },
      codeBlock: { code: true, label: 'codeBlock' },
      bulletList: { content: 'listItem+', groups: ['list'], label: 'bulletList' },
      orderedList: { content: 'listItem+', groups: ['list'], attrs: { start: { type: 'number', default: 1 } }, label: 'orderedList' },
      listItem: { content: 'paragraph block*', label: 'listItem' },
    },
    marks: {
      bold: { label: 'bold' },
      italic: { label: 'italic' },
      underline: { label: 'underline' },
      strike: { label: 'strike' },
      // `format: 'url'`: a `javascript:` URL never becomes a link, its text is kept.
      link: { attrs: { href: url }, inclusive: false, label: 'link' },
    },
  },
  syntax: {
    defaultBlock: 'paragraph',
    blockSeparator: '\n',
    blocks: [
      {
        kind: 'template',
        block: 'blockquote',
        open: '[quote]\n',
        close: '\n[/quote]',
        content: 'blocks',
      },
      { kind: 'template', block: 'codeBlock', open: '[code]\n', close: '\n[/code]', alternatives: [{ open: '[code]', close: '[/code]' }], content: 'raw' },
      { kind: 'template', block: 'bulletList', open: '[list]\n', close: '\n[/list]', content: 'blocks' },
      { kind: 'template', block: 'orderedList', open: '[list={start}]\n', close: '\n[/list]', patterns: { start: '\\d{1,9}' }, content: 'blocks' },
      // `[*] item` is read as `[*]item`.
      { kind: 'prefix', block: 'listItem', prefix: '[*] ', content: 'blocks', continuation: '  ', readOnly: true, priority: 1 },
      { kind: 'prefix', block: 'listItem', prefix: '[*]', content: 'blocks', continuation: '  ', separator: '\n' },
    ],
    marks: [
      { kind: 'template', mark: 'bold', open: '[b]', close: '[/b]' },
      { kind: 'template', mark: 'italic', open: '[i]', close: '[/i]' },
      { kind: 'template', mark: 'underline', open: '[u]', close: '[/u]' },
      { kind: 'template', mark: 'strike', open: '[s]', close: '[/s]' },
      { kind: 'template', mark: 'link', open: '[url={href}]', close: '[/url]', patterns: { href: '[^\\]\\n]+' } },
      // `[url]https://…[/url]`: the text is the address. Read only, a link is written with `[url=…]`.
      { kind: 'template', mark: 'link', open: '[url]', close: '[/url]', content: 'raw', textAttr: 'href', patterns: { href: '[^\\[\\n]+' }, readOnly: true },
    ],
  },
  codec: {
    parse: (source: string, context: CodecContext) => context.syntax!.parse(normalize(source)),
  },
  commands: [
    { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
    { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
    { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
    { id: 'strike', label: 'strike', run: [{ op: 'toggleMark', mark: 'strike' }] },
    {
      id: 'link',
      label: 'link',
      run: [{ op: 'addMark', mark: 'link', extend: true }],
      isActive: { mark: 'link' },
      prompt: { fields: [{ name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } }], remove: { command: 'unlink', label: 'removeLink' } },
    },
    { id: 'unlink', label: 'removeLink', run: [{ op: 'removeMark', mark: 'link', extend: true }] },
    { id: 'blockquote', label: 'blockquote', run: [{ op: 'toggleWrap', block: 'blockquote' }] },
    { id: 'code-block', label: 'codeBlock', run: [{ op: 'toggleBlock', block: 'codeBlock' }] },
    { id: 'bullet-list', label: 'bulletList', run: [{ op: 'toggleWrap', block: 'bulletList' }] },
    { id: 'ordered-list', label: 'orderedList', run: [{ op: 'toggleWrap', block: 'orderedList' }] },
    { id: 'sink-list-item', run: [{ op: 'sink' }], isEnabled: { within: 'listItem' } },
    { id: 'lift-list-item', run: [{ op: 'lift' }], isEnabled: { within: 'listItem' } },
  ],
  keymap: {
    'Mod-b': 'bold',
    'Mod-i': 'italic',
    'Mod-u': 'underline',
    'Mod-Shift-x': 'strike',
    'Mod-k': 'link',
    'Mod-Shift-b': 'blockquote',
    'Mod-Alt-c': 'code-block',
    'Mod-Shift-8': 'bullet-list',
    'Mod-Shift-7': 'ordered-list',
    'Tab': 'sink-list-item',
    'Shift-Tab': 'lift-list-item',
  },
  // Typing `[*] ` at the start of a line starts a list.
  inputRules: [{ match: '^\\[\\*\\][ \\u00a0]', wrap: 'bulletList', in: ['paragraph'] }],
  toolbar: [
    {
      label: 'formatting',
      items: [
        { command: 'bold', icon: 'bold' },
        { command: 'italic', icon: 'italic' },
        { command: 'underline', icon: 'underline' },
        { command: 'strike', icon: 'strikethrough' },
      ],
    },
    'separator',
    {
      label: 'blocks',
      items: [
        { command: 'blockquote', icon: 'blockquote' },
        { command: 'code-block', icon: 'code-block' },
        { command: 'bullet-list', icon: 'list-bullet' },
        { command: 'ordered-list', icon: 'list-ordered' },
      ],
    },
    'separator',
    { command: 'link', icon: 'link' },
    { command: 'unlink', icon: 'unlink' },
    'separator',
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
    { command: 'toggle-source', icon: 'source-code' },
  ],
  labels: {
    paragraph: 'Paragraph',
    blockquote: 'Quote',
    codeBlock: 'Code',
    bulletList: 'Bulleted list',
    orderedList: 'Numbered list',
    listItem: 'List item',
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strike: 'Strikethrough',
    link: 'Link',
    removeLink: 'Remove link',
    formatting: 'Formatting',
    blocks: 'Blocks',
  },
});

export default bbcode;

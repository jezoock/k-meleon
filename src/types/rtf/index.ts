// `rtf`: rich text as RTF, the format of word processors. The inline content (marks, line breaks, links, escapes and Unicode)
// is data, a declarative syntax (docs/adr/0004-declarative-syntax.md); a codec does the rest (writer.ts, reader.ts): writing
// the header and the properties of each paragraph, which depend on where it is, and reading RTF as Word, LibreOffice, TextEdit,
// WordPad and Google Docs write it, which no rule can. What is supported and how: docs/types/rtf.md.
//
// Safe by construction, as the HTML type: a value is read into a document of this schema, and written back from that document
// only. Nothing of a picture, an object, a field instruction, hidden text or a hidden destination is read.
//
// It imports from the core only (`k-meleon`, which the build keeps external), and registers nothing when imported
// (`registerTextType()`, or the built-in loader of the lazy build).

import type { BlockSpec, CommandSpec, KeyBindings, MarkSpec, SyntaxDefinition, TextType, ToolbarItem } from '../../core';
import { readRtf } from './reader';
import { writeRtf } from './writer';

const blocks = {
  paragraph: { label: 'paragraph' },
  // A heading is bold, as its style in RTF is: bold is not a mark of it.
  heading: { attrs: { level: { type: 'number', default: 1, values: [1, 2, 3, 4, 5, 6] } }, marks: ['link', 'italic', 'underline', 'strike'], label: 'heading' },
  bulletList: { content: 'listItem+', groups: ['list'], label: 'bulletList' },
  orderedList: { content: 'listItem+', groups: ['list'], attrs: { start: { type: 'number', default: 1 } }, label: 'orderedList' },
  listItem: { content: 'block+', label: 'listItem' },
} satisfies Record<string, BlockSpec>;

const marks = {
  link: { attrs: { href: { type: 'string', format: 'url' } }, inclusive: false, label: 'link' },
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  underline: { label: 'underline' },
  strike: { label: 'strike' },
} satisfies Record<string, MarkSpec>;

const atoms = { hardBreak: { text: '\n', label: 'hardBreak' } };

// The escapes of RTF: `\`, `{` and `}` after a backslash, a tab as `\tab`, and every character above ASCII as `\uN?`, a signed
// 16-bit code unit (two for a character outside the BMP) then a fallback for old readers, which the writer replaces with the
// character in Windows-1252 where it has one (`\u233\'e9`).
const unicode = { above: 127, template: '\\u{code}?', units: 'utf16', signed: true } as const;
const prefix = { char: '\\', chars: '\\{}', when: 'always' } as const;

/** The inline syntax: the writer gives it the content of one paragraph at a time; the reader is the codec's. */
const syntax = {
  defaultBlock: 'paragraph',
  // `\par` ends every paragraph; it ends at a space or at the next character that is not a letter.
  blockSeparator: { write: '\\par\n', read: '\\\\par(?![a-z]) ?', terminates: true },
  marks: [
    // A `HYPERLINK` field: its result is the text, and the link is never written without it.
    { kind: 'template', mark: 'link', open: '{\\field{\\*\\fldinst{HYPERLINK "{href}"}}{\\fldrslt{', close: '}}}' },
    { kind: 'template', mark: 'bold', open: '{\\b ', close: '}' },
    { kind: 'template', mark: 'italic', open: '{\\i ', close: '}' },
    { kind: 'template', mark: 'underline', open: '{\\ul ', close: '}' },
    { kind: 'template', mark: 'strike', open: '{\\strike ', close: '}' },
  ],
  atoms: [{ kind: 'template', atom: 'hardBreak', template: '\\line ' }],
  escapes: {
    text: { prefix, replace: { '\t': '\\tab ' }, unicode },
    // A URL in quotes: a quote in it is written as its percent-escape.
    attribute: { prefix, replace: { '"': '%22' }, unicode },
  },
  // Line ends in RTF source are not content.
  whitespace: { ignoreNewlines: true },
} satisfies SyntaxDefinition;

const commands = [
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  { id: 'strike', label: 'strike', run: [{ op: 'toggleMark', mark: 'strike' }] },
  // `exec('link', { href })`, as in the HTML type; from the interface, without it, a prompt asks for it.
  {
    id: 'link',
    label: 'link',
    run: [{ op: 'addMark', mark: 'link', extend: true, insert: { text: 'text', fallback: 'href' } }],
    isActive: { mark: 'link' },
    prompt: {
      fields: [
        { name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } },
        { name: 'text', label: 'text', kind: 'text', atCaretOutside: 'link' },
      ],
      remove: { command: 'unlink', label: 'removeLink' },
    },
  },
  { id: 'unlink', label: 'removeLink', run: [{ op: 'removeMark', mark: 'link', extend: true }] },
  { id: 'paragraph', label: 'paragraph', run: [{ op: 'setBlock', block: 'paragraph' }] },
  { id: 'heading-1', label: 'heading1', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 1 } }] },
  { id: 'heading-2', label: 'heading2', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 2 } }] },
  { id: 'heading-3', label: 'heading3', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 3 } }] },
  { id: 'bullet-list', label: 'bulletList', run: [{ op: 'toggleWrap', block: 'bulletList' }] },
  { id: 'ordered-list', label: 'orderedList', run: [{ op: 'toggleWrap', block: 'orderedList' }] },
  { id: 'hard-break', label: 'hardBreak', run: [{ op: 'insertNode', node: { type: 'hardBreak' } }] },
  { id: 'sink-list-item', run: [{ op: 'sink' }], isEnabled: { within: 'listItem' } },
  { id: 'lift-list-item', run: [{ op: 'lift' }], isEnabled: { within: 'listItem' } },
] satisfies CommandSpec[];

const keymap = {
  'Mod-b': 'bold',
  'Mod-i': 'italic',
  'Mod-u': 'underline',
  'Mod-Shift-x': 'strike',
  'Mod-k': 'link',
  'Alt-Shift-k': 'unlink',
  'Mod-Alt-0': 'paragraph',
  'Mod-Alt-1': 'heading-1',
  'Mod-Alt-2': 'heading-2',
  'Mod-Alt-3': 'heading-3',
  'Mod-Shift-8': 'bullet-list',
  'Mod-Shift-7': 'ordered-list',
  'Shift-Enter': 'hard-break',
  'Tab': 'sink-list-item',
  'Shift-Tab': 'lift-list-item',
} satisfies KeyBindings;

// The icons are those of dot-stash 0.4.0: `<km-toolbar>` draws them.
const toolbar = [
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
    ],
  },
  'separator',
  {
    label: 'links',
    items: [
      { command: 'link', icon: 'link' },
      { command: 'unlink', icon: 'unlink' },
    ],
  },
  'separator',
  { command: 'undo', icon: 'undo' },
  { command: 'redo', icon: 'redo' },
  { command: 'toggle-source', icon: 'source-code' },
] satisfies ToolbarItem[];

const labels = {
  paragraph: 'Paragraph',
  heading: 'Heading',
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  heading3: 'Heading 3',
  bulletList: 'Bulleted list',
  orderedList: 'Numbered list',
  listItem: 'List item',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  link: 'Link',
  removeLink: 'Remove link',
  links: 'Links',
  hardBreak: 'Line break',
  formatting: 'Formatting',
  blockType: 'Block type',
  blocks: 'Blocks',
};

/** The RTF text type: rich text as word processors exchange it. */
export const rtf = {
  name: 'rtf',
  label: 'RTF',
  mimeType: 'text/rtf',
  schema: { blocks, marks, atoms },
  syntax,
  codec: {
    parse: source => readRtf(source),
    serialize: (document, context) => writeRtf(document, context),
  },
  commands,
  keymap,
  toolbar,
  labels,
  // Copying gives the text as plain text, the rich view as HTML and the selection as RTF; a paste reads RTF first, then HTML
  // (from a page, or a browser that gives no RTF), then text.
  clipboard: {
    write: { 'text/plain': 'text', 'text/html': 'html', 'text/rtf': 'source' },
    read: [
      { format: 'text/rtf', as: 'source' },
      { format: 'text/html', as: 'html' },
      { format: 'text/plain', as: 'text' },
    ],
  },
} satisfies TextType;

export default rtf;

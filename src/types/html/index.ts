// `html`: basic HTML, the features of the Markdown type written with tags, as data. The syntax is read and written by the
// declarative syntax engine of the core (docs/adr/0004-declarative-syntax.md); nothing here is code. What is supported, what is
// dropped and the URL policy: docs/types/html.md.
//
// Safe by construction: a value is read into a document of this schema, which has no script, style, event handler or unsafe URL
// to hold, and is written back from that document only. The rules below are therefore the whole allow-list of the value: its
// tags are theirs, its attributes are those of their `attrMap`, and the URLs (`format: 'url'`) are checked where documents enter.
//
// A data module: it imports from the core only (`k-meleon`, which the build keeps external), and registers nothing when
// imported (`registerTextType()`, or the built-in loader of the lazy build).

import type { AtomSpec, BlockSpec, CommandSpec, KeyBindings, MarkSpec, SyntaxDefinition, TextType, ToolbarItem } from '../../core';

const level = { type: 'number', default: 1, values: [1, 2, 3, 4, 5, 6] } as const;
const url = { type: 'string', format: 'url' } as const;
const text = { type: 'string', default: null } as const;

const blocks = {
  paragraph: { label: 'paragraph' },
  heading: { attrs: { level }, label: 'heading' },
  blockquote: { content: 'block+', label: 'blockquote' },
  bulletList: { content: 'listItem+', groups: ['list'], label: 'bulletList' },
  orderedList: { content: 'listItem+', groups: ['list'], attrs: { start: { type: 'number', default: 1 } }, label: 'orderedList' },
  // `checked` is `null` for a plain item, `true` or `false` for a task (a checkbox).
  listItem: { content: 'block+', attrs: { checked: { type: 'boolean', default: null } }, label: 'listItem' },
  codeBlock: { code: true, attrs: { language: { ...text, format: 'token' } }, label: 'codeBlock' },
  horizontalRule: { content: '', label: 'horizontalRule' },
} satisfies Record<string, BlockSpec>;

const marks = {
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  underline: { label: 'underline' },
  strike: { label: 'strike' },
  code: { excludes: 'all', label: 'code' },
  link: { attrs: { href: url, title: text }, inclusive: false, label: 'link' },
} satisfies Record<string, MarkSpec>;

const atoms = {
  hardBreak: { text: '\n', label: 'hardBreak' },
  // Its text is its alt text: what an image becomes when its URL is not safe.
  image: { attrs: { src: url, alt: text, title: text }, text: '{alt}', label: 'image' },
  // A linked entity (`<span data-km-entity="user" data-id="42">@Léa</span>`): what a type without it keeps is its label.
  entity: { attrs: { kind: { type: 'string' }, id: { type: 'string' }, label: { type: 'string' } }, text: '{label}', label: 'entity' },
} satisfies Record<string, AtomSpec>;

// What is written instead of a character that would read as markup. A carriage return is written as a reference, as the
// readers make a line end of a bare one.
const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#13;' };

const syntax = {
  markup: 'html',
  defaultBlock: 'paragraph',
  blockSeparator: '\n',
  blocks: [
    { kind: 'tag', block: 'paragraph', tag: 'p' },
    { kind: 'tag', block: 'heading', tag: 'h{level}' },
    { kind: 'tag', block: 'blockquote', tag: 'blockquote', content: 'blocks' },
    { kind: 'tag', block: 'bulletList', tag: 'ul', content: 'blocks' },
    { kind: 'tag', block: 'orderedList', tag: 'ol', attrMap: { start: 'start' }, content: 'blocks' },
    // A `start` that is not a number: a list all the same, from 1.
    { kind: 'tag', block: 'orderedList', tag: 'ol', content: 'blocks', readOnly: true },
    { kind: 'tag', block: 'listItem', tag: 'li', content: 'blocks', checkbox: { attr: 'checked' } },
    { kind: 'tag', block: 'codeBlock', tag: 'pre', inner: { tag: 'code', attrMap: { language: { name: 'class', prefix: 'language-' } } }, content: 'raw' },
    { kind: 'tag', block: 'horizontalRule', tag: 'hr' },
  ],
  marks: [
    { kind: 'tag', mark: 'bold', tag: 'strong', alternatives: ['b'] },
    { kind: 'tag', mark: 'italic', tag: 'em', alternatives: ['i'] },
    { kind: 'tag', mark: 'underline', tag: 'u' },
    { kind: 'tag', mark: 'strike', tag: 's', alternatives: ['del', 'strike'] },
    { kind: 'tag', mark: 'code', tag: 'code' },
    { kind: 'tag', mark: 'link', tag: 'a', attrMap: { href: 'href', title: 'title' } },
  ],
  atoms: [
    { kind: 'tag', atom: 'hardBreak', tag: 'br', void: true },
    { kind: 'tag', atom: 'image', tag: 'img', attrMap: { src: 'src', alt: 'alt', title: 'title' }, void: true },
    // Only a span with both attributes, and a kind, id and text that fit an entity (src/core/entity.ts); any other span is its content.
    { kind: 'tag', atom: 'entity', tag: 'span', attrMap: { kind: 'data-km-entity', id: 'data-id' }, text: 'label' },
  ],
  escapes: { text: { replace: escaped }, raw: { replace: escaped }, attribute: { replace: { ...escaped, '"': '&quot;' } } },
  whitespace: { collapse: true },
} satisfies SyntaxDefinition;

const commands = [
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  { id: 'strike', label: 'strike', run: [{ op: 'toggleMark', mark: 'strike' }] },
  { id: 'code', label: 'code', run: [{ op: 'toggleMark', mark: 'code' }] },
  // `exec('link', { href, title })`, as in the Markdown type: the arguments become the attributes of the mark, which replaces
  // the link that is there; from the interface, without them, a prompt asks for them.
  {
    id: 'link',
    label: 'link',
    run: [{ op: 'addMark', mark: 'link', extend: true, insert: { text: 'text', fallback: 'href' } }],
    isActive: { mark: 'link' },
    prompt: {
      fields: [
        { name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } },
        { name: 'text', label: 'text', kind: 'text', atCaretOutside: 'link' },
        { name: 'title', label: 'title', kind: 'text', from: { mark: 'link' } },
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
  { id: 'task-list-item', label: 'taskList', run: [{ op: 'toggleAttr', block: 'listItem', attr: 'checked', on: false, off: null, wrap: 'bulletList' }] },
  { id: 'toggle-task', label: 'toggleTask', run: [{ op: 'toggleAttr', block: 'listItem', attr: 'checked', on: true, off: false }] },
  { id: 'blockquote', label: 'blockquote', run: [{ op: 'toggleWrap', block: 'blockquote' }] },
  { id: 'code-block', label: 'codeBlock', run: [{ op: 'toggleBlock', block: 'codeBlock' }] },
  { id: 'horizontal-rule', label: 'horizontalRule', run: [{ op: 'insertNode', node: { type: 'horizontalRule' } }] },
  { id: 'hard-break', label: 'hardBreak', run: [{ op: 'insertNode', node: { type: 'hardBreak' } }] },
  { id: 'sink-list-item', run: [{ op: 'sink' }], isEnabled: { within: 'listItem' } },
  { id: 'lift-list-item', run: [{ op: 'lift' }], isEnabled: { within: 'listItem' } },
] satisfies CommandSpec[];

const keymap = {
  'Mod-b': 'bold',
  'Mod-i': 'italic',
  'Mod-u': 'underline',
  'Mod-Shift-x': 'strike',
  'Mod-e': 'code',
  'Mod-k': 'link',
  'Alt-Shift-k': 'unlink',
  'Mod-Alt-0': 'paragraph',
  'Mod-Alt-1': 'heading-1',
  'Mod-Alt-2': 'heading-2',
  'Mod-Alt-3': 'heading-3',
  'Mod-Shift-8': 'bullet-list',
  'Mod-Shift-7': 'ordered-list',
  'Mod-Shift-9': 'task-list-item',
  'Mod-Alt-Enter': 'toggle-task',
  'Mod-Shift-b': 'blockquote',
  'Mod-Alt-c': 'code-block',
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
      { command: 'code', icon: 'code' },
    ],
  },
  'separator',
  {
    label: 'blockType',
    icon: 'heading',
    display: 'menu',
    items: [{ command: 'paragraph' }, { command: 'heading-1' }, { command: 'heading-2' }, { command: 'heading-3' }, { command: 'task-list-item' }],
  },
  {
    label: 'blocks',
    items: [
      { command: 'bullet-list', icon: 'list-bullet' },
      { command: 'ordered-list', icon: 'list-ordered' },
      { command: 'blockquote', icon: 'blockquote' },
      { command: 'code-block', icon: 'code-block' },
      { command: 'horizontal-rule', icon: 'horizontal-rule' },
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
  blockquote: 'Quote',
  bulletList: 'Bulleted list',
  orderedList: 'Numbered list',
  listItem: 'List item',
  taskList: 'Task list',
  toggleTask: 'Check or uncheck the task',
  codeBlock: 'Code block',
  horizontalRule: 'Horizontal rule',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  code: 'Inline code',
  link: 'Link',
  removeLink: 'Remove link',
  links: 'Links',
  image: 'Image',
  hardBreak: 'Line break',
  entity: 'Mention',
  formatting: 'Formatting',
  blockType: 'Block type',
  blocks: 'Blocks',
};

/** The HTML text type: a fragment of basic HTML. */
export const html = {
  name: 'html',
  label: 'HTML',
  mimeType: 'text/html',
  schema: { blocks, marks, atoms },
  syntax,
  commands,
  keymap,
  toolbar,
  labels,
  // Copying gives the text as plain text and the HTML as HTML; pasted HTML is read as a value is, pasted text is text.
  clipboard: {
    write: { 'text/plain': 'text', 'text/html': 'source' },
    read: [
      { format: 'text/html', as: 'source' },
      { format: 'text/plain', as: 'text' },
    ],
  },
} satisfies TextType;

export default html;

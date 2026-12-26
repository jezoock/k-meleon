// `markdown`: CommonMark (a subset) and GFM strikethrough, as data. The syntax is read and written by the declarative syntax
// engine of the core (docs/adr/0004-declarative-syntax.md); nothing here is code. What is supported and what is not: docs/types/markdown.md.
//
// A data module: it imports from the core only (`k-meleon`, which the build keeps external), and registers nothing when
// imported (`registerTextType()`, or the built-in loader of the lazy build).

import type { AtomSpec, BlockSpec, CommandSpec, KeyBindings, MarkSpec, SyntaxDefinition, TextType, ToolbarItem } from '../../core';

const level = { type: 'number', default: 1, values: [1, 2, 3, 4, 5, 6] } as const;
const url = { type: 'string', format: 'url' } as const;
/** An email address as CommonMark's email autolinks have it. */
const LABEL = '[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?';
const EMAIL = `[a-zA-Z0-9.!#$%&'*+/=?^_\`{|}~-]+@${LABEL}(?:\\.${LABEL})*`;

/** A list is loose when a blank line separates two of its items, or two blocks of one. */
const tightness = { attr: 'tight', loose: '\n\n' };

/** GFM's task list items: `[ ]` or `[x]` and a space before the text of an item. */
const checkbox = { attr: 'checked', unchecked: '[ ]', checked: '[x]', alternatives: { checked: ['[X]'] } };

const blocks = {
  paragraph: { label: 'paragraph' },
  heading: { attrs: { level }, label: 'heading' },
  blockquote: { content: 'block+', label: 'blockquote' },
  bulletList: { content: 'listItem+', groups: ['list'], attrs: { tight: { type: 'boolean', default: true } }, label: 'bulletList' },
  orderedList: {
    content: 'listItem+',
    groups: ['list'],
    attrs: { start: { type: 'number', default: 1 }, tight: { type: 'boolean', default: true } },
    label: 'orderedList',
  },
  // A list item holds blocks, the first of which may be any (`- # Title`, `- ```code```): Markdown does not need a paragraph first.
  // `checked` is `null` for a plain item, `true` or `false` for a task (a checkbox).
  listItem: { content: 'block+', attrs: { checked: { type: 'boolean', default: null } }, label: 'listItem' },
  // The info string of a fence: `language` is its first word, one token (it is put in a class), `info` what follows it.
  codeBlock: {
    code: true,
    attrs: { language: { type: 'string', default: null, format: 'token' }, info: { type: 'string', default: null, format: 'line' } },
    label: 'codeBlock',
  },
  horizontalRule: { content: '', label: 'horizontalRule' },
} satisfies Record<string, BlockSpec>;

const marks = {
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  strike: { label: 'strike' },
  code: { excludes: 'all', label: 'code' },
  link: { attrs: { href: url, title: { type: 'string', default: null } }, inclusive: false, label: 'link' },
} satisfies Record<string, MarkSpec>;

const atoms = {
  hardBreak: { text: '\n', label: 'hardBreak' },
  // A line end inside a paragraph, kept where it is (`whitespace.softBreak`); it renders as a space.
  softBreak: { text: '\n' },
  // Its text is its alt text: what an image becomes when its URL is not safe.
  image: { attrs: { src: url, alt: { type: 'string', default: null }, title: { type: 'string', default: null } }, text: '{alt}', label: 'image' },
  // A linked entity (`[@Léa](km:user/42)`): what a type without it keeps is its label.
  entity: { attrs: { kind: { type: 'string' }, id: { type: 'string' }, label: { type: 'string' } }, text: '{label}', label: 'entity' },
} satisfies Record<string, AtomSpec>;

// The ASCII punctuation: what a backslash escapes.
const PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

// Link destinations and titles, as patterns of the placeholders. What is written must match them (the first form that fits is
// written); what is read matches the first form that reads it.
/** A destination without spaces, parentheses or angle brackets: written as it is. */
const SIMPLE = '[^\\s()<>\\\\]*';
/** A destination in angle brackets: anything but line ends and unescaped angle brackets. */
const ANGLE = '(?:[^<>\\\\\\n]|\\\\.)*';
/** A destination without angle brackets that may hold balanced parentheses (two levels) and escapes: read only. */
const BALANCED = '(?:[^\\s()<>\\\\]|\\\\.|\\((?:[^\\s()<>\\\\]|\\\\.|\\((?:[^\\s()<>\\\\]|\\\\.)*\\))*\\))*';
const DOUBLE = '(?:[^"\\\\]|\\\\.)+';
const SINGLE = "(?:[^'\\\\]|\\\\.)*";
const PARENS = '(?:[^()\\\\]|\\\\.)*';

/** The forms of a link or an image after the text: `(url "title")`, written with the first that the values fit, the others read. */
const destinations = (href: string): { head: string; patterns: Record<string, string> }[] => {
  const dest = (name: string) => ({ simple: `{${name}}`, angle: `<{${name}}>` });
  const forms = [
    { head: `${dest(href).simple} "{title}")`, patterns: { [href]: SIMPLE, title: DOUBLE } },
    { head: `${dest(href).angle} "{title}")`, patterns: { [href]: ANGLE, title: DOUBLE } },
    { head: `${dest(href).simple})`, patterns: { [href]: SIMPLE } },
    { head: `${dest(href).angle})`, patterns: { [href]: ANGLE } },
    // Read only: balanced parentheses, other quotes around the title.
    { head: `${dest(href).simple} "{title}")`, patterns: { [href]: BALANCED, title: DOUBLE } },
    { head: `${dest(href).simple} '{title}')`, patterns: { [href]: BALANCED, title: SINGLE } },
    { head: `${dest(href).simple} ({title}))`, patterns: { [href]: BALANCED, title: PARENS } },
    { head: `${dest(href).angle} '{title}')`, patterns: { [href]: ANGLE, title: SINGLE } },
    { head: `${dest(href).angle} ({title}))`, patterns: { [href]: ANGLE, title: PARENS } },
    { head: `${dest(href).simple})`, patterns: { [href]: BALANCED } },
  ];
  return forms;
};

/**
 * A linked entity, `[@Léa](km:user/42)`: the label between the brackets, as plain text (escapes and character references read,
 * no emphasis: `[**@Léa**](km:user/42)` has the label `**@Léa**`; a label wrapped over lines is one line, its line ends spaces),
 * then the reserved scheme, the kind and the id, percent-encoded.
 * The limits of the three are those of every entity (src/core/entity.ts); what does not fit is read by the link rule, as a link
 * whose URL is not safe: its text.
 */
const ENTITY_LABEL = '(?:[^\\\\\\[\\]]|\\\\[^\\n])+';
const ENTITY_ID = "(?:[A-Za-z0-9\\-._~!$'*+,;=:@]|%[0-9A-Fa-f]{2})+";
/** The kinds of every entity (`ENTITY_KIND` of the core; a data module imports no value). */
const ENTITY_KIND = '[a-z][a-z0-9-]{0,31}';

const linkForms = destinations('href').map(form => ({ open: '[', close: `](${form.head}`, patterns: form.patterns }));
const imageForms = destinations('src').map(form => ({ template: `![{alt}](${form.head}`, patterns: form.patterns }));

const syntax = {
  defaultBlock: 'paragraph',
  // One blank line written; any number read.
  blockSeparator: { write: '\n\n', read: '\\n(?:[ \\t]*\\n)+' },
  blocks: [
    // Four spaces of indentation: code (read only: a fence writes it). Before the others, so that `    - a` is code.
    { kind: 'indent', block: 'codeBlock', indent: '    ', readOnly: true, priority: 10 },
    // `---`, `***`, `___`, with spaces between: before the list items (`* * *`).
    { kind: 'line', block: 'horizontalRule', line: '---', alternatives: ['***', '___'], read: '(?:(?:\\*[ \\t]*){3,}|(?:-[ \\t]*){3,}|(?:_[ \\t]*){3,})', priority: 5 },
    { kind: 'underline', block: 'heading', attr: 'level', chars: { '=': 1, '-': 2 }, readOnly: true },
    { kind: 'prefix', block: 'heading', prefix: '# ', repeat: { attr: 'level', min: 1, max: 6 }, closing: '#', inputRule: true },
    { kind: 'prefix', block: 'blockquote', prefix: '> ', alternatives: ['>'], content: 'blocks', continuation: '> ', lazy: true, inputRule: true },
    {
      kind: 'prefix',
      block: 'listItem',
      prefix: '- ',
      alternatives: ['* ', '+ '],
      content: 'blocks',
      indentToContent: true,
      lazy: true,
      // Only a non-empty item can interrupt a paragraph.
      interrupt: '[-*+][ \\t]+\\S',
      separator: { write: '\n\n', read: '\\n(?:[ \\t]*\\n)+', tight: '\n' },
      container: { block: 'bulletList', separator: { write: '\n', read: '\\n(?:[ \\t]*\\n)*' }, byForm: true, tightness },
      checkbox,
      inputRule: true,
    },
    {
      kind: 'prefix',
      block: 'listItem',
      prefix: '{n}. ',
      alternatives: ['{n}) '],
      content: 'blocks',
      indentToContent: true,
      lazy: true,
      // Only a list that starts at 1, and a non-empty item, can interrupt a paragraph.
      interrupt: '1[.)][ \\t]+\\S',
      separator: { write: '\n\n', read: '\\n(?:[ \\t]*\\n)+', tight: '\n' },
      container: { block: 'orderedList', separator: { write: '\n', read: '\\n(?:[ \\t]*\\n)*' }, numbering: 'start', byForm: true, tightness },
      checkbox,
      inputRule: true,
    },
    { kind: 'fence', block: 'codeBlock', fence: '```', alternatives: ['~~~'], info: 'language', infoRest: 'info', inputRule: true },
  ],
  marks: [
    // Tried first: nothing inside inline code is syntax.
    { kind: 'delimiter', mark: 'code', delimiter: '`', content: 'raw', priority: 1 },
    { kind: 'delimiter', mark: 'bold', delimiter: '**', alternatives: ['__'], inputRule: true },
    { kind: 'delimiter', mark: 'italic', delimiter: '*', alternatives: ['_'], inputRule: true },
    { kind: 'delimiter', mark: 'strike', delimiter: '~~', inputRule: true },
    { kind: 'template', mark: 'link', open: linkForms[0].open, close: linkForms[0].close, patterns: linkForms[0].patterns, alternatives: linkForms.slice(1) },
    // `<https://example.com>`: the text is the URL (read only; a link is written as `[text](url)`). Only the schemes that are safe
    // (`http`, `https`, `mailto`, `tel`: the core's SAFE_URL_SCHEMES) make one: `<irc://x>` and `<javascript:x>` stay text, brackets included.
    {
      kind: 'template',
      mark: 'link',
      open: '<',
      close: '>',
      content: 'raw',
      textAttr: 'href',
      patterns: { href: '(?:[Hh][Tt][Tt][Pp][Ss]?|[Mm][Aa][Ii][Ll][Tt][Oo]|[Tt][Ee][Ll]):[^\\s<>]*' },
      readOnly: true,
      priority: 1,
    },
    // `<name@example.com>` (CommonMark's email autolink): a link to `mailto:` and the address, which is its text. A link that
    // is just that is written back so.
    { kind: 'template', mark: 'link', open: '<', close: '>', content: 'raw', textAttr: 'href', textPrefix: 'mailto:', patterns: { href: EMAIL }, priority: 1 },
  ],
  atoms: [
    // Before the link, which starts with a bracket too.
    {
      kind: 'template',
      atom: 'entity',
      template: '[{label}](km:{kind}/{id})',
      patterns: { label: ENTITY_LABEL, kind: ENTITY_KIND, id: ENTITY_ID },
      percentEncoded: ['id'],
      priority: 1,
    },
    { kind: 'template', atom: 'hardBreak', template: '\\\n', alternatives: ['  \n'] },
    { kind: 'template', atom: 'image', template: imageForms[0].template, patterns: imageForms[0].patterns, alternatives: imageForms.slice(1) },
  ],
  escapes: {
    text: { prefix: { char: '\\', chars: PUNCTUATION }, entities: 'html' },
    // In destinations, titles and info strings: written only where they must be; every punctuation character is read.
    attribute: { prefix: { char: '\\', chars: '\\<>"[]', read: PUNCTUATION }, entities: 'html' },
  },
  whitespace: { softBreak: { atom: 'softBreak' }, trimLines: true },
} satisfies SyntaxDefinition;

const commands = [
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'strike', label: 'strike', run: [{ op: 'toggleMark', mark: 'strike' }] },
  { id: 'code', label: 'code', run: [{ op: 'toggleMark', mark: 'code' }] },
  // `exec('link', { href, title })`: the arguments become the attributes of the mark, which replaces the link that is there (a link is
  // edited, not toggled: `unlink` removes it); a caret inside a link acts on the whole link, and a caret outside one, with
  // nothing selected, inserts a linked text: `text`, else the URL. From the interface (a button, `Mod-k`),
  // without the arguments, a prompt asks for them, with the values of the link under the selection (`from`).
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
  // Makes the list items at the selection tasks (unchecked), or plain items where they all are tasks. Outside a list, the
  // selected blocks become a bulleted list of tasks.
  { id: 'task-list-item', label: 'taskList', run: [{ op: 'toggleAttr', block: 'listItem', attr: 'checked', on: false, off: null, wrap: 'bulletList' }] },
  // Checks or unchecks the tasks at the selection.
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
  strike: 'Strikethrough',
  code: 'Inline code',
  link: 'Link',
  removeLink: 'Remove link',
  links: 'Links',
  image: 'Image',
  hardBreak: 'Line break',
  softBreak: 'Soft line break',
  entity: 'Mention',
  formatting: 'Formatting',
  blockType: 'Block type',
  blocks: 'Blocks',
};

/** The Markdown text type: CommonMark (a subset) and GFM strikethrough. */
export const markdown = {
  name: 'markdown',
  label: 'Markdown',
  mimeType: 'text/markdown',
  schema: { blocks, marks, atoms },
  syntax,
  commands,
  keymap,
  toolbar,
  labels,
  // Copying from the rich view gives the Markdown source as plain text, and HTML for rich targets; paste reads HTML, else the text as Markdown.
  clipboard: {
    write: { 'text/plain': 'source', 'text/html': 'html' },
    read: [
      { format: 'text/html', as: 'html' },
      { format: 'text/plain', as: 'source' },
    ],
  },
} satisfies TextType;

export default markdown;

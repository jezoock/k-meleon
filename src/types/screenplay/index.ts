// `screenplay`: a screenplay, whose value is Fountain. Flat blocks, one per element, the Enter and Tab flow between them and
// their capitals as data (`behaviors`), and a codec (fountain.ts): Fountain's elements depend on their context, which the rules
// of the syntax cannot say; the codec gives the marks of each line to the syntax. Printing is print.ts (and paginate.ts). What
// is supported and how: docs/types/screenplay.md.
//
// It imports from the core only (`k-meleon`, which the build keeps external), and registers nothing when imported
// (`registerTextType()`, or the built-in loader of the lazy build).

import type { Attrs, BlockSpec, CommandSpec, InputRule, KeyBindings, MarkSpec, PaperSize, SyntaxDefinition, TextType, TextTypeBehaviors, ToolbarItem } from '../../core';
import { parseFountain, serializeFountain } from './fountain';
import type { ScreenplayElement } from './fountain';
import { keepsPastedCase, pasteIntoSpeech } from './paste';
import { printScreenplay } from './print';

export type { ScreenplayPrintOptions, SceneNumbers } from './paginate';

const element = (name: ScreenplayElement, className: string, spec: Partial<BlockSpec> = {}, attrs?: Record<string, string>): BlockSpec => ({
  label: name,
  render: { tag: 'p', class: `km-screenplay__${className}`, ...(attrs ? { attrs } : {}) },
  ...spec,
});

// Action is first: the default block of the type.
const blocks = {
  action: element('action', 'action'),
  sceneHeading: element('sceneHeading', 'scene-heading', { attrs: { number: { type: 'string', default: '' } } }, { 'data-number': '{number}' }),
  character: element('character', 'character', { attrs: { dual: { type: 'boolean', default: false } } }, { 'data-dual': '{dual}' }),
  parenthetical: element('parenthetical', 'parenthetical'),
  dialogue: element('dialogue', 'dialogue'),
  transition: element('transition', 'transition'),
  // `inSpeech`: written under the speech before it; `false`, after the blank line that keeps them apart. Under a cue or its
  // parentheticals, lyrics are in the speech either way.
  lyrics: element('lyrics', 'lyrics', { attrs: { inSpeech: { type: 'boolean', default: true } } }, { 'data-in-speech': '{inSpeech}' }),
  centered: element('centered', 'centered'),
  section: element('section', 'section', { attrs: { level: { type: 'number', default: 1, values: [1, 2, 3, 4, 5, 6] } } }, { 'data-level': '{level}' }),
  synopsis: element('synopsis', 'synopsis'),
  // A note on its own lines: its text is verbatim.
  note: element('note', 'note', { marks: 'none' }),
  // Omitted text, `/* … */`: raw text, as code (Enter is a new line in it).
  boneyard: element('boneyard', 'boneyard', { code: true }),
  pageBreak: { label: 'pageBreak', content: '', render: { tag: 'div', class: 'km-screenplay__page-break' } },
  // A field of the title page (`Title: …`), at the start of the document.
  titleField: element('titleField', 'title-field', { attrs: { key: { type: 'string', default: 'Title' } } }, { 'data-key': '{key}' }),
} satisfies Record<ScreenplayElement, BlockSpec>;

const marks = {
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  underline: { label: 'underline' },
  // A note or a boneyard within a line: its text, without the brackets.
  inlineNote: { label: 'inlineNote', excludes: ['inlineBoneyard'], render: { tag: 'span', class: 'km-screenplay__inline-note' } },
  inlineBoneyard: { label: 'inlineBoneyard', excludes: ['inlineNote'], render: { tag: 'span', class: 'km-screenplay__inline-boneyard' } },
} satisfies Record<string, MarkSpec>;

// The inline syntax only: the codec reads and writes the blocks, and gives it one line at a time.
const syntax = {
  defaultBlock: 'action',
  marks: [
    { kind: 'template', mark: 'inlineNote', open: '[[', close: ']]', content: 'raw', priority: 1 },
    { kind: 'template', mark: 'inlineBoneyard', open: '/*', close: '*/', content: 'raw', priority: 1 },
    { kind: 'delimiter', mark: 'bold', delimiter: '**' },
    { kind: 'delimiter', mark: 'italic', delimiter: '*' },
    { kind: 'delimiter', mark: 'underline', delimiter: '_', inputRule: true },
  ],
  escapes: { text: { prefix: { char: '\\', chars: '*_\\[' } } },
} satisfies SyntaxDefinition;

// Where Enter and Tab lead from each element, as in screenwriting software.
const behaviors = {
  blockFlow: {
    sceneHeading: { enter: 'action', enterEmpty: 'action', tab: 'action', shiftTab: 'action' },
    // Enter twice: the empty action line becomes the next character cue.
    action: { enter: 'action', enterEmpty: 'character', tab: 'character', shiftTab: 'transition' },
    character: { enter: 'dialogue', enterEmpty: 'action', tab: 'transition', shiftTab: 'action' },
    parenthetical: { enter: 'dialogue', enterEmpty: 'action', tab: 'dialogue', shiftTab: 'dialogue' },
    dialogue: { enter: 'action', enterEmpty: 'action', tab: 'parenthetical', shiftTab: 'parenthetical' },
    transition: { enter: 'sceneHeading', enterEmpty: 'action', tab: 'action', shiftTab: 'character' },
    lyrics: { enter: 'lyrics', enterEmpty: 'action', tab: 'dialogue', shiftTab: 'dialogue' },
    centered: { enter: 'action', enterEmpty: 'action', tab: 'action', shiftTab: 'action' },
    section: { enter: 'action', enterEmpty: 'action', tab: 'synopsis', shiftTab: 'action' },
    synopsis: { enter: 'action', enterEmpty: 'action', tab: 'action', shiftTab: 'section' },
    note: { enter: 'action', enterEmpty: 'action', tab: 'action', shiftTab: 'action' },
    // Enter is a new line in omitted text (and Mod+Enter leaves it): only Tab turns it back into action.
    boneyard: { tab: 'action', shiftTab: 'action' },
    titleField: { enter: 'action', enterEmpty: 'action', tab: 'action', shiftTab: 'action' },
  },
  uppercase: ['sceneHeading', 'character', 'transition'],
} satisfies TextTypeBehaviors;

const inputRules = [
  // `INT. ` at the start of an action line: a scene heading, which keeps what was typed.
  { match: '^(?:INT|EXT|EST|INT\\.?/EXT|I/E)\\.[ \\u00a0]', ignoreCase: true, in: ['action'], setBlock: 'sceneHeading', keep: true },
  // A line in capitals that ends in `TO:`: a transition.
  { match: "^[A-ZÀ-ÖØ-Þ .'-]*TO:", in: ['action'], setBlock: 'transition', keep: true, atEnd: true },
  // `(` in an empty dialogue: a parenthetical.
  { match: '^\\(', in: ['dialogue'], setBlock: 'parenthetical', keep: true, atEnd: true },
  // The marks of the outline, of lyrics and of page breaks, at the start of a line.
  { match: '^(#{1,6})[ \\u00a0]', in: ['action'], setBlock: 'section', attrs: { level: { group: 1, as: 'length' } } },
  { match: '^=[ \\u00a0]', in: ['action'], setBlock: 'synopsis' },
  { match: '^===', in: ['action'], setBlock: 'pageBreak', atEnd: true },
  // Typed in a dialogue, the lyrics are part of the speech; typed in action, they stand apart.
  { match: '^~', in: ['action'], setBlock: 'lyrics', attrs: { inSpeech: false } },
  { match: '^~', in: ['dialogue'], setBlock: 'lyrics', attrs: { inSpeech: true } },
  // `#12#` at the end of a heading: its scene number.
  { match: '[ \\u00a0]?#([0-9A-Za-z.-]+)#', in: ['sceneHeading'], setBlock: 'sceneHeading', attrs: { number: { group: 1 } }, atEnd: true },
  // Bold and italic, as the syntax would make them, but not after `/`: that `*` opens omitted text (`/* … */`).
  { match: '(?<![*\\\\/])\\*{2}(?![*\\s])([^*]*?[^*\\s])\\*{2}', mark: 'bold', group: 1 },
  { match: '(?<![*\\\\/])\\*(?![*\\s])([^*]*?[^*\\s])\\*', mark: 'italic', group: 1 },
  { match: '\\[\\[([^\\[\\]]+)\\]\\]', mark: 'inlineNote', group: 1 },
  { match: '/\\*([^*]+)\\*/', mark: 'inlineBoneyard', group: 1 },
] satisfies InputRule[];

/** The command of an element: it can always run, so that its key is the editor's even where the block already is that element. */
const elementCommand = (id: string, block: ScreenplayElement, label: string = block, attrs?: Attrs): CommandSpec => ({
  id,
  label,
  run: context => context.apply([{ op: 'setBlock', block, ...(attrs ? { attrs } : {}) }]) || context.is({ block, ...(attrs ? { attrs } : {}) }),
  isActive: { block, ...(attrs ? { attrs } : {}) },
});

/** Lyrics: made of what a character says, they stay in the speech. */
const lyrics: CommandSpec = {
  ...elementCommand('lyrics', 'lyrics'),
  run: context =>
    context.is({ block: 'lyrics' }) ||
    context.apply([{ op: 'setBlock', block: 'lyrics', attrs: { inSpeech: ['character', 'parenthetical', 'dialogue'].some(block => context.is({ block })) } }]),
};

/** The fields a title page usually has, by the id of their command. */
const TITLE_FIELDS = { 'title': 'Title', 'credit': 'Credit', 'author': 'Author', 'source': 'Source', 'draft-date': 'Draft date', 'contact': 'Contact', 'copyright': 'Copyright' };

const titleCommands = Object.entries(TITLE_FIELDS).map(([id, key]) => elementCommand(`title-${id}`, 'titleField', `title${key.replace(' d', 'D')}`, { key }));

/** A page break after the caret, and a line to go on with after it. */
const pageBreak: CommandSpec = {
  id: 'page-break',
  label: 'pageBreak',
  run: context => {
    if (!context.apply([{ op: 'insertNode', node: { type: 'pageBreak' } }])) return false;
    // At the end of the document, the page break is selected: typing would replace it.
    const { block, empty, to } = context.selection;
    if (empty || block.type !== 'doc') return true;
    // Two calls: a position of a call is one of the document it starts from.
    return context.apply([{ op: 'replace', from: to, content: [{ type: 'action' }] }]) && context.apply([{ op: 'select', anchor: to + 1 }]);
  },
};

/** Dual dialogue: the `^` of the character, on and off. */
const dualDialogue: CommandSpec = {
  id: 'dual-dialogue',
  label: 'dualDialogue',
  run: context => context.apply([{ op: 'setAttrs', attrs: { dual: !context.selection.block.attrs.dual } }]),
  isEnabled: { block: 'character' },
  isActive: { block: 'character', attrs: { dual: true } },
};

/** The number of a scene heading, asked for; an empty one takes it off. */
const sceneNumber: CommandSpec = {
  id: 'scene-number',
  label: 'sceneNumber',
  run: (context, args) =>
    context.apply([
      {
        op: 'setAttrs',
        attrs: {
          number: String(args?.number ?? '')
            .replace(/[^\p{L}\p{N}.-]+/gu, '')
            .toUpperCase(),
        },
      },
    ]),
  isEnabled: { block: 'sceneHeading' },
  prompt: { fields: [{ name: 'number', label: 'sceneNumberField', kind: 'text', from: { block: 'sceneHeading', attr: 'number' } }] },
};

/** The editor element, as far as printing needs it. */
type PrintingHost = HTMLElement & { print?: (options: { paper: PaperSize }) => unknown };

/** Printing on a paper, through the public `print()` of the editor the command runs in. */
const printCommand = (paper: PaperSize, label: string): CommandSpec => ({
  id: `print-${paper}`,
  label,
  keepsContent: true,
  run: context => {
    const host = context.host as PrintingHost | undefined;
    if (!host?.print) return false;
    host.print({ paper });
    return true;
  },
});

const commands: CommandSpec[] = [
  elementCommand('scene-heading', 'sceneHeading'),
  elementCommand('action', 'action'),
  elementCommand('character', 'character'),
  elementCommand('parenthetical', 'parenthetical'),
  elementCommand('dialogue', 'dialogue'),
  elementCommand('transition', 'transition'),
  lyrics,
  elementCommand('centered', 'centered'),
  elementCommand('section-1', 'section', 'section1', { level: 1 }),
  elementCommand('section-2', 'section', 'section2', { level: 2 }),
  elementCommand('section-3', 'section', 'section3', { level: 3 }),
  elementCommand('synopsis', 'synopsis'),
  elementCommand('note', 'note'),
  elementCommand('boneyard', 'boneyard'),
  pageBreak,
  ...titleCommands,
  dualDialogue,
  sceneNumber,
  { id: 'inline-note', label: 'inlineNote', run: [{ op: 'toggleMark', mark: 'inlineNote' }] },
  { id: 'inline-boneyard', label: 'inlineBoneyard', run: [{ op: 'toggleMark', mark: 'inlineBoneyard' }] },
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  printCommand('letter', 'printLetter'),
  printCommand('a4', 'printA4'),
  // Another line in the same element. Elsewhere the key is Enter.
  {
    id: 'hard-break',
    label: 'hardBreak',
    run: [{ op: 'insertNode', node: { type: 'hardBreak' } }],
    isEnabled: context => ['action', 'dialogue', 'lyrics', 'centered', 'note', 'titleField'].some(block => context.is({ block })),
  },
];

const keymap = {
  'Mod-1': 'scene-heading',
  'Mod-2': 'action',
  'Mod-3': 'character',
  'Mod-4': 'parenthetical',
  'Mod-5': 'dialogue',
  'Mod-6': 'transition',
  'Mod-b': 'bold',
  'Mod-i': 'italic',
  'Mod-u': 'underline',
  'Shift-Enter': 'hard-break',
} satisfies KeyBindings;

/** Buttons of a menu, by command. */
const menu = (label: string, ids: readonly string[], icon?: string) => ({ label, ...(icon ? { icon } : {}), display: 'menu' as const, items: ids.map(command => ({ command })) });

const toolbar = [
  menu(
    'element',
    [
      'scene-heading',
      'action',
      'character',
      'parenthetical',
      'dialogue',
      'transition',
      'lyrics',
      'centered',
      'section-1',
      'section-2',
      'section-3',
      'synopsis',
      'note',
      'boneyard',
      'page-break',
      'dual-dialogue',
      'scene-number',
      'inline-note',
      'inline-boneyard',
    ],
    'screenplay',
  ),
  menu(
    'titlePage',
    titleCommands.map(command => command.id),
  ),
  'separator',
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
  { command: 'toggle-source', icon: 'source-code' },
  menu('print', ['print-letter', 'print-a4']),
] satisfies ToolbarItem[];

const labels = {
  element: 'Element',
  sceneHeading: 'Scene heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  lyrics: 'Lyrics',
  centered: 'Centered',
  section: 'Section',
  section1: 'Section',
  section2: 'Subsection',
  section3: 'Sub-subsection',
  synopsis: 'Synopsis',
  note: 'Note',
  boneyard: 'Omitted',
  pageBreak: 'Page break',
  titleField: 'Title page field',
  titlePage: 'Title page',
  titleTitle: 'Title',
  titleCredit: 'Credit',
  titleAuthor: 'Author',
  titleSource: 'Source',
  titleDraftDate: 'Draft date',
  titleContact: 'Contact',
  titleCopyright: 'Copyright',
  dualDialogue: 'Dual dialogue',
  sceneNumber: 'Scene number…',
  sceneNumberField: 'Scene number',
  inlineNote: 'Inline note',
  inlineBoneyard: 'Omit selection',
  print: 'Print…',
  printLetter: 'US Letter',
  printA4: 'A4',
  // Printed where a speech goes on over a page.
  more: '(MORE)',
  continued: "(CONT'D)",
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  hardBreak: 'Line break',
  formatting: 'Formatting',
};

/** The screenplay text type: the elements of a screenplay, written as Fountain. */
export const screenplay = {
  name: 'screenplay',
  label: 'Screenplay',
  mimeType: 'text/vnd.fountain',
  schema: { blocks, marks, atoms: { hardBreak: { text: '\n', label: 'hardBreak' } } },
  syntax,
  codec: { parse: parseFountain, serialize: serializeFountain },
  commands,
  keymap,
  behaviors,
  inputRules,
  toolbar,
  labels,
  print: printScreenplay,
  // Copying gives Fountain (and HTML for other applications), but the text alone for a part of a block. A paste is read as Fountain: the
  // HTML does not say which element is which.
  clipboard: {
    plainWithinBlock: true,
    pasteIntoEmpty: pasteIntoSpeech,
    keepsCase: keepsPastedCase,
    write: { 'text/plain': 'source', 'text/html': 'html' },
    read: [{ format: 'text/plain', as: 'source' }],
  },
} satisfies TextType;

export default screenplay;

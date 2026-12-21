// `screenplay`: a screenplay, whose value is Fountain. Six flat blocks, the Enter and Tab flow between them and their capitals
// as data (`behaviors`), and a codec (fountain.ts): Fountain's elements depend on their context, which the rules of the syntax
// cannot say; the codec gives the emphasis of each line to the syntax. What is supported and what is not: docs/types/screenplay.md.
//
// It imports from the core only (`k-meleon`, which the build keeps external), and registers nothing when imported
// (`registerTextType()`, or the built-in loader of the lazy build).

import type { BlockSpec, CommandSpec, InputRule, KeyBindings, MarkSpec, SyntaxDefinition, TextType, TextTypeBehaviors, ToolbarItem } from '../../core';
import { parseFountain, serializeFountain } from './fountain';
import type { ScreenplayElement } from './fountain';

const element = (name: ScreenplayElement, className: string): BlockSpec => ({ label: name, render: { tag: 'p', class: `km-screenplay__${className}` } });

// Action is first: the default block of the type.
const blocks = {
  action: element('action', 'action'),
  sceneHeading: element('sceneHeading', 'scene-heading'),
  character: element('character', 'character'),
  parenthetical: element('parenthetical', 'parenthetical'),
  dialogue: element('dialogue', 'dialogue'),
  transition: element('transition', 'transition'),
} satisfies Record<ScreenplayElement, BlockSpec>;

const marks = {
  bold: { label: 'bold' },
  italic: { label: 'italic' },
  underline: { label: 'underline' },
} satisfies Record<string, MarkSpec>;

// The inline syntax only: the codec reads and writes the blocks, and gives it one line at a time.
const syntax = {
  defaultBlock: 'action',
  marks: [
    { kind: 'delimiter', mark: 'bold', delimiter: '**', inputRule: true },
    { kind: 'delimiter', mark: 'italic', delimiter: '*', inputRule: true },
    { kind: 'delimiter', mark: 'underline', delimiter: '_', inputRule: true },
  ],
  escapes: { text: { prefix: { char: '\\', chars: '*_\\' } } },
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
] satisfies InputRule[];

/** The command of an element: it can always run, so that its key is the editor's even where the block already is that element. */
const elementCommand = (id: string, block: ScreenplayElement): CommandSpec => ({
  id,
  label: block,
  run: context => context.apply([{ op: 'setBlock', block }]) || context.is({ block }),
  isActive: { block },
});

const commands: CommandSpec[] = [
  elementCommand('scene-heading', 'sceneHeading'),
  elementCommand('action', 'action'),
  elementCommand('character', 'character'),
  elementCommand('parenthetical', 'parenthetical'),
  elementCommand('dialogue', 'dialogue'),
  elementCommand('transition', 'transition'),
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  // Another line in the same element. Only action and dialogue have more than one: elsewhere the key is Enter.
  {
    id: 'hard-break',
    label: 'hardBreak',
    run: [{ op: 'insertNode', node: { type: 'hardBreak' } }],
    isEnabled: context => context.is({ block: 'action' }) || context.is({ block: 'dialogue' }),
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

const toolbar = [
  {
    label: 'element',
    icon: 'screenplay',
    display: 'menu',
    items: [{ command: 'scene-heading' }, { command: 'action' }, { command: 'character' }, { command: 'parenthetical' }, { command: 'dialogue' }, { command: 'transition' }],
  },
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
] satisfies ToolbarItem[];

const labels = {
  element: 'Element',
  sceneHeading: 'Scene heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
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
  // Copying gives Fountain (and HTML for other applications). A paste is read as Fountain: the HTML does not say which element is which.
  clipboard: {
    write: { 'text/plain': 'source', 'text/html': 'html' },
    read: [{ format: 'text/plain', as: 'source' }],
  },
} satisfies TextType;

export default screenplay;

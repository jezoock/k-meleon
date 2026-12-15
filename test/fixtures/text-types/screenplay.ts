// The screenplay elements (V2) and the Enter/Tab flow between them, as data. Its value is Fountain, a format whose
// elements depend on their context (an uppercase line followed by text is a character), so it is a codec, which KM-21
// writes: here it only fails.

import type { BlockSpec, TextCodec, TextType } from '../../../src/core';
import { marks } from './rich-text';

const element = (name: string, className: string): BlockSpec => ({ label: name, render: { tag: 'p', class: `km-screenplay__${className}` } });

const fountain: Required<TextCodec> = {
  parse: () => {
    throw new Error('The Fountain codec is KM-21.');
  },
  serialize: () => {
    throw new Error('The Fountain codec is KM-21.');
  },
};

export const screenplay = {
  name: 'screenplay',
  label: 'Screenplay',
  mimeType: 'text/vnd.fountain',
  schema: {
    blocks: {
      sceneHeading: { ...element('sceneHeading', 'scene-heading'), marks: 'none' },
      action: element('action', 'action'),
      character: { ...element('character', 'character'), marks: 'none' },
      parenthetical: { ...element('parenthetical', 'parenthetical'), marks: 'none' },
      dialogue: element('dialogue', 'dialogue'),
      transition: { ...element('transition', 'transition'), marks: 'none' },
    },
    marks: { bold: marks.bold, italic: marks.italic, underline: marks.underline },
  },
  codec: fountain,
  behaviors: {
    // The defaults of screenwriting software; KM-20 settles them.
    blockFlow: {
      sceneHeading: { enter: 'action' },
      action: { enter: 'action', tab: 'character' },
      character: { enter: 'dialogue', enterEmpty: 'action', tab: 'transition', shiftTab: 'action' },
      parenthetical: { enter: 'dialogue', shiftTab: 'dialogue' },
      dialogue: { enter: 'character', enterEmpty: 'action', tab: 'parenthetical' },
      transition: { enter: 'sceneHeading', shiftTab: 'character' },
    },
    uppercase: ['sceneHeading', 'character', 'transition'],
  },
  inputRules: [
    { match: '^(?:INT|EXT|EST|INT/EXT|I/E)\\. $', ignoreCase: true, in: ['action'], setBlock: 'sceneHeading' },
    { match: '^[A-Z ]+TO:$', in: ['action'], setBlock: 'transition' },
  ],
  commands: [
    { id: 'scene-heading', label: 'sceneHeading', run: [{ op: 'setBlock', block: 'sceneHeading' }] },
    { id: 'action', label: 'action', run: [{ op: 'setBlock', block: 'action' }] },
    { id: 'character', label: 'character', run: [{ op: 'setBlock', block: 'character' }] },
    { id: 'parenthetical', label: 'parenthetical', run: [{ op: 'setBlock', block: 'parenthetical' }] },
    { id: 'dialogue', label: 'dialogue', run: [{ op: 'setBlock', block: 'dialogue' }] },
    { id: 'transition', label: 'transition', run: [{ op: 'setBlock', block: 'transition' }] },
    { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
    { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
    { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] },
  ],
  keymap: {
    'Mod-1': 'scene-heading',
    'Mod-2': 'action',
    'Mod-3': 'character',
    'Mod-4': 'parenthetical',
    'Mod-5': 'dialogue',
    'Mod-6': 'transition',
    'Mod-b': 'bold',
    'Mod-i': 'italic',
    'Mod-u': 'underline',
  },
  toolbar: [
    {
      label: 'element',
      display: 'menu',
      items: [{ command: 'scene-heading' }, { command: 'action' }, { command: 'character' }, { command: 'parenthetical' }, { command: 'dialogue' }, { command: 'transition' }],
    },
    'separator',
    { command: 'bold', icon: 'bold' },
    { command: 'italic', icon: 'italic' },
    { command: 'underline', icon: 'underline' },
  ],
  // The theme sets Courier Prime and the standard margins on this class (KM-20).
  className: 'km-editor--screenplay',
  labels: {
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
  },
  clipboard: { write: { 'text/plain': 'source', 'text/html': 'html' } },
} satisfies TextType;

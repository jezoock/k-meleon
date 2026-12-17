import { describe, expect, it } from 'vitest';
import type { CommandSpec, KmDocument, TextType } from '../core';
import { EditorEngine } from './editor';
import { activeQuery } from './queries';

const text = (value: string, marks: string[] = []) => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) });

const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [text('plain '), text('bold', ['bold']), text(' and '), text('both', ['bold', 'italic'])] },
    { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [text('quoted')] }] },
  ],
} as KmDocument;

const commands: CommandSpec[] = [
  { id: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
  { id: 'heading-2', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 2 } }] },
  { id: 'heading-3', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 3 } }] },
  { id: 'blockquote', run: [{ op: 'toggleWrap', block: 'blockquote' }] },
  { id: 'star', run: [{ op: 'insertText', text: '*' }] },
  { id: 'stars', run: [{ op: 'insertText', text: '*' }], isActive: { mark: 'italic' } },
  { id: 'in-heading', run: [{ op: 'insertText', text: '-' }], isEnabled: { block: 'heading' } },
  { id: 'in-quote', run: [{ op: 'insertText', text: '>' }], isEnabled: { within: 'blockquote' } },
  { id: 'by-function', run: () => true, isEnabled: () => true, isActive: () => true },
  { id: 'enabled-function', run: [{ op: 'insertText', text: '!' }], isEnabled: () => true },
];

const type: TextType = {
  name: 'queries',
  label: 'Queries',
  schema: {
    blocks: { paragraph: {}, heading: { attrs: { level: { type: 'number', default: 1, values: [1, 2, 3] } } }, blockquote: { content: 'block+' } },
    marks: { bold: {}, italic: {} },
  },
  syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
  commands,
};

/** An engine holding the document, with the selection between two positions of it. */
const create = (anchor: number, head = anchor) => {
  const engine = new EditorEngine({ textType: type });
  engine.setDocument(doc);
  engine.apply([{ op: 'select', anchor, head }]);
  return engine;
};

// Positions: the first paragraph holds "plain " 1-7, "bold" 7-11, " and " 11-16, "both" 16-20. The heading holds 22-27, the
// blockquote starts at 28, and "quoted" is 30-36.
const states = (engine: EditorEngine, ...ids: string[]) => engine.commandStates(ids);

describe('commandStates', () => {
  it('says whether a mark is on at a caret: inside the text that has it, not at the edge of text that does not', () => {
    expect(states(create(9), 'bold', 'italic')).toEqual({
      bold: { enabled: true, active: true, toggle: true },
      italic: { enabled: true, active: false, toggle: true },
    });
    expect(states(create(3), 'bold').bold.active).toBe(false);
    expect(states(create(18), 'bold', 'italic')).toMatchObject({ bold: { active: true }, italic: { active: true } });
  });

  it('says that a mark is on for a range only where all its text has it', () => {
    expect(states(create(8, 10), 'bold').bold.active).toBe(true);
    expect(states(create(3, 10), 'bold').bold.active).toBe(false);
    expect(states(create(16, 20), 'bold', 'italic')).toMatchObject({ bold: { active: true }, italic: { active: true } });
    expect(states(create(7, 20), 'italic').italic.active).toBe(false);
  });

  it('says whether a block, with its attributes, or a wrapping block is on', () => {
    const inHeading = states(create(25), 'heading-2', 'heading-3', 'blockquote');
    expect(inHeading['heading-2'].active).toBe(true);
    expect(inHeading['heading-3'].active).toBe(false);
    expect(inHeading.blockquote.active).toBe(false);
    const inQuote = states(create(33), 'heading-2', 'blockquote');
    expect(inQuote['heading-2'].active).toBe(false);
    expect(inQuote.blockquote.active).toBe(true);
  });

  it('enables a command by its state query, instead of a dry run', () => {
    expect(states(create(3), 'in-heading', 'in-quote')).toEqual({
      'in-heading': { enabled: false, active: false, toggle: false },
      'in-quote': { enabled: false, active: false, toggle: false },
    });
    expect(states(create(25), 'in-heading', 'in-quote')).toMatchObject({ 'in-heading': { enabled: true }, 'in-quote': { enabled: false } });
    expect(states(create(33), 'in-heading', 'in-quote')).toMatchObject({ 'in-heading': { enabled: false }, 'in-quote': { enabled: true } });
  });

  it('enables a command whose operations apply, and uses the isActive of a command that is not a toggle by operation', () => {
    expect(states(create(3), 'star', 'stars')).toEqual({
      star: { enabled: true, active: false, toggle: false },
      stars: { enabled: true, active: false, toggle: true },
    });
    expect(states(create(18), 'stars').stars.active).toBe(true);
  });

  it('runs toggle operations and functions; the source view is disabled, not an error', () => {
    const engine = create(9);
    expect(engine.commandStates(['bold', 'by-function', 'toggle-source'])).toEqual({
      'bold': { enabled: true, active: true, toggle: true },
      'by-function': { enabled: true, active: true, toggle: true },
      'toggle-source': { enabled: false, active: false, toggle: false },
    });
  });

  it('counts neither spaces at the edges of a range nor text where the mark is not allowed, as toggleMark does', () => {
    const engine = create(6, 12);
    // " bold " (6-12): its spaces are not bold, its word is; the toggle removes the mark, so it shows as on.
    expect(states(engine, 'bold').bold.active).toBe(true);
    engine.exec('bold');
    expect(states(engine, 'bold').bold.active).toBe(false);
    engine.exec('bold');
    expect(states(engine, 'bold').bold.active).toBe(true);
    // A range of spaces only has the mark where all of it has it.
    expect(states(create(11, 12), 'bold').bold.active).toBe(false);
  });

  it('is all false for an unknown command, and follows the history for undo and redo', () => {
    const engine = create(3);
    expect(engine.commandStates(['nobody', 'undo', 'redo'])).toEqual({
      nobody: { enabled: false, active: false, toggle: false },
      undo: { enabled: false, active: false, toggle: false },
      redo: { enabled: false, active: false, toggle: false },
    });
    engine.exec('star');
    expect(states(engine, 'undo', 'redo')).toMatchObject({ undo: { enabled: true }, redo: { enabled: false } });
    engine.undo();
    expect(states(engine, 'undo', 'redo')).toMatchObject({ undo: { enabled: false }, redo: { enabled: true } });
  });
});

describe('activeQuery', () => {
  it('is the isActive of a command, else the query of its single toggle operation', () => {
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleMark', mark: 'bold' }] })).toEqual({ mark: 'bold' });
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleMark', mark: 'link', attrs: { href: 'x' } }] })).toEqual({ mark: 'link', attrs: { href: 'x' } });
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 1 } }] })).toEqual({ block: 'heading', attrs: { level: 1 } });
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleWrap', block: 'blockquote' }] })).toEqual({ within: 'blockquote' });
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleMark', mark: 'bold' }], isActive: { block: 'heading' } })).toEqual({ block: 'heading' });
  });

  it('is none for anything else: several operations, another operation, a function', () => {
    expect(activeQuery({ id: 'a', run: [{ op: 'insertText', text: 'x' }] })).toBeUndefined();
    expect(
      activeQuery({
        id: 'a',
        run: [
          { op: 'toggleMark', mark: 'bold' },
          { op: 'toggleMark', mark: 'italic' },
        ],
      }),
    ).toBeUndefined();
    expect(activeQuery({ id: 'a', run: () => true })).toBeUndefined();
    expect(activeQuery({ id: 'a', run: [{ op: 'toggleMark', mark: 'bold' }], isActive: () => true })).toBeUndefined();
  });
});

describe('exec and canExec with a state query as isEnabled', () => {
  it('canExec follows the query, and exec does not run a command that is not enabled', () => {
    const engine = create(3);
    expect(engine.canExec('in-heading')).toBe(false);
    expect(engine.exec('in-heading')).toBe(false);
    expect(engine.getValue()).not.toContain('-');
    engine.apply([{ op: 'select', anchor: 25 }]);
    expect(engine.canExec('in-heading')).toBe(true);
    expect(engine.exec('in-heading')).toBe(true);
    expect(engine.getValue()).toContain('Tit-le');
  });

  it('evaluates an isEnabled function with a context, and exec does not run a command it disables', () => {
    const inHeading: TextType = {
      ...type,
      name: 'in-heading',
      commands: [{ id: 'dash', run: [{ op: 'insertText', text: '-' }], isEnabled: context => context.selection.block.type === 'heading' }],
    };
    const engine = new EditorEngine({ textType: inHeading });
    engine.setDocument(doc);
    engine.apply([{ op: 'select', anchor: 3 }]);
    expect(engine.canExec('dash')).toBe(false);
    expect(engine.commandStates(['dash']).dash.enabled).toBe(false);
    expect(engine.exec('dash')).toBe(false);
    engine.apply([{ op: 'select', anchor: 25 }]);
    expect(engine.canExec('dash')).toBe(true);
    expect(engine.exec('dash')).toBe(true);
    expect(engine.getValue()).toContain('Tit-le');
  });

  it('does not enable a command whose operations do not apply, even where its state query holds', () => {
    const sinking: TextType = { ...type, name: 'sinking', commands: [{ id: 'sink', run: [{ op: 'sink' }], isEnabled: { block: 'paragraph' } }] };
    const engine = new EditorEngine({ textType: sinking });
    expect(engine.commandStates(['sink']).sink.enabled).toBe(false);
    expect(engine.exec('sink')).toBe(false);
  });

  it('never throws from canExec and commandStates; exec throws the error of a command function', () => {
    const broken: TextType = {
      ...type,
      name: 'broken',
      commands: [
        {
          id: 'broken',
          run: () => {
            throw new Error('broken run');
          },
          isActive: () => {
            throw new Error('broken isActive');
          },
        },
        {
          id: 'unsure',
          run: () => true,
          isEnabled: () => {
            throw new Error('broken isEnabled');
          },
        },
      ],
    };
    const engine = new EditorEngine({ textType: broken });
    // A function is not run to tell whether it can run: only its isEnabled is.
    expect(engine.canExec('broken')).toBe(true);
    expect(engine.commandStates(['broken', 'unsure'])).toEqual({
      broken: { enabled: true, active: false, toggle: true },
      unsure: { enabled: false, active: false, toggle: false },
    });
    expect(() => engine.exec('broken')).toThrow('broken run');
    expect(engine.exec('unsure')).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { SOURCE_TYPE } from '../core/source-view';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { EditorEngine } from './editor';

// What the engine gives the source view: an engine of the source type, the selection carried from one view to the other, and
// the `toggle-source` command that the host of the engine answers.

const source = (value: string) => new EditorEngine({ textType: SOURCE_TYPE, value, mode: 'source' });
const rich = (value: string) => new EditorEngine({ textType: markdown, value });

describe('an engine of the source type', () => {
  it('holds the string it is given, exactly, until it is edited, and then writes what was typed', () => {
    const engine = source('a  \r\n\r\n  b\t');
    expect(engine.getValue()).toBe('a  \r\n\r\n  b\t');
    engine.apply([
      { op: 'select', anchor: 1 },
      { op: 'insertText', text: '\n' },
    ]);
    expect(engine.getValue()).toBe('\na  \n\n  b\t');
  });

  it('inserts text and line ends as they are typed, never as markup', () => {
    const engine = source('');
    engine.apply([{ op: 'insertText', text: '# not a heading **x**\n- no list' }]);
    expect(engine.getValue()).toBe('# not a heading **x**\n- no list');
    expect(engine.getDocument().content).toHaveLength(1);
  });

  it('is empty when the text is, and has its own history', () => {
    const engine = source('');
    expect(engine.isEmpty).toBe(true);
    engine.apply([{ op: 'insertText', text: 'ab' }]);
    expect(engine.isEmpty).toBe(false);
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toBe('');
    expect(engine.undo()).toBe(false);
  });

  it('runs no command of the rich view: the source has none', () => {
    const engine = source('a');
    expect(engine.canExec('bold')).toBe(false);
    expect(engine.exec('bold')).toBe(false);
    expect(engine.exec('select-all')).toBe(true);
  });

  it('gives the commands the view it is', () => {
    const modes: string[] = [];
    const engine = new EditorEngine({
      textType: { ...SOURCE_TYPE, commands: [{ id: 'which', run: context => (modes.push(context.mode), true) }] },
      mode: 'source',
    });
    engine.exec('which');
    new EditorEngine({ textType: { ...plain, commands: [{ id: 'which', run: context => (modes.push(context.mode), true) }] } }).exec('which');
    expect(modes).toEqual(['source', 'rich']);
  });
});

describe('the toggle-source command', () => {
  it('is the host of the engine to answer: it cannot run without one', () => {
    const engine = rich('a');
    expect(engine.canExec('toggle-source')).toBe(false);
    expect(engine.exec('toggle-source')).toBe(false);
  });

  it('runs the host, when it can', () => {
    const toggle = vi.fn(() => true);
    let can = true;
    const engine = new EditorEngine({ textType: markdown, value: 'a', onToggleSource: toggle, canToggleSource: () => can });
    expect(engine.canExec('toggle-source')).toBe(true);
    expect(engine.exec('toggle-source')).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    can = false;
    expect(engine.exec('toggle-source')).toBe(false);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('is not run from inside a command: a function cannot swap the views it runs in', () => {
    const toggle = vi.fn(() => true);
    const type = { ...markdown, commands: [{ id: 'both', run: (context: { exec(command: string): boolean }) => context.exec('toggle-source') }] };
    const engine = new EditorEngine({ textType: type, value: 'a', onToggleSource: toggle, canToggleSource: () => true });
    expect(engine.exec('both')).toBe(false);
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe('the selection from one view to the other', () => {
  const text = '# Title\n\nSome **bold** words';

  it('gives the text before the anchor and the head, as the rich view shows it', () => {
    const engine = rich(text);
    engine.apply([{ op: 'select', anchor: 3, head: 21 }]);
    expect(engine.textBeforeSelection()).toEqual({ anchor: 'Ti', head: 'Title\nSome bold wor' });
  });

  it('puts the selection of the rich view where the source offsets are in the text', () => {
    const engine = rich(text);
    engine.selectBySource(text, { anchor: 4, head: '# Title\n\nSome **bold** wor'.length });
    expect(engine.selectionInfo).toMatchObject({ from: 3, to: 21, empty: false });
    engine.selectBySource(text, { anchor: 0, head: 0 });
    expect(engine.selection).toEqual({ anchor: 1, head: 1 });
    engine.selectBySource(text, { anchor: text.length, head: text.length });
    expect(engine.textBeforeSelection().head).toBe('Title\nSome bold words');
  });

  it('puts it at the start when no text is before it, and tells no event nor history', () => {
    const changes: unknown[] = [];
    const selections: unknown[] = [];
    const engine = new EditorEngine({ textType: markdown, value: text, onChange: change => changes.push(change), onSelectionChange: info => selections.push(info) });
    engine.selectBySource(text, { anchor: 2, head: 2 });
    expect(engine.selection).toEqual({ anchor: 1, head: 1 });
    engine.selectBySource(text, { anchor: 12, head: 12 });
    expect(changes).toEqual([]);
    expect(selections).toEqual([]);
    expect(engine.undo()).toBe(false);
  });

  it('counts a hard break and an image as the text they have', () => {
    const value = 'a\\\nb ![alt](https://example.com/i.png) c';
    const engine = rich(value);
    engine.selectBySource(value, { anchor: value.length, head: value.length });
    expect(engine.textBeforeSelection().head).toBe('a\nb alt c');
    engine.selectBySource(value, { anchor: 'a\\\nb ![al'.length, head: 'a\\\nb ![al'.length });
    // An image is one position: the caret cannot be inside its alt text, it goes after it.
    expect(engine.textBeforeSelection().head).toBe('a\nb alt');
  });

  it('reads and sets the offsets of the source view in its text', () => {
    const engine = source('hello\nworld');
    expect(engine.sourceOffsets()).toEqual({ anchor: 0, head: 0 });
    engine.selectSourceOffsets({ anchor: 2, head: 8 });
    expect(engine.sourceOffsets()).toEqual({ anchor: 2, head: 8 });
    engine.selectSourceOffsets({ anchor: 99, head: -3 });
    expect(engine.sourceOffsets()).toEqual({ anchor: 11, head: 0 });
    const empty = source('');
    empty.selectSourceOffsets({ anchor: 5, head: 5 });
    expect(empty.sourceOffsets()).toEqual({ anchor: 0, head: 0 });
  });
});

describe('reading and writing without touching the content', () => {
  it('parses a value of the type into a document, and writes a document as a value', () => {
    const engine = rich('keep');
    expect(engine.parseValue('# H\n\n**b**')).toEqual({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'H' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'b', marks: [{ type: 'bold' }] }] },
      ],
    });
    expect(engine.writeDocument({ type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Z' }] }] })).toBe('## Z');
    expect(engine.getValue()).toBe('keep');
  });

  it('takes its content as a document, whose value is written when read', () => {
    const engine = new EditorEngine({
      textType: markdown,
      document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a_b', marks: [{ type: 'bold' }] }] }] },
    });
    expect(engine.getValue()).toBe('**a_b**');
    expect(engine.undo()).toBe(false);
  });
});

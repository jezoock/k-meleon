import { history, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { EditorState, Selection, TextSelection } from 'prosemirror-state';
import type { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { bbcode } from '../../examples/text-types/bbcode';
import { readValue, writeValue } from '../../src/core/format';
import { textTypeIssues } from '../../src/core/validate';
import { inputRulesOf } from '../../src/core/input-rules';
import type { KmDocument, KmElementNode, KmNode } from '../../src/core';
import { convertDocument } from '../../src/engine/conversion';
import { fromEngineDocument, toEngineDocument } from '../../src/engine/document';
import { EditorEngine, schemaOf } from '../../src/engine/editor';
import { inputRulesPlugins } from '../../src/engine/input-rules';
import { splitItem } from '../../src/engine/task-item';
import { markdown } from '../../src/types/markdown';
import { plain } from '../../src/types/plain';
import { expectLinearTime } from '../helpers/timing';

// Task lists of the Markdown type (KM-26, GFM): `- [ ] a` and `- [x] a` are list items with `checked` `false` or `true`; a
// plain item has `null`.

const read = (source: string) => readValue(markdown, source);
const write = (document: KmDocument) => writeValue(markdown, document);

/** The `checked` of each list item of a document, in order. */
const states = (nodes: readonly KmNode[] = []): unknown[] =>
  (nodes as KmElementNode[]).flatMap(node => [...(node.type === 'listItem' ? [node.attrs?.checked ?? null] : []), ...states(node.content)]);

const text = (value: string): KmNode => ({ type: 'text', text: value });
const paragraph = (value = ''): KmNode => ({ type: 'paragraph', ...(value ? { content: [text(value)] } : {}) });
const item = (checked: boolean | null, ...content: KmNode[]): KmNode => ({ type: 'listItem', attrs: { checked }, content });
const list = (...items: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'bulletList', attrs: { tight: true }, content: items }] });

/** A Markdown engine on a value, with the caret written `|` in it. */
const engineAt = (marked: string) => {
  const source = marked.replace('|', '');
  const engine = new EditorEngine({ textType: markdown, value: source });
  const offset = marked.indexOf('|');
  engine.selectBySource(source, { anchor: offset, head: offset });
  return engine;
};

describe('reading and writing task lists', () => {
  it('reads the marker as the state of the item, not as text', () => {
    expect(read('- [ ] a\n- [x] b\n- c')).toEqual(list(item(false, paragraph('a')), item(true, paragraph('b')), item(null, paragraph('c'))));
  });

  it.each([
    ['- [ ] a', [false]],
    ['- [x] a', [true]],
    ['* [X] a', [true]],
    ['+ [ ]\ta', [false]],
    ['1. [x] a\n2. [ ] b', [true, false]],
    ['1) [ ] a', [false]],
    ['- [ ]   a', [false]],
    ['- [ ] a\n  - [x] b', [false, true]],
    ['- a\n  - [ ] b', [null, false]],
    ['- [ ] a\n\n- [x] b', [false, true]],
    ['- [ ] a\n\n  b', [false]],
    ['- [ ] a\nlazy', [false]],
    ['> - [x] a', [true]],
    ['- [ ] **a** `b`', [false]],
    ['- [ ] \\# a', [false]],
    ['- [ ] [x] a', [false]],
    ['- [ ] ', [false]],
    ['- [x] \n  - b', [true, null]],
    ['- [x] \n  ```\n  code\n  ```', [true]],
    // A line end is whitespace after a marker too: the text starts on the next line.
    ['- [ ]\n  text', [false]],
    ['- [x]\nlazy', [true]],
    ['1. [x]\n   a\n   b\n2. c', [true, null]],
  ])('reads %j as a task, and writes it stably', (source, expected) => {
    const document = read(source);
    expect(states(document.content)).toEqual(expected);
    const written = write(document);
    expect(read(written), JSON.stringify(written)).toEqual(document);
    expect(write(read(written))).toBe(written);
  });

  it.each([
    '- [] a',
    '- [ x] a',
    '- [x]a',
    '- [ ]',
    '- [ ]\n- b',
    '- [ ]\n\n  text',
    '- [ ]\n  - b',
    '- [ ]\n  # h',
    '- [ ]\n  ===',
    '- [ ]\n  ```\n  c\n  ```',
    '- [y] a',
    '- [-] a',
    '[ ] a',
    '> [x] a',
    '# [ ] a',
    '- # [ ] a',
    '- a [ ] b',
    '-     [ ] code',
    '- [ ] # a',
    '- [x] - a',
    '- [x] > a',
    '- [ ] ```',
    '- \\[ ] a',
    '- [x](https://example.com) a',
  ])('keeps %j as text', source => {
    const document = read(source);
    expect(states(document.content).filter(state => state !== null)).toEqual([]);
    const written = write(document);
    expect(read(written), JSON.stringify(written)).toEqual(document);
    expect(write(read(written))).toBe(written);
  });

  it('keeps a marker before a setext heading as text of the heading', () => {
    const document = read('- [x] a\n  ===');
    expect(states(document.content)).toEqual([null]);
    expect(write(document)).toBe('- # [x] a');
  });

  it('writes [ ] and [x], a capital X as x', () => {
    expect(write(read('- [X] a\n-  [ ]  b'))).toBe('- [x] a\n- [ ] b');
    expect(write(read('2) [x] a'))).toBe('2. [x] a');
  });

  it('reads the text after a marker on its own line as the text of the task', () => {
    expect(read('- [ ]\n  text')).toEqual(list(item(false, paragraph('text'))));
    expect(write(read('- [ ]\n  text'))).toBe('- [ ] text');
  });

  it('escapes a marker on its own line in a plain item, where the text goes on', () => {
    const document = list(item(null, { type: 'paragraph', content: [text('[x]'), { type: 'softBreak' }, text('a')] }));
    expect(write(document)).toBe('- \\[x]\n  a');
    expect(read(write(document))).toEqual(document);
    expect(write(list(item(null, paragraph('[x]'))))).toBe('- [x]');
  });

  it('escapes the text of a plain item that would read as a marker', () => {
    for (const value of ['[ ] a', '[x] a', '[X] a']) {
      const document = list(item(null, paragraph(value)));
      expect(write(document)).toBe(`- \\${value}`);
      expect(read(write(document))).toEqual(document);
    }
  });

  it.each<[string, KmNode[], string]>([
    ['an empty item', [paragraph()], '- [ ] '],
    ['an empty paragraph before a list', [paragraph(), { type: 'bulletList', attrs: { tight: true }, content: [item(null, paragraph('b'))] }], '- [ ] \n  - b'],
    ['a text that looks like a block', [paragraph('- b')], '- [ ] \\- b'],
    ['a text that looks like a marker', [paragraph('[x] b')], '- [ ] [x] b'],
  ])('writes a task with %s', (_, content, expected) => {
    const document = list(item(false, ...content));
    expect(write(document)).toBe(expected);
    expect(read(expected)).toEqual(document);
  });

  it('keeps the state of a task that does not start with a paragraph, on a line of its own', () => {
    const written = write(list(item(true, { type: 'heading', attrs: { level: 1 }, content: [text('a')] })));
    expect(written).toBe('- [x] \n  # a');
    expect(states(read(written).content)).toEqual([true]);
    expect(write(read(written))).toBe(written);
  });
});

describe('the definition of task lists', () => {
  const issues = (checkbox: object, extra: object = {}) =>
    textTypeIssues({
      ...markdown,
      syntax: { ...markdown.syntax, blocks: markdown.syntax.blocks.map(rule => (rule.kind === 'prefix' && rule.block === 'listItem' ? { ...rule, checkbox } : rule)) },
      ...extra,
    }).map(issue => issue.message);
  const checkbox = { attr: 'checked', unchecked: '[ ]', checked: '[x]' };

  it('says when a checkbox does not hold', () => {
    expect(issues(checkbox)).toEqual([]);
    expect(issues({ ...checkbox, attr: 'done' }).join()).toContain('"done"');
    expect(issues({ ...checkbox, checked: '[x] ' }).join()).toContain('marker');
    expect(
      issues(checkbox, { commands: [{ id: 'x', run: [{ op: 'toggleAttr', block: 'listItem', attr: 'done', on: true, off: false }] }], keymap: {}, toolbar: [] }).join(),
    ).toContain('"done"');
  });
});

describe('converting task lists', () => {
  it('to a type with lists, drops the checkbox, keeps the list and the text, and says so', () => {
    const { document, losses } = convertDocument(markdown, bbcode, read('- [x] a\n- [ ] b\n- c'));
    expect(losses).toEqual([{ kind: 'attr', name: 'listItem.checked', count: 2 }]);
    expect(states(document.content)).toEqual([null, null, null]);
    expect(writeValue(bbcode, document)).not.toContain('[x]');
    expect(convertDocument(markdown, bbcode, read('- a')).losses).toEqual([]);
  });

  it('to plain text, keeps the text', () => {
    expect(writeValue(plain, convertDocument(markdown, plain, read('- [x] a\n- [ ] b')).document)).toBe('a\nb');
  });
});

describe('editing task lists', () => {
  it('toggle-task checks and unchecks the task at the caret, one undo step each', () => {
    const engine = engineAt('- [ ] a|\n- [ ] b');
    expect(engine.commandStates(['toggle-task'])['toggle-task']).toEqual({ enabled: true, active: false, toggle: true });
    expect(engine.exec('toggle-task')).toBe(true);
    expect(engine.getValue()).toBe('- [x] a\n- [ ] b');
    expect(engine.commandStates(['toggle-task'])['toggle-task'].active).toBe(true);
    expect(engine.exec('toggle-task')).toBe(true);
    expect(engine.getValue()).toBe('- [ ] a\n- [ ] b');
    engine.undo();
    expect(engine.getValue()).toBe('- [x] a\n- [ ] b');
  });

  it('toggle-task checks every task of the selection, unless all are checked; plain items stay', () => {
    const engine = new EditorEngine({ textType: markdown, value: '- [x] a\n- b\n- [ ] c' });
    engine.exec('select-all');
    engine.exec('toggle-task');
    expect(engine.getValue()).toBe('- [x] a\n- b\n- [x] c');
    engine.exec('toggle-task');
    expect(engine.getValue()).toBe('- [ ] a\n- b\n- [ ] c');
  });

  it('toggle-task acts on the innermost item', () => {
    const engine = engineAt('- [ ] a\n  - [ ] b|');
    engine.exec('toggle-task');
    expect(engine.getValue()).toBe('- [ ] a\n  - [x] b');
  });

  it('toggle-task does nothing outside a task', () => {
    for (const marked of ['a|', '- a|', '- [ ] a\n  - b|']) {
      const engine = engineAt(marked);
      expect(engine.canExec('toggle-task'), marked).toBe(false);
      expect(engine.exec('toggle-task'), marked).toBe(false);
    }
  });

  it('task-list-item makes an item a task or a plain item', () => {
    const engine = engineAt('- a|\n- b');
    expect(engine.commandStates(['task-list-item'])['task-list-item']).toEqual({ enabled: true, active: false, toggle: true });
    engine.exec('task-list-item');
    expect(engine.getValue()).toBe('- [ ] a\n- b');
    expect(engine.commandStates(['task-list-item'])['task-list-item'].active).toBe(true);
    engine.exec('task-list-item');
    expect(engine.getValue()).toBe('- a\n- b');
  });

  it('task-list-item keeps the checked tasks of a mixed selection', () => {
    const engine = new EditorEngine({ textType: markdown, value: '- [x] a\n- b' });
    engine.exec('select-all');
    engine.exec('task-list-item');
    expect(engine.getValue()).toBe('- [x] a\n- [ ] b');
    engine.exec('task-list-item');
    expect(engine.getValue()).toBe('- a\n- b');
  });

  it('task-list-item makes the blocks outside a list a bulleted list of tasks', () => {
    for (const [marked, value] of [
      ['a|', '- [ ] a'],
      ['|', '- [ ] '],
      ['> a|', '> - [ ] a'],
    ]) {
      const engine = engineAt(marked);
      expect(engine.commandStates(['task-list-item'])['task-list-item'], marked).toEqual({ enabled: true, active: false, toggle: true });
      expect(engine.exec('task-list-item'), marked).toBe(true);
      expect(engine.getValue(), marked).toBe(value);
    }
    const several = new EditorEngine({ textType: markdown, value: 'a\n\nb' });
    several.exec('select-all');
    several.exec('task-list-item');
    expect(several.getValue()).toBe('- [ ] a\n- [ ] b');
    several.exec('undo');
    expect(several.getValue()).toBe('a\n\nb');
  });

  it('a list that changes kind keeps its tasks; lifted out of a list, an item is plain text', () => {
    const engine = engineAt('- [x] a|');
    engine.exec('ordered-list');
    expect(engine.getValue()).toBe('1. [x] a');
    engine.exec('ordered-list');
    expect(engine.getValue()).toBe('a');
  });
});

describe('typing in a task list', () => {
  const schema = schemaOf(markdown);

  /** A typing session without a view: ProseMirror's own paths (`handleTextInput`, keys) are called with a view that has a state. */
  const session = (source = '') => {
    const items = splitItem(schema.nodes.listItem);
    const plugins: Plugin[] = [history(), ...inputRulesPlugins(schema, inputRulesOf(markdown)), keymap({ Enter: chainCommands(items, baseKeymap.Enter) }), keymap(baseKeymap)];
    let state = EditorState.create({ doc: toEngineDocument(schema, read(source)).node, plugins });
    state = state.apply(state.tr.setSelection(Selection.atEnd(state.doc)));
    const view = {
      get state() {
        return state;
      },
      dispatch: (tr: Parameters<EditorState['apply']>[0]) => {
        state = state.apply(tr);
      },
      composing: false,
      endOfTextblock: () => false,
      someProp: (name: string, run: (value: unknown) => unknown) => {
        for (const plugin of plugins) {
          const value = (plugin.props as Record<string, unknown>)[name];
          const result = value ? run(value) : undefined;
          if (result) return result;
        }
        return undefined;
      },
    } as unknown as EditorView;
    const typeChar = (char: string) => {
      const { from, to } = state.selection;
      if (view.someProp('handleTextInput', (handle: unknown) => (handle as (...args: unknown[]) => boolean)(view, from, to, char))) return;
      state = state.apply(state.tr.insertText(char, from, to));
    };
    const key = (name: string) => {
      const event = { key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined } as unknown as KeyboardEvent;
      return !!view.someProp('handleKeyDown', (handle: unknown) => (handle as (...args: unknown[]) => boolean)(view, event));
    };
    return {
      type: (value: string) => [...value].forEach(typeChar),
      key,
      undo: () => undo(state, tr => (state = state.apply(tr))),
      select: (position: number) => (state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, position)))),
      get value() {
        return write(fromEngineDocument(state.doc));
      },
    };
  };

  it.each([
    ['- [ ] a', '- [ ] a'],
    ['- [x] a', '- [x] a'],
    ['- [X] a', '- [x] a'],
    ['1. [x] a', '1. [x] a'],
    ['* [ ] a', '- [ ] a'],
  ])('%j typed makes a task', (typed, value) => {
    const editor = session();
    editor.type(typed);
    expect(editor.value).toBe(value);
  });

  it('Backspace right after gives the typed text back', () => {
    const editor = session();
    editor.type('- [ ] ');
    editor.key('Backspace');
    editor.type('a');
    expect(editor.value).toBe('- \\[ ] a');
  });

  it.each(['[ ] a', '- a [ ] b', '- [] a', '# [x] a'])('%j typed stays text', typed => {
    const editor = session();
    editor.type(typed);
    expect(states(read(editor.value).content).filter(state => state !== null)).toEqual([]);
  });

  it('a marker typed in a task stays text', () => {
    const editor = session('- [x] ');
    editor.type('[ ] a');
    expect(editor.value).toBe('- [x] [ ] a');
  });

  it('Enter in a task makes a new unchecked task', () => {
    const editor = session('- [x] a');
    editor.key('Enter');
    editor.type('b');
    expect(editor.value).toBe('- [x] a\n- [ ] b');
  });

  it('Enter in the middle of a checked task leaves the first part checked', () => {
    const editor = session('- [x] ab');
    editor.select(4);
    editor.key('Enter');
    expect(editor.value).toBe('- [x] a\n- [ ] b');
  });

  it('Enter at the start of a checked task puts an unchecked one before it', () => {
    const editor = session('- [x] ab');
    editor.select(3);
    editor.key('Enter');
    expect(editor.value).toBe('- [ ] \n- [x] ab');
  });

  it('Enter on an empty task ends the list', () => {
    const editor = session('- [x] a');
    editor.key('Enter');
    editor.key('Enter');
    editor.type('b');
    expect(editor.value).toBe('- [x] a\n\nb');
  });

  it('Enter on an empty nested task makes an unchecked task of the outer list', () => {
    const editor = session('- [x] a\n  - [x] b');
    editor.key('Enter');
    editor.key('Enter');
    editor.type('c');
    expect(editor.value).toBe('- [x] a\n  - [x] b\n- [ ] c');
  });

  it('Enter in a plain item makes a plain item', () => {
    const editor = session('- a');
    editor.key('Enter');
    editor.type('b');
    expect(editor.value).toBe('- a\n- b');
  });
});

it.each([
  ['many tasks', (size: number) => '- [ ] a\n- [x] b\n'.repeat(Math.ceil(size / 16))],
  ['many nested tasks', (size: number) => '- [ ] - [x] \n'.repeat(Math.ceil(size / 13))],
  ['deeply nested tasks', (size: number) => Array.from({ length: Math.ceil(size / 400) }, (_, i) => `${'  '.repeat(i % 20)}- [x] a`).join('\n')],
  ['many markers in one line', (size: number) => `- ${'[ ] '.repeat(size / 4)}`],
  ['a marker and many spaces', (size: number) => `- [ ]${' '.repeat(size)}a`],
  ['many lines of markers', (size: number) => '- [ ]\n'.repeat(size / 6)],
])(
  'reads and writes %s in linear time',
  (label, input) => {
    expectLinearTime(input, read, 40_000, `read ${label}`);
    expectLinearTime((size: number) => read(input(size)), write, 40_000, `write ${label}`);
  },
  60_000,
);

import { describe, expect, it } from 'vitest';
import type { KmDocument, SelectionInfo, TextType } from '../core';
import { NotSupportedError } from '../core/format';
import { markdown } from '../../test/fixtures/text-types';
import { plain } from '../types/plain';
import { EditorEngine } from './editor';
import type { ContentChange } from './editor';

/** The schema and commands of the Markdown fixture, written as lines (its syntax rules are KM-10's). */
const richLines = { ...markdown, name: 'rich-lines', syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' } } satisfies TextType;

/** An engine of plain text, without a view, and the changes it reported. */
const create = (value?: string, textType: TextType = plain) => {
  const changes: { origin: string; emit: boolean; value: string }[] = [];
  const dropped: unknown[] = [];
  const engine = new EditorEngine({
    textType,
    value,
    onChange: (change: ContentChange) => changes.push({ origin: change.origin, emit: change.emit, value: change.value }),
    onContentDropped: losses => dropped.push(losses),
  });
  return { engine, changes, dropped };
};

/** Types text at the end of the document, as the user. */
const typeAtEnd = (engine: EditorEngine, text: string) => {
  const end = engine.getDocument().content.length;
  engine.apply([{ op: 'select', anchor: 0 }]);
  engine.exec('select-all');
  const { head } = engine.selection;
  engine.apply([
    { op: 'select', anchor: head },
    { op: 'insertText', text },
  ]);
  return end;
};

describe('EditorEngine (state, without a view)', () => {
  describe('value', () => {
    it('is the empty string by default, one empty paragraph', () => {
      const { engine } = create();
      expect(engine.getValue()).toBe('');
      expect(engine.getDocument()).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    });

    it.each([
      ['a trailing newline', 'a\n', 2],
      ['\\r\\n line ends', 'a\r\nb', 2],
      ['empty lines', '\n\n', 3],
    ])('gives back the string it was set to until the first edit: %s', (_name, value, paragraphs) => {
      const { engine } = create(value);
      expect(engine.getDocument().content).toHaveLength(paragraphs);
      expect(engine.getValue()).toBe(value);
      engine.setValue(value);
      expect(engine.getValue()).toBe(value);
    });

    it('is written in the canonical form once edited', () => {
      const { engine } = create('a\r\nb');
      typeAtEnd(engine, '!');
      expect(engine.getValue()).toBe('a\nb!');
    });

    it('is the canonical form after setDocument()', () => {
      const { engine } = create('x');
      engine.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph' }] });
      expect(engine.getValue()).toBe('a\n');
    });

    it('is cached per document', () => {
      const { engine } = create('a');
      typeAtEnd(engine, 'b');
      expect(engine.getValue()).toBe(engine.getValue());
      expect(engine.getValue()).toBe('ab');
    });
  });

  describe('setting the content from code', () => {
    it('reports an API change that does not emit, unless asked', () => {
      const { engine, changes } = create('a');
      engine.setValue('b');
      engine.setValue('c', { emit: true });
      engine.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'd' }] }] });
      expect(changes).toEqual([
        { origin: 'api', emit: false, value: 'b' },
        { origin: 'api', emit: true, value: 'c' },
        { origin: 'api', emit: false, value: 'd' },
      ]);
    });

    it('starts the history again by default', () => {
      const { engine } = create('a');
      typeAtEnd(engine, 'b');
      engine.setValue('new');
      expect(engine.canExec('undo')).toBe(false);
      expect(engine.undo()).toBe(false);
      expect(engine.getValue()).toBe('new');
    });

    it('is one undo step with addToHistory', () => {
      const { engine } = create('a');
      engine.setValue('b\nc', { addToHistory: true });
      expect(engine.getValue()).toBe('b\nc');
      expect(engine.undo()).toBe(true);
      expect(engine.getValue()).toBe('a');
      expect(engine.redo()).toBe(true);
      expect(engine.getValue()).toBe('b\nc');
    });

    it('writes a document nested deeper than its syntax reads, after an edit, without throwing', () => {
      let node: KmDocument['content'][number] = { type: 'paragraph', content: [{ type: 'text', text: 'x' }] };
      for (let i = 0; i < 1500; i++) node = { type: 'blockquote', content: [node] };
      const { engine } = create('', markdown);
      engine.setDocument({ type: 'doc', content: [node] });
      engine.apply([
        { op: 'select', anchor: 1 },
        { op: 'insertText', text: 'q' },
      ]);
      expect(engine.getValue()).toMatch(/^> > [^]*x$/);
    });

    it('drops what the type does not allow, and reports it', () => {
      const { engine, dropped } = create();
      const losses = engine.setDocument({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'T', marks: [{ type: 'bold' }] }] }] });
      expect(engine.getValue()).toBe('T');
      expect(losses).toHaveLength(2);
      expect(dropped).toEqual([losses]);
    });
  });

  describe('user changes and history', () => {
    it('reports user changes, which emit, with the value written when read', () => {
      const { engine, changes } = create('a');
      typeAtEnd(engine, 'b');
      expect(changes).toEqual([{ origin: 'user', emit: true, value: 'ab' }]);
    });

    it('does not report a change of the selection only', () => {
      const { engine, changes } = create('abc');
      engine.apply([{ op: 'select', anchor: 1, head: 3 }]);
      expect(engine.selection).toEqual({ anchor: 1, head: 3 });
      expect(changes).toEqual([]);
    });

    it('undoes and redoes', () => {
      const { engine } = create('a');
      expect(engine.canExec('undo')).toBe(false);
      typeAtEnd(engine, 'b');
      expect(engine.canExec('undo')).toBe(true);
      expect(engine.exec('undo')).toBe(true);
      expect(engine.getValue()).toBe('a');
      expect(engine.canExec('redo')).toBe(true);
      expect(engine.exec('redo')).toBe(true);
      expect(engine.getValue()).toBe('ab');
      expect(engine.redo()).toBe(false);
    });
  });

  describe('review fixes: history, value and line ends', () => {
    it('a value set with addToHistory is its own undo step, after a user edit (the history group is closed before it)', () => {
      const { engine } = create('a');
      typeAtEnd(engine, 'b');
      engine.setValue('new', { addToHistory: true });
      expect(engine.undo()).toBe(true);
      expect(engine.getValue()).toBe('ab');
      expect(engine.undo()).toBe(true);
      expect(engine.getValue()).toBe('a');
    });

    it('a value set with addToHistory is its own undo step, before a user edit (the group is closed after it)', () => {
      const { engine } = create('a');
      engine.setValue('new', { addToHistory: true });
      typeAtEnd(engine, '!');
      expect(engine.undo()).toBe(true);
      expect(engine.getValue()).toBe('new');
      expect(engine.undo()).toBe(true);
      expect(engine.getValue()).toBe('a');
    });

    it('a document set with addToHistory is its own undo step too', () => {
      const { engine } = create('a');
      typeAtEnd(engine, 'b');
      engine.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'd' }] }] }, { addToHistory: true });
      typeAtEnd(engine, '!');
      engine.undo();
      expect(engine.getValue()).toBe('d');
      engine.undo();
      expect(engine.getValue()).toBe('ab');
    });

    it('a listener of the change reads the string the value was set to, as getValue() does', () => {
      const { engine, changes } = create('x');
      engine.setValue('a\r\nb', { emit: true });
      engine.setValue('c\r\nd', { emit: true, addToHistory: true });
      expect(changes.map(change => change.value)).toEqual(['a\r\nb', 'c\r\nd']);
      expect(engine.getValue()).toBe('c\r\nd');
    });

    it('takes a block given as the document as the content of one', () => {
      const { engine } = create('x');
      engine.setDocument({ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] } as unknown as KmDocument);
      expect(engine.getValue()).toBe('hello');
      expect(engine.getDocument()).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }] });
      typeAtEnd(engine, '!');
      expect(engine.getValue()).toBe('hello!');
    });

    it('splits text with line ends into paragraphs, so that the value reads back the same', () => {
      const { engine } = create();
      engine.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a\nb\r\nc' }] }] });
      expect(engine.getDocument().content).toHaveLength(3);
      const value = engine.getValue();
      expect(value).toBe('a\nb\nc');
      const before = engine.getDocument();
      engine.setValue(value);
      expect(engine.getDocument()).toEqual(before);
    });

    it('inserts text with line ends as lines: insertText and replace', () => {
      const { engine } = create('ab');
      engine.apply([
        { op: 'select', anchor: 2 },
        { op: 'insertText', text: 'x\ny' },
      ]);
      expect(engine.getValue()).toBe('ax\nyb');
      expect(engine.getDocument().content).toHaveLength(2);
      engine.apply([{ op: 'replace', from: 1, to: 2, content: '1\r\n\n2' }]);
      expect(engine.getValue()).toBe('1\n\n2x\nyb');
      expect(engine.getDocument().content).toHaveLength(4);
    });

    it('inserts nodes whose text has line ends as lines', () => {
      const { engine } = create('ab');
      engine.apply([{ op: 'replace', from: 2, to: 2, content: [{ type: 'text', text: '1\n2' }] }]);
      expect(engine.getValue()).toBe('a1\n2b');
      engine.apply([
        { op: 'select', anchor: 1 },
        { op: 'insertNode', node: { type: 'paragraph', content: [{ type: 'text', text: 'p\nq' }] } },
      ]);
      expect(engine.getDocument().content.every(block => !JSON.stringify(block).includes('\\n'))).toBe(true);
      expect(engine.getValue()).toBe('p\nq\na1\n2b');
    });

    it('keeps line ends in a code block', () => {
      const { engine } = create('', richLines);
      engine.setDocument({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'a\nb' }] }] });
      engine.apply([
        { op: 'select', anchor: 4 },
        { op: 'insertText', text: '\nc' },
      ]);
      expect(engine.getDocument().content).toEqual([{ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'a\nb\nc' }] }]);
    });
  });

  describe('commands', () => {
    it('selects all', () => {
      const { engine } = create('ab\ncd');
      expect(engine.exec('select-all')).toBe(true);
      expect(engine.selection).toEqual({ anchor: 0, head: engine.getDocument().content.length * 2 + 4 });
    });

    it('applies edit operations as one transaction, positions mapped through the ones before', () => {
      const { engine, changes } = create('hello');
      // "hello": the text starts at 1.
      expect(engine.apply([{ op: 'replace', from: 1, to: 6, content: 'bye' }, { op: 'select', anchor: 4 }, { op: 'splitBlock' }, { op: 'insertText', text: 'x' }])).toBe(true);
      expect(engine.getValue()).toBe('bye\nx');
      expect(changes).toHaveLength(1);
      engine.undo();
      expect(engine.getValue()).toBe('hello');
    });

    it('inserts nodes', () => {
      const { engine } = create('a');
      engine.apply([
        { op: 'select', anchor: 2 },
        { op: 'insertNode', node: { type: 'paragraph', content: [{ type: 'text', text: 'b' }] } },
      ]);
      expect(engine.getValue()).toBe('a\nb');
      engine.apply([{ op: 'replace', from: 0, to: 0, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'z' }] }] }]);
      expect(engine.getValue()).toBe('z\na\nb');
    });

    it('changes nothing when an operation does not apply', () => {
      const { engine, changes } = create('a');
      expect(
        engine.apply([
          { op: 'insertText', text: 'x' },
          { op: 'select', anchor: 99 },
        ]),
      ).toBe(false);
      expect(engine.apply([{ op: 'insertNode', node: { type: 'heading' } }])).toBe(false);
      expect(engine.getValue()).toBe('a');
      expect(changes).toEqual([]);
    });

    it('runs the commands of the type, whose operations are supported', () => {
      const { engine } = create('ab', richLines);
      // `hard-break` inserts a hardBreak atom (insertNode).
      engine.apply([{ op: 'select', anchor: 2 }]);
      expect(engine.canExec('hard-break')).toBe(true);
      expect(engine.exec('hard-break')).toBe(true);
      expect(engine.getDocument().content[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] });
      // A syntax without a rule for it writes the atom as its text.
      expect(engine.getValue()).toBe('a\nb');
    });

    it('is false for an unknown command', () => {
      const { engine } = create('a');
      expect(engine.exec('bold')).toBe(false);
      expect(engine.canExec('bold')).toBe(false);
    });

    it('reads and writes the syntax of the type, the value as it was set until the first edit', () => {
      const value = '#  Title\n\n\n__bold__';
      const { engine } = create(value, markdown);
      expect(engine.getDocument().content).toEqual([
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: ' Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'bold', marks: [{ type: 'bold' }] }] },
      ]);
      expect(engine.getValue()).toBe(value);
      engine.apply([
        { op: 'select', anchor: 3 },
        { op: 'insertText', text: '*' },
      ]);
      // Written in the first form of each rule; the star reads as text, it needs no escape.
      expect(engine.getValue()).toBe('#  T*itle\n\n**bold**');
    });

    it('throws NotSupportedError for the source view only (KM-14): it cannot run, the commands of the type can', () => {
      const { engine } = create('a', richLines);
      expect(() => engine.exec('toggle-source')).toThrow(NotSupportedError);
      expect(engine.canExec('toggle-source')).toBe(false);
      expect(engine.canExec('bold')).toBe(true);
      expect(engine.canExec('heading-1')).toBe(true);
      // A state query (`isEnabled: { within: 'listItem' }`) is read: not in a list item, the command cannot run.
      expect(engine.canExec('sink-list-item')).toBe(false);
      expect(engine.exec('sink-list-item')).toBe(false);
    });
  });

  describe('key bindings', () => {
    it('refuses a key binding with an unknown modifier', () => {
      const broken = { ...plain, keymap: { 'Cmd-b': 'select-all' } } satisfies TextType;
      expect(() => create('a', broken)).toThrow(/unknown modifier/);
    });
  });

  describe('emptiness and snapshots', () => {
    it('is empty with one empty default block, and only then', () => {
      const { engine } = create();
      expect(engine.isEmpty).toBe(true);
      typeAtEnd(engine, 'a');
      expect(engine.isEmpty).toBe(false);
      engine.setValue('\n');
      expect(engine.isEmpty).toBe(false);
      engine.setValue('');
      expect(engine.isEmpty).toBe(true);
      expect(create('x').engine.isEmpty).toBe(false);
    });

    it('tells whether the content differs from a snapshot, by what it holds, not by its history', () => {
      const { engine } = create('a');
      const snapshot = engine.snapshot();
      expect(engine.differsFrom(snapshot)).toBe(false);
      typeAtEnd(engine, 'b');
      expect(engine.differsFrom(snapshot)).toBe(true);
      engine.undo();
      expect(engine.differsFrom(snapshot)).toBe(false);
      engine.setValue('a');
      expect(engine.differsFrom(snapshot)).toBe(false);
      engine.setValue('c');
      expect(engine.differsFrom(snapshot)).toBe(true);
    });
  });

  describe('selection', () => {
    const create2 = (value: string) => {
      const selections: SelectionInfo[] = [];
      const engine = new EditorEngine({ textType: plain, value, onSelectionChange: selection => selections.push(selection) });
      return { engine, selections };
    };

    it('describes the selection, its marks and its block', () => {
      const { engine } = create2('abc');
      engine.apply([{ op: 'select', anchor: 3, head: 1 }]);
      expect(engine.selectionInfo).toEqual({ anchor: 3, head: 1, from: 1, to: 3, empty: false, marks: [], block: { type: 'paragraph', attrs: {} } });
    });

    it('reports a move of the selection, once, not a change that leaves it where it is', () => {
      const { engine, selections } = create2('abc');
      engine.apply([{ op: 'select', anchor: 2 }]);
      expect(selections).toHaveLength(1);
      expect(selections[0]).toMatchObject({ anchor: 2, head: 2, empty: true });
      engine.apply([{ op: 'select', anchor: 2 }]);
      expect(selections).toHaveLength(1);
      engine.apply([{ op: 'select', anchor: 2, head: 3 }]);
      expect(selections).toHaveLength(2);
    });

    it('reports the caret that moves with typing', () => {
      const { engine, selections } = create2('a');
      engine.apply([{ op: 'select', anchor: 2 }]);
      selections.length = 0;
      engine.apply([{ op: 'insertText', text: 'b' }]);
      expect(selections).toHaveLength(1);
      expect(selections[0]).toMatchObject({ anchor: 3, head: 3 });
    });

    it('does not report a change from code, emitting or not', () => {
      const { engine, selections } = create2('abc');
      engine.setValue('def');
      engine.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'g' }] }] });
      engine.setValue('hij', { addToHistory: true });
      engine.setValue('klm', { addToHistory: true, emit: true });
      expect(selections).toEqual([]);
    });
  });

  describe('view', () => {
    it('is not mounted until mount(); focus does nothing without a view', () => {
      const { engine } = create('a');
      expect(engine.mounted).toBe(false);
      expect(() => engine.focus('end')).not.toThrow();
      // The state of the editable element and the placeholder are kept for the view, and change nothing without one.
      expect(() => {
        engine.setEditable(false);
        engine.setAttributes({ role: 'textbox' });
        engine.setPlaceholder('Write');
      }).not.toThrow();
      engine.unmount();
      expect(engine.getValue()).toBe('a');
    });
  });
});

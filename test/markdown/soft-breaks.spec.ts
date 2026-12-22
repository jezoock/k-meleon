import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { prepareConversion } from '../../src/core/conversion';
import { readValue, writeValue } from '../../src/core/format';
import type { KmDocument, KmNode, TextType } from '../../src/core';
import { convertDocument } from '../../src/engine/conversion';
import { EditorEngine } from '../../src/engine/editor';
import { markdown } from '../../src/types/markdown';
import { plain } from '../../src/types/plain';
import { screenplay } from '../../src/types/screenplay';
import { expectLinearTime } from '../helpers/timing';

// Soft line breaks of the Markdown type (KM-26): a line end inside a paragraph is kept where it is, as the `softBreak` atom,
// while it renders (conversions, other types) as the space of CommonMark.

const read = (source: string) => readValue(markdown, source);
const write = (document: KmDocument) => writeValue(markdown, document);
const text = (value: string, ...marks: string[]): KmNode => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) });
const soft: KmNode = { type: 'softBreak' };
const hard: KmNode = { type: 'hardBreak' };
const paragraph = (...content: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'paragraph', content }] });

/** A Markdown engine on a value, with the caret written `|` in it. */
const engineAt = (marked: string) => {
  const source = marked.replace('|', '');
  const engine = new EditorEngine({ textType: markdown, value: source });
  const offset = marked.indexOf('|');
  engine.selectBySource(source, { anchor: offset, head: offset });
  return engine;
};

describe('reading and writing a soft line break', () => {
  it('reads a line end inside a paragraph as a soft break, apart from a hard break', () => {
    expect(read('a\nb\\\nc  \nd')).toEqual(paragraph(text('a'), soft, text('b'), hard, text('c'), hard, text('d')));
  });

  it.each([
    'one\ntwo\nthree',
    '**bold\nacross** and *more\nlines*',
    '[a link\nover two lines](https://example.com)',
    '- an item\n  on two lines\n- another',
    '> a quote\n> on two lines',
    '1. one\n   two',
    'a\\\\\nb',
    'a\n\\\nb',
  ])('writes %j as it was', source => {
    expect(write(read(source))).toBe(source);
  });

  it('drops the spaces around the line end, which are not content', () => {
    expect(write(read('a  \n   b \n c'))).toBe('a\\\nb\nc');
    expect(write(read('a \nb'))).toBe('a\nb');
  });

  // What would start a block is escaped, so that the line stays in the paragraph.
  it.each(['# b', '- b', '+ b', '* b', '> b', '1. b', '1) b', '```', '~~~', '---', '***', '___', '===', '-', '='])('keeps a line that starts with %j in its paragraph', line => {
    const document = paragraph(text('a'), soft, text(line));
    const written = write(document);
    expect(written.split('\n')).toHaveLength(2);
    expect(read(written), JSON.stringify(written)).toEqual(document);
  });

  it('writes no empty line: at an end, after another break, or before one', () => {
    expect(write(paragraph(soft, text('a'), soft, soft, text('b'), soft))).toBe('a\nb');
    expect(write(paragraph(text('a'), hard, soft, text('b')))).toBe('a\\\nb');
    expect(write(paragraph(text('a'), soft, hard))).toBe('a');
    expect(write(paragraph(text('a'), soft, text('   '), soft, text('b')))).toBe('a\nb');
  });

  it('writes a space where the content is one line (a heading), and nothing inside inline code', () => {
    expect(write({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [text('a'), soft, text('b')] }] })).toBe('# a b');
    const marked = paragraph(text('a', 'code'), { type: 'softBreak', marks: [{ type: 'code' }] }, text('b', 'code'));
    expect(write(marked)).toBe('`a`\n`b`');
  });

  it('moves a soft break at the edge of emphasis outside it', () => {
    const document = paragraph(text('a', 'bold'), { type: 'softBreak', marks: [{ type: 'bold' }] }, text('b'));
    expect(write(document)).toBe('**a**\nb');
  });
});

describe('editing a paragraph with soft line breaks', () => {
  it('keeps the lines when typing elsewhere, and through undo and redo', () => {
    const engine = engineAt('one|\ntwo\nthree');
    engine.apply([{ op: 'insertText', text: ' more' }]);
    expect(engine.getValue()).toBe('one more\ntwo\nthree');
    engine.undo();
    expect(engine.getValue()).toBe('one\ntwo\nthree');
    engine.redo();
    expect(engine.getValue()).toBe('one more\ntwo\nthree');
  });

  it('Enter next to a soft break splits the paragraph there, in one undo step', () => {
    for (const marked of ['one|\ntwo\nthree', 'one\n|two\nthree']) {
      const engine = engineAt(marked);
      expect(pressEnter(engine)).toBe(true);
      expect(engine.getValue(), marked).toBe('one\n\ntwo\nthree');
      engine.undo();
      expect(engine.getValue()).toBe('one\ntwo\nthree');
    }
  });

  it('Enter next to a soft break in a list item makes a new item', () => {
    const engine = engineAt('- one|\n  two');
    pressEnter(engine);
    expect(engine.getValue()).toBe('- one\n- two');
  });

  it('a hard break before a soft break takes its place', () => {
    const engine = engineAt('one|\ntwo');
    expect(engine.exec('hard-break')).toBe(true);
    expect(engine.getValue()).toBe('one\\\ntwo');
  });

  it('a paragraph that becomes a code block keeps its lines', () => {
    const engine = engineAt('o|ne\ntwo');
    expect(engine.exec('code-block')).toBe(true);
    expect(engine.getValue()).toBe('```\none\ntwo\n```');
  });
});

describe('a soft line break outside Markdown', () => {
  const document = read('one\ntwo');

  it.each([
    ['plain', plain, 'one\ntwo'],
    ['screenplay', screenplay, 'one two'],
  ] as const)('converts to %s as CommonMark reads it, a line end in plain text, with no loss of its own', (_name, target: TextType, expected) => {
    const converted = convertDocument(markdown, target, document);
    expect(writeValue(target, converted.document)).toBe(expected);
    expect(converted.losses.filter(loss => loss.kind === 'atom')).toEqual([]);
    expect(prepareConversion(markdown, target, document).losses).toEqual([]);
  });
});

it.each([
  ['many soft breaks', (n: number) => 'a\n'.repeat(n / 2)],
  ['soft breaks and emphasis', (n: number) => '*a\nb* '.repeat(n / 6)],
  ['soft breaks and lines to escape', (n: number) => 'a\n\\- b\n'.repeat(n / 7)],
  ['soft breaks in a quote', (n: number) => '> a  \n'.repeat(n / 6)],
])(
  'reads and writes %s in linear time',
  (label, input) => {
    expectLinearTime(input, read, 40_000, `read ${label}`);
    expectLinearTime((size: number) => read(input(size)), write, 40_000, `write ${label}`);
  },
  60_000,
);

/** Presses Enter through the plugins of the engine, as the view does. */
const pressEnter = (engine: EditorEngine): boolean => {
  const state = () => (engine as unknown as { state: import('prosemirror-state').EditorState }).state;
  const event = { key: 'Enter', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined } as unknown as KeyboardEvent;
  const view = {
    get state() {
      return state();
    },
    endOfTextblock: () => false,
    composing: false,
    dispatch: (transaction: import('prosemirror-state').Transaction) => (engine as unknown as { dispatch: (tr: unknown) => void }).dispatch(transaction),
  };
  expect(state().selection).toBeInstanceOf(TextSelection);
  return state().plugins.some(plugin => !!(plugin.props.handleKeyDown as ((v: unknown, e: KeyboardEvent) => boolean) | undefined)?.call(plugin, view, event));
};

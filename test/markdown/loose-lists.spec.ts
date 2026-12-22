import { describe, expect, it } from 'vitest';
import { bbcode } from '../../examples/text-types/bbcode';
import { readValue, writeValue } from '../../src/core/format';
import type { KmDocument, KmElementNode, KmNode } from '../../src/core';
import { convertDocument } from '../../src/engine/conversion';
import { EditorEngine } from '../../src/engine/editor';
import { markdown } from '../../src/types/markdown';
import { expectLinearTime } from '../helpers/timing';

// Loose lists of the Markdown type (KM-26): a list with blank lines between its items, or between two blocks of one, has
// `tight: false` and is written with blank lines between its items.

const read = (source: string) => readValue(markdown, source);
const write = (document: KmDocument) => writeValue(markdown, document);

/** The `tight` of each list of a document, outer lists first. */
const tightness = (nodes: readonly KmNode[] = []): boolean[] =>
  (nodes as KmElementNode[]).flatMap(node => [...(node.type === 'bulletList' || node.type === 'orderedList' ? [node.attrs?.tight as boolean] : []), ...tightness(node.content)]);

const paragraph = (text: string): KmNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const item = (...content: KmNode[]): KmNode => ({ type: 'listItem', content });
const list = (tight: boolean, ...items: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'bulletList', attrs: { tight }, content: items }] });

describe('reading and writing loose lists', () => {
  it.each([
    ['- a\n- b', [true]],
    ['- a\n\n- b', [false]],
    ['1. a\n\n2. b\n\n3. c', [false]],
    ['- a\n\n  b\n\n- c', [false]],
    ['- a\n\n  b', [false]],
    ['- a\n\n  - b', [false, true]],
    ['- a\n  - b\n\n  - c\n- d', [true, false]],
    ['- a\n  - b\n\n- c', [false, true]],
    ['- a\n  ```\n  x\n\n\n  ```\n- b', [true]],
    ['- ## a\n  b\n- c', [true]],
    ['- a\n  > b\n  ```\n  c\n  ```\n- d', [true]],
    ['> - a\n>\n> - b', [false]],
    // No line continues a list that ends in a closed block: no blank line is written after it.
    ['- - ~~~~\n  *=\n<#\n', [true, true]],
    ['- - ## a\n  b\n- c', [true, true]],
    ['- > ```\n  > ```\n  b', [true]],
  ])('reads %j with its looseness, and writes it stably', (source, expected) => {
    const document = read(source);
    expect(tightness(document.content)).toEqual(expected);
    const written = write(document);
    expect(read(written), JSON.stringify(written)).toEqual(document);
    expect(write(read(written))).toBe(written);
  });

  it('writes a loose list with a blank line between its items', () => {
    expect(write(read('- a\n\n\n\n- b\n- c'))).toBe('- a\n\n- b\n\n- c');
    expect(write(read('1) a\n\n2) b'))).toBe('1. a\n\n2. b');
  });

  it('a list of one item with one block cannot say it is loose: it is written tight', () => {
    expect(write(list(false, item(paragraph('a'))))).toBe('- a');
  });

  it('writes a list whose item has two paragraphs as loose, as CommonMark reads them', () => {
    const written = write(list(true, item(paragraph('a'), paragraph('b')), item(paragraph('c'))));
    expect(written).toBe('- a\n\n  b\n\n- c');
    expect(write(read(written))).toBe(written);
  });
});

describe('editing loose lists', () => {
  it('a new item of a loose list keeps it loose', () => {
    const engine = new EditorEngine({ textType: markdown, value: '- a\n\n- b' });
    expect(engine.exec('select-all')).toBe(true);
    engine.selectBySource('- a\n\n- b', { anchor: 8, head: 8 });
    engine.apply([{ op: 'splitBlock', block: 'listItem' }]);
    engine.apply([{ op: 'insertText', text: 'c' }]);
    expect(tightness(engine.getDocument().content)).toEqual([false]);
  });

  it('the list commands make tight lists, and keep the looseness of a list that changes kind', () => {
    const engine = new EditorEngine({ textType: markdown, value: 'a' });
    engine.exec('bullet-list');
    expect(tightness(engine.getDocument().content)).toEqual([true]);
    const loose = new EditorEngine({ textType: markdown, value: '- a\n\n- b' });
    loose.exec('ordered-list');
    expect(loose.getValue()).toBe('1. a\n\n2. b');
  });

  it('converts to a type without looseness without reporting a loss', () => {
    const converted = convertDocument(markdown, bbcode, read('- a\n\n- b'));
    expect(converted.losses).toEqual([]);
    expect(writeValue(bbcode, converted.document)).toContain('[*]');
  });
});

it.each([
  ['many loose items', (n: number) => '- a\n\n'.repeat(n / 5)],
  ['loose items of two paragraphs', (n: number) => '- a\n\n  b\n'.repeat(n / 9)],
  // Lists nested to the depth the syntax reads, again and again.
  [
    'deeply nested loose lists',
    (n: number) =>
      Array.from({ length: 24 }, (_, depth) => `${'  '.repeat(depth)}- a\n\n`)
        .join('')
        .repeat(n / 700),
  ],
  // Each level has one item of two blocks: the writer must not write an item twice at each level.
  ['nested loose lists of one item', (n: number) => `${Array.from({ length: 24 }, (_, depth) => `${'  '.repeat(depth)}- a\n\n`).join('')}x\n\n`.repeat(n / 700)],
])(
  'reads and writes %s in linear time',
  (label, input) => {
    expectLinearTime(input, read, 40_000, `read ${label}`);
    expectLinearTime((size: number) => read(input(size)), write, 40_000, `write ${label}`);
  },
  60_000,
);

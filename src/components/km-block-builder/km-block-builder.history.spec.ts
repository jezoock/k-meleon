// The history of the builder, without the DOM: typing runs, the order of changes, what undo and redo give back, and its bounds.

import { describe, expect, it } from 'vitest';
import type { Block, BlockOperation } from '../../core/blocks';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { BlockDocument, MAX_HISTORY, MAX_HISTORY_SIZE, TYPING_PAUSE } from './document';

const p = (text: string) => `<!-- km:paragraph -->\n${text}\n<!-- /km:paragraph -->`;
const THREE = [p('One'), p('Two'), p('Three')].join('\n');

const open = (value = THREE) => {
  const doc = new BlockDocument(fixtureModel());
  doc.load(value);
  return doc;
};
const id = (doc: BlockDocument, index: number) => doc.tree.blocks[index].id;
const texts = (doc: BlockDocument) => doc.tree.blocks.map(block => (block.kind === 'text' ? block.value : block.type));
/** Typing in a block, as the component records it. */
const type = (doc: BlockDocument, block: string, value: string, now: number) => doc.apply({ op: 'setText', id: block, value }, `text:${block}`, { now });

describe('what the history counts', () => {
  it('the values of the attributes it keeps: set, replaced, and those of the blocks put in or taken out', () => {
    const long = 'a'.repeat(500);
    const doc = open('<!-- km:image /-->');
    const image = id(doc, 0);
    doc.apply({ op: 'setAttrs', id: image, attrs: { alt: long } });
    expect(doc.history.at(-1)!.size).toBeGreaterThan(long.length);
    doc.apply({ op: 'setAttrs', id: image, attrs: { alt: '' } });
    expect(doc.history.at(-1)!.size).toBeGreaterThan(long.length);
    doc.apply({ op: 'setAttrs', id: image, attrs: { alt: long } });
    doc.apply({ op: 'remove', id: image });
    expect(doc.history.at(-1)!.size).toBeGreaterThan(long.length);
  });
});

describe('the history of the blocks', () => {
  it('is empty after a load, and again after another one', () => {
    const doc = open();
    expect([doc.canUndo, doc.canRedo]).toEqual([false, false]);
    expect([doc.undo(), doc.redo()]).toEqual([undefined, undefined]);
    doc.apply({ op: 'remove', id: id(doc, 0) });
    doc.undo();
    doc.load(THREE);
    expect([doc.canUndo, doc.canRedo]).toEqual([false, false]);
    doc.apply({ op: 'remove', id: id(doc, 0) });
    doc.loadJSON(doc.toJSON());
    expect([doc.canUndo, doc.canRedo]).toEqual([false, false]);
  });

  it('takes changes back in the order they were made, and makes them again', () => {
    const doc = open();
    const [one, two] = [id(doc, 0), id(doc, 1)];
    type(doc, one, 'One!', 0);
    doc.apply({ op: 'move', id: one, parent: null, index: 2 });
    type(doc, two, 'Two?', 10);
    expect(texts(doc)).toEqual(['Two?', 'Three', 'One!']);
    doc.undo();
    expect(texts(doc)).toEqual(['Two', 'Three', 'One!']);
    doc.undo();
    expect(texts(doc)).toEqual(['One!', 'Two', 'Three']);
    doc.redo();
    expect(texts(doc)).toEqual(['Two', 'Three', 'One!']);
    doc.undo();
    doc.undo();
    expect(texts(doc)).toEqual(['One', 'Two', 'Three']);
    expect([doc.canUndo, doc.canRedo]).toEqual([false, true]);
    doc.redo();
    doc.redo();
    doc.redo();
    expect(texts(doc)).toEqual(['Two?', 'Three', 'One!']);
    expect([doc.canUndo, doc.canRedo]).toEqual([true, false]);
  });

  it('keeps the ids of the blocks, so that each step finds the block of the one before', () => {
    const doc = open();
    const one = id(doc, 0);
    doc.apply({ op: 'remove', id: one });
    doc.undo();
    expect(id(doc, 0)).toBe(one);
    doc.redo();
    doc.undo();
    expect(id(doc, 0)).toBe(one);
    doc.apply({ op: 'duplicate', id: one });
    const copy = id(doc, 1);
    doc.undo();
    doc.redo();
    expect(id(doc, 1)).toBe(copy);
  });

  it('gives back a block removed or replaced with its text and its attributes', () => {
    const doc = open(`<!-- km:columns -->\n<!-- km:column -->\n${p('In')}\n<!-- /km:column -->\n<!-- /km:columns -->\n${p('Out')}`);
    const before = doc.value;
    doc.apply({ op: 'remove', id: id(doc, 0) });
    doc.undo();
    expect(doc.value).toBe(before);
    const created = doc.model.createBlock('heading');
    doc.apply({ op: 'replace', id: id(doc, 1), block: (created as { ok: true; block: Block }).block });
    doc.undo();
    expect(doc.value).toBe(before);
  });

  it('a list of operations is one change', () => {
    const doc = open();
    const operations: BlockOperation[] = [
      { op: 'setText', id: id(doc, 0), value: 'OneTwo' },
      { op: 'remove', id: id(doc, 1) },
    ];
    doc.apply(operations);
    expect(texts(doc)).toEqual(['OneTwo', 'Three']);
    doc.undo();
    expect(texts(doc)).toEqual(['One', 'Two', 'Three']);
    expect(doc.canUndo).toBe(false);
  });

  it('a run of typing in a block is one change; a pause, another block or another change end it', () => {
    const doc = open();
    const [one, two] = [id(doc, 0), id(doc, 1)];
    type(doc, one, 'One1', 0);
    type(doc, one, 'One12', TYPING_PAUSE);
    type(doc, one, 'One123', 2 * TYPING_PAUSE);
    expect(doc.history.length).toBe(1);
    type(doc, one, 'One1234', 3 * TYPING_PAUSE + 1);
    expect(doc.history.length).toBe(2);
    type(doc, two, 'Two1', 3 * TYPING_PAUSE + 2);
    type(doc, one, 'One12345', 3 * TYPING_PAUSE + 3);
    expect(doc.history.length).toBe(4);
    doc.undo();
    doc.undo();
    doc.undo();
    expect(texts(doc)).toEqual(['One123', 'Two', 'Three']);
    doc.undo();
    expect(texts(doc)).toEqual(['One', 'Two', 'Three']);
  });

  it('typing after an undo, or after seal(), is a change of its own, and drops what could be redone', () => {
    const doc = open();
    const one = id(doc, 0);
    type(doc, one, 'One1', 0);
    doc.seal();
    type(doc, one, 'One12', 1);
    expect(doc.history.length).toBe(2);
    doc.undo();
    expect(doc.canRedo).toBe(true);
    type(doc, one, 'One1x', 2);
    expect(doc.canRedo).toBe(false);
    expect(doc.history.length).toBe(2);
    doc.undo();
    expect(texts(doc)[0]).toBe('One1');
  });

  it('keeps what an operation refused or without effect does not add', () => {
    const doc = open();
    type(doc, id(doc, 0), 'One', 0);
    expect(doc.apply({ op: 'remove', id: 'none' }).ok).toBe(false);
    expect(doc.canUndo).toBe(false);
    doc.apply({ op: 'remove', id: id(doc, 0) });
    doc.undo();
    doc.apply({ op: 'move', id: id(doc, 0), parent: null, index: 0 });
    expect(doc.canRedo).toBe(true);
  });

  it('gives the value back exactly as it was written, once every change is taken back', () => {
    const value = '<!-- km:paragraph {} -->\nLoose\n<!-- /km:paragraph -->\n\n\n<!-- km:separator /-->';
    const doc = open(value);
    expect(doc.value).toBe(value);
    type(doc, id(doc, 0), 'Loose!', 0);
    expect(doc.value).not.toBe(value);
    doc.undo();
    expect(doc.value).toBe(value);
    doc.redo();
    doc.undo();
    expect(doc.value).toBe(value);
  });

  it('keeps the newest changes: a bounded number of them, of a bounded size', () => {
    const doc = open();
    const one = id(doc, 0);
    for (let index = 0; index < MAX_HISTORY + 20; index++) doc.apply({ op: 'setText', id: one, value: String(index) });
    expect(doc.history.length).toBe(MAX_HISTORY);
    const big = 'x'.repeat(MAX_HISTORY_SIZE / 5);
    for (let index = 0; index < 8; index++) doc.apply({ op: 'setText', id: one, value: `${index}${big}` });
    expect(doc.history.reduce((size, entry) => size + entry.size, 0)).toBeLessThanOrEqual(MAX_HISTORY_SIZE);
    // The last change can always be taken back, whatever its size.
    doc.apply({ op: 'setText', id: one, value: 'y'.repeat(MAX_HISTORY_SIZE + 1) });
    expect(doc.canUndo).toBe(true);
  });
});

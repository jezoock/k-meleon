import { describe, expect, it } from 'vitest';
import { BASE_BLOCK_TYPES, createBlockModel, createBlockTypeRegistry, defineBlockType, paragraph, registerBaseBlockTypes } from '../../core/blocks';
import type { Block, BlockTree, ContainerBlock } from '../../core/blocks';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { BlockDocument, MAX_HISTORY } from './document';
import { restoreOrder } from './dom';
import { blockKeyStep, editorKeyAction, isToolbarShortcut, rovingIndex } from './keys';
import { BLOCK_BUILDER_LABELS, builderText, excerpt, formatText, sortableLabels, typeLabel } from './labels';
import { blockRenderer, setBlockRenderer } from './renderers';
import { blockInOrder, indexTree, insertableTypes, isFull, moveTargetsOf, neighbourOf, placeName, transformOptions } from './structure';
import type { Naming } from './structure';

const p = (text: string, type = 'paragraph') => `<!-- km:${type} -->\n${text}\n<!-- /km:${type} -->`;
const column = (...content: string[]) => `<!-- km:column -->\n${content.map(item => `${item}\n`).join('')}<!-- /km:column -->`;
const columns = (...items: string[]) => `<!-- km:columns -->\n${items.join('\n')}\n<!-- /km:columns -->`;

const naming: Naming = {
  typeLabel: name => ({ paragraph: 'Paragraph', heading: 'Heading', columns: 'Columns', column: 'Column', separator: 'Separator', image: 'Image' })[name] ?? name,
  numbered: (type, index) => `${type} ${index}`,
  inside: (block, parent) => `${block} of ${parent}`,
  topLevel: 'Top level',
};

const read = (value: string) => {
  const model = fixtureModel();
  return { model, tree: model.parse(value).tree };
};
const idOf = (tree: BlockTree, path: number[]): string => {
  let blocks: readonly Block[] = tree.blocks;
  let block: Block | undefined;
  for (const index of path) {
    block = blocks[index];
    blocks = block.kind === 'container' ? block.children : [];
  }
  return (block as Block).id;
};

describe('the texts of the builder', () => {
  it('fills templates; a name without a value stays', () => {
    expect(formatText('{label} moved to {target}.', { label: 'A', target: 'B' })).toBe('A moved to B.');
    expect(formatText('{a} {b}', { a: 1 })).toBe('1 {b}');
    expect(formatText('{constructor}', {})).toBe('{constructor}');
  });

  it('takes the host’s text first, then the English one', () => {
    expect(builderText({}, 'blockDeleted', { label: 'X' })).toBe('X deleted.');
    expect(builderText({ blockDeleted: '{label} supprimé.' }, 'blockDeleted', { label: 'X' })).toBe('X supprimé.');
  });

  it('names a type by the host’s text for its name, else its label, else its name', () => {
    expect(typeLabel({}, 'paragraph', paragraph)).toBe('Paragraph');
    expect(typeLabel({ paragraph: 'Paragraphe' }, 'paragraph', paragraph)).toBe('Paragraphe');
    expect(typeLabel({}, 'acme/x', undefined)).toBe('acme/x');
  });

  it('an excerpt is one line, at most so long', () => {
    expect(excerpt('  Hello\n\nworld  ')).toBe('Hello world');
    expect(excerpt('a'.repeat(50), 10)).toBe(`${'a'.repeat(9)}…`);
    expect(excerpt('')).toBe('');
  });

  it('gives ds-sortable its texts', () => {
    expect(sortableLabels({})).toEqual({
      instructions: BLOCK_BUILDER_LABELS.blockInstructions,
      grabbed: BLOCK_BUILDER_LABELS.blockGrabbed,
      moved: BLOCK_BUILDER_LABELS.blockMovedTo,
      dropped: BLOCK_BUILDER_LABELS.blockDropped,
      cancelled: BLOCK_BUILDER_LABELS.blockCancelled,
    });
  });

  it('every key starts with "block" (one table translates the builder and the editors)', () => {
    expect(Object.keys(BLOCK_BUILDER_LABELS).filter(key => !key.startsWith('block'))).toEqual([]);
  });
});

describe('the base block types in the builder', () => {
  it('a paragraph of any text type, plain by default', () => {
    expect(paragraph.text).toEqual({ defaultType: 'plain' });
    const model = createBlockModel({ registry: createBlockTypeRegistry([paragraph]) });
    expect(model.parse('Just text').tree.blocks).toMatchObject([{ type: 'paragraph', kind: 'text', textType: 'plain', value: 'Just text' }]);
  });

  it('are registered only where the registry has none of their names', () => {
    const registry = createBlockTypeRegistry();
    registerBaseBlockTypes(registry);
    registerBaseBlockTypes(registry);
    expect(registry.names()).toEqual(BASE_BLOCK_TYPES.map(type => type.name));
    const own = defineBlockType({ name: 'paragraph', label: 'Mine', text: { defaultType: 'markdown' } });
    const other = createBlockTypeRegistry([own]);
    registerBaseBlockTypes(other);
    expect(other.get('paragraph')).toBe(own);
  });
});

describe('BlockDocument: the value contract', () => {
  it('gives back the value it was given until the first change, then the tree written', () => {
    const doc = new BlockDocument(fixtureModel());
    const given = `\n${p('One')}\r\n\r\n${p('Two')}  `;
    expect(doc.load(given)).toEqual([]);
    expect([doc.value, doc.isPristine]).toEqual([given, true]);
    // A change that changes nothing keeps it.
    const id = doc.tree.blocks[0].id;
    expect(doc.apply({ op: 'setText', id, value: 'One' }).ok).toBe(true);
    expect([doc.value, doc.isPristine, doc.history.length]).toEqual([given, true, 0]);
    // A refused change too.
    expect(doc.apply({ op: 'remove', id: 'nope' }).ok).toBe(false);
    expect(doc.value).toBe(given);
    doc.apply({ op: 'setText', id, value: 'Un' });
    expect([doc.value, doc.isPristine]).toEqual([`${p('Un')}\n${p('Two')}`, false]);
    // Written once for a tree.
    expect(doc.value).toBe(doc.value);
  });

  it('reports what it could not keep; the JSON form gives the tree’s value', () => {
    const doc = new BlockDocument(fixtureModel());
    expect(doc.load('<!-- km:heading {"level":9} -->\nT\n<!-- /km:heading -->')).toEqual([{ kind: 'attr', name: 'heading.level', count: 1, fallback: '2' }]);
    expect(doc.loadJSON({ format: 'other' })).toMatchObject({ ok: false });
    expect(doc.value).toBe('<!-- km:heading {"level":9} -->\nT\n<!-- /km:heading -->');
    expect(doc.loadJSON({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'separator' }] })).toEqual({ ok: true, losses: [] });
    expect([doc.value, doc.isPristine]).toEqual(['<!-- km:separator /-->', false]);
    expect(doc.toJSON()).toEqual({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'separator' }] });
  });

  it('is empty with no block, or only blank text blocks', () => {
    const doc = new BlockDocument(fixtureModel());
    expect(doc.isEmpty).toBe(true);
    doc.load(`${p(' ')}\n${p('')}`);
    expect(doc.isEmpty).toBe(true);
    doc.load('<!-- km:separator /-->');
    expect(doc.isEmpty).toBe(false);
    doc.load('<!-- km:acme/x /-->');
    expect(doc.isEmpty).toBe(false);
  });
});

describe('BlockDocument: the history of inverses', () => {
  it('keeps each inverse list as apply() returned it; applied whole to the tree of its step, it gives back the tree before', () => {
    const model = fixtureModel();
    const doc = new BlockDocument(model);
    doc.load(`${p('One')}\n${p('Two')}`);
    const trees = [doc.tree];
    const [one, two] = doc.tree.blocks;
    const moved = doc.apply({ op: 'move', id: one.id, parent: null, index: 1 });
    trees.push(doc.tree);
    doc.apply({ op: 'duplicate', id: two.id });
    trees.push(doc.tree);
    expect(doc.history.map(entry => entry.inverse)).toEqual([moved.ok && moved.inverse, expect.any(Array)]);
    expect(Object.isFrozen(doc.history[0].inverse)).toBe(moved.ok && Object.isFrozen(moved.inverse));
    // Undo, newest first, with the same model.
    expect(doc.history.at(-1)?.tree).toBe(doc.tree);
    let tree = doc.tree;
    for (const entry of [...doc.history].reverse()) {
      // The tree of its step, or one an undo gave back for it.
      expect(model.serialize(entry.tree)).toBe(model.serialize(tree));
      const undone = model.apply(tree, entry.inverse);
      if (!undone.ok) throw new Error(undone.error.message);
      tree = undone.tree;
    }
    expect(model.serialize(tree)).toBe(model.serialize(trees[0]));
  });

  it('typing in one block is one step: the tree before it, the inverse of its first step, the operations of its last one', () => {
    const model = fixtureModel();
    const doc = new BlockDocument(model);
    doc.load(`${p('a')}\n${p('b')}`);
    const before = doc.tree;
    const [a, b] = doc.tree.blocks;
    const first = doc.apply({ op: 'setText', id: a.id, value: 'ab' }, `text:${a.id}`);
    for (const value of ['abc', 'abcd']) doc.apply({ op: 'setText', id: a.id, value }, `text:${a.id}`);
    expect(doc.history.length).toBe(1);
    const [entry] = doc.history;
    expect(entry.before).toBe(before);
    expect(entry.tree).toBe(doc.tree);
    expect(entry.inverse).toBe(first.ok && first.inverse);
    expect(entry.operations).toEqual([{ op: 'setText', id: a.id, value: 'abcd' }]);
    // Undo by snapshot is the tree before; the inverse, applied after the run, is checked and gives the same text.
    const undone = model.apply(doc.tree, entry.inverse);
    expect(undone.ok && model.serialize(undone.tree)).toBe(model.serialize(before));
    // Redo from the tree before.
    const redone = model.apply(entry.before, entry.operations);
    expect(redone.ok && model.serialize(redone.tree)).toBe(model.serialize(doc.tree));

    doc.apply({ op: 'setText', id: b.id, value: 'bc' }, `text:${b.id}`);
    doc.apply({ op: 'setText', id: a.id, value: 'abcde' }, `text:${a.id}`);
    expect(doc.history.length).toBe(3);
    // Undo of the whole history, by snapshots or by inverses, gives back the first tree.
    expect(doc.history[0].before).toBe(before);
    let tree = doc.tree;
    for (const step of [...doc.history].reverse()) {
      const back = model.apply(tree, step.inverse);
      if (!back.ok) throw new Error(back.error.message);
      tree = back.tree;
    }
    expect(model.serialize(tree)).toBe(model.serialize(before));
  });

  it('a long run of typing keeps two texts of its block, not one per step', () => {
    const doc = new BlockDocument(fixtureModel());
    const start = 'x'.repeat(10_000);
    doc.load(p(start));
    const id = doc.tree.blocks[0].id;
    let text = start;
    for (let i = 0; i < 2_000; i++) {
      text += 'y';
      doc.apply({ op: 'setText', id, value: text }, `text:${id}`);
    }
    expect(doc.history.length).toBe(1);
    const [entry] = doc.history;
    expect([entry.operations.length, entry.inverse.length]).toEqual([1, 1]);
    // What the entry holds of the run: the text before it and the text after it.
    const held = [...entry.operations, ...entry.inverse].map(operation => (operation.op === 'setText' ? operation.value.length : 0));
    expect(held).toEqual([12_000, 10_000]);
  });

  it('a step after a change from elsewhere is not merged into the run before it', () => {
    const doc = new BlockDocument(fixtureModel());
    doc.load(`${p('a')}\n${p('b')}`);
    const [a, b] = doc.tree.blocks;
    doc.apply({ op: 'setText', id: a.id, value: 'ab' }, `text:${a.id}`);
    doc.apply({ op: 'move', id: b.id, parent: null, index: 0 });
    doc.apply({ op: 'setText', id: a.id, value: 'abc' }, `text:${a.id}`);
    expect(doc.history.length).toBe(3);
  });

  it('a step without a key, or with another, is not merged; the history is bounded; loading empties it', () => {
    const doc = new BlockDocument(fixtureModel());
    doc.load(p('a'));
    const id = doc.tree.blocks[0].id;
    for (let i = 0; i < MAX_HISTORY + 5; i++) doc.apply({ op: 'setText', id, value: `v${i}` });
    expect(doc.history.length).toBe(MAX_HISTORY);
    doc.load(p('b'));
    expect(doc.history).toEqual([]);
  });

  it('an inverse of a tree read out of the bounds of its types restores it (trusted on the tree of its step)', () => {
    const model = fixtureModel();
    const doc = new BlockDocument(model);
    // One column: under the `min` of columns, kept as it was read.
    doc.load(columns(column(p('x'))));
    const tree = doc.tree;
    const id = idOf(tree, [0, 0, 0]);
    expect(doc.apply({ op: 'remove', id }).ok).toBe(true);
    const undone = model.apply(doc.tree, doc.history[0].inverse);
    expect(undone.ok && model.serialize(undone.tree)).toBe(model.serialize(tree));
  });
});

describe('the structure of a tree', () => {
  const VALUE = `${p('Top')}\n${columns(column(p('A'), p('B')), column('<!-- km:separator /-->'))}\n${p('End')}`;

  it('indexes a tree once: each block’s place, and the reading order', () => {
    const { tree } = read(VALUE);
    const index = indexTree(tree);
    expect(indexTree(tree)).toBe(index);
    expect(index.order.map(id => index.places.get(id)?.block.type)).toEqual(['paragraph', 'columns', 'column', 'paragraph', 'paragraph', 'column', 'separator', 'paragraph']);
    const b = index.places.get(idOf(tree, [1, 0, 1]));
    expect([b?.parent?.id, b?.index, b?.depth]).toEqual([idOf(tree, [1, 0]), 1, 3]);
  });

  it('steps through the blocks in reading order', () => {
    const { tree } = read(VALUE);
    const { order } = indexTree(tree);
    expect(blockInOrder(tree, order[0], 1)).toBe(order[1]);
    expect(blockInOrder(tree, order[0], -1)).toBeUndefined();
    expect(blockInOrder(tree, order[7], 1)).toBeUndefined();
    expect(blockInOrder(tree, order[4], 1)).toBe(order[5]);
    expect([blockInOrder(tree, undefined, 'first'), blockInOrder(tree, order[3], 'last')]).toEqual([order[0], order[7]]);
    expect(blockInOrder(tree, 'nope', 1)).toBeUndefined();
  });

  it('the neighbour of a block: the next one, else the one before, else its parent', () => {
    const { tree } = read(VALUE);
    expect(neighbourOf(tree, idOf(tree, [1, 0, 0]))).toBe(idOf(tree, [1, 0, 1]));
    expect(neighbourOf(tree, idOf(tree, [1, 0, 1]))).toBe(idOf(tree, [1, 0, 0]));
    expect(neighbourOf(tree, idOf(tree, [1, 1, 0]))).toBe(idOf(tree, [1, 1]));
    expect(neighbourOf(read(p('alone')).tree, read(p('alone')).tree.blocks[0].id)).toBeUndefined();
  });

  it('names places by their type and number, from the top', () => {
    const { tree } = read(`${VALUE}\n${columns(column(), column(), column())}`);
    expect(placeName(tree, null, naming)).toBe('Top level');
    expect(placeName(tree, idOf(tree, [1]), naming)).toBe('Columns 1');
    expect(placeName(tree, idOf(tree, [1, 1]), naming)).toBe('Column 2 of Columns 1');
    expect(placeName(tree, idOf(tree, [3, 2]), naming)).toBe('Column 3 of Columns 2');
    expect(placeName(tree, idOf(tree, [2]), naming)).toBe('Paragraph 2');
  });

  it('lists where a block may move, at the end of each place, but where it is', () => {
    const { model, tree } = read(VALUE);
    expect(moveTargetsOf(model, tree, idOf(tree, [0]), naming)).toEqual([
      { parent: idOf(tree, [1, 0]), index: 2, label: 'Column 1 of Columns 1' },
      { parent: idOf(tree, [1, 1]), index: 1, label: 'Column 2 of Columns 1' },
    ]);
    expect(moveTargetsOf(model, tree, idOf(tree, [1, 0, 0]), naming).map(target => target.label)).toEqual(['Top level', 'Column 2 of Columns 1']);
    // A column goes in columns only; there is no other.
    expect(moveTargetsOf(model, tree, idOf(tree, [1, 0]), naming)).toEqual([]);
  });

  it('the types a new block may have at a place, in the order of the registry', () => {
    const { model, tree } = read(VALUE);
    expect(insertableTypes(model, tree, null, 0)).toEqual(['paragraph', 'heading', 'separator', 'columns', 'image']);
    expect(insertableTypes(model, tree, idOf(tree, [1]), 2)).toEqual(['column']);
    expect(insertableTypes(model, tree, idOf(tree, [1, 0]), 0)).toEqual(['paragraph', 'heading', 'separator', 'image']);
    const full = read(columns(column(), column(), column(), column()));
    expect(insertableTypes(full.model, full.tree, idOf(full.tree, [0]), 4)).toEqual([]);
    expect(isFull(full.model, full.tree.blocks[0] as ContainerBlock)).toBe(true);
    expect(isFull(model, tree.blocks[1] as ContainerBlock)).toBe(false);
    expect(isFull(model, null)).toBe(false);
  });

  it('the types a block can become where it is, with what each loses', () => {
    const { model, tree } = read(`${p('Text')}\n<!-- km:paragraph {"textType":"html"} -->\n<p>x</p>\n<!-- /km:paragraph -->\n<!-- km:separator /-->\n<!-- km:acme/x /-->`);
    const [plain, html, separator, opaque] = tree.blocks.map(block => block.id);
    expect(transformOptions(model, tree, plain).map(option => [option.type, option.losses])).toEqual([['heading', []]]);
    expect(transformOptions(model, tree, html).map(option => [option.type, option.losses.map(loss => loss.name)])).toEqual([['heading', ['paragraph.textType']]]);
    // An image has nothing in common with a separator: all of one would go in the other.
    expect(transformOptions(model, tree, separator)).toEqual([]);
    expect(transformOptions(model, tree, opaque)).toEqual([]);
    const option = transformOptions(model, tree, plain)[0];
    expect(model.apply(tree, option.operation).ok).toBe(true);
  });
});

describe('the keys', () => {
  it('of a block: Up, Down, Home, End, without a modifier', () => {
    expect(['ArrowUp', 'ArrowDown', 'Home', 'End', 'a'].map(key => blockKeyStep({ key }))).toEqual([-1, 1, 'first', 'last', undefined]);
    expect(blockKeyStep({ key: 'ArrowUp', shiftKey: true })).toBeUndefined();
    expect(blockKeyStep({ key: 'ArrowDown', ctrlKey: true })).toBeUndefined();
  });

  it('of an editor: Up at its first line, Down at its last one, Escape', () => {
    const edges = { top: true, bottom: false };
    expect(editorKeyAction({ key: 'ArrowUp' }, edges)).toBe(-1);
    expect(editorKeyAction({ key: 'ArrowDown' }, edges)).toBeUndefined();
    expect(editorKeyAction({ key: 'ArrowDown' }, { top: false, bottom: true })).toBe(1);
    expect(editorKeyAction({ key: 'Escape' }, edges)).toBe('block');
    expect(editorKeyAction({ key: 'ArrowUp', shiftKey: true }, edges)).toBeUndefined();
    expect(editorKeyAction({ key: 'Enter' }, edges)).toBeUndefined();
  });

  it('of a toolbar and a menu: a roving index that wraps, from right to left in a right-to-left row', () => {
    expect(rovingIndex({ key: 'ArrowRight' }, 0, 3, 'row')).toBe(1);
    expect(rovingIndex({ key: 'ArrowLeft' }, 0, 3, 'row')).toBe(2);
    expect(rovingIndex({ key: 'ArrowLeft' }, 0, 3, 'row', true)).toBe(1);
    expect(rovingIndex({ key: 'ArrowDown' }, 2, 3, 'column')).toBe(0);
    expect(rovingIndex({ key: 'ArrowDown' }, 2, 3, 'row')).toBeUndefined();
    expect([rovingIndex({ key: 'Home' }, 2, 3, 'row'), rovingIndex({ key: 'End' }, 0, 3, 'column')]).toEqual([0, 2]);
    expect(rovingIndex({ key: 'ArrowRight' }, 0, 0, 'row')).toBeUndefined();
  });

  it('Alt+F10 goes to the toolbar', () => {
    expect(isToolbarShortcut({ key: 'F10', altKey: true })).toBe(true);
    expect(isToolbarShortcut({ key: 'F10' })).toBe(false);
    expect(isToolbarShortcut({ key: 'F10', altKey: true, shiftKey: true })).toBe(false);
  });
});

describe('restoreOrder()', () => {
  const list = (keys: string[]) => {
    const element = document.createElement('div');
    element.innerHTML = `${keys.map(key => `<div data-key="${key}"></div>`).join('')}<div class="part"></div><div class="part"></div>`;
    return element;
  };
  const orderOf = (element: Element) => Array.from(element.children).map(child => child.getAttribute('data-key') ?? child.className);

  it('puts the items back in the order given, the parts of the list where they are', () => {
    const element = list(['b', 'c', 'a']);
    const [b, c, a] = Array.from(element.children);
    restoreOrder(element, ['a', 'b', 'c']);
    expect(orderOf(element)).toEqual(['a', 'b', 'c', 'part', 'part']);
    expect(Array.from(element.children).slice(0, 3)).toEqual([a, b, c]);
  });

  it('moves nothing when the order is right; ignores keys it does not have', () => {
    const element = list(['a', 'b']);
    let moves = 0;
    const insertBefore = element.insertBefore.bind(element);
    element.insertBefore = ((node: Node, child: Node | null) => {
      moves++;
      return insertBefore(node, child);
    }) as typeof element.insertBefore;
    restoreOrder(element, ['a', 'x', 'b']);
    expect([orderOf(element), moves]).toEqual([['a', 'b', 'part', 'part'], 0]);
    restoreOrder(element, ['b', 'a']);
    expect([orderOf(element), moves]).toEqual([['b', 'a', 'part', 'part'], 1]);
  });
});

describe('the renderers', () => {
  it('are set (a frozen copy) and removed by block type', () => {
    const renderer = { orientation: 'horizontal' as const };
    setBlockRenderer('acme/row', renderer);
    expect(blockRenderer('acme/row', undefined)).toEqual(renderer);
    expect(Object.isFrozen(blockRenderer('acme/row', undefined))).toBe(true);
    setBlockRenderer('acme/row', undefined);
    expect(blockRenderer('acme/row', undefined)).toBeUndefined();
  });
});

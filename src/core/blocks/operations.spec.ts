import { describe, expect, it } from 'vitest';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { blockAt, findBlock, pathOf, positionAt, walkBlocks } from './tree';
import { positionAfter } from './operations';
import type { Block, BlockOperation, BlockTree, ContainerBlock, OperationResult } from './types';

const model = fixtureModel();
const shape = (tree: BlockTree) => model.toJSON(tree).blocks;

const VALUE = `<!-- km:heading -->
Title
<!-- /km:heading -->
<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph -->
A
<!-- /km:paragraph -->
<!-- km:paragraph -->
B
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:image {"src":"/i.png"} /-->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:separator /-->
<!-- km:acme/unknown {"x":1} /-->`;

const start = () => model.parse(VALUE).tree;
/** The ids of a tree, by the text of its blocks or their type. */
const ids = (tree: BlockTree) => {
  const byName: Record<string, string> = {};
  walkBlocks(tree.blocks, block => (byName[block.kind === 'text' ? block.value : block.type] ??= block.id));
  return byName;
};
const ok = (result: OperationResult) => {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result;
};
const refused = (result: OperationResult) => {
  if (result.ok) throw new Error('the operation was applied');
  return result.error;
};
const create = (type: string, init?: Parameters<typeof model.createBlock>[1]) => {
  const result = model.createBlock(type, init);
  if (!result.ok) throw new Error(result.error.message);
  return result.block;
};

/** Checks that the inverse gives the old tree back, with the same blocks (ids) where they were. */
const undoes = (before: BlockTree, result: OperationResult) => {
  const { tree, inverse } = ok(result);
  const undone = ok(model.apply(tree, inverse)).tree;
  expect(shape(undone)).toEqual(shape(before));
  expect(model.serialize(undone)).toBe(model.serialize(before));
  const idsBefore: string[] = [];
  const idsAfter: string[] = [];
  walkBlocks(before.blocks, block => idsBefore.push(block.id));
  walkBlocks(undone.blocks, block => idsAfter.push(block.id));
  expect(idsAfter).toEqual(idsBefore);
  return tree;
};

describe('creating blocks', () => {
  it('fills the defaults, and the children a container needs', () => {
    expect(create('heading')).toMatchObject({ kind: 'text', type: 'heading', attrs: { level: 2 }, textType: 'plain', value: '' });
    const columns = create('columns') as ContainerBlock;
    expect(columns.children.map(child => child.type)).toEqual(['column', 'column']);
    expect(Object.isFrozen(columns) && Object.isFrozen(columns.children) && Object.isFrozen(columns.attrs)).toBe(true);
    expect(create('paragraph', { textType: 'markdown', value: '**a**' })).toMatchObject({ textType: 'markdown', value: '**a**' });
  });

  it.each<[string, string, Parameters<typeof model.createBlock>[1], string]>([
    ['an unknown type', 'nope', {}, 'bad-block'],
    ['an unknown attribute', 'heading', { attrs: { color: 'red' } }, 'bad-block'],
    ['a refused value', 'heading', { attrs: { level: 7 } }, 'bad-block'],
    ['an unsafe URL', 'image', { attrs: { src: 'javascript:alert(1)' } }, 'bad-block'],
    ['a text type the block does not allow', 'heading', { textType: 'html' }, 'bad-block'],
    ['text in a leaf', 'separator', { value: 'x' }, 'not-text'],
    ['children in a text block', 'paragraph', { children: [] }, 'bad-block'],
    ['too few children', 'columns', { children: [] }, 'too-few'],
    ['children it does not take', 'column', { children: [] }, ''],
  ])('refuses %s', (_name, type, init, code) => {
    const result = model.createBlock(type, init);
    if (code) expect(result.ok ? 'ok' : result.error.code).toBe(code);
    else expect(result.ok).toBe(true);
  });

  it('refuses a column of columns, and columns of paragraphs', () => {
    const columns = create('columns');
    expect(model.createBlock('column', { children: [columns] })).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    expect(model.createBlock('columns', { children: [create('paragraph'), create('paragraph')] })).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
  });
});

describe('finding blocks', () => {
  it('by id, by path, and the position of a path', () => {
    const tree = start();
    const { A, image } = ids(tree);
    expect(pathOf(tree, A)).toEqual([1, 0, 0]);
    expect(blockAt(tree, [1, 1, 0])?.id).toBe(image);
    expect(findBlock(tree, 'nope')).toBeUndefined();
    expect(positionAt(tree, [1, 0, 2])).toEqual({ parent: blockAt(tree, [1, 0])?.id, index: 2 });
    expect(positionAt(tree, [3])).toEqual({ parent: null, index: 3 });
    expect(positionAt(tree, [0, 0])).toBeUndefined();
    expect(positionAfter(tree, A)).toEqual({ parent: blockAt(tree, [1, 0])?.id, index: 1 });
  });
});

describe('operations', () => {
  it('insert a block at a position, sharing the rest of the tree', () => {
    const tree = start();
    const column = blockAt(tree, [1, 1]) as Block;
    const after = undoes(tree, model.apply(tree, { op: 'insert', parent: column.id, index: 0, block: create('paragraph', { value: 'new' }) }));
    expect(shape(after)[1]).toMatchObject({ children: [{}, { children: [{ value: 'new' }, { type: 'image' }] }] });
    expect(after.blocks[0]).toBe(tree.blocks[0]);
    expect((after.blocks[1] as ContainerBlock).children[0]).toBe((tree.blocks[1] as ContainerBlock).children[0]);
    expect(after.blocks[2]).toBe(tree.blocks[2]);
    expect(Object.isFrozen(after) && Object.isFrozen(after.blocks)).toBe(true);
  });

  it('insert at the top level and at the end', () => {
    const tree = start();
    const after = undoes(tree, model.apply(tree, { op: 'insert', parent: null, index: 4, block: create('separator') }));
    expect(shape(after).map(block => block.type)).toEqual(['heading', 'columns', 'separator', 'acme/unknown', 'separator']);
  });

  it('remove a block and what it holds', () => {
    const tree = start();
    const after = undoes(tree, model.apply(tree, { op: 'remove', id: tree.blocks[1].id }));
    expect(shape(after).map(block => block.type)).toEqual(['heading', 'separator', 'acme/unknown']);
  });

  it('move a block within its container (drag and drop), the index being its index there once it has left', () => {
    const tree = start();
    const { A } = ids(tree);
    const after = undoes(tree, model.apply(tree, { op: 'move', id: A, parent: blockAt(tree, [1, 0])?.id as string, index: 1 }));
    expect(shape(after)[1]).toMatchObject({ children: [{ children: [{ value: 'B' }, { value: 'A' }] }, {}] });
    const top = undoes(tree, model.apply(tree, { op: 'move', id: tree.blocks[0].id, parent: null, index: 3 }));
    expect(shape(top).map(block => block.type)).toEqual(['columns', 'separator', 'acme/unknown', 'heading']);
    expect(ok(model.apply(tree, { op: 'move', id: A, parent: blockAt(tree, [1, 0])?.id as string, index: 0 })).tree).toBe(tree);
  });

  it('move a block across containers (Move to…)', () => {
    const tree = start();
    const { A, Title } = ids(tree);
    const second = blockAt(tree, [1, 1]) as Block;
    const after = undoes(tree, model.apply(tree, { op: 'move', id: A, parent: second.id, index: 1 }));
    expect(shape(after)[1]).toMatchObject({ children: [{ children: [{ value: 'B' }] }, { children: [{ type: 'image' }, { value: 'A' }] }] });
    const intoColumn = undoes(tree, model.apply(tree, { op: 'move', id: Title, parent: second.id, index: 0 }));
    expect(shape(intoColumn).map(block => block.type)).toEqual(['columns', 'separator', 'acme/unknown']);
    const out = undoes(tree, model.apply(tree, { op: 'move', id: A, parent: null, index: 0 }));
    expect(shape(out)[0]).toMatchObject({ value: 'A' });
  });

  it('set attributes, checked; the same tree when nothing changes', () => {
    const tree = start();
    const { Title, image } = ids(tree);
    const after = undoes(tree, model.apply(tree, { op: 'setAttrs', id: Title, attrs: { level: 1 } }));
    expect(shape(after)[0]).toMatchObject({ attrs: { level: 1 } });
    undoes(tree, model.apply(tree, { op: 'setAttrs', id: image, attrs: { src: 'https://e.invalid/x.png', alt: 'X' } }));
    expect(ok(model.apply(tree, { op: 'setAttrs', id: Title, attrs: { level: 2 } })).tree).toBe(tree);
  });

  it('set the text and the text type of a text block', () => {
    const tree = start();
    const { A } = ids(tree);
    const after = undoes(tree, model.apply(tree, { op: 'setText', id: A, value: '*a*', textType: 'markdown' }));
    expect(shape(after)[1]).toMatchObject({ children: [{ children: [{ value: '*a*', textType: 'markdown' }, {}] }, {}] });
    expect(ok(model.apply(tree, { op: 'setText', id: A, value: 'A' })).tree).toBe(tree);
  });

  it('duplicate a block after it, with new ids', () => {
    const tree = start();
    const result = ok(model.apply(tree, { op: 'duplicate', id: tree.blocks[1].id }));
    undoes(tree, result);
    expect(shape(result.tree)[2]).toEqual(shape(tree)[1]);
    const copies: string[] = [];
    walkBlocks([result.tree.blocks[2]], block => copies.push(block.id));
    walkBlocks(tree.blocks, block => expect(copies).not.toContain(block.id));
    expect(result.inverse).toEqual([{ op: 'remove', id: result.tree.blocks[2].id }]);
  });

  it('replace a block, converted to another type of the same kind', () => {
    const tree = start();
    const { A } = ids(tree);
    const converted = model.convert(findBlock(tree, A) as Block, 'heading');
    if (!converted.ok) throw new Error(converted.error.message);
    expect(converted.block).toMatchObject({ id: A, type: 'heading', attrs: { level: 2 }, value: 'A' });
    expect(converted.losses).toEqual([]);
    const after = undoes(tree, model.apply(tree, { op: 'replace', id: A, block: converted.block }));
    expect(shape(after)[1]).toMatchObject({ children: [{ children: [{ type: 'heading' }, {}] }, {}] });
    const back = model.convert(findBlock(after, A) as Block, 'paragraph');
    expect(back).toMatchObject({ ok: true, losses: [] });
    const withLevel = model.convert(findBlock(ok(model.apply(after, { op: 'setAttrs', id: A, attrs: { level: 5 } })).tree, A) as Block, 'paragraph');
    expect(withLevel).toMatchObject({ ok: true, losses: [{ kind: 'attr', name: 'heading.level', count: 1 }] });
    const html = model.convert(create('paragraph', { textType: 'html' }), 'heading');
    expect(html).toMatchObject({ ok: true, block: { textType: 'plain' }, losses: [{ name: 'paragraph.textType', fallback: 'plain' }] });
    expect(model.convert(create('separator'), 'paragraph')).toMatchObject({ ok: false, error: { code: 'incompatible' } });
    expect(model.convert(create('columns'), 'column')).toMatchObject({ ok: false, error: { code: 'incompatible' } });
  });

  it('apply a list of operations whole, with the inverses in the order that undoes them', () => {
    const tree = start();
    const { A, B } = ids(tree);
    const operations: BlockOperation[] = [
      { op: 'setText', id: A, value: 'A2' },
      { op: 'move', id: B, parent: null, index: 0 },
      { op: 'remove', id: A },
    ];
    const result = ok(model.apply(tree, operations));
    undoes(tree, result);
    const failed = refused(model.apply(tree, [...operations, { op: 'remove', id: 'nope' }]));
    expect(failed).toMatchObject({ code: 'not-found', operation: 3 });
  });
});

describe('operations that break a rule', () => {
  const cases: [string, (tree: BlockTree, id: Record<string, string>) => BlockOperation | BlockOperation[], string][] = [
    ['an unknown id', () => ({ op: 'remove', id: 'nope' }), 'not-found'],
    ['an unknown operation', () => ({ op: 'explode', id: 'x' }) as unknown as BlockOperation, 'bad-operation'],
    ['not an object', () => null as unknown as BlockOperation, 'bad-operation'],
    ['an index out of range', (_tree, id) => ({ op: 'insert', parent: id.column, index: 9, block: create('separator') }), 'bad-index'],
    ['an index that is not an integer', () => ({ op: 'insert', parent: null, index: 0.5, block: create('separator') }), 'bad-index'],
    ['into a text block', (_tree, id) => ({ op: 'insert', parent: id.A, index: 0, block: create('separator') }), 'not-allowed'],
    ['a column at the top level', () => ({ op: 'insert', parent: null, index: 0, block: create('column') }), 'not-allowed'],
    ['columns in a column', (_tree, id) => ({ op: 'insert', parent: id.column, index: 0, block: create('columns') }), 'not-allowed'],
    ['a paragraph in columns', (_tree, id) => ({ op: 'insert', parent: id.columns, index: 0, block: create('paragraph') }), 'not-allowed'],
    ['a fifth column', (_tree, id) => [0, 1, 2].map(() => ({ op: 'insert', parent: id.columns, index: 0, block: create('column') })), 'too-many'],
    ['one column of two removed', (_tree, id) => ({ op: 'remove', id: id.column }), 'too-few'],
    ['one column of two moved out', (_tree, id) => ({ op: 'move', id: id.column, parent: null, index: 0 }), 'too-few'],
    [
      'a column moved to the top level',
      (_tree, id) => [
        { op: 'insert', parent: id.columns, index: 0, block: create('column') },
        { op: 'move', id: id.column, parent: null, index: 0 },
      ],
      'not-allowed',
    ],
    ['a block moved into itself', (_tree, id) => ({ op: 'move', id: id.columns, parent: id.column, index: 0 }), 'into-itself'],
    ['a block inserted twice', (tree, id) => ({ op: 'insert', parent: null, index: 0, block: findBlock(tree, id.A) as Block }), 'duplicate-id'],
    ['a block of the wrong kind', () => ({ op: 'insert', parent: null, index: 0, block: { ...create('separator'), kind: 'text' } as Block }), 'bad-block'],
    [
      'a block with a refused attribute',
      () => ({ op: 'insert', parent: null, index: 0, block: { ...create('image'), attrs: { src: 'javascript:x', alt: '' } } as Block }),
      'bad-block',
    ],
    ['a block that lacks an attribute', () => ({ op: 'insert', parent: null, index: 0, block: { ...create('image'), attrs: { src: '' } } as Block }), 'bad-block'],
    ['an unsafe URL', (_tree, id) => ({ op: 'setAttrs', id: id.image, attrs: { src: 'JaVaScRiPt:alert(1)' } }), 'bad-block'],
    ['an unknown attribute', (_tree, id) => ({ op: 'setAttrs', id: id.Title, attrs: { color: 'red' } }), 'bad-block'],
    ['a __proto__ attribute', (_tree, id) => ({ op: 'setAttrs', id: id.Title, attrs: JSON.parse('{"__proto__":{"level":1}}') }), 'bad-block'],
    ['a constructor attribute', (_tree, id) => ({ op: 'setAttrs', id: id.Title, attrs: { constructor: 1 } }), 'bad-block'],
    ['attributes of an opaque block', (_tree, id) => ({ op: 'setAttrs', id: id['acme/unknown'], attrs: {} }), 'opaque'],
    ['text in a leaf', (_tree, id) => ({ op: 'setText', id: id.image, value: 'x' }), 'not-text'],
    ['a text type the block does not allow', (_tree, id) => ({ op: 'setText', id: id.Title, textType: 'html' }), 'bad-block'],
    ['a text that is not a string', (_tree, id) => ({ op: 'setText', id: id.Title, value: 1 as unknown as string }), 'bad-operation'],
    ['a third column of two duplicated twice, and a fifth', (_tree, id) => [0, 1, 2].map(() => ({ op: 'duplicate', id: id.column })), 'too-many'],
    ['a block replaced by one it may not be', (_tree, id) => ({ op: 'replace', id: id.A, block: create('column') }), 'not-allowed'],
  ];

  it.each(cases)('refuses %s, and changes nothing', (_name, operation, code) => {
    const tree = start();
    const byName = { ...ids(tree), columns: tree.blocks[1].id, column: (tree.blocks[1] as ContainerBlock).children[0].id };
    const before = model.serialize(tree);
    const error = refused(model.apply(tree, operation(tree, byName)));
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(10);
    expect(model.serialize(tree)).toBe(before);
  });

  it('a block made by hand is checked, and kept as a frozen copy', () => {
    const tree = start();
    const block = { id: 'mine', type: 'paragraph', kind: 'text', attrs: {}, textType: 'plain', value: 'x' } as Block;
    const after = ok(model.apply(tree, { op: 'insert', parent: null, index: 0, block })).tree;
    expect(after.blocks[0]).not.toBe(block);
    expect(after.blocks[0]).toEqual(block);
    expect(Object.isFrozen(after.blocks[0])).toBe(true);
  });
});

describe('opaque blocks', () => {
  it('move within their container, are removed, duplicated, put back', () => {
    const tree = start();
    const unknown = ids(tree)['acme/unknown'];
    undoes(tree, model.apply(tree, { op: 'move', id: unknown, parent: null, index: 0 }));
    undoes(tree, model.apply(tree, { op: 'remove', id: unknown }));
    undoes(tree, model.apply(tree, { op: 'duplicate', id: unknown }));
  });

  it('move to another container only where they still read as themselves', () => {
    const tree = start();
    const { A, ...rest } = ids(tree);
    // A block of an unknown type reads as one anywhere.
    undoes(tree, model.apply(tree, { op: 'move', id: rest['acme/unknown'], parent: blockAt(tree, [1, 0])?.id as string, index: 0 }));
    // A misplaced paragraph would read as a paragraph at the top level.
    const misplaced = model.parse('<!-- km:columns --><!-- km:paragraph -->x<!-- /km:paragraph --><!-- km:column /--><!-- km:column /--><!-- /km:columns -->').tree;
    const opaque = (misplaced.blocks[0] as ContainerBlock).children[0];
    expect(opaque.kind).toBe('opaque');
    expect(refused(model.apply(misplaced, { op: 'move', id: opaque.id, parent: null, index: 0 })).code).toBe('opaque');
    expect(model.moveTargets(misplaced, opaque.id)).toEqual([]);
    expect(A).toBeDefined();
  });
});

describe('moveTargets()', () => {
  it('lists the containers that take a block, and the top level, but where it is', () => {
    const tree = start();
    const { A, image, Title } = ids(tree);
    const [first, second] = (tree.blocks[1] as ContainerBlock).children.map(child => child.id);
    expect(model.moveTargets(tree, A)).toEqual([null, second]);
    expect(model.moveTargets(tree, image)).toEqual([null, first]);
    expect(model.moveTargets(tree, Title)).toEqual([first, second]);
    // A column holds at least... its columns have two: it cannot leave them, and nothing else takes it.
    expect(model.moveTargets(tree, first)).toEqual([]);
    expect(model.moveTargets(tree, tree.blocks[1].id)).toEqual([]);
    expect(model.moveTargets(tree, 'nope')).toEqual([]);
  });
});

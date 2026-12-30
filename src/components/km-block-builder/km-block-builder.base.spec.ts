// What the builder does with the base blocks, without the DOM: the types it offers, Enter and Backspace in lists, quotes and
// code, the number of columns, and what it takes from the upload of the host.

import { describe, expect, it, vi } from 'vitest';
import { BASE_BLOCK_TYPES, createBlockModel, createBlockTypeRegistry, image } from '../../core/blocks';
import type { Block, BlockTree, ContainerBlock } from '../../core/blocks';
import type { CaretContext } from '../../engine';
import { backspacePlan, enterPlan } from './across';
import type { EnterPlan } from './across';
import { columnCountOperations, columnsOf, removeColumnOperations } from './columns';
import { slashTypes } from './slash';
import { insertableTypes, offeredTypes, parseNames, transformOptions } from './structure';
import { Uploads, uploadedAttrs } from './upload';

const model = createBlockModel({ registry: createBlockTypeRegistry(BASE_BLOCK_TYPES) });
const leaf = (name: string, attrs?: object) => `<!-- km:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ''} /-->`;
const wrap = (name: string, ...content: string[]) => `<!-- km:${name} -->\n${content.map(item => `${item}\n`).join('')}<!-- /km:${name} -->`;
const p = (text: string) => wrap('paragraph', text);
const item = (text: string) => wrap('list-item', text);
const read = (value: string) => model.parse(value).tree;

const at = (tree: BlockTree, ...path: number[]): Block => {
  let blocks: readonly Block[] = tree.blocks;
  let block: Block | undefined;
  for (const index of path) {
    block = blocks[index];
    blocks = block.kind === 'container' ? block.children : [];
  }
  return block as Block;
};
const caret = (context: Partial<CaretContext>): CaretContext => ({
  selection: { anchor: 1, head: 1 },
  atFreeEnd: false,
  atFreeStart: false,
  empty: false,
  line: undefined,
  ...context,
});
const end = caret({ atFreeEnd: true });
const emptyEnd = caret({ atFreeEnd: true, atFreeStart: true, empty: true });
const start = caret({ atFreeStart: true });

const applied = (tree: BlockTree, operations: Parameters<typeof model.apply>[1]): string => {
  const result = model.apply(tree, operations);
  if (result.ok === false) throw new Error(result.error.message);
  return model.serialize(result.tree);
};

/** `enterPlan()` where it makes a block or leaves Enter to the editor: `'nothing'` is read apart. */
const enter = (...args: Parameters<typeof enterPlan>) => enterPlan(...args) as EnterPlan | undefined;

describe('allowed blocks', () => {
  it('reads a list, JSON, or names separated by spaces or commas', () => {
    expect(parseNames(undefined)).toBeUndefined();
    // No list at all is not an empty list: every type, against nothing new.
    expect(parseNames(null)).toBeUndefined();
    expect(parseNames('')).toEqual([]);
    expect(parseNames('  ')).toEqual([]);
    expect(parseNames([])).toEqual([]);
    expect(parseNames('[]')).toEqual([]);
    expect(parseNames('paragraph heading,image')).toEqual(['paragraph', 'heading', 'image']);
    expect(parseNames('["list"]')).toEqual(['list']);
    expect(parseNames('[list')).toEqual([]);
    expect(parseNames(['quote'])).toEqual(['quote']);
  });

  it('bounds "+", "/" and "Transform to…"; a type that only goes in an allowed one comes with it', () => {
    const offered = offeredTypes(model, ['paragraph', 'list', 'columns']);
    const tree = read(p(''));
    expect(insertableTypes(model, tree, null, 0, offered)).toEqual(['paragraph', 'list', 'columns']);
    expect(slashTypes(model, tree, at(tree, 0).id, offered).map(entry => entry.type)).toEqual(['paragraph', 'list', 'columns']);
    expect(transformOptions(model, tree, at(tree, 0).id, offered)).toEqual([]);
    expect([offered('list-item'), offered('column'), offered('image')]).toEqual([true, true, false]);
  });

  it('bounds the block Enter makes: the first text type offered without the paragraph, not the next item of a list', () => {
    const offered = offeredTypes(model, ['list', 'heading']);
    const tree = read(`${wrap('heading', 'T')}\n${wrap('list', item('a'))}`);
    expect(enter(model, tree, at(tree, 0).id, end, offered)?.block.type).toBe('heading');
    expect(enter(model, tree, at(tree, 1, 0).id, end, offered)?.block.type).toBe('list-item');
    // Also out of a list: no more empty items.
    const last = read(wrap('list', item('a'), item('')));
    expect(applied(last, enter(model, last, at(last, 0, 1).id, emptyEnd, offered)!.operation)).toBe(`${wrap('list', item('a'))}\n${wrap('heading', '')}`);
  });

  it('with no text type offered, Enter makes no block of one: never a line end in a heading; a list that cannot be left takes an item', () => {
    for (const allowed of [[], ['image']]) {
      const offered = offeredTypes(model, allowed);
      const tree = read(`${wrap('heading', 'T')}\n${wrap('list', item('a'), item(''))}\n${p('q')}`);
      expect(enterPlan(model, tree, at(tree, 0).id, end, offered)).toBe('nothing');
      // Nothing may follow the list: its empty last item is followed as any item (ADR 0010, "Keys and focus").
      expect(enter(model, tree, at(tree, 1, 1).id, emptyEnd, offered)?.block.type).toBe('list-item');
      // The text of a paragraph may hold a line end: Enter is the editor's.
      expect(enterPlan(model, tree, at(tree, 2).id, end, offered)).toBeUndefined();
    }
  });

  it('in a heading, away from the end of its text, Enter does nothing', () => {
    const tree = read(wrap('heading', 'Title'));
    expect(enterPlan(model, tree, at(tree, 0).id, { ...end, atFreeEnd: false })).toBe('nothing');
  });

  it('offers no transform between leaves that have nothing in common', () => {
    const tree = read(`${leaf('image', { src: '/a.png' })}\n${leaf('separator')}`);
    for (const index of [0, 1]) expect(transformOptions(model, tree, at(tree, index).id).map(option => option.type)).toEqual([]);
  });

  it('a list item does not offer its own type to "/"', () => {
    const tree = read(wrap('list', item('')));
    expect(slashTypes(model, tree, at(tree, 0, 0).id)).toEqual([]);
  });
});

describe('Enter', () => {
  it('makes the next item of a list', () => {
    const tree = read(wrap('list', item('a'), item('b')));
    const plan = enter(model, tree, at(tree, 0, 0).id, end);
    expect(applied(tree, plan!.operation)).toBe(wrap('list', item('a'), item(''), item('b')));
  });

  it('on the empty last item leaves the list; on the only one, takes its place', () => {
    const tree = read(wrap('list', item('a'), item('')));
    const plan = enter(model, tree, at(tree, 0, 1).id, emptyEnd);
    expect(applied(tree, plan!.operation)).toBe(`${wrap('list', item('a'))}\n${p('')}`);
    const only = read(wrap('list', item('')));
    expect(applied(only, enter(model, only, at(only, 0, 0).id, emptyEnd)!.operation)).toBe(p(''));
  });

  it('on an empty item in the middle makes another item', () => {
    const tree = read(wrap('list', item(''), item('b')));
    expect(enter(model, tree, at(tree, 0, 0).id, emptyEnd)?.block.type).toBe('list-item');
  });

  it('on the empty last paragraph of a quote leaves the quote', () => {
    const tree = read(wrap('quote', p('q'), p('')));
    const plan = enter(model, tree, at(tree, 0, 1).id, emptyEnd);
    expect(applied(tree, plan!.operation)).toBe(`${wrap('quote', p('q'))}\n${p('')}`);
  });

  it('after a heading makes a paragraph; in code is never taken', () => {
    const tree = read(`${wrap('heading', 'T')}\n${wrap('code', 'x')}`);
    expect(enter(model, tree, at(tree, 0).id, end)?.block.type).toBe('paragraph');
    expect(enter(model, tree, at(tree, 1).id, end)).toBeUndefined();
    const empty = read(wrap('code', ''));
    expect(enter(model, empty, at(empty, 0).id, emptyEnd)).toBeUndefined();
  });
});

describe('Backspace', () => {
  it('in the only item of a list, empty, turns the list into a paragraph, also at the top of the page', () => {
    for (const value of [wrap('list', item('')), `${p('a')}\n${wrap('quote', p(''))}`]) {
      const tree = read(value);
      const path = tree.blocks.length === 1 ? [0, 0] : [1, 0];
      const plan = backspacePlan(model, tree, at(tree, ...path).id, emptyEnd);
      expect(plan?.kind).toBe('unwrap');
      if (plan?.kind === 'unwrap') expect(applied(tree, plan.operation).endsWith(p(''))).toBe(true);
    }
  });

  // A quote says who said it: that is text, which the key never takes away with the quote.
  const cited = `<!-- km:quote {"citation":"Ada"} -->\n${p('')}\n<!-- /km:quote -->`;
  const emptyOf = (tree: BlockTree) => at(tree, 1, 0).id;
  const write = (text: string) => `\\${text}`;

  it('in the only block of a quote with a citation, empty, keeps the citation as a paragraph after', () => {
    const tree = read(`${p('a')}\n${cited}\n${p('b')}`);
    const plan = backspacePlan(model, tree, emptyOf(tree), emptyEnd, undefined, write);
    expect(plan?.kind).toBe('unwrap');
    // Written by the text type: what it would read as something else is escaped.
    if (plan?.kind === 'unwrap') expect(applied(tree, plan.operation)).toBe([p('a'), p(''), p('\\Ada'), p('b')].join('\n'));
  });

  it('keeps the quote where its citation cannot be kept', () => {
    const tree = read(`${p('a')}\n${cited}`);
    expect(backspacePlan(model, tree, emptyOf(tree), emptyEnd)?.kind).toBe('move');
    expect(backspacePlan(model, tree, emptyOf(tree), emptyEnd, undefined, () => undefined)?.kind).toBe('move');
  });

  it('Enter there keeps it too', () => {
    const tree = read(`${p('a')}\n${cited}`);
    const plan = enter(model, tree, emptyOf(tree), emptyEnd, undefined, undefined, write);
    expect(applied(tree, plan!.operation)).toBe([p('a'), p(''), p('\\Ada')].join('\n'));
    // And where it cannot, the quote stays and takes another paragraph.
    expect(enter(model, tree, emptyOf(tree), emptyEnd)?.block.type).toBe('paragraph');
    expect(applied(tree, enter(model, tree, emptyOf(tree), emptyEnd)!.operation)).toContain('"citation":"Ada"');
  });

  describe('in an empty first block at the top of the page', () => {
    const column = (...content: string[]) => wrap('column', ...content);
    const planOf = (value: string, ...path: number[]) => {
      const tree = read(value);
      return { tree, plan: backspacePlan(model, tree, at(tree, ...path).id, emptyEnd) };
    };

    it.each([
      ['a list', wrap('list', item(''), item('b')), wrap('list', item('b')), [0, 0]],
      ['a quote', wrap('quote', p(''), p('b')), wrap('quote', p('b')), [0, 0]],
      ['a column', wrap('columns', column(p(''), p('b')), column(p('c'))), wrap('columns', column(p('b')), column(p('c'))), [0, 0, 0]],
      ['a column it was all of', wrap('columns', column(p('')), column(p('c'))), wrap('columns', column(), column(p('c'))), [0, 0, 0]],
    ])('of %s, removes it and goes to the block after', (_name, value, expected, path) => {
      const { tree, plan } = planOf(value, ...path);
      expect(plan).toMatchObject({ kind: 'delete', operation: { op: 'remove', id: at(tree, ...path).id } });
      if (plan?.kind !== 'delete') return;
      expect(applied(tree, plan.operation)).toBe(expected);
      expect(plan.next?.kind).toBe('text');
      expect(plan.previous).toBeUndefined();
    });

    it('goes to the text of the list after, or to a block without text', () => {
      const list = planOf(wrap('columns', column(p('')), column(wrap('list', item('c')))), 0, 0, 0);
      expect(list.plan?.kind === 'delete' && list.plan.next).toBe(at(list.tree, 0, 1, 0, 0));
      const separator = planOf(wrap('columns', column(p('')), column(leaf('separator'))), 0, 0, 0);
      expect(separator.plan?.kind === 'delete' && separator.plan.next?.type).toBe('separator');
    });

    it('leaves a text to the editor, and a block at the top level as it was', () => {
      expect(planOf(wrap('list', item('a'), item('b')), 0, 0).plan).toBeUndefined();
      const tree = read(`${p('')}\n${p('b')}`);
      expect(backspacePlan(model, tree, at(tree, 0).id, emptyEnd)).toBeUndefined();
    });
  });

  it('joins items of a list, and never code', () => {
    const list = read(wrap('list', item('a'), item('b')));
    expect(backspacePlan(model, list, at(list, 0, 1).id, start)?.kind).toBe('join');
    const mixed = read(`${p('a')}\n${wrap('code', 'b')}\n${p('c')}\n${wrap('code', 'd')}\n${wrap('code', 'e')}`);
    expect(backspacePlan(model, mixed, at(mixed, 1).id, start)?.kind).toBe('move');
    expect(backspacePlan(model, mixed, at(mixed, 2).id, start)?.kind).toBe('move');
    expect(backspacePlan(model, mixed, at(mixed, 4).id, start)?.kind).toBe('move');
    // Nor two blocks of one language, whose attributes are the same.
    const js = (text: string) => `<!-- km:code {"language":"js"} -->\n${text}\n<!-- /km:code -->`;
    const scripts = read(`${js('// a')}\n${js('b()')}`);
    expect(backspacePlan(model, scripts, at(scripts, 1).id, start)?.kind).toBe('move');
  });
});

describe('the number of columns', () => {
  const column = (...content: string[]) => wrap('column', ...content);
  const value = wrap('columns', column(p('a')), column(p('b'), p('c')), column(p('d')));

  it('adds empty columns at the end, and loses no block when it takes some away', () => {
    const tree = read(value);
    const columns = at(tree, 0) as ContainerBlock;
    expect(columnsOf(columns)).toHaveLength(3);
    expect(applied(tree, columnCountOperations(model, columns, 4)!)).toBe(wrap('columns', column(p('a')), column(p('b'), p('c')), column(p('d')), column()));
    expect(applied(tree, columnCountOperations(model, columns, 2)!)).toBe(wrap('columns', column(p('a')), column(p('b'), p('c'), p('d'))));
    expect(columnCountOperations(model, columns, 3)).toBeUndefined();
    const two = read(wrap('columns', column(p('a')), column(p('b'), p('c')), column(p('d')), column(p('e'))));
    expect(applied(two, columnCountOperations(model, at(two, 0) as ContainerBlock, 2)!)).toBe(wrap('columns', column(p('a')), column(p('b'), p('c'), p('d'), p('e'))));
  });

  it('removes one column, its blocks in the column before, or after for the first', () => {
    const tree = read(value);
    const columns = at(tree, 0) as ContainerBlock;
    expect(applied(tree, removeColumnOperations(columns, at(tree, 0, 1).id)!.operations)).toBe(wrap('columns', column(p('a'), p('b'), p('c')), column(p('d'))));
    expect(applied(tree, removeColumnOperations(columns, at(tree, 0, 0).id)!.operations)).toBe(wrap('columns', column(p('a'), p('b'), p('c')), column(p('d'))));
    expect(removeColumnOperations(columns, 'none')).toBeUndefined();
  });
});

describe('the upload of the host', () => {
  it('keeps a safe URL, with its size and, where there is none, its alternative text', () => {
    expect(uploadedAttrs('/a.png', image, { alt: '' })).toEqual({ src: '/a.png', width: null, height: null });
    expect(uploadedAttrs({ url: 'https://cdn.example/a.png', alt: 'A', width: 4, height: 3.5 }, image, { alt: '' })).toEqual({
      src: 'https://cdn.example/a.png',
      alt: 'A',
      width: 4,
      height: null,
    });
    expect(uploadedAttrs({ url: '/a.png', alt: 'A' }, image, { alt: 'Kept' })).not.toHaveProperty('alt');
  });

  it('refuses every other answer', () => {
    for (const result of [
      undefined,
      null,
      3,
      '',
      ' ',
      {},
      { url: 3 },
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'blob:https://example.com/x',
      { url: 'blob:x' },
      `/${'a'.repeat(9000)}`,
    ])
      expect(uploadedAttrs(result, image, {})).toBeUndefined();
    // A size is kept as the static HTML takes it: a positive integer of at most 100 000.
    for (const size of [1e300, 100_001, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '4'])
      expect(uploadedAttrs({ url: '/a.png', width: size, height: size }, image, {})).toEqual({ src: '/a.png', width: null, height: null });
    expect(uploadedAttrs({ url: '/a.png', width: 100_000, height: 1 }, image, {})).toEqual({ src: '/a.png', width: 100_000, height: 1 });
  });

  it('forgets and aborts what is cancelled or no longer wanted; a late answer is not heard', async () => {
    const changed = vi.fn();
    const uploads = new Uploads(changed);
    const done = vi.fn(() => true);
    const failed = vi.fn();
    const answers: ((url: string) => void)[] = [];
    const signals: AbortSignal[] = [];
    const upload = (_file: File, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise<string>(resolve => answers.push(resolve));
    };
    const file = { name: 'a.png' } as File;
    uploads.start('a', file, '', upload, done, failed);
    uploads.start('b', file, '', upload, done, failed);
    uploads.start('c', file, '', upload, done, failed);
    expect(uploads.pending).toBe(3);
    uploads.cancel('a');
    // `b` is gone, `c` has another image.
    expect(uploads.keep(id => (id === 'b' ? null : '/other.png'))).toBe(2);
    expect(uploads.pending).toBe(0);
    expect(signals.map(signal => signal.aborted)).toEqual([true, true, true]);
    for (const answer of answers) answer('/late.png');
    await new Promise(resolve => setTimeout(resolve));
    expect(done).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(uploads.get('a') ?? uploads.get('b') ?? uploads.get('c')).toBeUndefined();
  });

  it('says what failed, also when the upload throws, and what was refused', async () => {
    const uploads = new Uploads(() => {});
    const file = { name: 'a.png' } as File;
    const failed = vi.fn();
    uploads.start(
      'a',
      file,
      '',
      () => {
        throw new Error('no');
      },
      () => true,
      failed,
    );
    uploads.start(
      'b',
      file,
      '',
      async () => 'data:x',
      () => false,
      failed,
    );
    await new Promise(resolve => setTimeout(resolve));
    expect([uploads.get('a')?.status, uploads.get('b')?.status]).toEqual(['failed', 'refused']);
    expect(failed).toHaveBeenCalledTimes(1);
    // What is not pending stays when the pending ones are aborted, and is not counted when all go.
    expect([uploads.pending, uploads.abortPending(), uploads.get('a')?.status, uploads.clear()]).toEqual([0, 0, 'failed', 0]);
  });
});

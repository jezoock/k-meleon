// Enter, Backspace, the "/" menu, the settings and the keys of the history, without the DOM.

import { describe, expect, it } from 'vitest';
import { createBlockModel, createBlockTypeRegistry, defineBlockType, registerBaseBlockTypes } from '../../core/blocks';
import type { Block, BlockModel, BlockTree } from '../../core/blocks';
import type { AttrSpec } from '../../core/schema';
import type { CaretContext } from '../../engine';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { backspacePlan, enterPlan, previousOf } from './across';
import type { EnterPlan } from './across';
import { historyKey } from './keys';
import { readSetting, settingFields } from './settings';
import { filterSlash, MAX_SLASH_QUERY, slashQuery, slashTypes } from './slash';

const p = (text: string, type = 'paragraph') => `<!-- km:${type} -->\n${text}\n<!-- /km:${type} -->`;
const column = (...content: string[]) => `<!-- km:column -->\n${content.map(item => `${item}\n`).join('')}<!-- /km:column -->`;
const columns = (...items: string[]) => `<!-- km:columns -->\n${items.join('\n')}\n<!-- /km:columns -->`;

const read = (value: string, model: BlockModel = fixtureModel()) => ({ model, tree: model.parse(value).tree });
const idOf = (tree: BlockTree, path: number[]): string => {
  let blocks: readonly Block[] = tree.blocks;
  let block: Block | undefined;
  for (const index of path) {
    block = blocks[index];
    blocks = block.kind === 'container' ? block.children : [];
  }
  return (block as Block).id;
};

/** `enterPlan()` where it makes a block or leaves Enter to the editor: `'nothing'` is read apart. */
const enter = (...args: Parameters<typeof enterPlan>) => enterPlan(...args) as EnterPlan | undefined;

const caret = (context: Partial<CaretContext>): CaretContext => ({
  selection: { anchor: 1, head: 1 },
  atFreeEnd: false,
  atFreeStart: false,
  empty: false,
  line: undefined,
  ...context,
});

describe('the block before another one in reading order', () => {
  it('is the block read before it that is not around it', () => {
    const { tree } = read([p('A'), columns(column(p('B')), column(p('C')))].join('\n'));
    expect(previousOf(tree, idOf(tree, [0]))).toBeUndefined();
    expect(previousOf(tree, idOf(tree, [1]))?.id).toBe(idOf(tree, [0]));
    // The first block of a column: what is before its containers.
    expect(previousOf(tree, idOf(tree, [1, 0, 0]))?.id).toBe(idOf(tree, [0]));
    // The first block of the second column: the last one of the first.
    expect(previousOf(tree, idOf(tree, [1, 1, 0]))?.id).toBe(idOf(tree, [1, 0, 0]));
  });
});

describe('Enter at the end of a block', () => {
  it('a paragraph after it, in its list, with its text type', () => {
    const { model, tree } = read(columns(column(p('<p>A</p>', 'paragraph {"textType":"html"}'.replace(/ .*/, '')))));
    const plan = enter(model, tree, idOf(tree, [0, 0, 0]), caret({ atFreeEnd: true }));
    expect(plan?.operation).toMatchObject({ op: 'insert', parent: idOf(tree, [0, 0]), index: 1 });
    expect(plan?.block).toMatchObject({ type: 'paragraph', kind: 'text', value: '' });
  });

  it('after a heading, a paragraph of the default text type when the heading’s is not one of the paragraph’s', () => {
    const { model, tree } = read(p('# Title', 'heading'));
    const heading = tree.blocks[0];
    const plan = enter(model, tree, heading.id, caret({ atFreeEnd: true }));
    expect(plan?.block.type).toBe('paragraph');
  });

  it('is the editor’s elsewhere, and where no text block may go', () => {
    const { model, tree } = read(p('A'));
    expect(enter(model, tree, tree.blocks[0].id, caret({ atFreeEnd: false }))).toBeUndefined();
    const registry = createBlockTypeRegistry([
      defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } }),
      defineBlockType({ name: 'quote', label: 'Quote', text: { defaultType: 'plain' } }),
      defineBlockType({ name: 'boxed', label: 'Box', container: { types: ['quote'] } }),
    ]);
    const boxed = read(`<!-- km:boxed -->\n${p('A', 'quote')}\n<!-- /km:boxed -->`, createBlockModel({ registry }));
    // Where no paragraph may go, the first text type that may.
    expect(enter(boxed.model, boxed.tree, idOf(boxed.tree, [0, 0]), caret({ atFreeEnd: true }))?.block.type).toBe('quote');
    const full = createBlockModel({
      registry: createBlockTypeRegistry([
        defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } }),
        defineBlockType({ name: 'quote', label: 'Quote', text: { defaultType: 'plain' } }),
        defineBlockType({ name: 'boxed', label: 'Box', container: { types: ['quote'], max: 1 } }),
      ]),
    });
    const one = read(`<!-- km:boxed -->\n${p('A', 'quote')}\n<!-- /km:boxed -->`, full);
    expect(enter(one.model, one.tree, idOf(one.tree, [0, 0]), caret({ atFreeEnd: true }))).toBeUndefined();
  });
});

describe('Enter in the empty last block of a container', () => {
  const registry = createBlockTypeRegistry([
    defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } }),
    defineBlockType({ name: 'acme/box', label: 'Box', container: { types: ['paragraph'] } }),
    defineBlockType({ name: 'acme/pair', label: 'Pair', container: { types: ['paragraph'], min: 2 } }),
    defineBlockType({ name: 'acme/sealed', label: 'Sealed', container: { types: ['acme/box'] } }),
  ]);
  const model = createBlockModel({ registry });
  const box = (name: string, ...content: string[]) => `<!-- km:${name} -->\n${content.join('\n')}\n<!-- /km:${name} -->`;
  const empty = p('');
  const on = (value: string, path: number[]) => {
    const { tree } = read(value, model);
    return { tree, plan: enter(model, tree, idOf(tree, path), caret({ atFreeEnd: true, empty: true })) };
  };

  it('leaves a container of the page: a paragraph after it', () => {
    const { tree, plan } = on(box('acme/box', p('a'), empty), [0, 1]);
    expect(plan?.operation).toMatchObject([
      { op: 'remove', id: idOf(tree, [0, 1]) },
      { op: 'insert', parent: null, index: 1 },
    ]);
  });

  it.each([
    ['its only block, which the container stays around', box('acme/box', empty), [0, 0]],
    ['a block that is not the last', box('acme/box', empty, p('a')), [0, 0]],
    ['a container that would go under its min', box('acme/pair', p('a'), empty), [0, 1]],
    ['one that nothing may follow where it is', box('acme/sealed', box('acme/box', p('a'), empty)), [0, 0, 1]],
  ])('adds a block as anywhere else for %s', (_what, value, path) => {
    const { tree, plan } = on(value, path);
    expect(plan?.operation).toMatchObject({ op: 'insert', parent: idOf(tree, path.slice(0, -1)), index: path[path.length - 1] + 1 });
  });
});

describe('Backspace in an empty first block at the top of the page, in a container that must keep it', () => {
  it('removes nothing, and goes to the block after', () => {
    const registry = createBlockTypeRegistry([
      defineBlockType({ name: 'note', label: 'Note', text: { defaultType: 'plain' } }),
      defineBlockType({ name: 'pair', label: 'Pair', container: { types: ['note'], min: 2 } }),
    ]);
    const model = createBlockModel({ registry, defaultBlock: 'note' });
    const tree = model.parse(`<!-- km:pair -->\n${p('', 'note')}\n${p('b', 'note')}\n<!-- /km:pair -->`).tree;
    const plan = backspacePlan(model, tree, idOf(tree, [0, 0]), caret({ atFreeStart: true, atFreeEnd: true, empty: true }));
    expect(plan).toMatchObject({ kind: 'move', next: { id: idOf(tree, [0, 1]) } });
  });
});

describe('Enter in the middle of a text', () => {
  const content = () => ({ before: 'A', after: 'B' });
  const base = () => {
    const registry = createBlockTypeRegistry();
    registerBaseBlockTypes(registry);
    return createBlockModel({ registry });
  };

  it('splits the block: its first part stays, the second is of its type and attributes, after it', () => {
    const { model, tree } = read(columns(column('<!-- km:heading {"level":3} -->\nAB\n<!-- /km:heading -->')), base());
    const id = idOf(tree, [0, 0, 0]);
    const plan = enter(model, tree, id, caret({ split: 'within' }), undefined, content);
    expect(plan).toMatchObject({ splits: true, block: { type: 'heading', textType: 'plain', attrs: { level: 3 }, value: 'B' } });
    expect(plan?.operation).toMatchObject([
      { op: 'setText', id, value: 'A' },
      { op: 'insert', parent: idOf(tree, [0, 0]), index: 1 },
    ]);
  });

  it('splits an item of a list in two items', () => {
    const { model, tree } = read(`<!-- km:list -->\n${p('AB', 'list-item')}\n<!-- /km:list -->`, base());
    expect(enter(model, tree, idOf(tree, [0, 0]), caret({ split: 'within' }), undefined, content)?.block.type).toBe('list-item');
  });

  it('stays as it was where the type is not offered, its container is full, or the content cannot split', () => {
    const { model, tree } = read(`${p('AB')}\n${p('CD', 'heading')}`, base());
    const paragraph = idOf(tree, [0]);
    const heading = idOf(tree, [1]);
    const none = () => false;
    expect(enter(model, tree, paragraph, caret({ split: 'within' }), none, content)).toBeUndefined();
    expect(enterPlan(model, tree, heading, caret({ split: 'within' }), none, content)).toBe('nothing');
    expect(enter(model, tree, paragraph, caret({ split: 'within' }), undefined, () => undefined)).toBeUndefined();
    const full = createBlockModel({
      registry: createBlockTypeRegistry([
        defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } }),
        defineBlockType({ name: 'acme/one', label: 'One', container: { types: ['paragraph'], max: 1 } }),
      ]),
    });
    const one = read(`<!-- km:acme/one -->\n${p('AB')}\n<!-- /km:acme/one -->`, full);
    expect(enter(one.model, one.tree, idOf(one.tree, [0, 0]), caret({ split: 'within' }), undefined, content)).toBeUndefined();
  });

  it('at the very start, puts an empty block before and leaves the caret', () => {
    const { model, tree } = read(p('Title', 'heading'), base());
    const plan = enter(model, tree, tree.blocks[0].id, caret({ split: 'start' }));
    expect(plan).toMatchObject({ stays: true, operation: { op: 'insert', parent: null, index: 0 }, block: { type: 'paragraph', value: '' } });
    const list = read(`<!-- km:list -->\n${p('A', 'list-item')}\n<!-- /km:list -->`, base());
    expect(enter(list.model, list.tree, idOf(list.tree, [0, 0]), caret({ split: 'start' }))?.block.type).toBe('list-item');
  });
});

describe('Backspace in the only block of a container, empty', () => {
  const registry = createBlockTypeRegistry([
    defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } }),
    defineBlockType({
      name: 'acme/box',
      label: 'Box',
      attrs: { tone: { type: 'string', values: ['info', 'danger'], default: 'info' }, title: { type: 'string', default: '' } },
      container: { types: ['paragraph'], min: 1 },
    }),
  ]);
  const model = createBlockModel({ registry });
  const plan = (attrs: string) => {
    const { tree } = read(`${p('A')}\n<!-- km:acme/box${attrs} -->\n${p('')}\n<!-- /km:acme/box -->`, model);
    return { tree, plan: backspacePlan(model, tree, idOf(tree, [1, 0]), caret({ atFreeStart: true, empty: true })) };
  };

  it('turns a container of the page that says nothing into a paragraph', () => {
    const { tree, plan: result } = plan('');
    expect(result).toMatchObject({ kind: 'unwrap', operation: { op: 'replace', id: idOf(tree, [1]) }, block: { type: 'paragraph' } });
  });

  it.each([' {"tone":"danger"}', ' {"title":"Stop"}'])('keeps one whose attributes say something (%s)', attrs => {
    expect(plan(attrs).plan?.kind).toBe('move');
  });
});

describe('Backspace at the start of a block', () => {
  const start = (value: string, path: number[], context: Partial<CaretContext> = {}) => {
    const { model, tree } = read(value);
    return { tree, plan: backspacePlan(model, tree, idOf(tree, path), caret({ atFreeStart: true, ...context })) };
  };

  it('removes an empty block, and goes to the one before', () => {
    const { tree, plan } = start(`${p('A')}\n${p('')}`, [1], { empty: true });
    expect(plan).toMatchObject({ kind: 'delete', operation: { op: 'remove', id: idOf(tree, [1]) }, previous: { id: idOf(tree, [0]) } });
  });

  it('joins a text block beside it, of the same text type', () => {
    const { tree, plan } = start(`${p('A')}\n${p('B')}`, [1]);
    expect(plan).toMatchObject({ kind: 'join', into: { id: idOf(tree, [0]) }, block: { id: idOf(tree, [1]) } });
    // A heading and a paragraph of the same text type join: the block before keeps its type.
    expect(start(`${p('# A', 'heading')}\n${p('B')}`, [1]).plan?.kind).toBe('join');
  });

  it('joins back two parts of a split, whose attributes are the same', () => {
    const h3 = (text: string) => `<!-- km:heading {"level":3} -->\n${text}\n<!-- /km:heading -->`;
    expect(start(`${h3('A')}\n${h3('B')}`, [1]).plan?.kind).toBe('join');
  });

  it('does not join a block whose attributes it would lose', () => {
    expect(start(`${p('A')}\n<!-- km:heading {"level":3} -->\nB\n<!-- /km:heading -->`, [1]).plan?.kind).toBe('move');
    // Into it: the block before keeps its attributes.
    expect(start(`<!-- km:heading {"level":3} -->\nA\n<!-- /km:heading -->\n${p('B')}`, [1]).plan?.kind).toBe('join');
  });

  it('only goes to the block before when the two cannot join', () => {
    // Another text type.
    const html = `<!-- km:paragraph {"textType":"html"} -->\n<p>A</p>\n<!-- /km:paragraph -->`;
    expect(start(`${html}\n${p('B')}`, [1]).plan?.kind).toBe('move');
    // Not a text block.
    expect(start(`<!-- km:separator /-->\n${p('B')}`, [1]).plan?.kind).toBe('move');
    // Not beside it: the first block of a column.
    expect(start(`${p('A')}\n${columns(column(p('B')))}`, [1, 0, 0]).plan?.kind).toBe('move');
  });

  it('is the editor’s elsewhere, and at the first block', () => {
    expect(start(p('A'), [0]).plan).toBeUndefined();
    const { model, tree } = read(`${p('A')}\n${p('B')}`);
    expect(backspacePlan(model, tree, idOf(tree, [1]), caret({}))).toBeUndefined();
  });
});

describe('the "/" menu', () => {
  it('reads the filter of a line that starts with "/"', () => {
    expect([slashQuery('/'), slashQuery('/hea'), slashQuery('a/'), slashQuery(undefined), slashQuery('')]).toEqual(['', 'hea', undefined, undefined, undefined]);
    expect(slashQuery(`/${'a'.repeat(MAX_SLASH_QUERY)}`)).toHaveLength(MAX_SLASH_QUERY);
    expect(slashQuery(`/${'a'.repeat(MAX_SLASH_QUERY + 1)}`)).toBeUndefined();
  });

  it('offers what may take the place of the block, or else go after it', () => {
    const { model, tree } = read(columns(column(p('/'))));
    const types = slashTypes(model, tree, idOf(tree, [0, 0, 0]));
    expect(types.map(entry => entry.type)).toContain('heading');
    expect(types.every(entry => entry.replace)).toBe(true);
    // A column is only in columns.
    expect(types.map(entry => entry.type)).not.toContain('column');
  });

  it('keeps the entries whose label or name holds the filter, without case and accents, the starts first', () => {
    const entries = [
      { type: 'paragraph', label: 'Paragraphe' },
      { type: 'heading', label: 'Titre' },
      { type: 'separator', label: 'Séparateur' },
      { type: 'acme/pull-quote', label: 'Exergue' },
    ];
    const kept = (query: string) => filterSlash(entries, query).map(entry => entry.type);
    expect(kept('')).toEqual(['paragraph', 'heading', 'separator', 'acme/pull-quote']);
    expect(kept('SEPA')).toEqual(['separator']);
    expect(kept('quote')).toEqual(['acme/pull-quote']);
    expect(kept('head')).toEqual(['heading']);
    expect(kept('ra')).toEqual(['paragraph', 'separator']);
    expect(kept('teu')).toEqual(['separator']);
    expect(kept('zzz')).toEqual([]);
  });
});

describe('the settings of a block', () => {
  const attrs: Record<string, AttrSpec> = {
    level: { type: 'number', default: 2, values: [1, 2, 3] },
    title: { type: 'string', default: '' },
    href: { type: 'string', default: '', format: 'url' },
    wide: { type: 'boolean', default: false },
    count: { type: 'number', default: 1 },
    id: { type: 'string' },
    data: { type: 'json', default: null },
  };
  const type = defineBlockType({ name: 'box', label: 'Box', attrs });

  it('a field for each attribute, after its spec', () => {
    const fields = settingFields(type, { level: 3, title: 'T', href: 'https://a.example/', wide: true, count: 4, id: 'x', data: { a: 1 } });
    expect(fields.map(field => [field.name, field.kind, field.text, field.required])).toEqual([
      ['level', 'select', '2', false],
      ['title', 'text', 'T', false],
      ['href', 'url', 'https://a.example/', false],
      ['wide', 'checkbox', 'true', false],
      ['count', 'number', '4', false],
      ['id', 'text', 'x', true],
      ['data', 'json', '{"a":1}', false],
    ]);
    expect(fields[3].checked).toBe(true);
    expect(settingFields(undefined, {})).toEqual([]);
  });

  it('reads what a field holds as a value of its attribute', () => {
    expect(readSetting(attrs.level, '0')).toEqual({ ok: true, value: 1 });
    expect(readSetting(attrs.wide, true)).toEqual({ ok: true, value: true });
    expect(readSetting(attrs.count, ' 2,5 ')).toEqual({ ok: true, value: 2.5 });
    expect(readSetting(attrs.count, '')).toEqual({ ok: true, value: 1 });
    expect(readSetting(attrs.title, '')).toEqual({ ok: true, value: '' });
    expect(readSetting(attrs.data, '[1]')).toEqual({ ok: true, value: [1] });
    expect(readSetting(attrs.href, '/page')).toEqual({ ok: true, value: '/page' });
  });

  it('refuses what the model would refuse', () => {
    expect(readSetting(attrs.href, 'javascript:alert(1)')).toEqual({ ok: false, error: 'urlInvalid' });
    expect(readSetting(attrs.href, ' JavaScript:alert(1)')).toEqual({ ok: false, error: 'urlInvalid' });
    expect(readSetting(attrs.count, 'many')).toEqual({ ok: false, error: 'blockSettingInvalid' });
    expect(readSetting(attrs.level, '9')).toEqual({ ok: false, error: 'required' });
    expect(readSetting(attrs.id, '')).toEqual({ ok: false, error: 'required' });
    expect(readSetting(attrs.data, '{')).toEqual({ ok: false, error: 'blockSettingInvalid' });
  });
});

describe('the keys of the history', () => {
  const key = (name: string, modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}) => ({
    key: name,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  });

  it('Mod-z undoes, Mod-Shift-z and Mod-y redo', () => {
    expect(historyKey(key('z', { ctrlKey: true }), false)).toBe('undo');
    expect(historyKey(key('Z', { ctrlKey: true, shiftKey: true }), false)).toBe('redo');
    expect(historyKey(key('y', { ctrlKey: true }), false)).toBe('redo');
    expect(historyKey(key('z', { metaKey: true }), true)).toBe('undo');
  });

  it('nothing else: without Mod, with Alt, or with the key of another platform', () => {
    expect(historyKey(key('z'), false)).toBeUndefined();
    expect(historyKey(key('z', { metaKey: true }), false)).toBeUndefined();
    expect(historyKey(key('z', { ctrlKey: true }), true)).toBeUndefined();
    expect(historyKey(key('z', { ctrlKey: true, altKey: true }), false)).toBeUndefined();
    expect(historyKey(key('y', { ctrlKey: true, shiftKey: true }), false)).toBeUndefined();
  });

  it('on a layout without Latin letters, is the letter of the key pressed', () => {
    const ru = (char: string, keyCode: number, code: string, shiftKey = false) => historyKey({ key: char, keyCode, code, ctrlKey: true, shiftKey }, false);
    expect(ru('я', 90, 'KeyZ')).toBe('undo');
    expect(ru('Я', 90, 'KeyZ', true)).toBe('redo');
    expect(ru('н', 89, 'KeyY')).toBe('redo');
    expect(ru('я', 0, 'KeyZ')).toBe('undo');
    expect(ru('ф', 65, 'KeyA')).toBeUndefined();
    // Dvorak: ";" where QWERTY has Z, and Z elsewhere.
    expect(ru(';', 186, 'KeyZ')).toBeUndefined();
    expect(ru('z', 90, 'Slash')).toBe('undo');
  });
});

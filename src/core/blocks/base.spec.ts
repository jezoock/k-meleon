// The base block types: their definitions, and a value of all of them read and written back.

import { describe, expect, it } from 'vitest';
import { BASE_BLOCK_TYPES, createBlockModel, createBlockTypeRegistry, registerBaseBlockTypes } from '.';
import type { Block } from '.';
import { withBaseBlockTypes } from './base';

const model = createBlockModel({ registry: createBlockTypeRegistry(BASE_BLOCK_TYPES) });
const types = (blocks: readonly Block[]): unknown[] => blocks.map(block => (block.kind === 'container' ? [block.type, types(block.children)] : block.type));
const create = (type: string) => {
  const result = model.createBlock(type);
  if (result.ok === false) throw new Error(result.error.message);
  return result.block;
};

const VALUE = [
  '<!-- km:heading {"level":3} -->\nTitle\n<!-- /km:heading -->',
  '<!-- km:list {"ordered":true,"start":2} -->\n<!-- km:list-item -->\nOne\n<!-- /km:list-item -->\n<!-- /km:list -->',
  '<!-- km:quote {"citation":"Ada"} -->\n<!-- km:paragraph -->\nQ\n<!-- /km:paragraph -->\n<!-- /km:quote -->',
  '<!-- km:code {"language":"js"} -->\n  let a;\n\n<!-- /km:code -->',
  '<!-- km:columns -->\n<!-- km:column -->\n<!-- km:image {"src":"/a.png","alt":"A","width":4} /-->\n<!-- /km:column -->\n<!-- km:column -->\n<!-- km:separator /-->\n<!-- /km:column -->\n<!-- /km:columns -->',
].join('\n');

describe('the base block types', () => {
  it('read a value of all of them, and write it back', () => {
    const { tree, losses } = model.parse(VALUE);
    expect(losses).toEqual([]);
    expect(types(tree.blocks)).toEqual([
      'heading',
      ['list', ['list-item']],
      ['quote', ['paragraph']],
      'code',
      [
        'columns',
        [
          ['column', ['image']],
          ['column', ['separator']],
        ],
      ],
    ]);
    expect(model.serialize(tree)).toBe(VALUE);
    expect(model.fromJSON(model.toJSON(tree))).toMatchObject({ ok: true });
  });

  it('a new block has what it needs', () => {
    expect(types([create('list'), create('quote'), create('columns')])).toEqual([
      ['list', ['list-item']],
      ['quote', ['paragraph']],
      [
        'columns',
        [
          ['column', []],
          ['column', []],
        ],
      ],
    ]);
    expect(create('heading').kind === 'text' && create('heading')).toMatchObject({ textType: 'plain', attrs: { level: 2 } });
    expect(create('image')).toMatchObject({ kind: 'leaf', attrs: { src: '', alt: '', caption: '', width: null, height: null } });
    expect(create('separator').kind).toBe('leaf');
    expect(create('code')).toMatchObject({ kind: 'text', textType: 'plain' });
  });

  it('refuse what does not go where', () => {
    const { tree } = model.parse(VALUE);
    const columns = tree.blocks[4];
    const column = columns.kind === 'container' ? columns.children[0] : undefined;
    for (const [type, parent] of [
      ['columns', column?.id],
      ['column', null],
      ['list-item', null],
      ['paragraph', tree.blocks[1].id],
    ] as const)
      expect(model.apply(tree, { op: 'insert', parent: parent as string | null, index: 0, block: create(type) }).ok).toBe(false);
  });

  it('keep an image URL only when it is safe', () => {
    for (const src of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'blob:https://a/b']) {
      const { tree, losses } = model.parse(`<!-- km:image ${JSON.stringify({ src })} /-->`);
      expect(tree.blocks[0]).toMatchObject({ attrs: { src: '' } });
      expect(losses).toHaveLength(1);
    }
  });

  it('are registered, or read through, only where a name is free', () => {
    const registry = createBlockTypeRegistry();
    const view = withBaseBlockTypes(registry);
    expect(view.has('heading') && view.get('heading')?.label).toBe('Heading');
    expect(view.names()).toEqual(BASE_BLOCK_TYPES.map(type => type.name));
    expect(registry.names()).toEqual([]);
    registerBaseBlockTypes(registry);
    registerBaseBlockTypes(registry);
    expect(registry.names()).toEqual(view.names());
  });
});

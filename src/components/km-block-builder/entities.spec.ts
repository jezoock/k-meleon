import { describe, expect, it } from 'vitest';
import { createBlockModel, createBlockTypeRegistry, registerBaseBlockTypes, walkBlocks } from '../../core/blocks';
import { readEntities } from '../../core/read-entities';
import { createTextTypeRegistry } from '../../core/registry';
import type { TextType } from '../../core/text-type';
import { html } from '../../types/html';
import { markdown } from '../../types/markdown';
import { entitiesOfBlocks } from './entities';

// The entities of a page of blocks (`<km-block-builder>.getEntities()`), from the model; and the recipe of
// docs/guides/autocomplete.md for a server, which gives the same.

const VALUE = `<!-- km:paragraph {"textType":"markdown"} -->
Hi [@Léa](km:user/42)
<!-- /km:paragraph -->
<!-- km:quote -->
<!-- km:paragraph {"textType":"html"} -->
<p><span data-km-entity="user" data-id="9">@Paul</span></p>
<!-- /km:paragraph -->
<!-- /km:quote -->
<!-- km:paragraph -->
[@Plain](km:user/1)
<!-- /km:paragraph -->
<!-- km:acme/gallery -->
[@Hidden](km:user/2)
<!-- /km:acme/gallery -->`;

const EXPECTED = [
  { kind: 'user', id: '42', label: '@Léa' },
  { kind: 'user', id: '9', label: '@Paul' },
];

const tree = () => {
  const registry = createBlockTypeRegistry();
  registerBaseBlockTypes(registry);
  return createBlockModel({ registry }).parse(VALUE).tree;
};

describe('entitiesOfBlocks', () => {
  it('reads the text blocks in order, containers included, loading their text types; not an opaque block', async () => {
    const types = createTextTypeRegistry();
    types.register('markdown', async () => ({ default: markdown }));
    types.register('html', async () => ({ default: html }));
    expect(await entitiesOfBlocks(tree(), types)).toEqual(EXPECTED);
  });

  it('leaves out the blocks of a type that cannot be loaded', async () => {
    const types = createTextTypeRegistry();
    types.register('markdown', async () => ({ default: markdown }));
    types.register('html', async () => Promise.reject(new Error('offline')));
    expect(await entitiesOfBlocks(tree(), types)).toEqual([EXPECTED[0]]);
  });

  it('gives what the recipe of the guide gives on a server', () => {
    const textTypes: Record<string, TextType> = { html, markdown };
    const mentioned: unknown[] = [];
    walkBlocks(tree().blocks, block => {
      const type = block.kind === 'text' && textTypes[block.textType];
      if (type) mentioned.push(...readEntities(type, block.value));
    });
    expect(mentioned).toEqual(EXPECTED);
  });
});

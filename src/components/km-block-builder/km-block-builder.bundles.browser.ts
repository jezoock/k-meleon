// A host that registers the base block types itself, from `k-meleon/blocks` (KM-33): that entry is a bundle of its own, with
// its own copy of the types. The builder still knows them for the base ones. A file of its own: its registry is then made and
// filled by that bundle before any builder.

import { beforeAll, describe, expect, it } from 'vitest';
import { item, mountBuilder } from '../../../test/helpers/block-builder';

beforeAll(async () => {
  const address = '/dist/blocks/index.js';
  const blocks = (await import(/* @vite-ignore */ address)) as typeof import('../../core/blocks');
  blocks.registerBaseBlockTypes(blocks.getBlockTypeRegistry());
});

describe('the base block types of another bundle of the package', () => {
  it('have all the base blocks have', async () => {
    const builder = await mountBuilder(
      ['<!-- km:heading {"level":3} -->\nT\n<!-- /km:heading -->', '<!-- km:image /-->', '<!-- km:separator /-->', '<!-- km:code -->\nx\n<!-- /km:code -->'].join('\n'),
    );
    expect(item(builder, 0).classList.contains('--level-3')).toBe(true);
    expect(item(builder, 1).textContent).toContain('No image yet.');
    expect(item(builder, 2).querySelector('hr')).not.toBeNull();
    expect(item(builder, 3).querySelector('km-editor')?.getAttribute('spellcheck')).toBe('false');
  });
});

// Block types written against the block model (KM-31), to test it: a stand-in for the base blocks of KM-33, small but with
// every rule. Test-only: not in the build.
//
// - `paragraph`: a text block of plain, Markdown or HTML text;
// - `heading`: a text block with a `level` from 1 to 6;
// - `separator`: a leaf without attributes (written self-closing);
// - `columns`: a layout container of 2 to 4 `column`;
// - `column`: a layout container of content blocks (not layout ones), only in `columns`;
// - `image`: a leaf with a URL `src` (safe URLs only; empty until the host uploads one) and an `alt` text.

import { createBlockModel, createBlockTypeRegistry, defineBlockType } from '../../../src/core/blocks';
import type { BlockModelOptions } from '../../../src/core/blocks';

export const paragraph = defineBlockType({
  name: 'paragraph',
  label: 'Paragraph',
  text: { defaultType: 'plain', types: ['plain', 'markdown', 'html'] },
});

export const heading = defineBlockType({
  name: 'heading',
  label: 'Heading',
  attrs: { level: { type: 'number', default: 2, values: [1, 2, 3, 4, 5, 6] } },
  text: { defaultType: 'plain', types: ['plain', 'markdown'] },
});

export const separator = defineBlockType({ name: 'separator', label: 'Separator' });

export const columns = defineBlockType({
  name: 'columns',
  label: 'Columns',
  groups: ['layout'],
  container: { types: ['column'], min: 2, max: 4 },
});

export const column = defineBlockType({
  name: 'column',
  label: 'Column',
  groups: ['layout'],
  container: { groups: ['content'] },
  parents: ['columns'],
});

export const image = defineBlockType({
  name: 'image',
  label: 'Image',
  attrs: {
    src: { type: 'string', format: 'url', default: '' },
    alt: { type: 'string', format: 'line', default: '' },
  },
});

/** Every fixture. */
export const blockTypes = [paragraph, heading, separator, columns, column, image];

/** A registry of the fixtures, apart from the page's. */
export const fixtureRegistry = () => createBlockTypeRegistry(blockTypes);

/** A model over the fixtures. */
export const fixtureModel = (options: BlockModelOptions = {}) => createBlockModel({ registry: fixtureRegistry(), ...options });

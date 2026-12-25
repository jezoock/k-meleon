// The base block types (KM-33, docs/adr/0009-base-blocks.md): paragraph, heading, list and list-item, quote, code,
// separator, columns and column, image. Data only, written with `defineBlockType()`: no DOM, no Stencil, so that a server
// reads, checks and renders values with the same types as the builder. `<km-block-builder>` registers those of them whose
// name the page has not taken; `renderBlocksToHtml()` falls back on them the same way. They are not built into the registry:
// a page may register its own type of any of these names, before or after. That type gets none of what the base one of its
// name has in the builder and in the static HTML (the mark of define.ts tells them apart).

import { defineBlockType, markBaseBlockType } from './define';
import type { BlockType, BlockTypeName, BlockTypeRegistry, BlockTypeSpec } from './types';

const baseBlockType = <const T extends BlockTypeSpec>(spec: T): T & BlockType => defineBlockType(markBaseBlockType(spec));

/** A text block of any text type, plain by default: the block of text outside delimiters. */
export const paragraph = baseBlockType({
  name: 'paragraph',
  label: 'Paragraph',
  text: { defaultType: 'plain' },
});

/** A title of level 1 to 6. */
export const heading = baseBlockType({
  name: 'heading',
  label: 'Heading',
  attrs: { level: { type: 'number', default: 2, values: [1, 2, 3, 4, 5, 6] } },
  text: { defaultType: 'plain' },
});

/** A list, ordered or not: a container of items, one text per item. Lists do not nest in V3 (an item takes no block). */
export const list = baseBlockType({
  name: 'list',
  label: 'List',
  attrs: {
    ordered: { type: 'boolean', default: false },
    start: { type: 'number', default: 1 },
  },
  container: { types: ['list-item'], min: 1 },
});

/** An item of a list: a text. */
export const listItem = baseBlockType({
  name: 'list-item',
  label: 'List item',
  parents: ['list'],
  text: { defaultType: 'plain' },
});

/** A quotation: blocks of text, and who said them. */
export const quote = baseBlockType({
  name: 'quote',
  label: 'Quote',
  attrs: { citation: { type: 'string', format: 'line', default: '' } },
  container: { types: ['paragraph', 'heading', 'list', 'code'], min: 1 },
});

/** Preformatted code: plain text only, its language one token (`js`). */
export const code = baseBlockType({
  name: 'code',
  label: 'Code',
  attrs: { language: { type: 'string', format: 'token', default: '' } },
  text: { defaultType: 'plain', types: ['plain'] },
});

/** A thematic break. */
export const separator = baseBlockType({ name: 'separator', label: 'Separator' });

/** Two to four columns side by side. In the group `layout`: a column does not take them, so columns do not nest. */
export const columns = baseBlockType({
  name: 'columns',
  label: 'Columns',
  groups: ['layout'],
  container: { types: ['column'], min: 2, max: 4 },
});

/** One column of `columns`: any block of content. */
export const column = baseBlockType({
  name: 'column',
  label: 'Column',
  groups: ['layout'],
  parents: ['columns'],
  container: { groups: ['content'] },
});

/** An image the host serves: `src` is a safe URL (empty until there is one), never the bytes (`data:` is refused). */
export const image = baseBlockType({
  name: 'image',
  label: 'Image',
  attrs: {
    src: { type: 'string', format: 'url', default: '' },
    alt: { type: 'string', format: 'line', default: '' },
    caption: { type: 'string', format: 'line', default: '' },
    width: { type: 'number', default: null },
    height: { type: 'number', default: null },
  },
});

/** The base block types, in the order the menus of the builder offer them. */
export const BASE_BLOCK_TYPES: readonly BlockType[] = Object.freeze([paragraph, heading, list, listItem, quote, code, image, separator, columns, column]);

/**
 * Registers the base block types in a registry (the page's, or a server's) where it has none of their names: a type
 * registered under the same name, before or after, is the one used.
 */
export const registerBaseBlockTypes = (registry: BlockTypeRegistry): void => {
  for (const type of BASE_BLOCK_TYPES) if (!registry.has(type.name)) registry.register(type);
};

const base: ReadonlyMap<BlockTypeName, BlockType> = new Map(BASE_BLOCK_TYPES.map(type => [type.name, type]));

/**
 * A registry read through to the base types: what `registry` has, else the base type of the name. The registry is not
 * changed, so that reading a value (a server, `renderBlocksToHtml()`) registers nothing on the page.
 */
export const withBaseBlockTypes = (registry: BlockTypeRegistry): BlockTypeRegistry => ({
  register: type => registry.register(type),
  has: name => registry.has(name) || base.has(name),
  get: name => registry.get(name) ?? base.get(name),
  names: () => [...new Set([...registry.names(), ...base.keys()])],
});

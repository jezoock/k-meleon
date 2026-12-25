// `renderBlocksToHtml()`: a tree of blocks as static HTML (docs/adr/0009-base-blocks.md, "Static HTML"), which a host stores
// beside the value to show a page without k-meleon. A value is untrusted input, and so is what this writes it as:
//
// - every type draws a structure of elements and texts (nodes.ts), never markup: one function writes it, with an allow-list
//   of elements and attributes, checked URLs and everything escaped;
// - the source of a block that cannot be read (opaque) or drawn is never markup: left out, or written as escaped text;
// - the walk of the tree is iterative and linear, bounded by the depth and number of blocks of a tree.
//
// The table of the renderers of the base types is internal. A type of the page says how it is written with `render.html` of
// its definition (docs/adr/0010-custom-block-types.md), whose result is read by custom.ts and written as the others.

import type { JsonValue } from '../../document';
import type { ContentLoss } from '../../editor';
import { readValue } from '../../format';
import type { TextTypeRegistry } from '../../registry';
import type { TextType } from '../../text-type';
import { isSafeUrl } from '../../url';
import { withBaseBlockTypes } from '../base';
import { isBaseBlockType } from '../define';
import { lossCollector, parseBlocks, serializeBlock } from '../format';
import type { LossReport } from '../attrs';
import { MAX_BLOCKS, MAX_DEPTH, hasOwn } from '../limits';
import { getBlockTypeRegistry } from '../registry';
import { treeOf } from '../tree';
import type { Block, BlockAttrs, BlockTree, BlockTypeRegistry, ContainerBlock, TextBlock } from '../types';
import { drawn, htmlInput, renderingAttrs } from './custom';
import type { Held } from './custom';
import { classPart, element, writeHtml } from './nodes';
import type { HtmlElement, HtmlNode } from './nodes';
import { codeElement, documentBlocks, documentInline, headingLevel, markBudget, plainLines } from './text';

/** The text of a text block, for its renderer: read by its text type when it is asked for. */
interface StaticText {
  /** As blocks (paragraphs, lists…). */
  blocks(): HtmlNode[];
  /** As inline content, for an element that holds text only. */
  inline(): HtmlNode[];
}

/**
 * How the blocks of a type are written: the structure for a block, from its attributes and what it holds. Attributes are
 * what the tree has, checked by nothing here: each is read as untrusted.
 */
interface StaticRenderer {
  /** A text block whose source is written as it is (code): its text type is not needed. */
  source?(attrs: BlockAttrs, source: string): HtmlNode[];
  text?(attrs: BlockAttrs, text: StaticText): HtmlNode[];
  /** `children`: what each block of the container wrote. */
  container?(attrs: BlockAttrs, children: HtmlNode[][]): HtmlNode[];
  leaf?(attrs: BlockAttrs): HtmlNode[];
}

const flat = (lists: readonly HtmlNode[][]): HtmlNode[] => lists.flat();

const isElement = (node: HtmlNode | undefined, tag: string, className?: string): node is HtmlElement =>
  typeof node === 'object' && node.tag === tag && (className === undefined || node.attrs?.class === className);

const line = (value: JsonValue | undefined): string => (typeof value === 'string' ? value : '');

/** Each list of nodes as one element of a kind: as it is when it is one already, else wrapped. */
const each = (children: readonly HtmlNode[][], tag: string, className?: string): HtmlNode[] =>
  children
    .filter(nodes => nodes.length)
    .map(nodes => (nodes.length === 1 && isElement(nodes[0], tag, className) ? nodes[0] : element(tag, className ? { class: className } : undefined, nodes)));

/** A single paragraph is its content: an item of a list holds text. */
const unwrapped = (nodes: HtmlNode[]): HtmlNode[] => {
  const [first] = nodes;
  return nodes.length === 1 && isElement(first, 'p') ? (first.children ?? []) : nodes;
};

const RENDERERS: Readonly<Record<string, StaticRenderer>> = {
  'paragraph': { text: (_attrs, text) => text.blocks() },
  'heading': {
    text: (attrs, text) => {
      const content = text.inline();
      return content.length ? [element(`h${headingLevel(attrs.level, 2)}`, undefined, content)] : [];
    },
  },
  'list': {
    container: (attrs, children) => {
      const items = each(children, 'li');
      const start = attrs.start;
      if (!items.length) return [];
      return [attrs.ordered === true ? element('ol', { start: typeof start === 'number' && start !== 1 ? start : undefined }, items) : element('ul', undefined, items)];
    },
  },
  'list-item': { text: (_attrs, text) => [element('li', undefined, unwrapped(text.blocks()))] },
  'quote': {
    container: (attrs, children) => {
      const content = flat(children);
      const citation = line(attrs.citation);
      if (!content.length && !citation) return [];
      const quotation = element('blockquote', undefined, content);
      return [citation ? element('figure', { class: 'km-quote' }, [quotation, element('figcaption', undefined, [element('cite', undefined, [citation])])]) : quotation];
    },
  },
  'code': { source: (attrs, source) => (source ? [codeElement(source.replace(/\r\n?/g, '\n'), attrs.language)] : []) },
  'separator': { leaf: () => [element('hr')] },
  'columns': {
    container: (_attrs, children) => {
      const items = each(children, 'div', 'km-column');
      return [element('div', { class: `km-columns km-columns--${items.length}` }, items)];
    },
  },
  // An empty column keeps its place in its row.
  'column': { container: (_attrs, children) => [element('div', { class: 'km-column' }, flat(children))] },
  'image': {
    leaf: attrs => {
      const src = line(attrs.src);
      // An image whose URL may not be written is left out with its figure (nodes.ts checks the URL again).
      if (!src || !isSafeUrl(src)) return [];
      const size = (value: JsonValue | undefined) => (typeof value === 'number' ? value : undefined);
      const picture = element('img', { src, alt: line(attrs.alt), width: size(attrs.width), height: size(attrs.height) });
      const caption = line(attrs.caption);
      return [element('figure', { class: 'km-image' }, caption ? [picture, element('figcaption', undefined, [caption])] : [picture])];
    },
  },
};

/** The renderer of a base type; none for a type of the page, even one with a base name, whose attributes it would misread. */
const rendererOf = (registry: BlockTypeRegistry, name: string): StaticRenderer | undefined =>
  isBaseBlockType(registry.get(name)) && hasOwn(RENDERERS, name) ? RENDERERS[name] : undefined;

/** The options of `renderBlocksToHtml()`. */
export interface RenderBlocksOptions {
  /** The block types. Default: the registry of the page. The base block types stand in for the names it does not have. */
  registry?: BlockTypeRegistry;
  /**
   * The text types of the text blocks: a list of types, or a registry (whose lazy types are loaded). Default: the registry
   * of the page (`registerTextType()`), when there is one. `plain` is always known.
   */
  textTypes?: readonly TextType[] | TextTypeRegistry;
  /**
   * What is written for a block that cannot be drawn: an unknown or invalid block (opaque), a block whose text type is not
   * there, a leaf of a type with no rendering. `'omit'` (default): nothing. `'text'`: its source as escaped text, in
   * `<pre class="km-block-unknown">` (never as markup).
   */
  unknown?: 'omit' | 'text';
}

/** What `renderBlocksToHtml()` gives. */
export interface BlocksHtml {
  html: string;
  /**
   * What was not written as it is: blocks that could not be drawn (`kind: 'block'`, `fallback: 'text'` when written as
   * text), links left out of a text they were cut into many pieces of (`kind: 'mark'`) and attributes of a value dropped as
   * it was read. Names come from the value: escape them where they are shown.
   */
  losses: ContentLoss[];
}

/** The registry of text types of the page (src/default-registry.ts), when the page has made it. */
const pageTextTypes = (): TextTypeRegistry | undefined => {
  const found = (globalThis as { [key: symbol]: unknown })[Symbol.for('k-meleon.text-type-registry.v1')] as TextTypeRegistry | undefined;
  return found && typeof found.load === 'function' && typeof found.has === 'function' ? found : undefined;
};

/** The text types of the names asked, loaded; a name that is not there, or whose type does not load, is left out. */
const loadTextTypes = async (names: ReadonlySet<string>, source: RenderBlocksOptions['textTypes']): Promise<Map<string, TextType>> => {
  const found = new Map<string, TextType>();
  const registry = Array.isArray(source) ? undefined : ((source as TextTypeRegistry | undefined) ?? pageTextTypes());
  await Promise.all(
    [...names].map(async name => {
      try {
        const type = Array.isArray(source)
          ? (source as readonly TextType[]).find(candidate => candidate.name === name)
          : registry?.has(name)
            ? await registry.load(name)
            : undefined;
        if (type) found.set(name, type);
      } catch {
        // A type that does not load: its blocks are not drawn, and reported.
      }
    }),
  );
  return found;
};

/** What the walk shares. */
interface Rendering {
  registry: BlockTypeRegistry;
  types: Map<string, TextType>;
  unknown: 'omit' | 'text';
  report: LossReport;
  serialize(block: Block): string;
}

/** A block that is not drawn: reported, and written as text when asked. */
const notDrawn = (rendering: Rendering, block: Block, source: () => string): HtmlNode[] => {
  const asText = rendering.unknown === 'text';
  rendering.report('block', block.type, asText ? 'text' : undefined);
  return asText ? [element('pre', { class: 'km-block-unknown' }, [element('code', undefined, [source()])])] : [];
};

/** A function run once, and its result kept. */
const once = <T>(run: () => T): (() => T) => {
  let result: { value: T } | undefined;
  return () => (result ??= { value: run() }).value;
};

const readText = (rendering: Rendering, block: TextBlock): StaticText | undefined => {
  const value = typeof block.value === 'string' ? block.value : '';
  // The value of the plain type is its text: nothing to read.
  if (block.textType === 'plain') {
    const lines = (): HtmlNode[] => (value.trim() ? plainLines(value) : []);
    return {
      blocks: () => {
        const content = lines();
        return content.length ? [element('p', { class: 'km-text-plain' }, content)] : [];
      },
      inline: lines,
    };
  }
  const type = rendering.types.get(block.textType);
  if (!type) return undefined;
  let document;
  try {
    document = readValue(type, value, { resolveType: name => rendering.types.get(name) });
  } catch {
    // A source the syntax cannot take (nested past what it reads): the block is not drawn.
    return undefined;
  }
  // One budget for each way the text is asked for. Its losses are told once: a text asked for again (a renderer that fails
  // after it placed it, then the drawing without it) is the same text.
  let counted = false;
  const budget = () => {
    const first = !counted;
    counted = true;
    return markBudget(value.length, mark => first && rendering.report('mark', mark));
  };
  return {
    blocks: once(() => {
      const blocks = documentBlocks(type, document, budget());
      // An empty text: one empty paragraph.
      return blocks.every(node => isElement(node, 'p') && !node.children?.length) ? [] : blocks;
    }),
    inline: once(() => documentInline(type, document, budget())),
  };
};

/**
 * What the `render.html` of a type gives for a block; `null` for a type without one, and `undefined` when it failed (a
 * throw, a result that cannot be used): the block is then drawn as one of a type without it.
 */
const custom = (rendering: Rendering, block: Block, held: Held | undefined): HtmlNode[] | null | undefined => {
  const type = rendering.registry.get(block.type);
  const render = type?.render;
  if (!type || !render?.html) return null;
  const attrs = renderingAttrs(type, (block as { attrs?: unknown }).attrs);
  return attrs && drawn(input => render.html!(input), htmlInput(attrs, held), held);
};

/** A block that is not a container. */
const renderSingle = (rendering: Rendering, block: Exclude<Block, ContainerBlock>): HtmlNode[] => {
  if (block.kind === 'opaque') return notDrawn(rendering, block, () => String(block.source));
  const renderer = rendererOf(rendering.registry, block.type);
  const attrs = block.attrs ?? {};
  if (block.kind === 'leaf') {
    const own = custom(rendering, block, undefined);
    if (own) return own;
    return own === null && renderer?.leaf ? renderer.leaf(attrs) : notDrawn(rendering, block, () => rendering.serialize(block));
  }
  if (renderer?.source) return renderer.source(attrs, String(block.value));
  const text = readText(rendering, block);
  if (!text) return notDrawn(rendering, block, () => String(block.value));
  const holds = typeof block.value === 'string' && block.value.trim() !== '';
  const own = custom(rendering, block, holds ? { content: () => text.blocks(), inline: () => text.inline() } : undefined);
  if (own) return own;
  if (own === undefined) rendering.report('block', block.type, 'generic');
  else if (renderer?.text) return renderer.text(attrs, text);
  // A text block of a type of the page: its text, in an element that says the type.
  const content = text.blocks();
  return content.length ? [element('div', { class: `km-block-${classPart(block.type)}` }, content)] : [];
};

const renderContainer = (rendering: Rendering, block: ContainerBlock, children: HtmlNode[][]): HtmlNode[] => {
  const renderer = rendererOf(rendering.registry, block.type);
  const holds = children.some(nodes => nodes.length);
  const own = custom(rendering, block, holds ? { content: () => flat(children) } : undefined);
  if (own) return own;
  if (own === undefined) rendering.report('block', block.type, 'generic');
  else if (renderer?.container) return renderer.container(block.attrs ?? {}, children);
  const content = flat(children);
  return content.length ? [element('div', { class: `km-block-${classPart(block.type)}` }, content)] : [];
};

/** What one top-level block writes. Without recursion: blocks nest deep. */
const renderBlock = (rendering: Rendering, top: Block, budget: { blocks: number }): HtmlNode[] => {
  let result: HtmlNode[] = [];
  const stack: { block: ContainerBlock; next: number; children: HtmlNode[][] }[] = [];
  const visit = (block: Block, into: (nodes: HtmlNode[]) => void) => {
    // A tree made by hand may break the bounds of a tree, or hold itself.
    if (++budget.blocks > MAX_BLOCKS || stack.length >= MAX_DEPTH) {
      rendering.report('block', block.type);
      return;
    }
    if (block.kind === 'container') stack.push({ block, next: 0, children: [] });
    else into(renderSingle(rendering, block));
  };
  visit(top, nodes => (result = nodes));
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.next < frame.block.children.length) {
      visit(frame.block.children[frame.next++], nodes => frame.children.push(nodes));
      continue;
    }
    stack.pop();
    const nodes = renderContainer(rendering, frame.block, frame.children);
    if (stack.length) stack[stack.length - 1].children.push(nodes);
    else result = nodes;
  }
  return result;
};

/** The names of the text types the text blocks of a tree need. */
const textTypesOf = (registry: BlockTypeRegistry, blocks: readonly Block[]): Set<string> => {
  const names = new Set<string>();
  const stack: Block[] = [...blocks].reverse();
  for (let count = 0; stack.length && count < MAX_BLOCKS; count++) {
    const block = stack.pop() as Block;
    if (block.kind === 'text' && block.textType !== 'plain' && !rendererOf(registry, block.type)?.source) names.add(block.textType);
    if (block.kind === 'container') for (let i = block.children.length - 1; i >= 0; i--) stack.push(block.children[i]);
  }
  return names;
};

/**
 * The static HTML of a value (or of a tree): semantic elements, one top-level block per line. Text blocks are read by their
 * text types, loaded as needed, hence the promise. It never writes the source of a block as markup, only elements of a
 * fixed list with escaped texts and attributes and checked URLs; blocks it cannot draw are left out (or written as text,
 * `unknown: 'text'`) and listed in `losses`. Time is linear in the size of the content. Rejects with a `TypeError` for what
 * is neither a string nor a tree. It registers nothing, and runs in Node.
 */
export const renderBlocksToHtml = async (content: string | BlockTree, options: RenderBlocksOptions = {}): Promise<BlocksHtml> => {
  const registry = withBaseBlockTypes(options.registry ?? getBlockTypeRegistry());
  const { losses, report } = lossCollector();
  let tree: BlockTree;
  if (typeof content === 'string') tree = treeOf(parseBlocks({ registry, defaultBlock: 'paragraph' }, content, null, 1, report));
  else if (typeof content === 'object' && content !== null && Array.isArray(content.blocks)) tree = content;
  else throw new TypeError('renderBlocksToHtml() takes a value (a string) or a tree of blocks.');
  const rendering: Rendering = {
    registry,
    types: await loadTextTypes(textTypesOf(registry, tree.blocks), options.textTypes),
    unknown: options.unknown === 'text' ? 'text' : 'omit',
    report,
    serialize: block => serializeBlock(registry, block),
  };
  const budget = { blocks: 0 };
  const out: string[] = [];
  for (const block of tree.blocks) {
    const html = writeHtml(renderBlock(rendering, block, budget));
    if (html) out.push(html);
  }
  return { html: out.join('\n'), losses };
};

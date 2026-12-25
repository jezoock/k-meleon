// How the builder draws the block types of the page that say so (`render` of their definition,
// docs/adr/0010-custom-block-types.md): their data made into elements of the vdom, never markup parsed from a string. The
// filter of the static HTML says which elements and attributes are drawn (nodes.ts), and what would act in a preview (a
// link, a disclosure) is drawn as a plain element. A function that fails leaves the block with the defaults.

import { h } from '@stencil/core';
import type { VNode } from '@stencil/core';
import type { BlockHtml, BlockRenderingInput, BlockType } from '../../core/blocks';
import { RESERVED_CLASS, drawn, renderingAttrs } from '../../core/blocks/html/custom';
import { CLASS, safeAttributes } from '../../core/blocks/html/nodes';
import type { HtmlNode } from '../../core/blocks/html/nodes';
import type { BlockRenderContext, BlockRenderer } from './renderers';

/** The elements that act when clicked or focused, and what a preview draws in their place. */
const INERT: Readonly<Record<string, string>> = { a: 'span', details: 'div', summary: 'div' };

/** The elements of a structure; its depth is bounded by `drawn()`. */
const elements = (nodes: readonly HtmlNode[]): (VNode | string)[] =>
  nodes.flatMap(node => {
    if (typeof node === 'string') return [node];
    const attrs = safeAttributes(node);
    // As the writer does: an element that is not allowed leaves what it holds.
    if (!attrs) return elements(node.children ?? []);
    const Tag = Object.prototype.hasOwnProperty.call(INERT, node.tag) ? INERT[node.tag] : node.tag;
    const kept = Tag === node.tag ? attrs : attrs.filter(([name]) => name === 'class');
    return [h(Tag, Object.fromEntries(kept), ...elements(node.children ?? []))];
  });

const warned = new WeakSet<BlockType>();
const warn = (type: BlockType, what: string) => {
  if (warned.has(type)) return;
  warned.add(type);
  console.warn(`[km-block-builder] render.${what} of the block type "${type.name}" failed: the block is drawn without it.`);
};

const inputOf = (type: BlockType, context: BlockRenderContext): BlockRenderingInput | undefined => {
  const { block } = context;
  if (block.kind === 'opaque') return undefined;
  const attrs = renderingAttrs(type, block.attrs);
  return attrs && Object.freeze({ attrs });
};

const preview = (type: BlockType, context: BlockRenderContext): (VNode | string)[] => {
  const input = inputOf(type, context);
  if (!input) return [];
  const nodes = drawn((block: BlockRenderingInput): BlockHtml => type.render!.preview!(block), input);
  if (!nodes) warn(type, 'preview');
  return elements(nodes ?? []);
};

const classes = (type: BlockType, context: BlockRenderContext): string[] => {
  const input = inputOf(type, context);
  if (!input) return [];
  try {
    const names = type.render!.classes!(input);
    // A string would be read letter by letter.
    if (!Array.isArray(names)) throw new TypeError('render.classes() returns a list.');
    return names
      .slice(0, 32)
      .flatMap(name => (typeof name === 'string' ? name.split(/\s+/) : []))
      .filter(name => CLASS.test(name) && !RESERVED_CLASS.test(name))
      .slice(0, 32);
  } catch {
    warn(type, 'classes');
    return [];
  }
};

const build = (type: BlockType): BlockRenderer => {
  const render = type.render!;
  return {
    ...(render.classes ? { classes: context => classes(type, context) } : {}),
    ...(render.orientation ? { orientation: render.orientation } : {}),
    ...(render.preview
      ? {
          leaf: context => {
            const nodes = preview(type, context);
            return nodes.length ? (
              <div class="km-block-builder__preview" key="preview">
                {nodes}
              </div>
            ) : null;
          },
          // The label is drawn here: shown while there is no preview to say what the block is.
          hideLabel: true,
          container: (context, list) => {
            const nodes = preview(type, context);
            // The same element around the list whatever the preview says: its editors are not drawn anew.
            return (
              <div class="km-block-builder__custom" key="custom">
                {nodes.length ? (
                  <div class="km-block-builder__preview" key="preview">
                    {nodes}
                  </div>
                ) : (
                  <span class="km-block-builder__label" key="label">
                    {context.label}
                  </span>
                )}
                {list}
              </div>
            );
          },
        }
      : {}),
  };
};

const built = new WeakMap<BlockType, BlockRenderer>();

/** The renderer of the builder for a type that has a `render`; `undefined` for one without. */
export const customRenderer = (type: BlockType | undefined): BlockRenderer | undefined => {
  if (!type?.render) return undefined;
  let renderer = built.get(type);
  if (!renderer) built.set(type, (renderer = build(type)));
  return renderer;
};

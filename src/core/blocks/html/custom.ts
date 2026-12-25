// What a renderer of a type of the page returns (`render` of a block type, docs/adr/0010-custom-block-types.md), read into
// the structure of nodes.ts. The function is host code, but what it gets is untrusted and it may be wrong: its result is
// copied here, each property read once, within bounds, so that what goes further is plain data of a known shape and size.
// nodes.ts then says which elements and attributes of it are written. Framework-free: the static HTML and the builder.

import type { JsonValue } from '../../document';
import { readBlockAttrs } from '../attrs';
import { isPlainObject } from '../limits';
import type { BlockAttrs, BlockHtml, BlockHtmlInput, BlockRenderingInput, BlockType } from '../types';
import { VOID } from './nodes';
import type { HtmlNode } from './nodes';

/** The most nodes a renderer may return for one block, what the block holds apart. */
export const MAX_RENDERED_NODES = 1000;
/** The deepest it may nest them: the builder draws them by recursion. */
export const MAX_RENDERED_DEPTH = 32;
/** The most characters its texts and attributes may have. */
export const MAX_RENDERED_TEXT = 1_000_000;

// The places of what a block holds: known by identity, not elements of the allow-list, so never written as they are.
const CONTENT: BlockHtml = Object.freeze({ tag: '#content' });
const INLINE: BlockHtml = Object.freeze({ tag: '#inline' });

/**
 * The classes a renderer may not write: the namespace of k-meleon (and of dot-stash), which its stylesheets and the builder
 * read. A renderer writes values that are untrusted: with them, one could lay a block over the page, or pass for a menu of
 * the builder. In the static HTML and in the builder.
 */
export const RESERVED_CLASS = /^(?:--|km-|ds-)/;

const classTokens = (value: string): string =>
  value
    .split(/\s+/)
    .filter(token => !RESERVED_CLASS.test(token))
    .join(' ');

/** What a block holds as one node, which goes up the levels as it is: each node of it is copied once, however deep. */
const group = (nodes: HtmlNode[]): HtmlNode[] => (nodes.length > 1 ? [{ tag: '#held', children: nodes }] : nodes);

/**
 * The attributes a renderer gets: those of the type, each value checked (a tree made by hand holds anything). `undefined`
 * when a required one is missing.
 */
export const renderingAttrs = (type: BlockType, attrs: unknown): BlockAttrs | undefined => {
  const read = readBlockAttrs(type, isPlainObject(attrs) ? (attrs as Record<string, JsonValue>) : undefined, () => {});
  return read.missing.length ? undefined : read.attrs;
};

/** What a block holds, made when the renderer's result places it. */
export interface Held {
  content(): HtmlNode[];
  inline?(): HtmlNode[];
}

/** The input of `render.html`. */
export const htmlInput = (attrs: BlockAttrs, held: Held | undefined): BlockHtmlInput =>
  Object.freeze({ attrs, ...(held ? { content: CONTENT, ...(held.inline ? { inline: INLINE } : {}) } : {}) });

/**
 * Calls a renderer and copies what it returns. `undefined` when it throws, returns what is not `BlockHtml` or passes a
 * bound, or when the block holds something (`held`) that the result has no place for.
 */
export const drawn = <I extends BlockRenderingInput>(render: (input: I) => BlockHtml, input: I, held?: Held): HtmlNode[] | undefined => {
  let nodes = 0;
  let characters = 0;
  let placed = false;
  const fail = (): never => {
    throw new RangeError('not a structure of a block renderer, or too large');
  };
  const count = (text: string): string => ((characters += text.length) > MAX_RENDERED_TEXT ? fail() : text);
  const copy = (node: unknown, depth: number, into: HtmlNode[]): void => {
    if (++nodes > MAX_RENDERED_NODES || depth > MAX_RENDERED_DEPTH) fail();
    if (node === undefined || node === null || node === false) return;
    if (typeof node === 'string' || typeof node === 'number') {
      into.push(count(String(node)));
    } else if (node === CONTENT || node === INLINE) {
      // Once: a block held twice would double at each level of nesting.
      if (placed || !held) return;
      placed = true;
      for (const child of group((node === INLINE && held.inline ? held.inline : held.content)())) into.push(child);
    } else if (Array.isArray(node)) {
      if (node.length > MAX_RENDERED_NODES) fail();
      for (let i = 0; i < node.length; i++) copy(node[i], depth + 1, into);
    } else {
      if (typeof node !== 'object') fail();
      const { tag, attrs, children } = node as { tag?: unknown; attrs?: unknown; children?: unknown };
      if (typeof tag !== 'string') fail();
      const written: Record<string, string | number> = {};
      if (typeof attrs === 'object' && attrs !== null) {
        for (const [name, value] of Object.entries(attrs)) {
          if (typeof value === 'string') written[name] = name === 'class' ? classTokens(count(value)) : count(value);
          else if (typeof value === 'number') written[name] = value;
        }
      }
      const inside: HtmlNode[] = [];
      // A void element has no content: what a renderer puts in one is left out, and a block placed there is not placed.
      // A list counts its level as it is walked; a child given alone is a level as much.
      if (children !== undefined && !VOID.has(tag as string)) copy(children, Array.isArray(children) ? depth : depth + 1, inside);
      into.push({ tag: tag as string, attrs: written, children: inside });
    }
  };
  try {
    const out: HtmlNode[] = [];
    copy(render(input), 0, out);
    return held && !placed ? undefined : out;
  } catch {
    return undefined;
  }
};

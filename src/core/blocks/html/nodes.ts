// The safe structure of the static HTML rendering (docs/adr/0009-base-blocks.md, "Static HTML"): elements and texts as data,
// and the one function that writes them as markup. Nothing else in the rendering writes a `<`: whatever builds a structure
// (a block type, the document of a text) cannot add markup, only elements of the allow-list below, with the attributes
// listed for them, URLs checked by `isSafeUrl()`, and everything escaped. An element that is not allowed is left out and its
// children kept. Writing is iterative and linear in the size of the structure, at any depth.

import { SAFE_TAGS } from '../../render';
import { isSafeUrl } from '../../url';

/** An element of the structure. A string in `children` is a text. */
export interface HtmlElement {
  tag: string;
  attrs?: Readonly<Record<string, string | number | undefined>>;
  children?: HtmlNode[];
}

export type HtmlNode = string | HtmlElement;

export const element = (tag: string, attrs?: HtmlElement['attrs'], children: HtmlNode[] = []): HtmlElement => ({ tag, attrs, children });

/** The elements without content. */
export const VOID: ReadonlySet<string> = new Set(['br', 'hr', 'img', 'wbr']);

/** The attributes an element may have, besides `class`. */
const ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  ol: ['start'],
  // A linked entity: its kind and id, as data (never a link).
  span: ['data-km-entity', 'data-id'],
};

/** One class: what a block or type name is made into. Anything else is not written. */
export const CLASS = /^[A-Za-z0-9_+#.-]+$/;

/** A name as a part of a class: lowercase letters, digits and `-` (`acme/pricing-table` → `acme-pricing-table`). */
export const classPart = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// NUL is not allowed in HTML: the replacement character, as a browser reads it in most places.
const TEXT_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#13;', '\u0000': '\ufffd' };
const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = { ...TEXT_ESCAPES, '"': '&quot;', "'": '&#39;' };

// eslint-disable-next-line no-control-regex -- NUL is what is looked for.
export const escapeText = (text: string): string => text.replace(/[&<>\r\u0000]/g, character => TEXT_ESCAPES[character]);
// eslint-disable-next-line no-control-regex
export const escapeAttribute = (value: string): string => value.replace(/[&<>"'\r\u0000]/g, character => ATTRIBUTE_ESCAPES[character]);

/** A positive integer a size attribute may hold, at most 100 000. */
export const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100_000;

/** The value of an attribute as it may be written, or `undefined` to leave it out. */
const attributeValue = (name: string, value: unknown): string | undefined => {
  if (name === 'width' || name === 'height') return isSize(value) ? String(value) : undefined;
  if (name === 'start') return Number.isSafeInteger(value) ? String(value) : undefined;
  if (typeof value !== 'string') return undefined;
  if (name === 'href' || name === 'src') return value && isSafeUrl(value) ? value : undefined;
  if (name === 'class') {
    const classes = value.split(/\s+/).filter(part => CLASS.test(part));
    return classes.length ? classes.join(' ') : undefined;
  }
  return value;
};

/**
 * The attributes of an element of the allow-list as they may be written, names and values (not yet escaped); `undefined`
 * for one that is not written (another tag, an image without a safe source). The one filter: for the markup here, and for
 * the elements the builder draws of a structure.
 */
export const safeAttributes = ({ tag, attrs }: HtmlElement): [string, string][] | undefined => {
  if (!SAFE_TAGS.has(tag)) return undefined;
  const allowed = Object.prototype.hasOwnProperty.call(ATTRIBUTES, tag) ? ATTRIBUTES[tag] : [];
  const out: [string, string][] = [];
  let source = false;
  for (const name of ['class', ...allowed]) {
    if (!attrs || !Object.prototype.hasOwnProperty.call(attrs, name)) continue;
    const value = attributeValue(name, attrs[name]);
    if (value === undefined) continue;
    if (name === 'src') source = true;
    out.push([name, value]);
  }
  return tag === 'img' && !source ? undefined : out;
};

/** The opening tag of an element, or `undefined` for one that is not written. */
const openingTag = (node: HtmlElement): string | undefined => {
  const attrs = safeAttributes(node);
  return attrs && `<${node.tag}${attrs.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('')}>`;
};

/** The markup of a structure. */
export const writeHtml = (nodes: readonly HtmlNode[]): string => {
  const out: string[] = [];
  // What is left to write, last first: a node, or a closing tag, already markup.
  const stack: (HtmlNode | { close: string })[] = [];
  const push = (list: readonly HtmlNode[] | undefined) => {
    if (list) for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
  };
  push(nodes);
  while (stack.length) {
    const node = stack.pop() as HtmlNode | { close: string };
    if (typeof node === 'string') out.push(escapeText(node));
    else if ('close' in node) out.push(node.close);
    else {
      const open = openingTag(node);
      if (open === undefined) {
        // An image has no children; another element that is not allowed leaves them.
        push(node.children);
        continue;
      }
      out.push(open);
      if (VOID.has(node.tag)) continue;
      stack.push({ close: `</${node.tag}>` });
      push(node.children);
    }
  }
  return out.join('');
};

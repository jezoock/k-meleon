// The document of a text block as a safe structure (nodes.ts). The text is read by its text type into the core document
// (`readValue()`, which checks URLs), and the standard vocabulary (src/core/vocabulary.ts) is mapped to its elements here.
// The type's own syntax never writes the markup: a type contributes, at most, an element name and classes through the render
// specs of its schema, under the safe render rules (src/core/render.ts); its other render attributes are left out. A node
// the structure does not know keeps its text. Iterative: a document may nest deep.

import type { Attrs, KmDocument, KmElementNode, KmMark, KmNode, KmTextNode } from '../../document';
import { isEntity } from '../../entity';
import { fillTemplate } from '../../format';
import { safeTag } from '../../render';
import type { RenderSpec } from '../../schema';
import type { TextType } from '../../text-type';
import { isSafeUrl } from '../../url';
import { element } from './nodes';
import type { HtmlElement, HtmlNode } from './nodes';

const own = <V>(record: Readonly<Record<string, V>> | undefined, name: string): V | undefined =>
  record && Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;

const childrenOf = (node: KmNode): readonly KmNode[] => (node.type === 'text' ? [] : ((node as KmElementNode).content ?? []));

const isInline = (type: TextType, node: KmNode): boolean => node.type === 'text' || !!own(type.schema.atoms, node.type);

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** An element from a render spec, under the safe render rules: a safe tag (else `fallback`) and classes. */
const rendered = (render: RenderSpec, attrs: Attrs | undefined, fallback: 'div' | 'span'): HtmlElement =>
  element(safeTag(fillTemplate(render.tag, attrs), fallback), render.class ? { class: fillTemplate(render.class, attrs) } : undefined);

const MARK_TAGS: Readonly<Record<string, string>> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code' };

/** The element of a mark, or `undefined` for one that is not drawn (its text is kept). */
const markElement = (type: TextType, mark: KmMark): HtmlElement | undefined => {
  if (mark.type === 'link') return element('a', { href: text(mark.attrs?.href), title: mark.attrs?.title ? text(mark.attrs.title) : undefined });
  const tag = own(MARK_TAGS, mark.type);
  if (tag) return element(tag);
  const render = own(type.schema.marks, mark.type)?.render;
  return render ? rendered(render, mark.attrs, 'span') : undefined;
};

const atomNode = (type: TextType, node: KmElementNode): HtmlNode => {
  const attrs = node.attrs;
  switch (node.type) {
    case 'hardBreak':
      return element('br');
    case 'softBreak':
      return ' ';
    case 'image': {
      const src = text(attrs?.src);
      const alt = text(attrs?.alt);
      return src && isSafeUrl(src) ? element('img', { src, alt, title: attrs?.title ? text(attrs.title) : undefined }) : alt;
    }
    // Never a link: its kind and id as data, through the allow-list (an entity that is not one is its label).
    case 'entity':
      return isEntity(attrs) ? element('span', { 'class': 'km-entity', 'data-km-entity': attrs.kind, 'data-id': attrs.id }, [attrs.label]) : text(attrs?.label);
  }
  const atom = own(type.schema.atoms, node.type);
  const content = atom?.text ? fillTemplate(atom.text, attrs) : '';
  if (!atom?.render) return content;
  const out = rendered(atom.render, attrs, 'span');
  out.children = content ? [content] : [];
  return out;
};

// Value by value: an attribute (the address of a link) is long and shared by many nodes, and writing both as JSON for each
// pair of neighbours would take time the product of the two.
const sameMark = (a: KmMark, b: KmMark): boolean => {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  const names = Object.keys(a.attrs ?? {});
  return names.length === Object.keys(b.attrs ?? {}).length && names.every(name => own(b.attrs, name) === a.attrs?.[name]);
};

/**
 * Where a mark nests, the lowest outermost: the link, then the marks that have attributes, then the others. An element whose
 * attributes are long (the address and title of a link) is then written once around neighbours that differ in their other
 * marks only, not once for each: else the output would grow with the square of the input (bold and not, in one link).
 */
const rank = (mark: KmMark): number => (mark.type === 'link' ? 0 : mark.attrs && Object.keys(mark.attrs).length ? 1 : 2);

const nested = (marks: readonly KmMark[]): readonly KmMark[] => (marks.length > 1 ? [...marks].sort((a, b) => rank(a) - rank(b)) : marks);

/**
 * How much the attributes of marks (the addresses and titles of links) may take in the output of one text, in characters.
 * Nesting does not do it all: a mark that takes no other (inline code) cuts a link in as many links as there are pieces,
 * each with the whole address. Each piece is spelled out in the source, the address once, so the output would grow with the
 * square of the input. Past this budget, in proportion to the source (which every link written once stays well within), the
 * text is written without its mark, and reported.
 */
export interface MarkBudget {
  left: number;
  spent(mark: string): void;
}

/** The budget of a text of a source of `length` characters: an address may be longer written than in it (percent escapes). */
export const markBudget = (length: number, spent: MarkBudget['spent']): MarkBudget => ({ left: 8 * length + 16_384, spent });

/** The characters of the attributes of the element of a mark, taken from the budget; `false`: there are not so many left. */
const afford = (budget: MarkBudget, mark: string, drawn: HtmlElement): boolean => {
  let cost = 0;
  for (const value of Object.values(drawn.attrs ?? {})) if (typeof value === 'string') cost += value.length;
  if (cost > budget.left) {
    budget.spent(mark);
    return false;
  }
  budget.left -= cost;
  return true;
};

/**
 * Appends inline content to `into`: marks shared by neighbours are one element around them. Linear in the number of nodes
 * (and of their marks).
 */
const appendInline = (type: TextType, nodes: readonly KmNode[], into: HtmlNode[], budget: MarkBudget): void => {
  const open: { mark: KmMark; children: HtmlNode[] }[] = [];
  for (const node of nodes) {
    const marks = nested((node as KmTextNode).marks ?? []);
    let shared = 0;
    while (shared < open.length && shared < marks.length && sameMark(open[shared].mark, marks[shared])) shared++;
    open.length = shared;
    for (let i = shared; i < marks.length; i++) {
      const parent = open.length ? open[open.length - 1].children : into;
      const element = markElement(type, marks[i]);
      const drawn = element && afford(budget, marks[i].type, element) ? element : undefined;
      if (drawn) parent.push(drawn);
      open.push({ mark: marks[i], children: drawn ? (drawn.children as HtmlNode[]) : parent });
    }
    const parent = open.length ? open[open.length - 1].children : into;
    parent.push(node.type === 'text' ? (node as KmTextNode).text : atomNode(type, node as KmElementNode));
  }
};

/** The plain text of the inline content of a block: what goes in code. */
const rawText = (type: TextType, node: KmElementNode): string =>
  (node.content ?? [])
    .map(child => {
      if (child.type === 'text') return (child as KmTextNode).text;
      if (child.type === 'hardBreak' || child.type === 'softBreak') return '\n';
      const template = own(type.schema.atoms, child.type)?.text;
      return template ? fillTemplate(template, (child as KmElementNode).attrs) : '';
    })
    .join('');

/** A code block: `<pre><code>`, the language a class when it is one token. */
export const codeElement = (source: string, language: unknown): HtmlElement => {
  const token = typeof language === 'string' && /^[\w+#.-]+$/.test(language) ? language : '';
  return element('pre', undefined, [element('code', token ? { class: `language-${token}` } : undefined, [source])]);
};

/** The level of a heading, 1 to 6. */
export const headingLevel = (level: unknown, fallback: number): number => (typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 6 ? level : fallback);

/** Where a block of a document goes: the children of its parent, and whether it is an item of a tight list. */
interface Pending {
  node: KmElementNode;
  into: HtmlNode[];
  tight: boolean;
}

/** The element of a block of a document, and where its blocks go (`undefined`: it has no blocks, its content is done). */
const blockElement = (type: TextType, node: KmElementNode, tight: boolean, budget: MarkBudget): { element: HtmlElement; blocks?: HtmlNode[]; tight?: boolean } => {
  const attrs = node.attrs;
  const content = node.content ?? [];
  const inline = !content.length || isInline(type, content[0]);
  /** The element with its content: inline at once, its blocks later. */
  const filled = (out: HtmlElement, tightItems = false) => {
    const children = (out.children ??= []);
    if (inline) {
      appendInline(type, content, children, budget);
      return { element: out };
    }
    return { element: out, blocks: children, tight: tightItems };
  };
  switch (node.type) {
    case 'paragraph':
      return filled(element('p'));
    case 'heading':
      return filled(element(`h${headingLevel(attrs?.level, 1)}`));
    case 'blockquote':
      return filled(element('blockquote'));
    case 'bulletList':
      return filled(element('ul'), attrs?.tight !== false);
    case 'orderedList': {
      const start = attrs?.start;
      return filled(element('ol', { start: typeof start === 'number' && start !== 1 ? start : undefined }), attrs?.tight !== false);
    }
    case 'listItem': {
      const item = element('li');
      if (typeof attrs?.checked === 'boolean') item.children = [element('span', { class: 'km-task' }, [attrs.checked ? '\u2611' : '\u2610']), ' '];
      // The paragraph of an item of a tight list is its text, without `<p>`.
      if (tight && content[0]?.type === 'paragraph') {
        appendInline(type, childrenOf(content[0]), item.children as HtmlNode[], budget);
        return { element: item, blocks: content.length > 1 ? (item.children as HtmlNode[]) : undefined, tight: false };
      }
      return filled(item);
    }
    case 'codeBlock':
      return { element: codeElement(rawText(type, node), attrs?.language) };
    case 'horizontalRule':
      return { element: element('hr') };
  }
  const spec = own(type.schema.blocks, node.type);
  if (spec?.render) return filled(rendered(spec.render, attrs, 'div'));
  if (spec?.code) return { element: codeElement(rawText(type, node), undefined) };
  return filled(element(inline ? 'p' : 'div'));
};

/** The blocks of a document as elements. */
export const documentBlocks = (type: TextType, document: KmDocument, budget: MarkBudget): HtmlNode[] => {
  const result: HtmlNode[] = [];
  const stack: Pending[] = [];
  const push = (nodes: readonly KmNode[], into: HtmlNode[], tight: boolean, from = 0) => {
    for (let i = nodes.length - 1; i >= from; i--) stack.push({ node: nodes[i] as KmElementNode, into, tight });
  };
  push(document.content ?? [], result, false);
  while (stack.length) {
    const { node, into, tight } = stack.pop() as Pending;
    if (isInline(type, node)) {
      appendInline(type, [node], into, budget);
      continue;
    }
    const made = blockElement(type, node, tight, budget);
    into.push(made.element);
    if (made.blocks) push(node.content ?? [], made.blocks, !!made.tight, node.type === 'listItem' && tight && node.content?.[0]?.type === 'paragraph' ? 1 : 0);
  }
  return result;
};

/** The inline content of a document: that of each of its textblocks, one after the other with a line break between them. */
export const documentInline = (type: TextType, document: KmDocument, budget: MarkBudget): HtmlNode[] => {
  const result: HtmlNode[] = [];
  const stack: KmNode[] = [...(document.content ?? [])].reverse();
  while (stack.length) {
    const node = stack.pop() as KmNode;
    const content = childrenOf(node);
    if (!content.length) continue;
    if (!isInline(type, content[0])) {
      for (let i = content.length - 1; i >= 0; i--) stack.push(content[i]);
      continue;
    }
    if (result.length) result.push(element('br'));
    appendInline(type, content, result, budget);
  }
  return result;
};

/** The lines of a plain text, with a line break between them: the value of the `plain` type is its text. */
export const plainLines = (source: string): HtmlNode[] => {
  const out: HtmlNode[] = [];
  source.split(/\r\n|\r|\n/).forEach((line, i) => {
    if (i) out.push(element('br'));
    if (line) out.push(line);
  });
  return out;
};

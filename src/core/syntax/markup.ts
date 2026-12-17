// Markup mode: a syntax with tag rules reads HTML or XML and writes it. HTML is parsed by the platform's `DOMParser`
// where there is one (browsers: the HTML parsing algorithm, inert, no script runs and nothing loads), else by the small
// tolerant parser of `markup-parser.ts` (Node, workers); XML always by that parser, which does not stop at the first
// error as `DOMParser` does. Both give the same tree for what the writer writes. The tree is then read by the rules:
// elements that match a block rule are blocks, those that match a mark or atom rule are inline content, others are
// unwrapped (block-level HTML elements end the paragraph around them; `script`, `style` and the like are dropped).

import type { Attrs, JsonValue, KmElementNode, KmMark, KmNode, KmTextNode } from '../index';
import type { CompiledAttrMapping, CompiledSyntax, CompiledTagAtomRule, CompiledTagBlockRule, CompiledTagMarkRule } from './compile';
import type { BlockInfo, Draft } from './model';
import { parseMarkup, textContent } from './markup-parser';
import type { MarkupElement, MarkupNode } from './markup-parser';

/** The deepest nesting of elements read; deeper elements are read as their text. */
const MARKUP_DEPTH = 256;

/** Elements whose content is never text of the document. */
const SKIPPED = new Set(['script', 'style', 'template', 'head', 'title', 'meta', 'link', 'noscript', 'iframe', 'object', 'svg', 'math', 'textarea', 'select', 'button']);

/** HTML elements that are blocks: an unknown one ends the paragraph before and after it. */
const HTML_BLOCKS = new Set([
  'address',
  'article',
  'aside',
  'body',
  'caption',
  'center',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'html',
  'li',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

/** Converts DOM nodes to the tree the readers use; deeper than the limit, an element is its text. */
const fromDom = (nodes: NodeListOf<ChildNode>, depth: number): MarkupNode[] => {
  const out: MarkupNode[] = [];
  nodes.forEach(node => {
    if (node.nodeType === 3) out.push({ kind: 'text', text: (node as Text).data });
    else if (node.nodeType === 1) {
      const element = node as Element;
      const name = element.nodeName.toLowerCase();
      if (depth >= MARKUP_DEPTH) {
        out.push({ kind: 'text', text: element.textContent ?? '' });
        return;
      }
      const attrs: Record<string, string> = {};
      for (const attr of Array.from(element.attributes)) attrs[attr.name.toLowerCase()] = attr.value;
      out.push({ kind: 'element', name, attrs, children: fromDom(element.childNodes, depth + 1) });
    }
  });
  return out;
};

/** Parses a source: `DOMParser` for HTML where there is one, else the tolerant parser. */
export const parseSource = (source: string, markup: 'html' | 'xml'): MarkupNode[] => {
  if (markup === 'html' && typeof DOMParser !== 'undefined') {
    try {
      const body = new DOMParser().parseFromString(`<!DOCTYPE html><body>${source}`, 'text/html').body;
      if (body) return fromDom(body.childNodes, 0);
    } catch {
      // A DOMParser that cannot parse (a partial implementation): the tolerant parser.
    }
  }
  return parseMarkup(source, markup === 'xml');
};

/** The value of a mapped attribute in an element (a class token with a prefix: `language-js`). */
const mappedValue = (element: MarkupElement, mapping: CompiledAttrMapping): string | undefined => {
  const value = element.attrs[mapping.name.toLowerCase()] ?? element.attrs[mapping.name];
  if (value === undefined || !mapping.prefix) return value;
  if (mapping.name.toLowerCase() === 'class')
    return value
      .split(/\s+/)
      .find(token => token.startsWith(mapping.prefix))
      ?.slice(mapping.prefix.length);
  return value.startsWith(mapping.prefix) ? value.slice(mapping.prefix.length) : undefined;
};

const sameAttrs = (fixed: Attrs, attrs: Attrs | undefined) => Object.entries(fixed).every(([name, value]) => JSON.stringify(attrs?.[name] ?? null) === JSON.stringify(value));

/**
 * Collapses whitespace in inline content as HTML renders it: runs of spaces, tabs and line ends become one space, none
 * at the start and the end of the block, nor around a line break. Reading and writing both apply it, so that what is
 * written reads back as itself.
 */
export const collapseInline = <T extends Draft | KmNode>(nodes: readonly T[], isBreak: (node: T) => boolean): T[] => {
  const out: T[] = [];
  let space = true;
  const trimLast = () => {
    const last = out[out.length - 1] as (T & { text?: string }) | undefined;
    if (last?.type === 'text' && last.text?.endsWith(' ')) {
      const text = last.text.slice(0, -1);
      if (text) out[out.length - 1] = { ...last, text };
      else out.pop();
    }
  };
  for (const node of nodes) {
    if (node.type === 'text') {
      let text = ((node as { text?: string }).text ?? '').replace(/[ \t\n\r\f]+/g, ' ');
      if (space && text.startsWith(' ')) text = text.slice(1);
      if (!text) continue;
      space = text.endsWith(' ');
      out.push({ ...node, text });
    } else if (isBreak(node)) {
      trimLast();
      out.push(node);
      space = true;
    } else {
      out.push(node);
      space = false;
    }
  }
  trimLast();
  return out;
};

/** Reads markup into block drafts. */
export class MarkupReader {
  private readonly syntax: CompiledSyntax;
  private readonly blockRules: CompiledTagBlockRule[];
  private readonly markRules: CompiledTagMarkRule[];
  private readonly atomRules: CompiledTagAtomRule[];

  constructor(syntax: CompiledSyntax) {
    this.syntax = syntax;
    this.blockRules = syntax.blocks.filter((rule): rule is CompiledTagBlockRule => rule.kind === 'tag');
    this.markRules = syntax.marks.filter((rule): rule is CompiledTagMarkRule => rule.kind === 'tag');
    this.atomRules = syntax.atoms.filter((rule): rule is CompiledTagAtomRule => rule.kind === 'tag');
  }

  read(source: string): Draft[] {
    return this.blocks(parseSource(source, this.syntax.markup), 0);
  }

  private isBreak = (draft: Draft) => !!this.syntax.model.atoms.get(draft.type) && this.syntax.model.textOf(draft) === '\n';

  private inlineContent(drafts: Draft[]): Draft[] {
    return this.syntax.whitespace.collapse ? collapseInline(drafts, this.isBreak) : drafts;
  }

  /** The children of the document or of a block that holds blocks. */
  private blocks(nodes: readonly MarkupNode[], depth: number): Draft[] {
    const out: Draft[] = [];
    let run: Draft[] = [];
    const flush = () => {
      // Whitespace between blocks is not a block.
      const blank = run.every(draft => draft.type === 'text' && !/\S/.test(draft.text ?? ''));
      const content = blank ? [] : this.inlineContent(run);
      run = [];
      if (content.length) out.push({ type: this.syntax.defaultBlock, content });
    };
    for (const node of nodes) {
      if (node.kind === 'text') {
        run.push({ type: 'text', text: node.text });
        continue;
      }
      if (SKIPPED.has(node.name)) continue;
      const block = depth < this.syntax.maxDepth ? this.block(node, depth) : null;
      if (block) {
        flush();
        out.push(block);
      } else if (this.syntax.markup === 'xml' || HTML_BLOCKS.has(node.name) || depth >= this.syntax.maxDepth) {
        if (depth >= MARKUP_DEPTH || node.name === 'br') {
          run.push({ type: 'text', text: textContent(node) });
          continue;
        }
        // An element that is not a block of the syntax: its content, between the blocks around it.
        flush();
        out.push(...this.blocks(node.children, depth + 1));
      } else run.push(...this.inline([node], [], depth));
    }
    flush();
    return out;
  }

  /** The block an element is, by the first block rule that reads it. */
  private block(element: MarkupElement, depth: number): Draft | null {
    for (const rule of this.blockRules) {
      let values: Record<string, string> | null = null;
      for (const name of rule.names) {
        const match = name.regex.exec(element.name);
        if (!match) continue;
        values = {};
        name.placeholders.forEach((placeholder, index) => ((values as Record<string, string>)[placeholder] = match[index + 1]));
        break;
      }
      if (!values) continue;
      for (const mapping of rule.attrMap) {
        const value = mappedValue(element, mapping);
        if (value !== undefined) values[mapping.attr] = value;
      }
      let content = element;
      if (rule.inner) {
        const inner = element.children.find((child): child is MarkupElement => child.kind === 'element' && child.name === rule.inner?.tag.toLowerCase());
        const significant = element.children.filter(child => child.kind === 'element' || child.text.trim());
        if (inner && significant.length === 1) {
          content = inner;
          for (const mapping of rule.inner.attrMap) {
            const value = mappedValue(inner, mapping);
            if (value !== undefined) values[mapping.attr] = value;
          }
        }
      }
      const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
      if (!this.syntax.model.validAttrs(info.attrs, values)) continue;
      const attrs: Record<string, JsonValue> = { ...rule.attrs, ...values };
      if (rule.content === 'blocks') return { type: rule.block, attrs, content: this.blocks(content.children, depth + 1) };
      if (rule.content === 'raw' || info.code) {
        const text = textContent(content);
        return { type: rule.block, attrs, content: text ? [{ type: 'text', text }] : [] };
      }
      return { type: rule.block, attrs, content: info.content ? this.inlineContent(this.inline(content.children, [], depth + 1)) : [] };
    }
    return null;
  }

  /** Inline content: text and atoms, with the marks of the elements around them. */
  private inline(nodes: readonly MarkupNode[], marks: readonly KmMark[], depth: number): Draft[] {
    const out: Draft[] = [];
    for (const node of nodes) {
      if (node.kind === 'text') {
        out.push({ type: 'text', text: node.text, marks });
        continue;
      }
      if (SKIPPED.has(node.name)) continue;
      if (depth >= MARKUP_DEPTH) {
        out.push({ type: 'text', text: textContent(node), marks });
        continue;
      }
      const atom = this.atom(node);
      if (atom) {
        out.push({ ...atom, marks });
        continue;
      }
      if (node.name === 'br') {
        out.push({ type: 'text', text: '\n', marks });
        continue;
      }
      const mark = this.mark(node);
      out.push(...this.inline(node.children, mark ? [...marks, mark] : marks, depth + 1));
    }
    return out;
  }

  private mark(element: MarkupElement): KmMark | null {
    for (const rule of this.markRules) {
      if (!rule.names.includes(element.name)) continue;
      const values: Record<string, string> = {};
      for (const mapping of rule.attrMap) {
        const value = mappedValue(element, mapping);
        if (value !== undefined) values[mapping.attr] = value;
      }
      const info = this.syntax.model.marks.get(rule.mark);
      if (!info || !this.syntax.model.validAttrs(info.attrs, values)) continue;
      const mark = this.syntax.model.mark({ type: rule.mark, attrs: { ...rule.attrs, ...values } });
      if (mark) return mark;
    }
    return null;
  }

  private atom(element: MarkupElement): Draft | null {
    for (const rule of this.atomRules) {
      if (element.name !== rule.tag) continue;
      const values: Record<string, string> = {};
      for (const mapping of rule.attrMap) {
        const value = mappedValue(element, mapping);
        if (value !== undefined) values[mapping.attr] = value;
      }
      if (rule.text) values[rule.text] = textContent(element);
      const info = this.syntax.model.atoms.get(rule.atom);
      if (!info || !this.syntax.model.validAttrs(info.attrs, values)) continue;
      const attrs = this.syntax.model.attrs(info.attrs, { ...rule.attrs, ...values });
      if (attrs) return { type: rule.atom, attrs };
    }
    return null;
  }
}

// Writing

/** Writes blocks as markup. */
export class MarkupWriter {
  private readonly syntax: CompiledSyntax;

  constructor(syntax: CompiledSyntax) {
    this.syntax = syntax;
  }

  private attribute(name: string, value: string): string {
    return ` ${name}="${this.syntax.escapes.attribute.write(value)}"`;
  }

  /** The attributes an element is written with: the mapped ones that are not their default. */
  private attributes(mappings: readonly CompiledAttrMapping[], attrs: Attrs | undefined, specs: BlockInfo['attrs']): string {
    let out = '';
    for (const { attr, name, prefix } of mappings) {
      const value = attrs?.[attr];
      if (value === undefined || value === null) continue;
      const spec = specs[attr];
      if (spec && 'default' in spec && JSON.stringify(spec.default) === JSON.stringify(value)) continue;
      out += this.attribute(name, prefix + (typeof value === 'object' ? JSON.stringify(value) : String(value)));
    }
    return out;
  }

  /** Blocks, separated by a separator. */
  writeBlocks(nodes: readonly KmNode[], separator: string, depth = 0): string {
    return this.writeParts(nodes, depth)
      .map(part => part.written)
      .join(separator);
  }

  /** A block (one that holds blocks without a rule: its blocks, separated). */
  writeBlock(node: KmElementNode): string {
    return this.writeBlocks([node], this.syntax.separator.write);
  }

  /**
   * Blocks written, one part each. A block that holds blocks and has no rule (or is nested deeper than the syntax reads)
   * gives its blocks, in its place: iteratively, as a document given to write can be nested deeper than the stack
   * allows. The elements written nest no deeper than `maxDepth`.
   */
  private writeParts(nodes: readonly KmNode[], depth: number): { node: KmElementNode; written: string }[] {
    const parts: { node: KmElementNode; written: string }[] = [];
    const pending = nodes.slice().reverse() as KmElementNode[];
    while (pending.length) {
      const node = pending.pop() as KmElementNode;
      const written = this.writeOwn(node, depth);
      if (written !== null) parts.push({ node, written });
      else for (let i = (node.content?.length ?? 0) - 1; i >= 0; i--) pending.push((node.content as KmElementNode[])[i]);
    }
    return parts;
  }

  /** A block written with its rule, or as the default block; `null` for one that holds blocks and has no rule here. */
  private writeOwn(node: KmElementNode, depth: number): string | null {
    const { model } = this.syntax;
    const info = model.blocks.get(node.type);
    const holdsBlocks = !!info?.content && !info.textblock;
    if (info && (depth < this.syntax.maxDepth || !holdsBlocks)) {
      for (const rule of this.syntax.blocks) {
        if (rule.kind !== 'tag' || rule.block !== node.type || !sameAttrs(rule.attrs, node.attrs)) continue;
        const tag = rule.tag.fill(node.attrs ?? {});
        if (!tag || !rule.names.some(name => name.regex.test(this.syntax.markup === 'html' ? tag.toLowerCase() : tag))) continue;
        return this.element(rule, tag, node, info, depth);
      }
    }
    if (!holdsBlocks) {
      // A textblock without a rule: the default block, with its text.
      const block = model.blocks.get(this.syntax.defaultBlock) as BlockInfo;
      const content = info?.code ? (node.content ?? []).map(child => ({ type: 'text', text: model.textOf(child as Draft) }) as KmNode) : (node.content ?? []);
      return this.writeDefault(model.fitInline(block, content as Draft[]));
    }
    return null;
  }

  private writeDefault(content: KmNode[]): string {
    const node: KmElementNode = { type: this.syntax.defaultBlock };
    if (content.length) node.content = content;
    const info = this.syntax.model.blocks.get(this.syntax.defaultBlock) as BlockInfo;
    for (const rule of this.syntax.blocks) {
      if (rule.kind !== 'tag' || rule.block !== node.type) continue;
      const tag = rule.tag.fill({});
      if (tag) return this.element(rule, tag, node, info, 0);
    }
    return this.writeInline(content);
  }

  private element(rule: CompiledTagBlockRule, tag: string, node: KmElementNode, info: BlockInfo, depth: number): string {
    let open = `<${tag}${this.attributes(rule.attrMap, node.attrs, info.attrs)}>`;
    let close = `</${tag}>`;
    if (rule.inner) {
      open += `<${rule.inner.tag}${this.attributes(rule.inner.attrMap, node.attrs, info.attrs)}>`;
      close = `</${rule.inner.tag}>${close}`;
    }
    const children = node.content ?? [];
    if (rule.content === 'blocks') {
      const separator = this.syntax.separator.write;
      const parts = this.writeParts(children, depth + 1);
      // A single textblock, on the line of the element (what it holds without a rule is read as what that holds).
      if (parts.length === 1 && this.syntax.model.blocks.get(parts[0].node.type)?.textblock) return open + parts[0].written + close;
      return open + separator + parts.map(part => part.written).join(separator) + separator + close;
    }
    if (rule.content === 'raw' || info.code) {
      const text = children.map(child => this.syntax.model.textOf(child as Draft)).join('');
      // The HTML parser drops a line end right after `<pre>`: one more keeps the text's own.
      const lead = this.syntax.markup === 'html' && !rule.inner && ['pre', 'textarea', 'listing'].includes(tag.toLowerCase()) && text.startsWith('\n') ? '\n' : '';
      return open + lead + this.syntax.escapes.raw.write(text) + close;
    }
    if (!info.content) return this.syntax.markup === 'xml' ? `<${tag}${this.attributes(rule.attrMap, node.attrs, info.attrs)}/>` : open;
    return open + this.writeInline(children) + close;
  }

  /** Inline content: text escaped, marks as nested elements (the longest running outside), atoms as elements. */
  writeInline(nodes: readonly KmNode[]): string {
    const { model } = this.syntax;
    const isBreak = (node: KmNode) => !!model.atoms.get(node.type) && model.textOf(node as Draft) === '\n';
    let content = nodes.filter(node => node.type !== 'text' || (node as KmTextNode).text);
    if (this.syntax.whitespace.collapse) content = collapseInline(content, isBreak);
    const markRule = (mark: KmMark) =>
      this.syntax.marks.find((rule): rule is CompiledTagMarkRule => rule.kind === 'tag' && rule.mark === mark.type && sameAttrs(rule.attrs, mark.attrs));
    const key = (mark: KmMark) => JSON.stringify([mark.type, mark.attrs ?? null]);
    const written = (node: KmNode) => ((node as { marks?: KmMark[] }).marks ?? []).filter(mark => markRule(mark));
    let out = '';
    const stack: { key: string; tag: string }[] = [];
    content.forEach((node, index) => {
      const marks = written(node);
      const keys = new Set(marks.map(key));
      let keep = 0;
      while (keep < stack.length && keys.has(stack[keep].key)) keep++;
      while (stack.length > keep) out += `</${(stack.pop() as { tag: string }).tag}>`;
      const runLength = (mark: KmMark) => {
        let end = index;
        while (end < content.length && written(content[end]).some(other => key(other) === key(mark))) end++;
        return end - index;
      };
      const opening = marks
        .filter(mark => !stack.some(entry => entry.key === key(mark)))
        .map(mark => ({ mark, length: runLength(mark), rank: model.marks.get(mark.type)?.rank ?? 0 }))
        .sort((a, b) => b.length - a.length || a.rank - b.rank);
      for (const { mark } of opening) {
        const rule = markRule(mark) as CompiledTagMarkRule;
        const markInfo = model.marks.get(mark.type);
        out += `<${rule.tag}${this.attributes(rule.attrMap, mark.attrs, markInfo?.attrs ?? {})}>`;
        stack.push({ key: key(mark), tag: rule.tag });
      }
      out += this.inlineNode(node);
    });
    while (stack.length) out += `</${(stack.pop() as { tag: string }).tag}>`;
    return out;
  }

  private inlineNode(node: KmNode): string {
    const escapes = this.syntax.escapes.text;
    if (node.type === 'text') return escapes.write((node as KmTextNode).text);
    const element = node as KmElementNode;
    const info = this.syntax.model.atoms.get(node.type);
    for (const rule of this.syntax.atoms) {
      if (rule.kind !== 'tag' || rule.atom !== node.type || !sameAttrs(rule.attrs, element.attrs)) continue;
      const mappings = rule.attrMap.filter(mapping => mapping.attr !== rule.text);
      const attrs = this.attributes(mappings, element.attrs, info?.attrs ?? {});
      if (rule.void) return this.syntax.markup === 'xml' ? `<${rule.tag}${attrs}/>` : `<${rule.tag}${attrs}>`;
      const text = rule.text ? element.attrs?.[rule.text] : this.syntax.model.textOf(element as Draft);
      return `<${rule.tag}${attrs}>${escapes.write(text === undefined || text === null ? '' : String(text))}</${rule.tag}>`;
    }
    return escapes.write(this.syntax.model.textOf(element as Draft));
  }
}

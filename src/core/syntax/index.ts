// The declarative syntax engine: reads a string into a `KmDocument` and writes it back, driven only by the type's
// `SyntaxDefinition` (ADR 0004). A definition is compiled once (compile.ts); then:
//
// - line ends are normalized, the document wrapper (`{\rtf1 … }`) is taken off;
// - comment rules split the outermost blocks out of the source (`<!-- km:heading {"level":2} -->…<!-- /km:heading -->`);
// - the rest is read in text mode (blocks.ts, inline.ts) or, for a syntax with tag rules, in markup mode (markup.ts);
// - what was read is fitted to the schema (model.ts): reading never throws on user input.
//
// Writing is the reverse, and escapes whatever would read back as syntax.

import type { JsonValue, KmDocument, KmElementNode, KmNode, TextType } from '../index';
import type { SyntaxDefinition } from '../syntax';
import { TextReader, TextWriter } from './blocks';
import type { Written } from './blocks';
import { compileSyntax } from './compile';
import type { CompiledCommentRule, CompiledSyntax } from './compile';
import { MarkupReader, MarkupWriter } from './markup';
import type { ContentState } from './content';
import type { BlockInfo, Draft } from './model';

import { SyntaxDefinitionError } from './errors';
import { readScope } from './templates';
import { trimEnd, trimStart } from './trim';

export { compileSyntax } from './compile';
export { SyntaxDefinitionError } from './errors';

/** The options of the syntax engine. */
export interface SyntaxOptions {
  /** The text type of a document embedded in a block (`<!-- km:text {"textType":"markdown"} -->`), by name. */
  resolveType?: (name: string) => TextType | undefined;
  /**
   * How many embedded documents the source read or the document written is in (0, the default, for the value itself).
   * Past `EMBED_DEPTH`, an embedded document is read and written as text, with its type's syntax ignored.
   */
  depth?: number;
}

/** How deep embedded documents are read and written with their type's syntax; deeper ones are kept as text. */
export const EMBED_DEPTH = 8;

interface CommentSegment {
  start: number;
  end: number;
  rule: CompiledCommentRule;
  name: string;
  attrs: Record<string, JsonValue>;
  /** `null` for a comment that closes itself (a leaf). */
  inner: string | null;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** JSON that a comment can hold: `--`, `<` and `>` written as escapes, which JSON reads back. */
const commentJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/--/g, '-\\u002d');

const commentRegexes = new WeakMap<CompiledSyntax, RegExp>();

/** The comments of comment rules in a source, outermost first, with what they enclose. */
const commentSegments = (syntax: CompiledSyntax, source: string): CommentSegment[] => {
  const rules = syntax.blocks.filter((rule): rule is CompiledCommentRule => rule.kind === 'comment');
  if (!rules.length || source.indexOf('<!--') === -1) return [];
  let regex = commentRegexes.get(syntax);
  if (!regex) {
    const namespaces = [...new Set(rules.map(rule => escapeRegExp(rule.namespace)))].join('|');
    regex = new RegExp(`^<!--[ \\t\\n]*(\\/?)(${namespaces}):([A-Za-z][\\w-]*)(?:[ \\t\\n]+(\\{[^]*\\}))?[ \\t\\n]*(\\/?)-->$`);
    commentRegexes.set(syntax, regex);
  }
  type Tag = { start: number; end: number; closing: boolean; selfClosing: boolean; namespace: string; name: string; json?: string };
  const tags: Tag[] = [];
  // A comment ends at the first `-->` after it opens (as in HTML): each one is matched on its own, and the scan goes on
  // after it, so that reading the comments takes linear time.
  for (let start = source.indexOf('<!--'); start !== -1;) {
    const close = source.indexOf('-->', start + 4);
    if (close === -1) break;
    const end = close + 3;
    const match = regex.exec(source.slice(start, end));
    if (match) tags.push({ start, end, closing: !!match[1], selfClosing: !!match[5], namespace: match[2], name: match[3], json: match[4] });
    start = source.indexOf('<!--', end);
  }
  // Pairs each opening comment with its closing one, nested ones of the same name counted.
  const closes = new Map<Tag, Tag>();
  const open = new Map<string, Tag[]>();
  for (const tag of tags) {
    const key = `${tag.namespace}:${tag.name}`;
    if (tag.selfClosing && !tag.closing) continue;
    if (!tag.closing) {
      const stack = open.get(key);
      if (stack) stack.push(tag);
      else open.set(key, [tag]);
    } else {
      const stack = open.get(key);
      const opener = stack?.pop();
      if (opener) closes.set(opener, tag);
    }
  }
  const segments: CommentSegment[] = [];
  let position = 0;
  for (const tag of tags) {
    if (tag.start < position || tag.closing) continue;
    const rule =
      rules.find(candidate => candidate.namespace === tag.namespace && candidate.block === tag.name) ??
      rules.find(candidate => candidate.namespace === tag.namespace && candidate.block === '*' && syntax.model.blocks.has(tag.name));
    if (!rule) continue;
    const close = closes.get(tag);
    if (!tag.selfClosing && !close) continue;
    let attrs: Record<string, JsonValue> = {};
    if (tag.json) {
      try {
        const parsed = JSON.parse(tag.json) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) attrs = parsed as Record<string, JsonValue>;
      } catch {
        // Attributes that are not JSON: none.
      }
    }
    const end = close ? close.end : tag.end;
    segments.push({ start: tag.start, end, rule, name: tag.name, attrs, inner: close ? source.slice(tag.end, close.start) : null });
    position = end;
  }
  return segments;
};

/** Reads a string with a syntax into a document the type's schema allows. Never throws on user input. */
export const readSyntax = (type: TextType, syntax: SyntaxDefinition, source: string, options: SyntaxOptions = {}): KmDocument => {
  const compiled = compileSyntax(type, syntax);
  return compiled.model.fitDocument({ type: 'doc', content: readScope(() => readDrafts(compiled, source, options)) });
};

const readDrafts = (syntax: CompiledSyntax, source: string, options: SyntaxOptions): Draft[] => {
  let text = source.replace(/\r\n?/g, '\n');
  if (syntax.wrapper) {
    const open = syntax.wrapper.open.source;
    const close = syntax.wrapper.close.source;
    const start = text.length - text.trimStart().length;
    if (text.startsWith(open, start)) {
      text = text.slice(start + open.length);
      const trimmed = text.trimEnd();
      if (trimmed.endsWith(close)) text = trimmed.slice(0, trimmed.length - close.length);
    }
  }
  const readSource = (part: string): Draft[] => (syntax.mode === 'markup' ? new MarkupReader(syntax).read(part) : new TextReader(syntax).readBlocks(part, syntax.separator, 0));
  const segments = commentSegments(syntax, text);
  if (!segments.length) return readSource(text);
  const drafts: Draft[] = [];
  let position = 0;
  const readBetween = (part: string) => {
    // The line ends between the comments and the blocks around them are not blocks.
    const trimmed = trimEnd(trimStart(part, '\n'), '\n');
    if (trimmed.trim()) drafts.push(...readSource(trimmed));
  };
  for (const segment of segments) {
    readBetween(text.slice(position, segment.start));
    drafts.push(...readComment(syntax, segment, readSource, options));
    position = segment.end;
  }
  readBetween(text.slice(position));
  return drafts;
};

/**
 * What reading or writing with another type's syntax gives, or `undefined` when the engine cannot honour that syntax: an
 * embedded document of a broken type is kept as text rather than make reading or writing throw.
 */
const withoutBrokenSyntax = <T>(run: () => T): T | undefined => {
  try {
    return run();
  } catch (error) {
    if (error instanceof SyntaxDefinitionError) return undefined;
    throw error;
  }
};

/** The block a comment encloses: the block named, its attributes from the JSON (which wins) and from what it encloses. */
const readComment = (syntax: CompiledSyntax, segment: CommentSegment, readSource: (part: string) => Draft[], options: SyntaxOptions): Draft[] => {
  const { rule, name, attrs } = segment;
  const info = syntax.model.blocks.get(name) as BlockInfo;
  if (rule.embed) {
    const typeName = attrs[rule.embed.typeAttr];
    const embedded = typeof typeName === 'string' ? options.resolveType?.(typeName) : undefined;
    const inner = segment.inner ?? '';
    const depth = (options.depth ?? 0) + 1;
    let document: KmDocument | undefined;
    if (embedded?.syntax && depth <= EMBED_DEPTH) document = withoutBrokenSyntax(() => readSyntax(embedded, embedded.syntax as SyntaxDefinition, inner, { ...options, depth }));
    document ??= { type: 'doc', content: inner.split('\n').map(line => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })) };
    return [{ type: name, attrs: { ...attrs, [rule.embed.documentAttr]: document as unknown as JsonValue } }];
  }
  if (segment.inner === null || !info.content) return [{ type: name, attrs }];
  const inner = readSource(segment.inner);
  if (inner.length === 1 && inner[0].type === name) return [{ ...inner[0], attrs: { ...inner[0].attrs, ...attrs } }];
  return [{ type: name, attrs, content: inner }];
};

/** Writes a document with a syntax. */
export const writeSyntax = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, options: SyntaxOptions = {}): string =>
  // The writer reads back what it writes.
  readScope(() => writeDocument(type, syntax, document, options));

const writeDocument = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, options: SyntaxOptions): string => {
  const compiled = compileSyntax(type, syntax);
  const blocks = compiled.model.fitDocument(document).content;
  const separator = compiled.separator;
  const comments = compiled.blocks.filter((rule): rule is CompiledCommentRule => rule.kind === 'comment');
  let body: string;
  if (compiled.mode === 'markup') {
    const writer = new MarkupWriter(compiled);
    const parts = blocks.map(node => writeComment(compiled, comments, node, () => writer.writeBlock(node), options) ?? writer.writeBlock(node));
    body = parts.join(separator.write) + (separator.terminates && parts.length ? separator.write : '');
  } else {
    const writer = new TextWriter(compiled, new TextReader(compiled));
    if (comments.length) {
      const parts = blocks.map(node => writeComment(compiled, comments, node, () => writer.writeBlocks([node], separator, 0), options) ?? writer.writeBlocks([node], separator, 0));
      body = parts.join(separator.write);
    } else body = writer.writeBlocks(blocks, separator, 0);
  }
  if (compiled.wrapper) body = compiled.wrapper.open.source + body + compiled.wrapper.close.source;
  return compiled.whitespace.newline === '\n' ? body : body.replace(/\n/g, compiled.whitespace.newline);
};

/** What `writeSyntaxCached()` keeps of a block: the block fitted, and what it was written as, by the container written before it. */
interface CachedBlock {
  /** `null`: the block does not fit on its own (the document is written whole). */
  fitted: KmElementNode | null;
  written: Map<string, Written>;
}

/**
 * What a writer of documents keeps of the blocks it wrote, for one text type: an editor writes its document after each edit,
 * and most of its blocks are the same objects as the last time (it keeps the JSON of the blocks that did not change). The
 * blocks are held weakly.
 */
export class SyntaxWriteCache {
  readonly blocks = new WeakMap<KmNode, CachedBlock>();
}

/**
 * Writes a document as `writeSyntax()` does, writing again only the blocks the cache does not have, by object: the same
 * string. `null` when it cannot be written so (the syntax has comment rules or markup, or a block does not fit on its own,
 * or not where it is): then `writeSyntax()` writes it.
 */
export const writeSyntaxCached = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, cache: SyntaxWriteCache): string | null =>
  readScope(() => writeCached(type, syntax, document, cache));

const writeCached = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, cache: SyntaxWriteCache): string | null => {
  const compiled = compileSyntax(type, syntax);
  if (compiled.mode === 'markup' || compiled.blocks.some(rule => rule.kind === 'comment')) return null;
  const { model, separator } = compiled;
  const writer = new TextWriter(compiled, new TextReader(compiled));
  const parts: Written[] = [];
  let state: ContentState | null = model.doc.start;
  for (const block of document.content ?? []) {
    let cached = cache.blocks.get(block);
    if (!cached) {
      cached = { fitted: model.fitTopBlock(block as Draft), written: new Map() };
      cache.blocks.set(block, cached);
    }
    const { fitted } = cached;
    state = fitted && state.step(fitted.type);
    if (!fitted || !state) return null;
    // A container without items is written with what the block before it left (writeBlock()): not on its own.
    if (!fitted.content?.length && compiled.blocks.some(rule => rule.kind === 'prefix' && rule.container?.block === fitted.type)) return null;
    // What a block is written as depends on the container written before it (a list after a list changes its marker).
    const previous = parts[parts.length - 1] as Written | undefined;
    const key = previous?.container ? `${compiled.blocks.indexOf(previous.container.rule)}:${previous.container.form}` : '';
    let written = cached.written.get(key);
    if (!written) {
      const part = writer.writePart(fitted, separator, 0, previous);
      if (!part) return null;
      cached.written.set(key, (written = part));
    }
    parts.push(written);
  }
  // A document the content expression needs more blocks for (an empty one): fitting it adds them.
  const fill = state.fill(model.creatable);
  if (fill?.length) return null;
  let body = writer.joinParts(parts, separator, 0);
  if (compiled.wrapper) body = compiled.wrapper.open.source + body + compiled.wrapper.close.source;
  return compiled.whitespace.newline === '\n' ? body : body.replace(/\n/g, compiled.whitespace.newline);
};

/** A block written in a comment, by the first comment rule for it; `null` when none is. */
const writeComment = (syntax: CompiledSyntax, rules: CompiledCommentRule[], node: KmNode, inner: () => string, options: SyntaxOptions): string | null => {
  const element = node as KmElementNode;
  const rule = rules.find(candidate => candidate.block === node.type) ?? rules.find(candidate => candidate.block === '*');
  if (!rule) return null;
  const info = syntax.model.blocks.get(node.type);
  if (!info) return null;
  const tag = `${rule.namespace}:${node.type}`;
  const attrs: Record<string, JsonValue> = {};
  for (const [name, value] of Object.entries(element.attrs ?? {})) {
    if (rule.embed && name === rule.embed.documentAttr) continue;
    const spec = info.attrs[name];
    if (spec && 'default' in spec && JSON.stringify(spec.default) === JSON.stringify(value)) continue;
    attrs[name] = value;
  }
  const json = Object.keys(attrs).length ? ` ${commentJson(attrs)}` : '';
  if (rule.embed) {
    const typeName = element.attrs?.[rule.embed.typeAttr];
    const embedded = typeof typeName === 'string' ? options.resolveType?.(typeName) : undefined;
    const document = element.attrs?.[rule.embed.documentAttr] as unknown as KmDocument | null | undefined;
    let text = '';
    if (document && typeof document === 'object' && Array.isArray(document.content)) {
      const depth = (options.depth ?? 0) + 1;
      const written =
        embedded?.syntax && depth <= EMBED_DEPTH
          ? withoutBrokenSyntax(() => writeSyntax(embedded, embedded.syntax as SyntaxDefinition, document, { ...options, depth }))
          : undefined;
      text = written ?? document.content.map(block => syntax.model.textOf(block as Draft)).join('\n');
    }
    return `<!-- ${tag}${json} -->${text}<!-- /${tag} -->`;
  }
  if (!info.content) return `<!-- ${tag}${json} /-->`;
  return `<!-- ${tag}${json} -->${inner()}<!-- /${tag} -->`;
};

/** The document as the syntax reads it back: what writing it then reading it gives. */
export const normalizeDocument = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, options: SyntaxOptions = {}): KmDocument =>
  readSyntax(type, syntax, writeSyntax(type, syntax, document, options), options);

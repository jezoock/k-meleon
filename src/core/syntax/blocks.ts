// Blocks in text mode: the lines of a source as blocks, by the block rules of a syntax (prefix, fence, template), and
// blocks written back. Reading is one pass over the source with positions: at a block start, the rules are tried by
// priority (after up to three spaces of indentation); what no rule reads is the default block, which runs to the next
// separator, or to a line that a rule reads (a heading right after a paragraph). Blocks that hold blocks read their
// inner source (the continuation lines of a list item, without their prefix; what a template encloses) in turn, down to
// `MAX_DEPTH`; deeper, the syntax is text. The searches are cached, so that reading stays linear in the source but for
// the nesting of blocks.

import type { Attrs, JsonValue, KmElementNode, KmNode, KmTextNode } from '../index';
import { readInline, writeInline } from './inline';
import type { CompiledBlockRule, CompiledFenceRule, CompiledPrefixRule, CompiledSeparator, CompiledSyntax, CompiledTemplateBlockRule } from './compile';
import type { BlockInfo, Draft } from './model';

interface Read {
  drafts: Draft[];
  end: number;
}

type TemplateForm = CompiledTemplateBlockRule['forms'][number];

/** A part of a source being read as a source of its own: it starts at `offset` in `base`. */
interface Slice {
  source: string;
  base: string;
  offset: number;
}

/** How many sources the caches of a reader keep, per template form. */
const KEPT_SOURCES = 8;

/** The entry of a source in a short list of recent ones, moved first; `undefined` when it is not there. */
const recent = <T extends { source: string }>(entries: T[], source: string): T | undefined => {
  const index = entries.findIndex(entry => entry.source === source);
  if (index === -1) return undefined;
  const [entry] = entries.splice(index, 1);
  entries.unshift(entry);
  return entry;
};

/** Adds an entry first in a short list of recent ones. */
const remember = <T>(entries: T[], entry: T): T => {
  entries.unshift(entry);
  if (entries.length > KEPT_SOURCES) entries.pop();
  return entry;
};

interface Close {
  start: number;
  end: number;
  values: Record<string, string>;
}

/** Whether a fence at a position opens a fenced block: an info string with the fence character is text (`` ```a``` `` is code). */
const opensFence = (source: string, start: number, fence: string): boolean => {
  const char = fence[0];
  let runEnd = start + fence.length;
  if ([...fence].every(c => c === char)) while (source[runEnd] === char) runEnd++;
  return !source.slice(runEnd, lineEnd(source, runEnd)).includes(char);
};

const lineEnd = (source: string, from: number) => {
  const at = source.indexOf('\n', from);
  return at === -1 ? source.length : at;
};

/** The indentation allowed before block syntax at a line start: up to three spaces. */
const indentation = (source: string, at: number) => {
  let i = 0;
  while (i < 3 && source[at + i] === ' ') i++;
  return i;
};

const sameAttrs = (fixed: Attrs, attrs: Attrs | undefined) => Object.entries(fixed).every(([name, value]) => JSON.stringify(attrs?.[name] ?? null) === JSON.stringify(value));

/** Reads the blocks of a source in text mode. */
export class TextReader {
  private readonly syntax: CompiledSyntax;
  private readonly separatorCache = new Map<CompiledSeparator, { source: string; from: number; at: number; end: number }>();
  /** The closings of a template's openings, by source (the latest sources first: a few are kept). */
  private readonly pairs = new WeakMap<TemplateForm, { source: string; closes: Map<number, Close> }[]>();
  /** The last closing of raw content found, by source (the latest sources first: a few are kept). */
  private readonly rawCloses = new WeakMap<TemplateForm, { source: string; from: number; close: Close | null }[]>();
  /**
   * The content of the template blocks being read, innermost last, each a slice of a source read before (its base): the
   * closings in a slice are found in its base, once for all the blocks nested in it.
   */
  private readonly slices: Slice[] = [];
  /** Atom templates holding a line end (a hard break, `\` and a line end): a separator inside one is not one. */
  private readonly newlineHeads: { head: string; offset: number }[];

  constructor(syntax: CompiledSyntax) {
    this.syntax = syntax;
    this.newlineHeads = syntax.inline.flatMap(rule =>
      rule.kind === 'template' && 'atom' in rule ? rule.forms.filter(form => form.head.includes('\n')).map(form => ({ head: form.head, offset: form.head.indexOf('\n') })) : [],
    );
  }

  /** The blocks of a source, separated by a separator. */
  readBlocks(source: string, separator: CompiledSeparator, depth: number): Draft[] {
    const drafts: Draft[] = [];
    const length = source.length;
    const ignoreNewlines = this.syntax.whitespace.ignoreNewlines;
    let position = 0;
    /** The end of the separator at the position, or -1. */
    const separatorAt = () => {
      const next = this.nextSeparator(source, position, separator);
      return next.at === position ? next.end : -1;
    };
    const skip = () => {
      for (;;) {
        if (ignoreNewlines && source[position] === '\n') position++;
        else if (separator.absorbs && separatorAt() !== -1) position = separatorAt();
        else return;
      }
    };
    skip();
    while (position < length) {
      const read = this.readBlock(source, position, separator, depth);
      drafts.push(...read.drafts);
      const start = position;
      position = read.end;
      if (position >= length) break;
      const end = separatorAt();
      if (end !== -1) {
        position = end;
        skip();
        // A separator that ends the source: an empty block after it, unless separators end blocks or absorb each other.
        if (position >= length && !separator.terminates && !separator.absorbs) drafts.push({ type: this.syntax.defaultBlock });
      } else if (source[position] === '\n') {
        position++;
        if (ignoreNewlines) skip();
      } else if (position === start) position++;
    }
    return drafts;
  }

  /** The next separator from a position that is one (not escaped, not inside an atom): its start and end. */
  private nextSeparator(source: string, from: number, separator: CompiledSeparator): { at: number; end: number } {
    const cached = this.separatorCache.get(separator);
    if (cached && cached.source === source && cached.from <= from && (cached.at === -1 || cached.at >= from)) return cached;
    const escapes = this.syntax.escapes.text;
    let at = -1;
    let end = -1;
    separator.find.lastIndex = from;
    for (let match = separator.find.exec(source); match; match = separator.find.exec(source)) {
      if (!match[0].length) {
        separator.find.lastIndex++;
        continue;
      }
      const start = match.index;
      const stop = start + match[0].length;
      const inAtom = this.newlineHeads.some(
        ({ head, offset }) =>
          start - offset >= from && stop <= start - offset + head.length && source.startsWith(head, start - offset) && !escapes.isEscaped(source, start - offset),
      );
      if (!escapes.isEscaped(source, start) && !inAtom) {
        at = start;
        end = stop;
        break;
      }
      separator.find.lastIndex = start + 1;
    }
    const result = { source, from, at, end };
    this.separatorCache.set(separator, result);
    return result;
  }

  /** Whether block syntax starts at a line start (a rule reads it): it ends a default block before it. */
  startsBlock(source: string, at: number, depth: number): number {
    if (depth >= this.syntax.maxDepth || at >= source.length) return -1;
    const indent = indentation(source, at);
    const start = at + indent;
    for (const rule of this.syntax.blocks) {
      switch (rule.kind) {
        case 'prefix':
          for (const form of rule.forms) {
            form.regex.lastIndex = start;
            const match = form.regex.exec(source);
            if (match) return indent + Math.max(1, match[0].length);
          }
          break;
        case 'fence':
          for (const fence of rule.fences) if (source.startsWith(fence, start) && opensFence(source, start, fence)) return indent + fence.length;
          break;
        case 'template':
          for (const form of rule.forms) if (form.open.match(source, start)) return indent + form.open.head.length;
          break;
        default:
          break;
      }
    }
    return -1;
  }

  private readBlock(source: string, position: number, separator: CompiledSeparator, depth: number): Read {
    if (depth < this.syntax.maxDepth) {
      const atLineStart = position === 0 || source[position - 1] === '\n';
      const start = position + (atLineStart ? indentation(source, position) : 0);
      for (const rule of this.syntax.blocks) {
        let read: Read | null = null;
        if (rule.kind === 'prefix') read = rule.container ? this.readContainer(rule, source, start, depth) : this.readPrefix(rule, source, start, depth);
        else if (rule.kind === 'fence') read = this.readFence(rule, source, start);
        else if (rule.kind === 'template') read = this.readTemplate(rule, source, start, depth);
        if (read) return read;
      }
    }
    return this.readDefault(source, position, separator, depth);
  }

  private readDefault(source: string, position: number, separator: CompiledSeparator, depth: number): Read {
    const next = this.nextSeparator(source, position, separator);
    let end = next.at === -1 ? source.length : next.at;
    if (!this.syntax.whitespace.ignoreNewlines) {
      for (let at = source.indexOf('\n', position); at !== -1 && at < end; at = source.indexOf('\n', at + 1)) {
        if (this.startsBlock(source, at + 1, depth) !== -1) {
          end = at;
          break;
        }
      }
    }
    const info = this.syntax.model.blocks.get(this.syntax.defaultBlock) as BlockInfo;
    return { drafts: [{ type: info.name, content: readInline(this.syntax, info, source.slice(position, end)) }], end };
  }

  /** The attributes of a prefix match, or `null` when they are not valid. */
  private prefixAttrs(rule: CompiledPrefixRule, form: CompiledPrefixRule['forms'][number], match: RegExpExecArray): Record<string, JsonValue> | null {
    const raw: Record<string, string> = {};
    if (rule.repeat && match.groups?.repeat !== undefined) raw[rule.repeat.attr] = String([...match.groups.repeat].length / [...rule.repeat.char].length);
    form.placeholders.forEach((name, index) => {
      raw[name] = this.syntax.escapes.attribute.read(match.groups?.[`v${index}`] ?? '');
    });
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    if (!this.syntax.model.validAttrs(info.attrs, raw)) return null;
    return { ...rule.attrs, ...raw } as Record<string, JsonValue>;
  }

  /** A prefix block at a position: the rule's block, its attributes, its number (`{n}`) and where its marker ends. */
  private matchPrefix(rule: CompiledPrefixRule, source: string, start: number): { attrs: Record<string, JsonValue>; n?: string; end: number } | null {
    for (const form of rule.forms) {
      form.regex.lastIndex = start;
      const match = form.regex.exec(source);
      if (!match) continue;
      const attrs = this.prefixAttrs(rule, form, match);
      if (attrs) return { attrs, n: match.groups?.n, end: start + match[0].length };
    }
    return null;
  }

  private readPrefix(rule: CompiledPrefixRule, source: string, start: number, depth: number): Read | null {
    const marker = this.matchPrefix(rule, source, start);
    if (!marker) return null;
    return this.readPrefixContent(rule, source, marker.end, marker.attrs, depth);
  }

  private readPrefixContent(rule: CompiledPrefixRule, source: string, from: number, attrs: Record<string, JsonValue>, depth: number): Read {
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    let end = lineEnd(source, from);
    if (rule.content === 'inline') return { drafts: [{ type: rule.block, attrs, content: readInline(this.syntax, info, source.slice(from, end)) }], end };
    const lines = [source.slice(from, end)];
    const continuation = rule.continuation;
    if (continuation !== undefined) {
      const trimmed = continuation.replace(/[ \t]+$/, '');
      const strip = (line: string): string | null => {
        if (line.startsWith(continuation)) return line.slice(continuation.length);
        // A blank line of the block: the marker without the whitespace after it (`>` alone). As `>text` does not start the
        // block, it does not continue it either.
        if (trimmed && line.startsWith(trimmed) && !line.slice(trimmed.length).trim()) return '';
        return null;
      };
      let at = end;
      while (at < source.length && source[at] === '\n') {
        const start = at + 1;
        const stop = lineEnd(source, start);
        const line = source.slice(start, stop);
        const stripped = strip(line);
        if (stripped !== null) {
          lines.push(stripped);
          at = end = stop;
          continue;
        }
        if (trimmed || line.trim()) break;
        // Blank lines belong to the block when a continuation line follows them.
        let probe = stop;
        const blanks = [line];
        while (probe < source.length) {
          const next = lineEnd(source, probe + 1);
          const text = source.slice(probe + 1, next);
          if (text.trim()) break;
          blanks.push(text);
          probe = next;
        }
        if (probe >= source.length || strip(source.slice(probe + 1, lineEnd(source, probe + 1))) === null) break;
        lines.push(...blanks.map(() => ''));
        at = end = probe;
      }
    }
    const content = this.readBlocks(lines.join('\n'), rule.separator, depth + 1);
    return { drafts: [{ type: rule.block, attrs, content }], end };
  }

  /** Items of one rule that follow each other across the container separator, in their container (a list). */
  private readContainer(rule: CompiledPrefixRule, source: string, start: number, depth: number): Read | null {
    const container = rule.container as NonNullable<CompiledPrefixRule['container']>;
    const first = this.matchPrefix(rule, source, start);
    if (!first) return null;
    const items: Draft[] = [];
    let marker: ReturnType<TextReader['matchPrefix']> = first;
    let end = start;
    while (marker) {
      const item = this.readPrefixContent(rule, source, marker.end, marker.attrs, depth + 1);
      items.push(...item.drafts);
      end = item.end;
      container.separator.at.lastIndex = end;
      const match = container.separator.at.exec(source);
      if (!match || !match[0].length) break;
      const next = end + match[0].length;
      marker = this.matchPrefix(rule, source, next + (next === 0 || source[next - 1] === '\n' ? indentation(source, next) : 0));
    }
    const attrs: Record<string, JsonValue> = { ...container.attrs };
    if (container.numbering && first.n !== undefined) attrs[container.numbering] = first.n;
    return { drafts: [{ type: container.block, attrs, content: items }], end };
  }

  private readFence(rule: CompiledFenceRule, source: string, start: number): Read | null {
    for (const fence of rule.fences) {
      if (!source.startsWith(fence, start) || !opensFence(source, start, fence)) continue;
      const char = fence[0];
      const repeated = [...fence].every(c => c === char);
      let runEnd = start + fence.length;
      if (repeated) while (source[runEnd] === char) runEnd++;
      const run = runEnd - start;
      const openEnd = lineEnd(source, runEnd);
      const info = source.slice(runEnd, openEnd).trim();
      let contentEnd = source.length;
      let end = source.length;
      for (let at = openEnd; at < source.length; at = lineEnd(source, at + 1)) {
        const lineStart = at + 1;
        const stop = lineEnd(source, lineStart);
        const indent = indentation(source, lineStart);
        let close = lineStart + indent;
        if (repeated) while (source[close] === char) close++;
        else if (source.startsWith(fence, close)) close += fence.length;
        if ((repeated ? close - lineStart - indent >= run : close > lineStart + indent) && !source.slice(close, stop).trim()) {
          contentEnd = at;
          end = stop;
          break;
        }
      }
      const raw = openEnd >= source.length ? '' : source.slice(openEnd + 1, Math.max(openEnd + 1, contentEnd));
      const attrs: Record<string, JsonValue> = { ...rule.attrs };
      if (rule.info && info) attrs[rule.info] = this.syntax.escapes.attribute.read(info);
      const text = this.syntax.escapes.raw.read(raw);
      return { drafts: [{ type: rule.block, attrs, content: text ? [{ type: 'text', text }] : [] }], end };
    }
    return null;
  }

  /** Where a source starts in the source it is a slice of (itself, when it is none). */
  private sliceOf(source: string): Slice {
    const slice = this.slices[this.slices.length - 1];
    return slice?.source === source ? slice : { source, base: source, offset: 0 };
  }

  /** Where the block a template opens at a position closes, nested blocks of the same template counted. */
  private closeOf(form: TemplateForm, raw: boolean, source: string, open: number, openEnd: number): Close | null {
    // Found in the base of the source, then moved back: a closing past the end of the slice is none.
    const { base, offset } = this.sliceOf(source);
    const close = raw ? this.rawCloseOf(form, base, openEnd + offset) : this.pairedCloseOf(form, base, open + offset);
    if (!close || close.end > offset + source.length) return null;
    return offset ? { start: close.start - offset, end: close.end - offset, values: close.values } : close;
  }

  /** Raw content: the first closing after the opening (the last search is reused: it is the same for the openings before it). */
  private rawCloseOf(form: TemplateForm, source: string, openEnd: number): Close | null {
    const entries = this.rawCloses.get(form) ?? [];
    this.rawCloses.set(form, entries);
    const last = recent(entries, source);
    if (last && last.from <= openEnd && (!last.close || last.close.start >= openEnd)) return last.close;
    let close: Close | null = null;
    for (let at = source.indexOf(form.close.head, openEnd); at !== -1 && !close; at = source.indexOf(form.close.head, at + 1)) {
      const match = form.close.match(source, at);
      if (match) close = { start: at, end: match.end, values: match.values };
    }
    if (last) Object.assign(last, { from: openEnd, close });
    else remember(entries, { source, from: openEnd, close });
    return close;
  }

  /** The closing paired with an opening: every opening is paired with its closing, once per source. */
  private pairedCloseOf(form: TemplateForm, source: string, open: number): Close | null {
    const entries = this.pairs.get(form) ?? [];
    this.pairs.set(form, entries);
    let pairs = recent(entries, source);
    if (!pairs) {
      pairs = remember(entries, { source, closes: new Map() });
      const stack: { start: number; end: number }[] = [];
      let o = source.indexOf(form.open.head);
      let c = source.indexOf(form.close.head);
      while (c !== -1) {
        if (o !== -1 && o < c) {
          const match = form.open.match(source, o);
          if (match) stack.push({ start: o, end: match.end });
          o = source.indexOf(form.open.head, o + 1);
          continue;
        }
        const match = form.close.match(source, c);
        const top = stack[stack.length - 1];
        if (match && top && c >= top.end) {
          stack.pop();
          pairs.closes.set(top.start, { start: c, end: match.end, values: match.values });
          c = source.indexOf(form.close.head, match.end);
          if (o !== -1 && o < match.end) o = source.indexOf(form.open.head, match.end);
        } else c = source.indexOf(form.close.head, c + 1);
      }
    }
    return pairs.closes.get(open) ?? null;
  }

  private readTemplate(rule: CompiledTemplateBlockRule, source: string, start: number, depth: number): Read | null {
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    for (const form of rule.forms) {
      const open = form.open.match(source, start);
      if (!open) continue;
      const close = this.closeOf(form, rule.content === 'raw', source, start, open.end);
      if (!close) continue;
      const values = { ...open.values, ...close.values };
      if (!this.syntax.model.validAttrs(info.attrs, values)) continue;
      const attrs: Record<string, JsonValue> = { ...rule.attrs, ...values };
      const inner = source.slice(open.end, close.start);
      let content: Draft[];
      if (rule.content === 'blocks') {
        // Its content, a slice of the source: the blocks nested in it find their closings in the same base.
        const outer = this.sliceOf(source);
        this.slices.push({ source: inner, base: outer.base, offset: outer.offset + open.end });
        try {
          content = this.readBlocks(inner, rule.separator, depth + 1);
        } finally {
          this.slices.pop();
        }
      } else if (rule.content === 'raw') content = inner ? [{ type: 'text', text: this.syntax.escapes.raw.read(inner) }] : [];
      else content = readInline(this.syntax, info, inner);
      return { drafts: [{ type: rule.block, attrs, content }], end: close.end };
    }
    return null;
  }
}

// Writing

/** Writes blocks in text mode. */
export class TextWriter {
  private readonly syntax: CompiledSyntax;
  private readonly reader: TextReader;

  constructor(syntax: CompiledSyntax, reader: TextReader) {
    this.syntax = syntax;
    this.reader = reader;
  }

  /** Blocks, separated by a separator. */
  writeBlocks(nodes: readonly KmNode[], separator: CompiledSeparator, depth: number): string {
    return this.join(this.writeParts(nodes, separator, depth), separator, true);
  }

  /** Written blocks joined by a separator, and ended by it when it ends blocks (and `terminate`). */
  private join(parts: string[], separator: CompiledSeparator, terminate: boolean): string {
    if (separator.absorbs && parts.length > 1) {
      // Two separators in a row read as one: a block written as nothing (an empty paragraph) cannot be between two others.
      const kept = parts.filter(part => /\S/.test(part));
      parts = kept.length ? kept : parts.slice(0, 1);
    }
    return parts.join(separator.write) + (terminate && separator.terminates && parts.length ? separator.write : '');
  }

  /**
   * Blocks written, one part each. A block that holds blocks and has no syntax here (none, or nested deeper than the
   * syntax reads) gives its blocks, in its place: iteratively, as a document given to write can be nested deeper than the
   * stack allows. The blocks written with a syntax nest no deeper than `maxDepth`.
   */
  private writeParts(nodes: readonly KmNode[], separator: CompiledSeparator, depth: number): string[] {
    const parts: string[] = [];
    const pending = nodes.slice().reverse() as KmElementNode[];
    while (pending.length) {
      const node = pending.pop() as KmElementNode;
      const written = this.writeBlock(node, separator, depth);
      if (written !== null) parts.push(written);
      else for (let i = (node.content?.length ?? 0) - 1; i >= 0; i--) pending.push((node.content as KmElementNode[])[i]);
    }
    return parts;
  }

  /** A block written with its syntax, or as the default block; `null` for one that holds blocks and has no syntax here. */
  private writeBlock(node: KmElementNode, separator: CompiledSeparator, depth: number): string | null {
    const info = this.syntax.model.blocks.get(node.type);
    if (depth < this.syntax.maxDepth && info) {
      for (const rule of this.syntax.blocks) {
        const written = this.writeRule(rule, node, info, depth);
        if (written !== null) return written;
      }
    }
    if (!info || info.textblock || !info.content) return this.writeDefault(node, separator, depth);
    return null;
  }

  private writeRule(rule: CompiledBlockRule, node: KmElementNode, info: BlockInfo, depth: number): string | null {
    const attrs = node.attrs ?? {};
    switch (rule.kind) {
      case 'prefix': {
        if (rule.container && rule.container.block === node.type && sameAttrs(rule.container.attrs, attrs)) return this.writeContainer(rule, node, depth);
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        return this.writeItem(rule, node, depth, undefined);
      }
      case 'fence': {
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        const text = (node.content ?? []).map(child => this.syntax.model.textOf(child as Draft)).join('');
        const content = this.syntax.escapes.raw.write(text);
        const infoValue = rule.info ? attrs[rule.info] : null;
        const infoText = infoValue === null || infoValue === undefined ? '' : this.syntax.escapes.attribute.write(String(infoValue)).replace(/\n/g, ' ').trim();
        const fence = rule.fences.find(candidate => !infoText.includes(candidate[0])) ?? rule.fences[0];
        const char = fence[0];
        const repeated = [...fence].every(c => c === char);
        let run = fence.length;
        if (repeated) {
          // Longer than any run of its character at a line start of the content.
          for (const match of content.matchAll(new RegExp(`^ {0,3}(${char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}+)`, 'gm'))) run = Math.max(run, match[1].length + 1);
        }
        const open = (repeated ? char.repeat(run) : fence) + (infoText.includes(char) ? '' : infoText);
        const close = repeated ? char.repeat(run) : fence;
        return content ? `${open}\n${content}\n${close}` : `${open}\n${close}`;
      }
      case 'template': {
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        const form = rule.forms[0];
        const open = form.open.fill(attrs);
        const close = form.close.fill(attrs);
        if (open === null || close === null) return null;
        let content: string;
        if (rule.content === 'blocks') content = this.writeBlocks(node.content ?? [], rule.separator, depth + 1);
        else if (rule.content === 'raw') content = this.syntax.escapes.raw.write((node.content ?? []).map(child => this.syntax.model.textOf(child as Draft)).join(''));
        else content = this.writeTextblock(info, node.content ?? [], { blockStart: false });
        return open + content + close;
      }
      default:
        return null;
    }
  }

  private writeContainer(rule: CompiledPrefixRule, node: KmElementNode, depth: number): string {
    const container = rule.container as NonNullable<CompiledPrefixRule['container']>;
    const start = container.numbering ? Number(node.attrs?.[container.numbering] ?? 1) : 1;
    return (node.content ?? [])
      .map((item, index) =>
        item.type === rule.block
          ? this.writeItem(rule, item as KmElementNode, depth + 1, (Number.isFinite(start) ? start : 1) + index)
          : this.join(this.writeParts([item], rule.separator, depth + 1), rule.separator, false),
      )
      .join(container.separator.write);
  }

  /** A block written with its prefix: on one line (inline content), or with its blocks on continuation lines. */
  private writeItem(rule: CompiledPrefixRule, node: KmElementNode, depth: number, n: number | undefined): string {
    const attrs = node.attrs ?? {};
    const template = rule.forms[0].template;
    let prefix = template.fill({ ...attrs, n: n ?? 1 }) ?? template.source.replace(/\{[A-Za-z][\w-]*\}/g, '');
    if (rule.repeat) {
      // The first character of the prefix, repeated: `###` for a level 3.
      const count = Number(attrs[rule.repeat.attr]);
      prefix = rule.repeat.char.repeat((Number.isInteger(count) ? Math.min(rule.repeat.max, Math.max(rule.repeat.min, count)) : rule.repeat.min) - 1) + prefix;
    }
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    if (rule.content === 'inline') return prefix + this.writeTextblock(info, node.content ?? [], { blockStart: false, flatten: true });
    const body = this.writeBlocks(node.content ?? [], rule.separator, depth + 1);
    const lines = body.split('\n');
    // Blank lines that end the block are not its own: an empty paragraph cannot end it.
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    const continuation = rule.continuation ?? '';
    const blank = continuation.replace(/[ \t]+$/, '');
    return [prefix + lines[0], ...lines.slice(1).map(line => (line ? continuation + line : blank))].join('\n');
  }

  /** A textblock written without a rule: as the default block, whose lines may start blocks. */
  private writeDefault(node: KmElementNode, separator: CompiledSeparator, depth: number): string {
    const { model, defaultBlock } = this.syntax;
    const info = model.blocks.get(defaultBlock) as BlockInfo;
    const content = model.blocks.get(node.type)?.textblock
      ? model.blocks.get(node.type)?.code
        ? (node.content ?? []).filter(child => child.type === 'text').map(child => ({ type: 'text', text: (child as KmTextNode).text }) as KmTextNode)
        : (node.content ?? [])
      : [];
    const fitted = model.fitInline(info, content as Draft[]);
    const lineStart = (line: string) => this.reader.startsBlock(line, 0, depth);
    let written = this.writeTextblock(info, fitted, { blockStart: true, lineStart });
    // A line end that would read as a separator (a blank line): the content is written on one line.
    if (separator.absorbs && written.includes('\n') && this.breaks(written, separator)) written = this.writeTextblock(info, fitted, { blockStart: true, lineStart, flatten: true });
    return written;
  }

  /** Whether written content holds what reads as a separator (a blank line), or starts or ends with a line end. */
  private breaks(written: string, separator: CompiledSeparator): boolean {
    if (/^[ \t]*\n|\n[ \t]*$/.test(written)) return true;
    separator.find.lastIndex = 0;
    for (let match = separator.find.exec(written); match; match = separator.find.exec(written)) {
      if (!match[0].length) {
        separator.find.lastIndex++;
        continue;
      }
      if (!this.syntax.escapes.text.isEscaped(written, match.index)) return true;
    }
    return false;
  }

  private writeTextblock(info: BlockInfo, content: readonly KmNode[], options: Parameters<typeof writeInline>[3]): string {
    return writeInline(this.syntax, info, content, options);
  }
}

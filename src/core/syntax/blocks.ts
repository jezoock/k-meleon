// Blocks in text mode: the lines of a source as blocks, by the block rules of a syntax (prefix, fence, template), and
// blocks written back. Reading is one pass over the source with positions: at a block start, the rules are tried by
// priority (after up to three spaces of indentation); what no rule reads is the default block, which runs to the next
// separator, or to a line that a rule reads (a heading right after a paragraph). Blocks that hold blocks read their
// inner source (the continuation lines of a list item, without their prefix; what a template encloses) in turn, down to
// `MAX_DEPTH`; deeper, the syntax is text. The searches are cached, so that reading stays linear in the source but for
// the nesting of blocks.

import type { Attrs, JsonValue, KmElementNode, KmNode, KmTextNode } from '../index';
import { firstToken, oneLine } from '../attrs';
import { listStart } from '../list-start';
import { readInline, writeInline } from './inline';
import { closingRun, trimEnd } from './trim';
import { canStart } from './compile';
import type {
  CompiledBlockRule,
  CompiledFenceRule,
  CompiledIndentRule,
  CompiledLineRule,
  CompiledPrefixRule,
  CompiledSeparator,
  CompiledSyntax,
  CompiledTemplateBlockRule,
  CompiledUnderlineRule,
} from './compile';
import type { BlockInfo, Draft } from './model';

interface Read {
  drafts: Draft[];
  end: number;
  /** Set for an item of a container with a tightness: a blank line separates two of its blocks. */
  spaced?: boolean;
  /** It ends in a fence that nothing closes: the blank lines after it are part of its code. */
  open?: boolean;
}

/** What `readBlocks()` finds in passing, for the items of a container with a tightness. */
interface Found {
  /** A blank line separates two blocks. */
  spaced: boolean;
  /** The last block is in an unclosed fence. */
  open?: boolean;
}

/** A blank line, in what is written between two blocks. */
const BLANK_LINE = /\n[ \t]*\n/;

/** Whether a blank line is right before a position: two line ends in the whitespace that precedes it. */
const blankBefore = (source: string, at: number): boolean => {
  let lines = 0;
  for (let i = at - 1; i >= 0 && lines < 2 && (source[i] === '\n' || source[i] === ' ' || source[i] === '\t'); i--) if (source[i] === '\n') lines++;
  return lines === 2;
};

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

/**
 * The info string of a fence, on one line, as `info` and `infoRest` share it: the first word and what follows. Where `info`
 * is a token and the first word is not one, or where what follows starts with the same token, the second is the whole info
 * string: it then says by itself that it is written alone (`joinInfo()`), and nothing is lost.
 */
const splitInfo = (info: string, token: boolean): [head: string, rest: string] => {
  const space = info.indexOf(' ');
  const word = space === -1 ? info : info.slice(0, space);
  const tail = space === -1 ? '' : info.slice(space).trim();
  const head = token ? (firstToken(info) ?? '') : word;
  const apart = word === head && !(token && head && firstToken(tail) === head);
  return [head, apart ? tail : info];
};

/** The info string of the two attributes of a fence: `splitInfo()` reads back what it gave. */
const joinInfo = (head: string, rest: string, token: boolean): string => {
  if (!head || !rest) return head || rest;
  return token && firstToken(rest) === head ? rest : `${head} ${rest}`;
};

/** The first line of a text (`text.split('\n')[0]`, without splitting the rest). */
const firstLine = (text: string): string => {
  const newline = text.indexOf('\n');
  return newline === -1 ? text : text.slice(0, newline);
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

/** The indentation of the line at a position in columns (a tab goes to the next multiple of four), and where its text starts. */
const columnsAt = (source: string, at: number) => {
  let width = 0;
  let text = at;
  for (; source[text] === ' ' || source[text] === '\t'; text++) width += source[text] === '\t' ? 4 - (width % 4) : 1;
  return { width, text };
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

  /** The blocks of a source, separated by a separator, and what else is `found` in it. */
  readBlocks(source: string, separator: CompiledSeparator, depth: number, found?: Found): Draft[] {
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
        // A line of spaces (tried first: searching a separator from each of a thousand such lines reads the rest each time).
        const spaces = (source[position] === ' ' || source[position] === '\t') && separator.absorbs && (position === 0 || source[position - 1] === '\n');
        const blankLine = () => position < length && (position === 0 || source[position - 1] === '\n') && /^[ \t]*(?:\n|$)/.test(source.slice(position, position + 80));
        if (ignoreNewlines && source[position] === '\n') position++;
        else if (spaces && blankLine()) {
          const newline = source.indexOf('\n', position);
          position = newline === -1 ? length : newline + 1;
        } else if (separator.absorbs && separatorAt() !== -1) position = separatorAt();
        else if (separator.absorbs && blankLine()) {
          const newline = source.indexOf('\n', position);
          position = newline === -1 ? length : newline + 1;
        } else return;
      }
    };
    skip();
    /** A block has been read, which the next one may be apart from. */
    let following = false;
    while (position < length) {
      const read = this.readBlock(source, position, separator, depth);
      if (found && following && read.drafts.length && blankBefore(source, position)) found.spaced = true;
      following = true;
      if (found) found.open = read.open;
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
        skip();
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

  /**
   * Whether block syntax starts at a line start (a rule reads it): the length of what it starts with, or -1. With `interrupting`
   * (the line follows a line of a paragraph), a rule with an `interrupt` test only counts when the line passes it, and a block
   * of indented lines does not.
   */
  startsBlock(source: string, at: number, depth: number, interrupting = true): number {
    if (depth >= this.syntax.maxDepth || at >= source.length) return -1;
    const indent = indentation(source, at);
    const start = at + indent;
    const unit = source.charCodeAt(start);
    for (const rule of this.syntax.blocks) {
      switch (rule.kind) {
        case 'prefix':
          for (const form of rule.forms) {
            if (!canStart(form.first, unit)) continue;
            form.regex.lastIndex = start;
            const match = form.regex.exec(source);
            if (!match) continue;
            if (interrupting && rule.interrupt) {
              rule.interrupt.lastIndex = start;
              if (!rule.interrupt.test(source.slice(0, lineEnd(source, start)))) continue;
            }
            return indent + Math.max(1, match[0].length);
          }
          break;
        case 'fence':
          for (const fence of rule.fences) if (source.startsWith(fence, start) && opensFence(source, start, fence)) return indent + fence.length;
          break;
        case 'line':
          rule.read.lastIndex = start;
          if (rule.read.test(source)) return indent + 1;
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

  /** The underline rule and the value that the line at a position is an underline of (after up to three spaces), or `null`. */
  private underlineAt(source: string, at: number): { rule: CompiledUnderlineRule; value: JsonValue } | null {
    const start = at + indentation(source, at);
    const char = source[start];
    for (const rule of this.syntax.blocks) {
      if (rule.kind !== 'underline' || !rule.chars.has(char)) continue;
      let end = start;
      while (source[end] === char) end++;
      const stop = lineEnd(source, end);
      if (!source.slice(end, stop).trim()) return { rule, value: rule.chars.get(char) as JsonValue };
    }
    return null;
  }

  /** Whether a line is an underline of a block (a setext underline): what a thematic break written right after a paragraph would be read as. */
  isUnderline(line: string): boolean {
    return this.underlineAt(line, 0) !== null;
  }

  private readBlock(source: string, position: number, separator: CompiledSeparator, depth: number): Read {
    if (depth < this.syntax.maxDepth) {
      const atLineStart = position === 0 || source[position - 1] === '\n';
      const start = position + (atLineStart ? indentation(source, position) : 0);
      for (const rule of this.syntax.blocks) {
        let read: Read | null = null;
        if (rule.kind === 'prefix') read = rule.container ? this.readContainer(rule, source, start, depth) : this.readPrefix(rule, source, start, depth);
        else if (rule.kind === 'fence') read = this.readFence(rule, source, start);
        else if (rule.kind === 'line') read = this.readLine(rule, source, start);
        else if (rule.kind === 'indent') read = atLineStart ? this.readIndent(rule, source, position) : null;
        else if (rule.kind === 'template') read = this.readTemplate(rule, source, start, depth);
        if (read) return read;
      }
    }
    return this.readDefault(source, position, separator, depth);
  }

  private readDefault(source: string, position: number, separator: CompiledSeparator, depth: number): Read {
    const next = this.nextSeparator(source, position, separator);
    let end = next.at === -1 ? source.length : next.at;
    let underline: { rule: CompiledUnderlineRule; value: JsonValue } | null = null;
    let after = end;
    if (!this.syntax.whitespace.ignoreNewlines) {
      for (let at = source.indexOf('\n', position); at !== -1 && at < end; at = source.indexOf('\n', at + 1)) {
        // The line after the text is an underline: the text is a block of the rule (a setext heading).
        const found = this.underlineAt(source, at + 1);
        if (found && at + 1 < end) {
          underline = found;
          end = at;
          after = lineEnd(source, at + 1);
          break;
        }
        if (this.startsBlock(source, at + 1, depth) !== -1) {
          end = at;
          after = end;
          break;
        }
      }
    }
    if (underline) {
      const info = this.syntax.model.blocks.get(underline.rule.block) as BlockInfo;
      return {
        drafts: [
          { type: info.name, attrs: { ...underline.rule.attrs, [underline.rule.attr]: underline.value }, content: readInline(this.syntax, info, source.slice(position, end)) },
        ],
        end: after,
      };
    }
    const info = this.syntax.model.blocks.get(this.syntax.defaultBlock) as BlockInfo;
    return { drafts: [{ type: info.name, content: readInline(this.syntax, info, source.slice(position, end)) }], end };
  }

  private readLine(rule: CompiledLineRule, source: string, start: number): Read | null {
    rule.read.lastIndex = start;
    const match = rule.read.exec(source);
    if (!match) return null;
    return { drafts: [{ type: rule.block, attrs: { ...rule.attrs } }], end: start + match[0].length };
  }

  /** Lines indented by the rule's width (or blank), from a line start: the block of raw lines, without the indentation. */
  private readIndent(rule: CompiledIndentRule, source: string, position: number): Read | null {
    const first = columnsAt(source, position);
    if (first.width < rule.width || first.text >= source.length || source[first.text] === '\n') return null;
    const lines: string[] = [];
    let end = position;
    let at = position;
    for (;;) {
      const stop = lineEnd(source, at);
      const { width, text } = columnsAt(source, at);
      const blank = text >= stop;
      if (!blank && width < rule.width) break;
      // Without the indentation: its columns, and what is left of a tab that was cut.
      let removed = 0;
      let i = at;
      let rest = '';
      for (; i < stop && removed < rule.width; i++) {
        const c = source[i];
        if (c === ' ') removed++;
        else if (c === '\t') {
          const size = 4 - (removed % 4);
          if (removed + size > rule.width) rest = ' '.repeat(removed + size - rule.width);
          removed += size;
        } else break;
      }
      lines.push(rest + source.slice(i, stop));
      if (!blank) end = stop;
      if (stop >= source.length) break;
      at = stop + 1;
    }
    // The blank lines at the end are not part of the block.
    let last = lines.length - 1;
    while (last >= 0 && !lines[last].trim()) last--;
    const kept = lines.slice(0, last + 1);
    const text = this.syntax.escapes.raw.read(kept.join('\n'));
    return { drafts: [{ type: rule.block, attrs: { ...rule.attrs }, content: text ? [{ type: 'text', text }] : [] }], end };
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

  /** A prefix block at a position: the rule's block, its attributes, its number (`{n}`), the form that matched and where its marker ends. */
  private matchPrefix(rule: CompiledPrefixRule, source: string, start: number): { attrs: Record<string, JsonValue>; n?: string; end: number; form: number } | null {
    const unit = source.charCodeAt(start);
    for (const [index, form] of rule.forms.entries()) {
      if (!canStart(form.first, unit)) continue;
      form.regex.lastIndex = start;
      const match = form.regex.exec(source);
      if (!match) continue;
      const attrs = this.prefixAttrs(rule, form, match);
      if (attrs) return { attrs, n: match.groups?.n, end: start + match[0].length, form: index };
    }
    return null;
  }

  private readPrefix(rule: CompiledPrefixRule, source: string, start: number, depth: number): Read | null {
    const marker = this.matchPrefix(rule, source, start);
    if (!marker) return null;
    return this.readPrefixContent(rule, source, start, marker.end, marker.attrs, depth);
  }

  /**
   * The content of a prefix block, from where its marker ends; `lineStart` is where the marker starts: the indentation of the
   * continuation lines (`indentToContent`) counts from there.
   */
  private readPrefixContent(rule: CompiledPrefixRule, source: string, markerStart: number, from: number, attrs: Record<string, JsonValue>, depth: number): Read {
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    let end = lineEnd(source, from);
    if (rule.content === 'inline') {
      let line = source.slice(from, end);
      if (rule.closing) {
        const closing = closingRun(line, rule.closing);
        if (closing) line = line.slice(0, closing.before);
      }
      return { drafts: [{ type: rule.block, attrs, content: readInline(this.syntax, info, line) }], end };
    }
    let first = source.slice(from, end);
    let continuation = rule.continuation;
    if (rule.indentToContent) {
      // The content starts after the marker and up to four spaces; with more, one space belongs to the marker and the rest is content.
      const lineStart = source.lastIndexOf('\n', markerStart - 1) + 1;
      const spaces = /^ */.exec(first)?.[0].length ?? 0;
      const blank = !first.trim();
      const extra = blank || spaces >= 4 ? 0 : spaces;
      const markerWidth = from - lineStart + (blank && source[from - 1] !== ' ' ? 1 : 0);
      continuation = ' '.repeat(markerWidth + extra);
      first = first.slice(extra);
    }
    const lines = [first];
    // A list item can begin with one blank line, not two: the item is empty.
    let emptyStart = false;
    if (rule.indentToContent && !first.trim() && source[end] === '\n') {
      const next = lineEnd(source, end + 1);
      if (!source.slice(end + 1, next).trim()) emptyStart = true;
    }
    if (continuation !== undefined && !emptyStart) {
      const trimmed = trimEnd(continuation);
      // A marker with an alternative that is its bare form (`>` for `> `) also continues the block without the space.
      const bare = !!trimmed && rule.forms.some(form => form.template.source === trimmed);
      const strip = (text: string): string | null => {
        // A marker may be indented by up to three spaces.
        const line = trimmed ? text.slice(indentation(text, 0)) : text;
        if (line.startsWith(continuation as string)) return line.slice((continuation as string).length);
        if (rule.indentToContent) {
          // Tabs count as the columns they go to. What is left of the indentation is spaces: a tab would have another width there.
          const { width, text: start } = columnsAt(line, 0);
          const left = width - (continuation as string).length;
          return left < 0 || !line.slice(0, start).includes('\t') ? null : ' '.repeat(left) + line.slice(start);
        }
        if (bare && line.startsWith(trimmed)) return line.slice(trimmed.length);
        // A blank line of the block: the marker without the whitespace after it (`>` alone). As `>text` does not start the
        // block, it does not continue it either.
        if (trimmed && line.startsWith(trimmed) && !line.slice(trimmed.length).trim()) return '';
        return null;
      };
      // What the lines so far end in, tracked line by line (a lazy line continues text), never by reading them again.
      let state: 'text' | 'closed' | 'unknown' = 'closed';
      let resolved = 0;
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
        // A lazy continuation line: text that follows a line of a paragraph of the block, and starts no block.
        // A line that starts another item of the same list is not one: nor is any block start.
        const sibling = rule.container ? this.matchPrefix(rule, source, start + indentation(source, start)) : null;
        if (rule.lazy && !sibling && line.trim() && lines[lines.length - 1].trim() && this.startsBlock(source, start, depth + 1) === -1) {
          // What the lines added since the last time end in (each line is looked at once, and only when a lazy line asks).
          for (; resolved < lines.length; resolved++) state = this.lineState(lines[resolved], state, rule, depth);
          if (state === 'unknown') state = this.endsInText(lines, rule, depth) ? 'text' : 'unknown';
          if (state === 'text') {
            lines.push(line);
            at = end = stop;
            continue;
          }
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
    // The marker of a checkbox is not part of the content.
    const box = rule.checkbox ? this.checkboxAt(rule.checkbox, lines, depth) : null;
    if (box) lines[0] = lines[0].slice(box[0].length);
    const found: Found | undefined = rule.container?.tightness ? { spaced: false } : undefined;
    const content = this.readBlocks(lines.join('\n'), rule.separator, depth + 1, found);
    if (box && rule.checkbox) this.addCheckbox(rule.checkbox.attr, box, lines[0], attrs, content);
    return { drafts: [{ type: rule.block, attrs, content }], end, spaced: found?.spaced, open: found?.open };
  }

  /**
   * The marker of a checkbox at the start of the lines of a block's content, or `null`. It is followed by a space or a tab,
   * or by a line end that the paragraph goes on after (GFM counts it as whitespace), and it comes before text, not before
   * block syntax.
   */
  checkboxAt(checkbox: NonNullable<CompiledPrefixRule['checkbox']>, lines: readonly string[], depth: number): RegExpExecArray | null {
    const match = checkbox.read.exec(lines[0]);
    if (!match) return null;
    const rest = lines[0].slice(match[0].length);
    if (rest.trim()) return this.startsBlock(rest, 0, depth + 1, false) === -1 ? match : null;
    if (match[0] !== match[0].trimEnd()) return match;
    const next = lines[1];
    return next?.trim() && this.startsBlock(next, 0, depth + 1) === -1 && !this.isUnderline(next) ? match : null;
  }

  /**
   * Gives a block the checkbox its marker says, when its content starts with a paragraph (or with a line of its own, after
   * the marker); else the marker is put back as text (a setext heading).
   */
  private addCheckbox(attr: string, marker: RegExpExecArray, line: string, attrs: Record<string, JsonValue>, content: Draft[]) {
    const { defaultBlock } = this.syntax;
    const first = content[0];
    if (first && first.type !== defaultBlock && line.trim()) {
      first.content = [{ type: 'text', text: marker[0] }, ...(first.content ?? [])];
      return;
    }
    if (first?.type !== defaultBlock) content.unshift({ type: defaultBlock });
    attrs[attr] = marker[1] !== undefined;
  }

  /**
   * What lines end in once a line is added, from the state before it: `'text'` (a paragraph is open: a lazy line continues it),
   * `'closed'` (a block that is complete, or a blank line), or `'unknown'` (code, where only reading the lines again tells).
   * A line is read alone only when it starts a block, so that the work does not grow with the lines before it.
   */
  private lineState(line: string, previous: 'text' | 'closed' | 'unknown', rule: CompiledPrefixRule, depth: number): 'text' | 'closed' | 'unknown' {
    if (!line.trim()) return previous === 'unknown' ? 'unknown' : 'closed';
    // Reading one line to know what it starts reads the blocks nested in it too: they have no lines after it, so no lazy line to tell.
    if (previous === 'unknown' || this.probing) return 'unknown';
    if (previous === 'text') {
      if (this.isUnderline(firstLine(line))) return 'closed';
      if (this.startsBlock(line, 0, depth + 1) === -1) return 'text';
    }
    this.probing++;
    let draft: Draft | undefined;
    try {
      draft = this.readBlocks(line, rule.separator, depth + 1).pop();
    } finally {
      this.probing--;
    }
    while (draft) {
      if (draft.type === this.syntax.defaultBlock) return 'text';
      const info = this.syntax.model.blocks.get(draft.type);
      if (info?.textblock) return info.code ? 'unknown' : 'closed';
      if (!draft.content?.length) return 'closed';
      draft = draft.content[draft.content.length - 1];
    }
    return 'closed';
  }

  /** How many single-line reads of `lineState()` are running. */
  private probing = 0;

  /** Whether the blocks read from some lines end in a paragraph (the default block): what a lazy continuation line continues. */
  private endsInText(lines: string[], rule: CompiledPrefixRule, depth: number): boolean {
    let draft: Draft | undefined = this.readBlocks(lines.join('\n'), rule.separator, depth + 1).pop();
    while (draft && draft.type !== this.syntax.defaultBlock) {
      if (this.syntax.model.blocks.get(draft.type)?.textblock) return false;
      draft = draft.content?.[draft.content.length - 1];
    }
    return !!draft;
  }

  /** Items of one rule that follow each other across the container separator, in their container (a list). */
  private readContainer(rule: CompiledPrefixRule, source: string, start: number, depth: number): Read | null {
    const container = rule.container as NonNullable<CompiledPrefixRule['container']>;
    const first = this.matchPrefix(rule, source, start);
    if (!first) return null;
    const items: Draft[] = [];
    let marker: ReturnType<TextReader['matchPrefix']> = first;
    let end = start;
    let itemStart = start;
    /** A blank line separates two items, or two blocks of one. */
    let spaced = false;
    /** The item before ends in an unclosed fence. */
    let open = false;
    while (marker) {
      // A blank line between the item before and this one (whether the item before ends with it or the separator holds it).
      spaced ||= items.length > 0 && !open && blankBefore(source, itemStart);
      const item = this.readPrefixContent(rule, source, itemStart, marker.end, marker.attrs, depth + 1);
      spaced ||= !!item.spaced;
      open = !!item.open;
      items.push(...item.drafts);
      end = item.end;
      container.separator.at.lastIndex = end;
      const match = container.separator.at.exec(source);
      if (!match || !match[0].length) break;
      const next = end + match[0].length;
      itemStart = next + (next === 0 || source[next - 1] === '\n' ? indentation(source, next) : 0);
      marker = this.matchPrefix(rule, source, itemStart);
      // Another form of the marker starts another list.
      if (marker && container.byForm && marker.form !== first.form) marker = null;
    }
    const attrs: Record<string, JsonValue> = { ...container.attrs };
    if (container.tightness && spaced) attrs[container.tightness.attr] = false;
    if (container.numbering && first.n !== undefined) attrs[container.numbering] = listStart(first.n);
    return { drafts: [{ type: container.block, attrs, content: items }], end, open };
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
      let raw = openEnd >= source.length ? '' : source.slice(openEnd + 1, Math.max(openEnd + 1, contentEnd));
      // The lines of the block lose as much indentation as the opening fence has.
      const indent = start - (source.lastIndexOf('\n', start - 1) + 1);
      if (indent > 0 && raw)
        raw = raw
          .split('\n')
          .map(line => line.slice(Math.min(indent, /^ */.exec(line)?.[0].length ?? 0)))
          .join('\n');
      const attrs: Record<string, JsonValue> = { ...rule.attrs };
      if (rule.info && info) {
        const read = this.syntax.escapes.attribute.read(info);
        if (!rule.infoRest) attrs[rule.info] = read;
        else {
          const [head, rest] = splitInfo(oneLine(read), rule.infoToken);
          if (head) attrs[rule.info] = head;
          if (rest) attrs[rule.infoRest] = rest;
        }
      }
      const text = this.syntax.escapes.raw.read(raw);
      return { drafts: [{ type: rule.block, attrs, content: text ? [{ type: 'text', text }] : [] }], end, open: contentEnd === source.length };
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

/** A block written: its text, and the container it was written as, if one (the form of its marker). */
export interface Written {
  text: string;
  node: KmElementNode;
  container?: { rule: CompiledPrefixRule; form: number };
  /** Written as a block that ends on its own: no line after it can continue it. */
  closed?: boolean;
}

/** Writes blocks in text mode. */
export class TextWriter {
  private readonly syntax: CompiledSyntax;
  private readonly reader: TextReader;

  constructor(syntax: CompiledSyntax, reader: TextReader) {
    this.syntax = syntax;
    this.reader = reader;
  }

  /** The container rule and form the last container written used (read right after `writeBlock()` by `writeParts()`). */
  private lastContainer: { rule: CompiledPrefixRule; form: number } | undefined;

  /** Whether a blank line is between two of the blocks joined last (read right after `writeBlocks()`, by `writeContainer()`). */
  private spaced = false;

  /** Whether the last block written ends on its own (read right after `writeBlock()` by `writeParts()`). */
  private lastClosed = false;

  /** Whether the last of the blocks joined last does (read right after `writeBlocks()`: a list or a quote then ends so too). */
  private endsClosed = false;

  /** Blocks, separated by a separator. */
  writeBlocks(nodes: readonly KmNode[], separator: CompiledSeparator, depth: number): string {
    return this.join(this.writeParts(nodes, separator, depth), separator, true, depth);
  }

  /**
   * One block written as `writeParts()` writes it after the part `previous`, or `null` for a block it would replace with its
   * blocks. What it writes depends on the block and on the container `previous` was written as, nothing else: an editor
   * writes again only the blocks that changed (`writeSyntaxCached()`).
   */
  writePart(node: KmElementNode, separator: CompiledSeparator, depth: number, previous?: Written): Written | null {
    this.lastContainer = undefined;
    this.lastClosed = false;
    const written = this.writeBlock(node, separator, depth, previous);
    return written === null ? null : { text: written, node, container: this.lastContainer, closed: this.lastClosed };
  }

  /** Written blocks joined as `writeBlocks()` joins them. */
  joinParts(parts: Written[], separator: CompiledSeparator, depth: number): string {
    return this.join(parts, separator, true, depth);
  }

  /** Written blocks joined by a separator (`between()`), and ended by it when it ends blocks (and `terminate`). */
  private join(parts: Written[], separator: CompiledSeparator, terminate: boolean, depth: number): string {
    if (separator.absorbs && parts.length > 1) {
      // Two separators in a row read as one: a block written as nothing (an empty paragraph) cannot be between two others.
      const kept = parts.filter(part => /\S/.test(part.text));
      parts = kept.length ? kept : parts.slice(0, 1);
    }
    const between = parts.slice(1).map((part, index) => this.between(parts[index], part, separator, depth));
    let spaced = between.some(written => BLANK_LINE.test(written));
    if (separator.spread && !spaced && between.length) {
      between[0] = separator.write;
      spaced = true;
    }
    const out = parts.map((part, index) => (index ? between[index - 1] + part.text : part.text)).join('');
    this.spaced = spaced;
    this.endsClosed = !!parts[parts.length - 1]?.closed;
    return out + (terminate && separator.terminates && parts.length ? separator.write : '');
  }

  /**
   * What is written between two blocks: the separator, or its `tight` form between a paragraph and a block that starts with
   * block syntax that ends a paragraph. In an item of a container with a tightness (`compact`), also after a block that no
   * line continues (a heading, a fence, a rule), and between blocks of two kinds, or two containers whose markers differ,
   * when the second ends a paragraph.
   */
  private between(previous: Written, part: Written, separator: CompiledSeparator, depth: number): string {
    if (separator.tight === undefined) return separator.write;
    if (separator.compact && previous.closed) return separator.tight;
    const apart = separator.compact
      ? previous.node.type !== part.node.type || (!!previous.container && !!part.container && previous.container.form !== part.container.form)
      : previous.node.type === this.syntax.defaultBlock;
    const interrupts = apart && this.reader.startsBlock(part.text, 0, depth, true) !== -1 && !this.reader.isUnderline(firstLine(part.text));
    return interrupts ? separator.tight : separator.write;
  }

  /**
   * Blocks written, one part each. A block that holds blocks and has no syntax here (none, or nested deeper than the
   * syntax reads) gives its blocks, in its place: iteratively, as a document given to write can be nested deeper than the
   * stack allows. The blocks written with a syntax nest no deeper than `maxDepth`.
   */
  private writeParts(nodes: readonly KmNode[], separator: CompiledSeparator, depth: number): Written[] {
    const parts: Written[] = [];
    const pending = nodes.slice().reverse() as KmElementNode[];
    while (pending.length) {
      const node = pending.pop() as KmElementNode;
      const previous = parts[parts.length - 1];
      this.lastContainer = undefined;
      this.lastClosed = false;
      const written = this.writeBlock(node, separator, depth, previous);
      if (written !== null) parts.push({ text: written, node, container: this.lastContainer, closed: this.lastClosed });
      else for (let i = (node.content?.length ?? 0) - 1; i >= 0; i--) pending.push((node.content as KmElementNode[])[i]);
    }
    return parts;
  }

  /** A block written with its syntax, or as the default block; `null` for one that holds blocks and has no syntax here. */
  private writeBlock(node: KmElementNode, separator: CompiledSeparator, depth: number, previous?: Written): string | null {
    const info = this.syntax.model.blocks.get(node.type);
    if (depth < this.syntax.maxDepth && info) {
      for (const rule of this.syntax.blocks) {
        if (rule.readOnly) continue;
        const written = this.writeRule(rule, node, info, depth, previous);
        if (written === null) continue;
        // A block of blocks (a list, a quote) ends as its last block does: no line after a closed one continues it.
        this.lastClosed = rule.kind === 'line' || rule.kind === 'fence' || (rule.kind === 'prefix' && (rule.content === 'inline' || this.endsClosed));
        return written;
      }
    }
    if (!info || info.textblock || !info.content) return this.writeDefault(node, separator, depth);
    return null;
  }

  private writeRule(rule: CompiledBlockRule, node: KmElementNode, info: BlockInfo, depth: number, previous?: Written): string | null {
    const attrs = node.attrs ?? {};
    switch (rule.kind) {
      case 'prefix': {
        if (rule.container && rule.container.block === node.type && sameAttrs(rule.container.attrs, attrs)) return this.writeContainer(rule, node, depth, previous);
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        return this.writeItem(rule, node, depth, undefined, 0);
      }
      case 'line':
        return rule.block === node.type && sameAttrs(rule.attrs, attrs) ? rule.line : null;
      case 'underline': {
        const value = attrs[rule.attr];
        const char = [...rule.chars].find(([, candidate]) => JSON.stringify(candidate) === JSON.stringify(value))?.[0];
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs) || char === undefined) return null;
        return `${this.writeTextblock(info, node.content ?? [], { blockStart: true, lineStart: (line, interrupting) => this.reader.startsBlock(line, 0, depth, interrupting) })}\n${char.repeat(3)}`;
      }
      case 'indent': {
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        const text = (node.content ?? []).map(child => this.syntax.model.textOf(child as Draft)).join('');
        return this.syntax.escapes.raw
          .write(text)
          .split('\n')
          .map(line => (line ? rule.rule.indent + line : line))
          .join('\n');
      }
      case 'fence': {
        if (rule.block !== node.type || !sameAttrs(rule.attrs, attrs)) return null;
        const text = (node.content ?? []).map(child => this.syntax.model.textOf(child as Draft)).join('');
        const content = this.syntax.escapes.raw.write(text);
        const { fence, info: infoText } = this.fenceOpening(rule, attrs);
        const char = fence[0];
        const repeated = [...fence].every(c => c === char);
        let run = fence.length;
        if (repeated) {
          // Longer than any run of its character at a line start of the content.
          for (const match of content.matchAll(new RegExp(`^ {0,3}(${char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}+)`, 'gm'))) run = Math.max(run, match[1].length + 1);
        }
        const open = (repeated ? char.repeat(run) : fence) + infoText;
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

  /** The fence a block is written with, and the info string after it, escaped. */
  private fenceOpening(rule: CompiledFenceRule, attrs: Attrs): { fence: string; info: string } {
    const escapes = this.syntax.escapes.attribute;
    const valueOf = (name: string | undefined) => {
      const value = name ? attrs[name] : null;
      return value === null || value === undefined ? '' : String(value);
    };
    const fenceFor = (written: string) => rule.fences.find(candidate => !written.includes(candidate[0]));
    if (!rule.infoRest) {
      const written = escapes.write(valueOf(rule.info)).replace(/\n/g, ' ').trim();
      const fence = fenceFor(written) ?? rule.fences[0];
      // An info string that holds the fence character would not open a fence: it is left out.
      return { fence, info: written.includes(fence[0]) ? '' : written };
    }
    // Put together, split as it will be read and put together again, so that writing what is read gives the same text.
    const [head, rest] = splitInfo(oneLine(joinInfo(oneLine(valueOf(rule.info)), oneLine(valueOf(rule.infoRest)), rule.infoToken)), rule.infoToken);
    const text = joinInfo(head, rest, rule.infoToken);
    // Only what would read as an escape or a character reference is escaped: quotes and brackets stay as they are.
    let written = escapes.write(text, index => text[index] === escapes.prefix && escapes.readAt(text, index) !== null);
    if (escapes.read(written) !== text) written = escapes.write(text);
    const fence = fenceFor(written);
    if (fence) return { fence, info: written };
    // Every fence character is in it (a backtick and a tilde): that of the fence written becomes a numeric reference.
    const char = rule.fences[0][0];
    const encoded = written.split(char).join(`&#${char.codePointAt(0)};`);
    return { fence: rule.fences[0], info: escapes.read(encoded) === text ? encoded : written.split(char).join('') };
  }

  private writeContainer(rule: CompiledPrefixRule, node: KmElementNode, depth: number, previous?: Written): string {
    const container = rule.container as NonNullable<CompiledPrefixRule['container']>;
    const start = container.numbering ? listStart(node.attrs?.[container.numbering] ?? 1) : 1;
    // A list that follows another one of the same rule is written with the next form of the marker, or they would read as one.
    const form = container.byForm && previous?.container?.rule === rule ? (previous.container.form + 1) % rule.forms.length : 0;
    const { tightness } = container;
    const content = (node.content ?? []) as KmElementNode[];
    const write = (item: KmElementNode, index: number, separator: CompiledSeparator) =>
      item.type === rule.block
        ? this.writeItem(rule, item, depth + 1, start + index, form, separator)
        : this.join(this.writeParts([item], separator, depth + 1), separator, false, depth + 1);
    let loose = !!tightness && node.attrs?.[tightness.attr] === false;
    // With a tightness, a blank line in an item says the list is loose: none is written where it is not needed, and one is
    // where nothing else would say it (one item, nothing to separate it from).
    const separator = tightness ? { ...rule.separator, compact: true, spread: loose && content.length === 1 } : rule.separator;
    const items = content.map((item, index) => {
      const text = write(item, index, separator);
      // A blank line inside an item (two paragraphs) makes the whole list loose: it is then written as one.
      loose ||= !!tightness && this.spaced;
      return text;
    });
    this.lastContainer = { rule, form };
    return items.join(loose && tightness ? tightness.loose : container.separator.write);
  }

  /** A block written with its prefix: on one line (inline content), or with its blocks on continuation lines. */
  private writeItem(rule: CompiledPrefixRule, node: KmElementNode, depth: number, n: number | undefined, form: number, separator = rule.separator): string {
    this.spaced = false;
    const attrs = node.attrs ?? {};
    const template = rule.forms[form].template;
    let prefix = template.fill({ ...attrs, n: n ?? 1 }) ?? template.source.replace(/\{[A-Za-z][\w-]*\}/g, '');
    if (rule.repeat) {
      // The first character of the prefix, repeated: `###` for a level 3.
      const count = Number(attrs[rule.repeat.attr]);
      prefix = rule.repeat.char.repeat((Number.isInteger(count) ? Math.min(rule.repeat.max, Math.max(rule.repeat.min, count)) : rule.repeat.min) - 1) + prefix;
    }
    const info = this.syntax.model.blocks.get(rule.block) as BlockInfo;
    if (rule.content === 'inline') {
      let text = this.writeTextblock(info, node.content ?? [], { blockStart: false, flatten: true });
      // A run of the closing character that ends the text would read as a closing sequence: its first character is escaped.
      const escape = this.syntax.escapes.text.prefix;
      if (rule.closing && escape && this.syntax.escapes.text.chars.has(rule.closing)) {
        const run = closingRun(text, rule.closing);
        if (run) text = `${text.slice(0, run.runStart)}${escape}${text.slice(run.runStart, run.runEnd)}`;
      }
      return prefix + text;
    }
    const { checkbox } = rule;
    const state = checkbox ? attrs[checkbox.attr] : undefined;
    // Whether the marker of a checkbox goes before the first line of the content, or on a line of its own.
    const paragraph = node.content?.[0] as KmElementNode | undefined;
    const inline = typeof state === 'boolean' && paragraph?.type === this.syntax.defaultBlock && /\S/.test(this.writeBlocks([paragraph], separator, depth + 1));
    const body = this.writeBlocks(node.content ?? [], separator, depth + 1);
    const lines = body.split('\n');
    // Blank lines that end the block are not its own: an empty paragraph cannot end it.
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    if (checkbox && typeof state === 'boolean') {
      const marker = `${state ? checkbox.checked : checkbox.unchecked} `;
      if (inline) lines[0] = marker + lines[0];
      else if (lines.length === 1 && !lines[0].trim()) lines[0] = marker;
      else lines.unshift(marker);
    } else if (checkbox && this.syntax.escapes.text.prefix && this.reader.checkboxAt(checkbox, lines, depth)) lines[0] = this.syntax.escapes.text.prefix + lines[0];
    // A line block that would read as one after the prefix (`- ---`) is another form of the line (`- ***`).
    lines[0] = this.lineAfter(prefix, lines[0]);
    const continuation = rule.indentToContent ? ' '.repeat(prefix.length) : (rule.continuation ?? '');
    const blank = trimEnd(continuation);
    return [prefix + lines[0], ...lines.slice(1).map(line => (line ? continuation + line : blank))].join('\n');
  }

  /** A line written after a prefix: itself, or the alternative of its block that does not read as a line block with the prefix. */
  private lineAfter(prefix: string, line: string): string {
    const reads = (text: string) => this.syntax.blocks.some(rule => rule.kind === 'line' && ((rule.read.lastIndex = 0), rule.read.test(text)));
    for (const rule of this.syntax.blocks) {
      if (rule.kind !== 'line' || rule.line !== line || !reads(prefix + line)) continue;
      return rule.alternatives.find(alternative => !reads(prefix + alternative)) ?? line;
    }
    return line;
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
    const lineStart = (line: string, interrupting: boolean) =>
      this.reader.startsBlock(line, 0, depth, interrupting) !== -1
        ? this.reader.startsBlock(line, 0, depth, interrupting)
        : interrupting && this.reader.isUnderline(firstLine(line))
          ? 1
          : -1;
    let written = this.writeTextblock(info, fitted, { blockStart: true, lineStart });
    // A line end that would read as a separator (a blank line): the content is written on one line.
    if (separator.absorbs && written.includes('\n') && this.breaks(written, separator)) written = this.writeTextblock(info, fitted, { blockStart: true, lineStart, flatten: true });
    return written;
  }

  /** Whether written content holds what reads as a separator (a blank line), or starts or ends with a line end. */
  private breaks(written: string, separator: CompiledSeparator): boolean {
    if (/^[ \t]*\n/.test(written) || trimEnd(written).endsWith('\n')) return true;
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

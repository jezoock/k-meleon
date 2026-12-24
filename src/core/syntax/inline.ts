// Inline content in text mode: marks written with delimiters (`**bold**`) or templates (`[b]…[/b]`, `[…]({href})`),
// atoms written as templates (`\` + newline, `[{label}]({kind}:{id})`), escapes. Reading follows CommonMark's approach,
// generalized: one pass collects text, escapes, atoms, raw spans, delimiter runs and template openers; template marks
// close against the nearest opener (emphasis inside them is resolved first); emphasis is resolved with the delimiter
// stack (flanking, the rule of three, the longest delimiter that fits). It is linear in the length of the text but for
// the patterns of template values, which run in the bound of their value (TEMPLATE_WINDOW; a long URL on a budget per source).
//
// Writing nests the marks (the longest running outside), moves the whitespace at the edges of delimited marks outside
// them, and escapes what would read as syntax. It then reads its own output back: when that is not the content (a
// delimiter that cannot open where it is), it escapes every escapable character, then drops the marks that still do not
// read back, so that what it writes always reads back as what it writes again.

import type { Attrs, KmMark, KmNode, KmTextNode } from '../index';
import type { CompiledDelimiterRule, CompiledSyntax, CompiledTemplateAtomRule, CompiledTemplateMarkRule, EmphasisChar } from './compile';
import type { BlockInfo, Draft } from './model';
import { MAX_URL_LENGTH } from '../url';
import { readScope } from './templates';
import type { CompiledTemplate } from './templates';
import { BLANKS, leadingWhitespace, trailingWhitespace, trimEnd as stripEnd, trimStart as stripStart } from './trim';

const WHITESPACE = /^\s$/u;
const PUNCTUATION = /^[\p{P}\p{S}]$/u;

type InlineRule = CompiledDelimiterRule | CompiledTemplateMarkRule | CompiledTemplateAtomRule;

/** The inline rules that apply in a textblock: those of the marks it allows and the atoms its content allows. */
export interface InlineRules {
  block: BlockInfo;
  rules: readonly InlineRule[];
  /** The rules that may start at a character, by priority. */
  byChar: ReadonlyMap<string, readonly InlineRule[]>;
  /** The characters where something may start: escapes, rules. */
  stops: ReadonlySet<string>;
  /** The same characters, by code unit: 1 for a stop (a table, not a set of strings, for the loop over every character). */
  stopUnits: Uint8Array;
  emphasis: ReadonlyMap<string, EmphasisChar>;
  raw: ReadonlyMap<string, CompiledDelimiterRule>;
  /** The literal text every template starts with (opening and closing): escaped in text where it appears. */
  heads: readonly string[];
  /** The rule a mark is written with, by mark name. */
  markRules: ReadonlyMap<string, readonly (CompiledDelimiterRule | CompiledTemplateMarkRule)[]>;
  /** The rules that write a mark as its own text (`textAttr`), by mark name. */
  textRules: ReadonlyMap<string, readonly CompiledTemplateMarkRule[]>;
  atomRules: ReadonlyMap<string, readonly CompiledTemplateAtomRule[]>;
}

const rulesCache = new WeakMap<CompiledSyntax, Map<string, InlineRules>>();

/** The inline rules of a textblock (cached). */
export const inlineRules = (syntax: CompiledSyntax, block: BlockInfo): InlineRules => {
  let byBlock = rulesCache.get(syntax);
  if (!byBlock) rulesCache.set(syntax, (byBlock = new Map()));
  let result = byBlock.get(block.name);
  if (result) return result;
  const allowsMark = (mark: string) => !block.code && (!block.marks || block.marks.has(mark));
  const allowsAtom = (atom: string) => !!block.content?.alphabet.has(atom);
  const rules = block.code ? [] : syntax.inline.filter(rule => ('atom' in rule ? allowsAtom(rule.atom) : allowsMark(rule.mark)));
  const byChar = new Map<string, InlineRule[]>();
  const add = (char: string | undefined, rule: InlineRule) => {
    if (!char) return;
    const list = byChar.get(char) ?? [];
    if (!list.includes(rule)) list.push(rule);
    byChar.set(char, list);
  };
  const heads: string[] = [];
  const markRules = new Map<string, (CompiledDelimiterRule | CompiledTemplateMarkRule)[]>();
  const atomRules = new Map<string, CompiledTemplateAtomRule[]>();
  const textRules = new Map<string, CompiledTemplateMarkRule[]>();
  for (const rule of rules) {
    if (rule.kind === 'delimiter') for (const form of rule.forms) add(form.char, rule);
    else if (rule.kind === 'template' && 'mark' in rule) {
      for (const form of rule.forms) {
        add(form.open.head[0], rule);
        add(form.close.head[0], rule);
        heads.push(form.open.head, form.close.head);
      }
    } else {
      for (const form of rule.forms) {
        add(form.head[0], rule);
        heads.push(form.head);
      }
    }
    if (rule.readOnly) continue;
    if (rule.kind === 'template' && 'mark' in rule && rule.textAttr) textRules.set(rule.mark, [...(textRules.get(rule.mark) ?? []), rule]);
    else if ('mark' in rule) markRules.set(rule.mark, [...(markRules.get(rule.mark) ?? []), rule]);
    else atomRules.set(rule.atom, [...(atomRules.get(rule.atom) ?? []), rule]);
  }
  const emphasis = new Map([...syntax.emphasis].filter(([, entry]) => [...entry.lengths.values()].some(rule => rules.includes(rule))));
  const raw = new Map([...syntax.rawDelimiters].filter(([, rule]) => rules.includes(rule)));
  const escapes = block.code ? syntax.escapes.raw : syntax.escapes.text;
  const stops = new Set([...escapes.starts, ...byChar.keys()]);
  // The reader compares one code unit at a time with the stops: a stop of two (an astral character) is never found.
  const stopUnits = new Uint8Array(0x10000);
  for (const stop of stops) if (stop.length === 1) stopUnits[stop.charCodeAt(0)] = 1;
  result = { block, rules, byChar, stops, stopUnits, emphasis, raw, heads: [...new Set(heads)].filter(Boolean), markRules, textRules, atomRules };
  byBlock.set(block.name, result);
  return result;
};

/** Whether a delimiter run can open or close emphasis, from the characters around it. */
const flank = (char: string, before: string, after: string, flanking: 'markdown' | 'none') => {
  if (flanking === 'none') return { canOpen: true, canClose: true };
  const beforeSpace = WHITESPACE.test(before);
  const afterSpace = WHITESPACE.test(after);
  const beforePunct = PUNCTUATION.test(before);
  const afterPunct = PUNCTUATION.test(after);
  const left = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
  const right = !beforeSpace && (!beforePunct || afterSpace || afterPunct);
  if (char === '_') return { canOpen: left && (!right || beforePunct), canClose: right && (!left || afterPunct) };
  return { canOpen: left, canClose: right };
};

const charBefore = (text: string, index: number): string =>
  index <= 0 ? '\n' : String.fromCodePoint(text.codePointAt(index - (index > 1 && /[\udc00-\udfff]/.test(text[index - 1]) ? 2 : 1)) as number);
const charAt = (text: string, index: number): string => (index >= text.length ? '\n' : String.fromCodePoint(text.codePointAt(index) as number));

// Reading

interface Tok {
  prev: Tok | null;
  next: Tok | null;
}
interface TextTok extends Tok {
  kind: 'text';
  text: string;
}
interface AtomTok extends Tok {
  kind: 'atom';
  draft: Draft;
}
interface RawTok extends Tok {
  kind: 'raw';
  text: string;
  mark: KmMark;
}
interface BoundaryTok extends Tok {
  kind: 'begin' | 'end';
  mark: KmMark;
}
interface RunTok extends Tok {
  kind: 'run';
  char: string;
  count: number;
  orig: number;
  canOpen: boolean;
  canClose: boolean;
  flanking: 'markdown' | 'none';
  /** The delimiter stack. */
  below: RunTok | null;
  above: RunTok | null;
}
interface OpenerTok extends Tok {
  kind: 'opener';
  rule: CompiledTemplateMarkRule;
  values: Record<string, string>;
  source: string;
  active: boolean;
  matched: boolean;
  /** The top of the delimiter stack when it opened: emphasis inside it is resolved down to there. */
  bottom: RunTok | null;
  seq: number;
}
type AnyTok = TextTok | AtomTok | RawTok | BoundaryTok | RunTok | OpenerTok;

/**
 * Reads the inline content of a textblock: drafts of text and atoms, with their marks (outermost first). It is a read of its
 * own (`readScope()`): what its templates keep of the source, and their budget, are its own.
 */
export const readInline = (syntax: CompiledSyntax, block: BlockInfo, source: string): Draft[] => readScope(() => readInlineSource(syntax, block, source), true);

const readInlineSource = (syntax: CompiledSyntax, block: BlockInfo, source: string): Draft[] => {
  const { model, whitespace } = syntax;
  if (block.code) return source ? [{ type: 'text', text: syntax.escapes.raw.read(source) }] : [];
  // Spaces and tabs at the start of a line, at the end of the content, and a single one before a line end, are not content.
  if (whitespace.trimLines)
    source = stripEnd(stripStart(source, BLANKS), BLANKS)
      .replace(/\n[ \t]+/g, '\n')
      .replace(/([^ \t\n])[ \t]\n/g, '$1\n');
  const rules = inlineRules(syntax, block);
  const escapes = syntax.escapes.text;
  const length = source.length;

  let head: AnyTok | null = null;
  let tail: AnyTok | null = null;
  const append = <T extends AnyTok>(tok: Omit<T, 'prev' | 'next'>): T => {
    const node = tok as T;
    node.prev = tail;
    node.next = null;
    if (tail) tail.next = node;
    else head = node;
    tail = node;
    return node;
  };
  const insertAfter = (ref: AnyTok, tok: Omit<BoundaryTok, 'prev' | 'next'>) => {
    const node = tok as BoundaryTok;
    node.prev = ref;
    node.next = ref.next;
    if (ref.next) ref.next.prev = node;
    else tail = node;
    ref.next = node;
  };
  const insertBefore = (ref: AnyTok, tok: Omit<BoundaryTok, 'prev' | 'next'>) => {
    const node = tok as BoundaryTok;
    node.next = ref;
    node.prev = ref.prev;
    if (ref.prev) ref.prev.next = node;
    else head = node;
    ref.prev = node;
  };

  /** The whitespace that ends the text so far (text tokens that are only spaces go). */
  const trimEnd = () => {
    while (tail && tail.kind === 'text') {
      const trimmed = stripEnd(tail.text);
      if (trimmed) {
        tail.text = trimmed;
        return;
      }
      tail = tail.prev as AnyTok | null;
      if (tail) tail.next = null;
      else head = null;
    }
  };

  const softText = (text: string) => {
    let value = whitespace.ignoreNewlines ? text.replace(/\n/g, '') : whitespace.softBreak === 'space' ? text.replace(/\n/g, ' ') : text;
    if (whitespace.collapse) value = value.replace(/[ \t\n\f]+/g, ' ');
    return value;
  };
  const pushText = (text: string, soft = true) => {
    const value = soft ? softText(text) : text;
    if (value) append<TextTok>({ kind: 'text', text: value });
  };

  // The delimiter stack (emphasis) and the openers of template marks.
  let delimTop: RunTok | null = null;
  const removeDelim = (delim: RunTok) => {
    if (delim.below) delim.below.above = delim.above;
    if (delim.above) delim.above.below = delim.below;
    else delimTop = delim.below;
    delim.below = delim.above = null;
  };
  const openers: OpenerTok[] = [];
  const openersByRule = new Map<CompiledTemplateMarkRule, OpenerTok[]>();
  let seq = 0;

  const markOf = (rule: { mark: string; attrs: Attrs }, values: Record<string, string> = {}): KmMark | null => {
    const info = model.marks.get(rule.mark);
    if (!info) return null;
    if (!model.validAttrs(info.attrs, values)) return null;
    const attrs = model.attrs(info.attrs, { ...rule.attrs, ...values });
    if (!attrs) return null;
    return Object.keys(info.attrs).length ? { type: rule.mark, attrs } : { type: rule.mark };
  };

  const processEmphasis = (bottom: RunTok | null) => {
    let closer: RunTok | null = delimTop;
    if (closer === bottom) return;
    while (closer && closer.below !== bottom) closer = closer.below;
    const openersBottom = new Map<string, RunTok | null>();
    while (closer) {
      if (!closer.canClose) {
        closer = closer.above;
        continue;
      }
      const key = `${closer.char}|${closer.canOpen}|${closer.orig % 3}`;
      const limit = openersBottom.has(key) ? openersBottom.get(key) : bottom;
      const entry = rules.emphasis.get(closer.char) as EmphasisChar;
      let opener: RunTok | null = closer.below;
      let use = 0;
      while (opener && opener !== bottom && opener !== limit) {
        if (opener.char === closer.char && opener.canOpen) {
          const odd =
            closer.flanking === 'markdown' && (closer.canOpen || opener.canClose) && (opener.orig + closer.orig) % 3 === 0 && !(opener.orig % 3 === 0 && closer.orig % 3 === 0);
          if (!odd) {
            use = entry.sorted.find(size => size <= (opener as RunTok).count && size <= (closer as RunTok).count) ?? 0;
            if (use) break;
          }
        }
        opener = opener.below;
      }
      if (opener && opener !== bottom && opener !== limit && use) {
        const rule = entry.lengths.get(use) as CompiledDelimiterRule;
        const mark = markOf(rule);
        opener.count -= use;
        closer.count -= use;
        if (mark) {
          insertAfter(opener, { kind: 'begin', mark });
          insertBefore(closer, { kind: 'end', mark });
        }
        // The delimiters between them can no longer match.
        opener.above = closer;
        closer.below = opener;
        if (opener.count === 0) removeDelim(opener);
        if (closer.count === 0) {
          const next: RunTok | null = closer.above;
          removeDelim(closer);
          closer = next;
        }
      } else {
        openersBottom.set(key, closer.below);
        const next: RunTok | null = closer.above;
        if (!closer.canOpen) removeDelim(closer);
        closer = next;
      }
    }
    while (delimTop && delimTop !== bottom) removeDelim(delimTop);
  };

  /** The runs of a raw delimiter character, by length: where a raw span of that length may close. */
  const runIndex = new Map<string, Map<number, number[]>>();
  const runsOf = (char: string) => {
    let runs = runIndex.get(char);
    if (!runs) {
      runs = new Map();
      for (let i = 0; i < length; i++) {
        if (source[i] !== char) continue;
        let j = i;
        while (j < length && source[j] === char) j++;
        const list = runs.get(j - i) ?? [];
        list.push(i);
        runs.set(j - i, list);
        i = j - 1;
      }
      runIndex.set(char, runs);
    }
    return runs;
  };
  const nextRun = (char: string, size: number, after: number): number => {
    const list = runsOf(char).get(size);
    if (!list) return -1;
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle] < after) low = middle + 1;
      else high = middle;
    }
    return low < list.length ? list[low] : -1;
  };

  /**
   * The first closing of raw content after a position. The last search is reused: it is the same for the positions
   * before it, so that openings that never close do not each search to the end.
   */
  const rawCloses = new Map<CompiledTemplate, { from: number; at: number; close: ReturnType<CompiledTemplate['match']> }>();
  const rawCloseOf = (template: CompiledTemplate, from: number) => {
    const last = rawCloses.get(template);
    if (last && last.from <= from && (!last.close || last.at >= from)) return last;
    let found = { from, at: -1, close: null as ReturnType<CompiledTemplate['match']> };
    for (let at = source.indexOf(template.head, from); at !== -1; at = source.indexOf(template.head, at + 1)) {
      const close = template.match(source, at);
      if (close) {
        found = { from, at, close };
        break;
      }
    }
    rawCloses.set(template, found);
    return found;
  };

  const closeTemplate = (position: number): number => {
    let best: { opener: OpenerTok; end: number; values: Record<string, string> } | undefined;
    for (const rule of rules.byChar.get(source[position]) ?? []) {
      if (rule.kind !== 'template' || !('mark' in rule)) continue;
      const stack = openersByRule.get(rule);
      while (stack?.length && !stack[stack.length - 1].active) stack.pop();
      const opener = stack?.[stack.length - 1];
      if (!opener || (best && best.opener.seq > opener.seq)) continue;
      for (const form of rule.forms) {
        const match = form.close.match(source, position);
        if (match) {
          best = { opener, end: match.end, values: match.values };
          break;
        }
      }
    }
    if (!best) return -1;
    const { opener } = best;
    const mark = markOf(opener.rule, { ...opener.values, ...best.values });
    // The openers above it are text now.
    while (openers.length) {
      const top = openers.pop() as OpenerTok;
      top.active = false;
      if (top === opener) break;
    }
    if (!mark) return -1;
    processEmphasis(opener.bottom);
    opener.matched = true;
    insertAfter(opener, { kind: 'begin', mark });
    append<BoundaryTok>({ kind: 'end', mark });
    return best.end;
  };

  const tryRule = (rule: InlineRule, position: number): number => {
    const char = source[position];
    if (rule.kind === 'delimiter') {
      if (rule.raw) {
        let end = position;
        while (end < length && source[end] === char) end++;
        const size = end - position;
        const close = nextRun(char, size, end);
        if (close === -1) return -(end + 1);
        // Line ends are spaces first, then one space on each side goes when both are there and the text is not only spaces.
        let value = softText(syntax.escapes.raw.read(source.slice(end, close)));
        if (value.length >= 2 && value.startsWith(' ') && value.endsWith(' ') && value.trim()) value = value.slice(1, -1);
        const mark = markOf(rule);
        if (!mark) return -(end + 1);
        if (value) append<RawTok>({ kind: 'raw', text: value, mark });
        return close + size;
      }
      const entry = rules.emphasis.get(char);
      if (!entry) return -1;
      let end = position;
      while (end < length && source[end] === char) end++;
      const { canOpen, canClose } = flank(char, charBefore(source, position), charAt(source, end), entry.flanking);
      const run = append<RunTok>({ kind: 'run', char, count: end - position, orig: end - position, canOpen, canClose, flanking: entry.flanking, below: delimTop, above: null });
      if (delimTop) delimTop.above = run;
      delimTop = run;
      return end;
    }
    if ('atom' in rule) {
      const info = model.atoms.get(rule.atom);
      if (!info) return -1;
      for (const form of rule.forms) {
        const match = form.match(source, position);
        if (!match || !model.validAttrs(info.attrs, match.values)) continue;
        const attrs = model.attrs(info.attrs, { ...rule.attrs, ...match.values });
        if (!attrs) continue;
        // The spaces before a hard break (`foo   ` then a line end) are part of it; those before a soft break are not content.
        if (whitespace.trimLines && (/^[ \t]/.test(form.head) || rule.atom === whitespace.softBreakAtom)) trimEnd();
        append<AtomTok>({ kind: 'atom', draft: { type: rule.atom, attrs } });
        return match.end;
      }
      return -1;
    }
    for (const form of rule.forms) {
      const match = form.open.match(source, position);
      if (!match) continue;
      if (rule.raw) {
        // Raw content: up to the first closing form.
        const { at, close } = rawCloseOf(form.close, match.end);
        if (!close) continue;
        const inner = source.slice(match.end, at);
        // The text between is an attribute too (an autolink: its URL), where it matches the pattern of the attribute.
        const textValues: Record<string, string> = {};
        if (rule.textAttr) {
          // A URL that is too long is no link: known before its pattern runs over it.
          if (rule.textUrl && rule.textPrefix.length + inner.length > MAX_URL_LENGTH) continue;
          if (rule.textPattern && !rule.textPattern.test(inner)) continue;
          textValues[rule.textAttr] = rule.textPrefix + inner;
        }
        const mark = markOf(rule, { ...match.values, ...close.values, ...textValues });
        if (!mark) continue;
        const value = softText(syntax.escapes.raw.read(source.slice(match.end, at)));
        if (value) append<RawTok>({ kind: 'raw', text: value, mark });
        return close.end;
      }
      const opener = append<OpenerTok>({
        kind: 'opener',
        rule,
        values: match.values,
        source: source.slice(position, match.end),
        active: true,
        matched: false,
        bottom: delimTop,
        seq: seq++,
      });
      openers.push(opener);
      const stack = openersByRule.get(rule) ?? [];
      stack.push(opener);
      openersByRule.set(rule, stack);
      return match.end;
    }
    return -1;
  };

  let position = 0;
  let textStart = 0;
  const escapeStarts = escapes.starts;
  const { stopUnits } = rules;
  while (position < length) {
    // The next character where something may start: the text before it is only text.
    while (position < length && !stopUnits[source.charCodeAt(position)]) position++;
    if (position >= length) break;
    const char = source[position];
    if (escapeStarts.has(char)) {
      const escape = escapes.readAt(source, position);
      if (escape) {
        pushText(source.slice(textStart, position));
        pushText(escape.text, false);
        position = textStart = escape.end;
        continue;
      }
    }
    const candidates = rules.byChar.get(char);
    if (!candidates) {
      position++;
      continue;
    }
    // The text before, as a token of its own: what follows may be syntax.
    pushText(source.slice(textStart, position));
    textStart = position;
    // A template mark that closes here, against the nearest opener.
    if (openers.length) {
      const end = closeTemplate(position);
      if (end >= 0) {
        position = textStart = end;
        continue;
      }
    }
    let next = position + 1;
    for (const rule of candidates) {
      const end = tryRule(rule, position);
      if (end >= 0) {
        next = textStart = end;
        break;
      }
      if (end < -1) {
        // A run that is text as a whole (a raw delimiter that does not close).
        next = -end - 1;
        break;
      }
    }
    position = next;
  }
  pushText(source.slice(textStart, length));
  processEmphasis(null);

  // The tokens as drafts, with the marks of the boundaries around them.
  const drafts: Draft[] = [];
  // The marks around a token: one per type, the innermost (a mark excludes itself, so it replaces the outer one of its type; the
  // result is the same as the whole stack's, but a thousand nested links are one mark, not a thousand copies of it).
  const active: KmMark[] = [];
  const nested = new Map<string, KmMark[]>();
  // The marks of the drafts, one array for all the drafts between two boundaries (the drafts are only read).
  let current: KmMark[] | undefined;
  let changed = false;
  const stack = {
    begin(mark: KmMark) {
      changed = true;
      const list = nested.get(mark.type);
      if (list) {
        list.push(mark);
        active[active.findIndex(other => other.type === mark.type)] = mark;
      } else {
        nested.set(mark.type, [mark]);
        active.push(mark);
      }
    },
    end(mark: KmMark) {
      const list = nested.get(mark.type);
      const index = list ? list.lastIndexOf(mark) : -1;
      if (!list || index === -1) return;
      changed = true;
      list.splice(index, 1);
      const at = active.findIndex(other => other.type === mark.type);
      if (list.length) active[at] = list[list.length - 1];
      else {
        nested.delete(mark.type);
        active.splice(at, 1);
      }
    },
  };
  const marks = () => {
    if (changed) {
      current = active.length ? active.slice() : undefined;
      changed = false;
    }
    return current;
  };
  for (let tok: AnyTok | null = head; tok; tok = tok.next as AnyTok | null) {
    switch (tok.kind) {
      case 'text':
        drafts.push({ type: 'text', text: tok.text, marks: marks() });
        break;
      case 'run':
        if (tok.count) drafts.push({ type: 'text', text: tok.char.repeat(tok.count), marks: marks() });
        break;
      case 'opener':
        if (!tok.matched) drafts.push({ type: 'text', text: tok.source, marks: marks() });
        break;
      case 'raw':
        drafts.push({ type: 'text', text: tok.text, marks: [...active, tok.mark] });
        break;
      case 'atom':
        drafts.push({ ...tok.draft, marks: marks() });
        break;
      case 'begin':
        stack.begin(tok.mark);
        break;
      case 'end':
        stack.end(tok.mark);
        break;
    }
  }
  return drafts;
};

// Writing

/** The written form of a mark: its rule, opening and closing text. */
interface MarkSyntax {
  rule: CompiledDelimiterRule | CompiledTemplateMarkRule;
  open: string;
  close: string;
  raw: boolean;
}

const markKey = (mark: KmMark) => (mark.attrs ? `${mark.type}${JSON.stringify(mark.attrs)}` : mark.type);

const fixedMatch = (fixed: Attrs, attrs: Attrs | undefined) => Object.entries(fixed).every(([name, value]) => JSON.stringify(attrs?.[name] ?? null) === JSON.stringify(value));

/** The options of `writeInline()`. */
export interface WriteInlineOptions {
  /** The content starts where a block may start (a paragraph): what would read as block syntax there is escaped. */
  blockStart?: boolean;
  /** The length of the block syntax a line of text starts with (`# `), or -1. */
  lineStart?: (line: string, interrupting: boolean) => number;
  /** Every line end of the content is written as a space: it must stay on one line (a heading), or blank lines would end it. */
  flatten?: boolean;
}

interface Piece {
  node: KmNode;
  marks: KmMark[];
}

interface Part {
  kind: 'syntax' | 'text' | 'raw';
  text: string;
}

interface Writer {
  syntax: CompiledSyntax;
  block: BlockInfo;
  rules: InlineRules;
  /** The key of a mark (`markKey()`), computed once per mark object of the content written. */
  key: (mark: KmMark) => string;
  syntaxOf: (mark: KmMark) => MarkSyntax | null;
  atomText: (node: KmNode) => { syntax: boolean; text: string };
  options: WriteInlineOptions;
}

/** Writes the inline content of a textblock (canonical nodes). */
export const writeInline = (syntax: CompiledSyntax, block: BlockInfo, nodes: readonly KmNode[], options: WriteInlineOptions = {}): string => {
  if (block.code) return syntax.escapes.raw.write(nodes.map(node => syntax.model.textOf(node as Draft)).join(''));
  const rules = inlineRules(syntax, block);
  // The keys of the marks, by mark object: a mark with attributes is a JSON string, which every comparison of marks would
  // otherwise make again. Kept for this call only (a document given to write again may have been changed in between).
  const keys = new Map<KmMark, string>();
  const key = (mark: KmMark): string => {
    if (!mark.attrs) return mark.type;
    let found = keys.get(mark);
    if (found === undefined) keys.set(mark, (found = markKey(mark)));
    return found;
  };
  const markSyntax = new Map<string, MarkSyntax | null>();
  const syntaxOf = (mark: KmMark): MarkSyntax | null => {
    const id = key(mark);
    if (markSyntax.has(id)) return markSyntax.get(id) as MarkSyntax | null;
    let result: MarkSyntax | null = null;
    for (const rule of rules.markRules.get(mark.type) ?? []) {
      if (!fixedMatch(rule.attrs, mark.attrs)) continue;
      if (rule.kind === 'delimiter') {
        const form = rule.forms[0];
        const text = form.char.repeat(form.length);
        result = { rule, open: text, close: text, raw: rule.raw };
        break;
      }
      // The first form that can be filled with the values of the mark.
      for (const form of rule.forms) {
        const open = form.open.fill(mark.attrs ?? {});
        const close = form.close.fill(mark.attrs ?? {});
        if (open !== null && close !== null) {
          result = { rule, open, close, raw: rule.raw };
          break;
        }
      }
      if (result) break;
    }
    markSyntax.set(id, result);
    return result;
  };
  const atomText = (node: KmNode): { syntax: boolean; text: string } => {
    const element = node as { type: string; attrs?: Attrs };
    for (const rule of rules.atomRules.get(node.type) ?? []) {
      if (!fixedMatch(rule.attrs, element.attrs)) continue;
      for (const form of rule.forms) {
        const text = form.fill(element.attrs ?? {});
        if (text !== null) return { syntax: true, text };
      }
    }
    return { syntax: false, text: syntax.model.textOf(node as Draft) };
  };
  const writer: Writer = { syntax, block, rules, key, syntaxOf, atomText, options };
  return writeFixed(writer, nodes, 0);
};

const spaceAtoms = new WeakMap<CompiledSyntax, boolean>();

/** Whether an atom of a syntax is read from spaces then a line end (`  ` then a line end). */
const endsWithSpaceAtom = (syntax: CompiledSyntax): boolean => {
  let result = spaceAtoms.get(syntax);
  if (result === undefined) {
    result = syntax.inline.some(rule => rule.kind === 'template' && 'atom' in rule && rule.forms.some(form => /^[ \t]+\n/u.test(form.head)));
    spaceAtoms.set(syntax, result);
  }
  return result;
};

/** Writes nodes; when what it writes does not read back as them, writes what it reads back instead (once or twice). */
const writeFixed = (writer: Writer, nodes: readonly KmNode[], round: number): string => {
  const { syntax, block, atomText, options } = writer;
  const whitespace = syntax.whitespace;
  let pieces: Piece[] = nodes.map(node => ({ node, marks: ((node as { marks?: KmMark[] }).marks ?? []).filter(mark => writer.syntaxOf(mark)) }));
  if (whitespace.softBreakAtom) pieces = cleanSoftBreaks(writer, pieces);
  // Line ends as the reader reads them.
  const newline = whitespace.ignoreNewlines ? '' : options.flatten || whitespace.softBreak === 'space' || whitespace.collapse ? ' ' : undefined;
  if (newline !== undefined) {
    pieces = pieces.map(piece => {
      if (piece.node.type === 'text') return { ...piece, node: { ...(piece.node as KmTextNode), text: (piece.node as KmTextNode).text.replace(/\n/g, newline) } };
      const atom = atomText(piece.node);
      // An atom written with a line end (a hard break) where there can be none: a space.
      if (atom.text.includes('\n') && (!atom.syntax || options.flatten))
        return { ...piece, node: { type: 'text', text: atom.syntax ? ' ' : atom.text.replace(/\n/g, newline) } as KmTextNode };
      return piece;
    });
  }
  if (whitespace.collapse) {
    pieces = pieces.map(piece =>
      piece.node.type === 'text' ? { ...piece, node: { ...(piece.node as KmTextNode), text: (piece.node as KmTextNode).text.replace(/[ \t\n\f]+/g, ' ') } } : piece,
    );
  }
  // A line end that ends the content would read as the end of the block: it is not written, nor the whitespace after it.
  for (;;) {
    let last = pieces.length - 1;
    // The spaces of a raw span (inline code) are content.
    while (last >= 0 && pieces[last].node.type === 'text' && !/\S/u.test((pieces[last].node as KmTextNode).text) && !pieces[last].marks.some(mark => writer.syntaxOf(mark)?.raw))
      last--;
    if (last < 0 || pieces[last].node.type === 'text' || !atomText(pieces[last].node).text.includes('\n')) break;
    pieces = pieces.slice(0, last);
  }
  // Spaces that end the content would read, with the line end that follows the block, as an atom (Markdown's `  ` then a
  // line end is a hard break): they are not written.
  if (endsWithSpaceAtom(syntax)) {
    for (let last = pieces.length - 1; last >= 0 && pieces[last].node.type === 'text'; last--) {
      // The text of a raw span (inline code) is written as it is: its spaces are not the end of the content.
      if (pieces[last].marks.some(mark => writer.syntaxOf(mark)?.raw)) break;
      const text = (pieces[last].node as KmTextNode).text;
      const trimmed = stripEnd(text);
      pieces[last] = { ...pieces[last], node: { ...(pieces[last].node as KmTextNode), text: trimmed } };
      if (trimmed) break;
    }
  }
  pieces = pieces.filter(piece => piece.node.type !== 'text' || (piece.node as KmTextNode).text);
  const input = expel(pieces, writer, syntax.whitespace.softBreakAtom);
  const expected = signature(writer, piecesAsDrafts(input, atomText));
  const output = writeTiers(writer, input, expected);
  if (output.ok || round >= 2) return output.text;
  // Content the syntax cannot express (text that reads as syntax and cannot be escaped): what it reads as.
  return writeFixed(writer, syntax.model.fitInline(block, readInline(syntax, block, output.text)), round + 1);
};

/**
 * Soft breaks as they can be written: one that would be an empty line (at the start of the content, after another line
 * break, at its end) would end the block, so it is not; with `trimLines`, the spaces around one are not content; and a
 * raw mark (inline code) cannot hold one.
 */
const cleanSoftBreaks = (writer: Writer, pieces: Piece[]): Piece[] => {
  const { softBreakAtom, trimLines } = writer.syntax.whitespace;
  const isSoft = (piece: Piece) => piece.node.type === softBreakAtom;
  const raw = (mark: KmMark) => !!writer.syntaxOf(mark)?.raw;
  // Text whose spaces may go: not that of a raw span, which is written as it is.
  const trimmable = (piece: Piece | undefined): piece is Piece => !!piece && piece.node.type === 'text' && !piece.marks.some(raw);
  const withText = (piece: Piece, text: string): Piece => (text === (piece.node as KmTextNode).text ? piece : { ...piece, node: { ...(piece.node as KmTextNode), text } });
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = () => out[out.length - 1];
    if (isSoft(piece)) {
      while (trimLines && trimmable(last())) {
        const text = stripEnd((last().node as KmTextNode).text);
        if (text) {
          out[out.length - 1] = withText(last(), text);
          break;
        }
        out.pop();
      }
      const previous = last();
      if (!previous || (previous.node.type !== 'text' && writer.atomText(previous.node).text.includes('\n'))) continue;
      out.push(piece.marks.some(raw) ? { ...piece, marks: piece.marks.filter(mark => !raw(mark)) } : piece);
      continue;
    }
    if (trimLines && trimmable(piece) && last() && isSoft(last())) {
      const text = stripStart((piece.node as KmTextNode).text);
      if (text) out.push(withText(piece, text));
      continue;
    }
    out.push(piece);
  }
  while (out.length && isSoft(out[out.length - 1])) out.pop();
  return out;
};

/** How many marks are taken off where the text read back differs, one run at a time, before all of them are. */
const LEAK_RETRIES = 4;

/**
 * Writes pieces, escaping as little as reads back: nothing but block syntax at line starts (level 0), then what could read
 * as syntax (level 1), then every escapable character (level 2). Marks that still do not read back are left out: where the
 * text read back differs (a delimiter that does not close reads as text), the marks around the first difference, then all
 * of them; where only marks differ, the marks that differ.
 */
const writeTiers = (writer: Writer, pieces: Piece[], expected: Signature, retries = 0): { text: string; ok: boolean } => {
  const { syntax, block } = writer;
  let output = '';
  let actual: Signature | undefined;
  // What the least escaped level that keeps the text writes (where no level keeps the marks too).
  let kept: { text: string; actual: Signature } | undefined;
  // With rules that write a mark as its own text (an autolink): so first, else as the other rules write it.
  // Only where a mark could be written so (`mailto:` before its text): else the two ways write the same, each level twice.
  const own = pieces.some(piece =>
    piece.marks.some(mark => writer.rules.textRules.get(mark.type)?.some(rule => String(mark.attrs?.[rule.textAttr as string]).startsWith(rule.textPrefix))),
  );
  for (const literal of own ? [true, false] : [false]) {
    for (const level of [0, 1, 2] as const) {
      output = render(writer, pieces, level, literal);
      actual = signature(writer, readInline(syntax, block, output));
      if (sameSignature(expected, actual, writer)) return { text: output, ok: true };
      // The text reads back and the marks do not: more escapes may still make them read (`[\[x\]](u)`, a link whose text starts with a bracket).
      if (sameText(expected, actual, writer)) kept ??= { text: output, actual };
      // Nothing to escape: another level writes the same.
      if (!syntax.escapes.text.prefix) break;
    }
  }
  if (kept) {
    output = kept.text;
    actual = kept.actual;
  }
  const retry = (fewer: Piece[]) =>
    writeTiers(writer, expel(fewer, writer, syntax.whitespace.softBreakAtom), signature(writer, piecesAsDrafts(fewer, writer.atomText)), retries + 1);
  actual = actual as Signature;
  if (!sameText(expected, actual, writer)) {
    const fewer = retries < LEAK_RETRIES ? withoutLeakingMarks(writer, pieces, expected, actual) : null;
    if (fewer) return retry(fewer);
    // The last resort: no marks at all (the text matters more than its marks).
    if (retries <= LEAK_RETRIES && pieces.some(piece => piece.marks.length)) return retry(pieces.map(piece => ({ ...piece, marks: [] })));
    return { text: output, ok: false };
  }
  // The marks that do not read back are not written.
  const bad = new Set<string>();
  const actualEntries = entriesOf(writer, actual);
  entriesOf(writer, expected).forEach((entry, index) => {
    if (entry.marks === actualEntries[index].marks) return;
    const a = new Set(entry.markTypes);
    const b = new Set(actualEntries[index].markTypes);
    for (const type of a) if (!b.has(type)) bad.add(type);
    for (const type of b) if (!a.has(type)) bad.add(type);
  });
  if (!bad.size) return { text: output, ok: false };
  return retry(pieces.map(piece => ({ ...piece, marks: piece.marks.filter(mark => !bad.has(mark.type)) })));
};

/**
 * The pieces without the marks around the first character that reads back differently: the marks of the pieces at that
 * character and before it, each taken off the run of pieces that has it. `null` when there are none.
 */
const withoutLeakingMarks = (writer: Writer, pieces: Piece[], expectedSignature: Signature, actualSignature: Signature): Piece[] | null => {
  const expected = entriesOf(writer, expectedSignature);
  const actual = entriesOf(writer, actualSignature);
  let first = 0;
  while (first < expected.length && first < actual.length && expected[first].item === actual[first].item) first++;
  // The piece of each entry of the signature.
  const owners: number[] = [];
  pieces.forEach((piece, index) => {
    const atom = piece.node.type === 'text' ? undefined : writer.atomText(piece.node);
    const count = piece.node.type === 'text' ? [...(piece.node as KmTextNode).text].length : atom?.syntax ? 1 : [...(atom?.text ?? '')].length;
    for (let i = 0; i < count; i++) owners.push(index);
  });
  if (owners.length !== expected.length) return null;
  const out = pieces.map(piece => ({ ...piece, marks: [...piece.marks] }));
  let dropped = false;
  for (const at of new Set([owners[first], owners[first - 1]])) {
    if (at === undefined) continue;
    for (const mark of pieces[at].marks) {
      const key = writer.key(mark);
      const has = (index: number) => out[index]?.marks.some(other => writer.key(other) === key);
      let from = at;
      while (has(from - 1)) from--;
      for (let index = from; has(index); index++) {
        out[index].marks = out[index].marks.filter(other => writer.key(other) !== key);
        dropped = true;
      }
    }
  }
  return dropped ? out : null;
};

/**
 * Moves the whitespace at the edges of a delimited mark outside it: `** a **` would not read as bold. A soft break at an
 * edge goes outside too: a delimiter at a line start or end does not close or open.
 */
const expel = (pieces: Piece[], writer: Writer, softBreak?: string): Piece[] => {
  const { key } = writer;
  const delimited = (mark: KmMark) => {
    const written = writer.syntaxOf(mark);
    return !!written && written.rule.kind === 'delimiter' && !written.raw;
  };
  const has = (piece: Piece | undefined, mark: KmMark) => {
    if (!piece) return false;
    const wanted = key(mark);
    return piece.marks.some(other => key(other) === wanted);
  };
  const out: Piece[] = [];
  pieces.forEach((piece, index) => {
    // Without marks, nothing to move.
    if (!piece.marks.length) {
      out.push(piece);
      return;
    }
    if (piece.node.type !== 'text') {
      const edge = (mark: KmMark) => delimited(mark) && !(has(pieces[index - 1], mark) && has(pieces[index + 1], mark));
      out.push(piece.node.type === softBreak && piece.marks.some(edge) ? { node: piece.node, marks: piece.marks.filter(mark => !edge(mark)) } : piece);
      return;
    }
    const text = (piece.node as KmTextNode).text;
    const starting = piece.marks.filter(mark => delimited(mark) && !has(pieces[index - 1], mark));
    const ending = piece.marks.filter(mark => delimited(mark) && !has(pieces[index + 1], mark));
    const lead = starting.length ? leadingWhitespace(text) : 0;
    const trail = ending.length ? trailingWhitespace(text) : 0;
    const without = (marks: KmMark[], drop: KmMark[]) => marks.filter(mark => !drop.some(other => key(other) === key(mark)));
    if (lead >= text.length || trail >= text.length) {
      out.push({ node: piece.node, marks: without(piece.marks, [...starting, ...ending]) });
      return;
    }
    if (lead) out.push({ node: { type: 'text', text: text.slice(0, lead) }, marks: without(piece.marks, starting) });
    out.push({ node: { type: 'text', text: text.slice(lead, text.length - trail) }, marks: piece.marks });
    if (trail) out.push({ node: { type: 'text', text: text.slice(text.length - trail) }, marks: without(piece.marks, ending) });
  });
  return out;
};

const piecesAsDrafts = (pieces: Piece[], atomText: (node: KmNode) => { syntax: boolean; text: string }): Draft[] =>
  pieces.map(piece => {
    if (piece.node.type === 'text' || atomText(piece.node).syntax) return { ...(piece.node as Draft), marks: piece.marks };
    return { type: 'text', text: atomText(piece.node).text, marks: piece.marks };
  });

interface SignatureEntry {
  /** A character, or an atom. */
  item: string;
  marks: string;
  markTypes: string[];
}

/**
 * The content as `writeTiers()` compares it: what is written with what reads back. In essence one entry per character or
 * atom, with its marks (`SignatureEntry`); held compactly, as the text (an atom as U+FFFC), the atoms by position, and the
 * runs of text with the same marks, which compare as the entries do. The entries themselves are made only where a write
 * that does not read back needs them (`entriesOf()`).
 */
interface Signature {
  /** The text of the content, each atom as U+FFFC. */
  text: string;
  /** Where each atom is in the text (in code units), and what it is. */
  atomAt: number[];
  atomItems: string[];
  /** The runs of the text with the same marks (two in a row differ): where each ends (in code units), and its marks. */
  runEnds: number[];
  runMarks: string[];
  /** The content, fitted: what the entries are made from. */
  nodes: KmNode[];
  /**
   * A text node ends with the first half of a surrogate pair, and the next starts with the second: the entries of the
   * nodes (one per code point of each) are not those of the text, so the comparisons go by entries.
   */
  split: boolean;
  entries?: SignatureEntry[];
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The entry of an atom: U+FFFC, its name and its attributes (an atom without attributes, by name: they are most of them). */
const bareAtoms = new Map<string, string>();
const atomItem = (node: KmNode): string => {
  const attrs = (node as { attrs?: Attrs }).attrs;
  if (attrs) return `\ufffc${node.type}${JSON.stringify(attrs)}`;
  let item = bareAtoms.get(node.type);
  if (item === undefined) bareAtoms.set(node.type, (item = `\ufffc${node.type}{}`));
  return item;
};

/** The marks of a node as a key: one mark key after the other. */
const marksKey = (writer: Writer, marks: readonly KmMark[]): string => {
  if (!marks.length) return '';
  if (marks.length === 1) return writer.key(marks[0]);
  return marks.map(writer.key).join(',');
};

/** The signature of content: what it reads as, compactly. */
const signature = (writer: Writer, drafts: Draft[]): Signature => {
  const nodes = writer.syntax.model.fitInline(writer.block, drafts);
  const texts: string[] = [];
  const atomAt: number[] = [];
  const atomItems: string[] = [];
  const runEnds: number[] = [];
  const runMarks: string[] = [];
  let length = 0;
  let split = false;
  let previous: KmNode | undefined;
  for (const node of nodes) {
    let text: string;
    if (node.type === 'text') {
      text = (node as KmTextNode).text;
      if (previous?.type === 'text' && text) {
        const before = (previous as KmTextNode).text;
        if (before && isHighSurrogate(before.charCodeAt(before.length - 1)) && isLowSurrogate(text.charCodeAt(0))) split = true;
      }
    } else {
      text = '\ufffc';
      atomAt.push(length);
      atomItems.push(atomItem(node));
    }
    previous = node;
    if (!text) continue;
    texts.push(text);
    length += text.length;
    const marks = marksKey(writer, (node as { marks?: KmMark[] }).marks ?? []);
    if (runMarks.length && runMarks[runMarks.length - 1] === marks) runEnds[runEnds.length - 1] = length;
    else {
      runEnds.push(length);
      runMarks.push(marks);
    }
  }
  return { text: texts.join(''), atomAt, atomItems, runEnds, runMarks, nodes, split };
};

/** The entries of a signature, one per character (a code point of a text node) or atom, with its marks. */
const entriesOf = (writer: Writer, signature: Signature): SignatureEntry[] => {
  if (signature.entries) return signature.entries;
  const entries: SignatureEntry[] = [];
  for (const node of signature.nodes) {
    const marks = (node as { marks?: KmMark[] }).marks ?? [];
    const key = marks.map(writer.key).join(',');
    const markTypes = marks.map(mark => mark.type);
    if (node.type === 'text') for (const char of (node as KmTextNode).text) entries.push({ item: char, marks: key, markTypes });
    else entries.push({ item: atomItem(node), marks: key, markTypes });
  }
  return (signature.entries = entries);
};

const sameArray = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** Whether two signatures have the same items (characters and atoms), whatever their marks. */
const sameText = (a: Signature, b: Signature, writer: Writer): boolean => {
  if (a.split || b.split) {
    const x = entriesOf(writer, a);
    const y = entriesOf(writer, b);
    return x.length === y.length && x.every((entry, index) => entry.item === y[index].item);
  }
  return a.text === b.text && sameArray(a.atomAt, b.atomAt) && sameArray(a.atomItems, b.atomItems);
};

/** Whether two signatures have the same items with the same marks. */
const sameSignature = (a: Signature, b: Signature, writer: Writer): boolean => {
  if (!sameText(a, b, writer)) return false;
  if (a.split || b.split) {
    const x = entriesOf(writer, a);
    const y = entriesOf(writer, b);
    return x.every((entry, index) => entry.marks === y[index].marks);
  }
  return sameArray(a.runEnds, b.runEnds) && sameArray(a.runMarks, b.runMarks);
};

/**
 * The pieces from `index` written as the text of a mark (`<name@example.com>`), when one of them starts there: all text, with
 * the same other marks, that is what a rule with `textAttr` reads as the attribute, and no other attribute to lose. Returns
 * the written form, the other marks and where the pieces after it start, or `null`.
 */
const ownText = (writer: Writer, pieces: Piece[], index: number): { text: string; marks: KmMark[]; end: number } | null => {
  for (const mark of pieces[index].marks) {
    const rules = writer.rules.textRules.get(mark.type);
    if (!rules) continue;
    const key = writer.key(mark);
    const has = (piece: Piece | undefined) => !!piece?.marks.some(other => writer.key(other) === key);
    if (has(pieces[index - 1])) continue;
    const marks = pieces[index].marks.filter(other => other !== mark);
    const others = marks.map(writer.key).join();
    let end = index;
    let value = '';
    let alike = true;
    for (; has(pieces[end]); end++) {
      const { node } = pieces[end];
      alike &&=
        node.type === 'text' &&
        pieces[end].marks
          .filter(other => writer.key(other) !== key)
          .map(writer.key)
          .join() === others;
      if (node.type === 'text') value += (node as KmTextNode).text;
    }
    if (!alike) continue;
    const specs = writer.syntax.model.marks.get(mark.type)?.attrs ?? {};
    for (const rule of rules) {
      const attr = rule.textAttr as string;
      if (!fixedMatch(rule.attrs, mark.attrs) || mark.attrs?.[attr] !== rule.textPrefix + value || (rule.textPattern && !rule.textPattern.test(value))) continue;
      if (rule.textUrl && value.length + rule.textPrefix.length > MAX_URL_LENGTH) continue;
      // The other attributes have their defaults, or a rule of fixed values: the form says nothing about them.
      if (Object.entries(mark.attrs ?? {}).some(([name, held]) => name !== attr && !(name in rule.attrs) && JSON.stringify(held) !== JSON.stringify(specs[name]?.default)))
        continue;
      const open = rule.forms[0].open.fill(mark.attrs ?? {});
      const close = rule.forms[0].close.fill(mark.attrs ?? {});
      if (open !== null && close !== null) return { text: `${open}${value}${close}`, marks, end };
    }
  }
  return null;
};

/** Writes pieces: marks nested, text escaped (where needed, or every escapable character with `all`). */
const render = (writer: Writer, pieces: Piece[], level: 0 | 1 | 2, literal: boolean): string => {
  const { syntax, rules, syntaxOf, atomText, options } = writer;
  const parts: Part[] = [];
  const stack: { key: string; written: MarkSyntax }[] = [];
  const runLength = (from: number, key: string) => {
    let end = from;
    while (end < pieces.length && pieces[end].marks.some(mark => writer.key(mark) === key)) end++;
    return end - from;
  };
  /** Past the pieces written as the text of a mark. */
  let written = 0;
  pieces.forEach((piece, index) => {
    if (index < written) return;
    const own = literal ? ownText(writer, pieces, index) : null;
    const current = own ? own.marks : piece.marks;
    // The marks of the piece are those open (most text: none, or inside a run of marks): nothing to close or open.
    let same = current.length === stack.length;
    for (let i = 0; same && i < current.length; i++) {
      const id = writer.key(current[i]);
      same = stack.some(entry => entry.key === id);
    }
    for (let i = 0; same && i < stack.length; i++) same = current.some(mark => writer.key(mark) === stack[i].key);
    if (!same) {
      const keys = new Set(current.map(writer.key));
      let keep = 0;
      while (keep < stack.length && keys.has(stack[keep].key)) keep++;
      while (stack.length > keep) parts.push({ kind: 'syntax', text: (stack.pop() as { written: MarkSyntax }).written.close });
      const open = current
        .filter(mark => !stack.some(entry => entry.key === writer.key(mark)))
        .map(mark => ({ mark, written: syntaxOf(mark) as MarkSyntax }))
        .filter(entry => !entry.written.raw)
        .map(entry => ({ ...entry, length: runLength(index, writer.key(entry.mark)), rank: syntax.model.marks.get(entry.mark.type)?.rank ?? 0 }))
        .sort((a, b) => b.length - a.length || a.rank - b.rank);
      for (const { mark, written } of open) {
        parts.push({ kind: 'syntax', text: written.open });
        stack.push({ key: writer.key(mark), written });
      }
    }
    const raw = piece.marks.length ? piece.marks.map(mark => syntaxOf(mark) as MarkSyntax).find(written => written.raw) : undefined;
    if (own) {
      parts.push({ kind: 'syntax', text: own.text });
      written = own.end;
    } else if (piece.node.type === 'text') {
      const text = (piece.node as KmTextNode).text;
      if (raw) parts.push(...rawSpan(syntax, raw, text));
      else parts.push({ kind: 'text', text });
    } else {
      const atom = atomText(piece.node);
      parts.push({ kind: atom.syntax ? 'syntax' : 'text', text: atom.text });
    }
  });
  while (stack.length) parts.push({ kind: 'syntax', text: (stack.pop() as { written: MarkSyntax }).written.close });

  const escapes = syntax.escapes.text;
  let out = '';
  parts.forEach((part, index) => {
    if (part.kind !== 'text') {
      out += part.text;
      return;
    }
    // Text that escaping would give back as it is needs no look at what is around it.
    out += (!options.lineStart && !escapes.touches(part.text)) || escapes.writesAsIs(part.text) ? part.text : escapeText(syntax, rules, parts, index, options, level);
  });
  return out;
};

/** A raw span: its delimiters (long enough not to appear in the text) and its text. */
const rawSpan = (syntax: CompiledSyntax, written: MarkSyntax, text: string): Part[] => {
  if (written.rule.kind === 'template')
    return [
      { kind: 'syntax', text: written.open },
      { kind: 'raw', text: syntax.escapes.raw.write(text) },
      { kind: 'syntax', text: written.close },
    ];
  const { char, length } = written.rule.forms[0];
  let longest = 0;
  for (const match of text.matchAll(new RegExp(`${char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}+`, 'g'))) longest = Math.max(longest, match[0].length);
  const delimiter = char.repeat(Math.max(length, longest + 1));
  const pad = text.startsWith(char) || text.endsWith(char) || (text.length >= 2 && text.startsWith(' ') && text.endsWith(' ') && !!text.trim()) ? ' ' : '';
  return [
    { kind: 'syntax', text: delimiter + pad },
    { kind: 'raw', text: syntax.escapes.raw.write(text) },
    { kind: 'syntax', text: pad + delimiter },
  ];
};

/** Escapes a text part: what would read as syntax there, or every escapable character (`all`). */
const escapeText = (syntax: CompiledSyntax, rules: InlineRules, parts: Part[], index: number, options: WriteInlineOptions, level: 0 | 1 | 2): string => {
  const escapes = syntax.escapes.text;
  const text = parts[index].text;
  if (level === 2) return escapes.write(text, () => true);
  const previous = parts[index - 1];
  const next = parts[index + 1];
  const before = previous ? previous.text.slice(-1) || '\n' : '\n';
  const after = next ? (next.text[0] ?? '\n') : '\n';
  const forced = new Set<number>();
  const force = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(to, text.length); i++) {
      if (escapes.escapable(text[i])) {
        forced.add(i);
        return;
      }
    }
  };
  // Literal text that starts a template, wherever it is (also cut at the end of the part).
  for (const head of level ? rules.heads : []) {
    for (let at = text.indexOf(head[0]); at !== -1; at = text.indexOf(head[0], at + 1)) {
      const rest = text.slice(at, at + head.length);
      if (head.startsWith(rest)) force(at, at + head.length);
    }
  }
  // An escape character that ends the content, or a line, would escape what follows it: the line end of a separator.
  if ((!next || next.text.startsWith('\n')) && escapes.prefix && escapes.escapable(escapes.prefix)) for (let i = text.length - 1; text[i] === escapes.prefix; i--) forced.add(i);
  // A line that would start a block.
  if (options.lineStart) {
    const lineStart = options.lineStart;
    // What follows the text in the next parts, up to the end of its line: the line that starts a block is the first one.
    const following = () => {
      let rest = '';
      for (let at = index + 1; at < parts.length; at++) {
        const newline = parts[at].text.indexOf('\n');
        if (newline !== -1) return rest + parts[at].text.slice(0, newline + 1);
        rest += parts[at].text;
      }
      return rest;
    };
    const starts: number[] = [];
    if ((index === 0 && options.blockStart) || (previous && previous.text.endsWith('\n'))) starts.push(0);
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
    for (const start of starts) {
      // Leading whitespace is part of the line, as the reader allows indentation. The first line of the block starts it; the
      // others continue a paragraph, which fewer lines interrupt.
      const newline = text.indexOf('\n', start);
      const line = newline === -1 ? text.slice(start) + following() : text.slice(start, newline + 1);
      const length = lineStart(line, !(start === 0 && index === 0 && options.blockStart));
      if (length > 0) force(start, start + length);
    }
  }
  return escapes.write(text, i => {
    const char = text[i];
    if (forced.has(i)) return true;
    if (char === '&' && escapes.startsEntity(text, i)) return true;
    if (!level) return false;
    if (char === escapes.prefix || rules.raw.has(char)) return true;
    const entry = rules.emphasis.get(char);
    if (!entry) return escapes.always;
    let start = i;
    while (start > 0 && text[start - 1] === char) start--;
    let end = i;
    while (end < text.length && text[end] === char) end++;
    if ((start === 0 && previous?.kind === 'syntax') || (end === text.length && next?.kind === 'syntax')) return true;
    const { canOpen, canClose } = flank(char, start > 0 ? charBefore(text, start) : before, end < text.length ? charAt(text, end) : after, entry.flanking);
    return canOpen || canClose;
  });
};

/** Whether a template (a compiled one) is a mark's: for the readers of other modules. */
export type { CompiledTemplate };

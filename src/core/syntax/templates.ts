// Templates (`[url={href}]`, `{n}. `, `\u{code}?`) and escapes, compiled once per syntax: how a template is matched in a
// source and filled when written, and how text is escaped and unescaped in each context (text, attribute, raw).

import type { EscapeRules, Template } from '../syntax';
import { decodeEntityId, encodeEntityId } from '../entity';
import { MAX_URL_LENGTH } from '../url';
import { SyntaxDefinitionError } from './errors';
import { entityAt } from './entities';

/**
 * The longest text a placeholder value may span in a source (escaped), but for a URL: a longer value is not read (it stays
 * text) and is not written (its mark is dropped, an atom is written as its text). A URL (`format: 'url'`) may have
 * `MAX_URL_LENGTH` characters, unescaped, and spans at most that many times what writing one character takes (`Escapes.expansion`).
 */
export const TEMPLATE_WINDOW = 4096;

const PLACEHOLDER = /\{([A-Za-z][\w-]*)\}/g;

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A part of a template: literal text, or a placeholder. */
export type TemplatePart = { literal: string } | { placeholder: string };

/** The parts of a template, in order; consecutive literals are merged. */
export const templateParts = (template: Template): TemplatePart[] => {
  const parts: TemplatePart[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (match.index > last) parts.push({ literal: template.slice(last, match.index) });
    parts.push({ placeholder: match[1] });
    last = match.index + match[0].length;
  }
  if (last < template.length) parts.push({ literal: template.slice(last) });
  return parts;
};

/** The placeholder names of a template. */
export const placeholderNames = (template: Template): string[] => [...template.matchAll(PLACEHOLDER)].map(match => match[1]);

/** Compiled escapes of one context. */
export class Escapes {
  readonly prefix: string | undefined;
  readonly chars: ReadonlySet<string>;
  /** The characters read after the escape character: `chars`, and the ones that are never written escaped. */
  private readonly readChars: ReadonlySet<string>;
  /** Escapes every escapable character (`when: 'always'`), not only where it would read as syntax. */
  readonly always: boolean;
  private readonly replace: ReadonlyMap<string, string>;
  /** The sequences that read as a character, longest first. */
  private readonly reverse: readonly (readonly [string, string])[];
  private readonly unicode: { above: number; template: Template; units: 'codepoint' | 'utf16'; signed: boolean; regex: RegExp; head: string } | undefined;
  /** The characters an escape starts with: where reading looks for one. */
  readonly starts: ReadonlySet<string>;
  /** Character references are read (`&amp;`): `'html'` the named ones too. */
  private readonly entities: 'html' | 'numeric' | undefined;
  /** The most characters `write()` makes of one code unit of text: the escape character before it, a replacement, a code. */
  readonly expansion: number;

  constructor(rules: EscapeRules | undefined, fail: (reason: string) => never) {
    const prefix = rules?.prefix;
    if (prefix && [...prefix.char].length !== 1) fail('the escape character must be one character');
    this.prefix = prefix?.char;
    this.chars = new Set(prefix ? [...prefix.chars] : []);
    this.readChars = new Set(prefix ? [...prefix.chars, ...(prefix.read ?? '')] : []);
    this.always = prefix?.when === 'always';
    const replace = Object.entries(rules?.replace ?? {});
    for (const [char, sequence] of replace) if ([...char].length !== 1 || !sequence) fail(`the replacement of "${char}" must be one character written as a non-empty sequence`);
    this.replace = new Map(replace);
    this.reverse = replace.map(([char, sequence]) => [sequence, char] as const).sort((a, b) => b[0].length - a[0].length);
    const unicode = rules?.unicode;
    if (unicode) {
      const parts = templateParts(unicode.template);
      if (parts.filter(part => 'placeholder' in part).length !== 1 || !parts.some(part => 'placeholder' in part && part.placeholder === 'code'))
        fail('the Unicode template must have one placeholder, {code}');
      const source = parts.map(part => ('literal' in part ? escapeRegExp(part.literal) : '(-?\\d{1,7})')).join('');
      const head = 'literal' in parts[0] ? parts[0].literal : '';
      if (!head) fail('the Unicode template must start with literal text');
      this.unicode = { above: unicode.above, template: unicode.template, units: unicode.units ?? 'codepoint', signed: !!unicode.signed, regex: new RegExp(source, 'y'), head };
    }
    this.entities = rules?.entities;
    // A code has at most seven digits (`1114111`), or a sign and five (`-32768`), for one code unit or two.
    this.expansion = Math.max(
      1,
      ...(this.prefix ? [this.prefix.length + 1] : []),
      ...replace.map(([char, sequence]) => sequence.length / char.length),
      ...(this.unicode ? [this.unicode.template.length - '{code}'.length + 7] : []),
    );
    this.starts = new Set([
      ...(this.prefix ? [this.prefix] : []),
      ...this.reverse.map(([sequence]) => sequence[0]),
      ...(this.unicode ? [this.unicode.head[0]] : []),
      ...(this.entities ? ['&'] : []),
    ]);
  }

  /** Whether a character reference starts at a position of a text (a `&` that must be escaped to stay text). */
  startsEntity(text: string, position: number): boolean {
    return !!this.entities && entityAt(text, position, this.entities === 'html') !== null;
  }

  /** Whether a character is written with the escape character before it, where needed. */
  escapable(char: string): boolean {
    return this.chars.has(char);
  }

  /** A character written as a replacement or a code, if it is one (whatever the context). */
  private encoded(char: string): string | undefined {
    const replacement = this.replace.get(char);
    if (replacement !== undefined) return replacement;
    const unicode = this.unicode;
    if (!unicode) return undefined;
    const code = char.codePointAt(0) as number;
    if (code <= unicode.above) return undefined;
    const units = unicode.units === 'utf16' ? [...char].flatMap(c => (c.length === 2 ? [c.charCodeAt(0), c.charCodeAt(1)] : [c.charCodeAt(0)])) : [code];
    return units.map(unit => unicode.template.replace('{code}', String(unicode.signed && unit > 0x7fff ? unit - 0x10000 : unit))).join('');
  }

  /**
   * Writes text: replacements and codes always, the escape character before the escapable characters that `needs` says
   * need it (all of them with `always`, or when `needs` is not given).
   */
  write(text: string, needs?: (index: number) => boolean): string {
    let out = '';
    let index = 0;
    for (const char of text) {
      const encoded = this.encoded(char);
      if (encoded !== undefined) out += encoded;
      else if (this.prefix && this.chars.has(char) && (this.always || !needs || needs(index))) out += this.prefix + char;
      // A character reference that is written as text (`&amp;` in a URL) is escaped, or it would be read as the character.
      else if (char === '&' && this.prefix && this.readChars.has(char) && this.startsEntity(text, index)) out += this.prefix + char;
      else out += char;
      index += char.length;
    }
    return out;
  }

  /**
   * The characters `touches()` looks for, as one regular expression (a native scan, not a loop over the characters): the
   * replaced ones, the escapable ones, and those above the Unicode threshold. `null` when there are none.
   */
  private touchRegex: RegExp | null | undefined;

  /** Whether `write()` changes a text at all (to skip work for most text). */
  touches(text: string): boolean {
    if (this.touchRegex === undefined) {
      const chars = [...this.replace.keys(), ...this.chars];
      const code = (char: string) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`;
      const alternatives = chars.length ? [`[${chars.map(code).join('')}]`] : [];
      // Above the threshold: any code point past it (a lone surrogate counts as its own code unit, as `for…of` reads it).
      if (this.unicode && !Number.isNaN(this.unicode.above) && this.unicode.above < 0x10ffff)
        alternatives.push(`[\\u{${Math.max(0, Math.floor(this.unicode.above) + 1).toString(16)}}-\\u{10ffff}]`);
      this.touchRegex = alternatives.length ? new RegExp(alternatives.join('|'), 'u') : null;
    }
    return !!this.touchRegex && this.touchRegex.test(text);
  }

  /**
   * Whether `write()` gives a text back as it is, whatever `needs` says: nothing in it is replaced, encoded or escapable,
   * and no `&` could be escaped before a character reference.
   */
  writesAsIs(text: string): boolean {
    return !this.touches(text) && !(this.prefix && this.readChars.has('&') && text.includes('&'));
  }

  /** The escape at a position of a source: the text it stands for and where it ends; `null` when there is none. */
  readAt(source: string, position: number): { text: string; end: number } | null {
    const char = source[position];
    if (char === this.prefix && position + 1 < source.length) {
      const next = String.fromCodePoint(source.codePointAt(position + 1) as number);
      if (this.readChars.has(next)) return { text: next, end: position + 1 + next.length };
    }
    for (const [sequence, replaced] of this.reverse) if (source.startsWith(sequence, position)) return { text: replaced, end: position + sequence.length };
    if (this.entities && char === '&') {
      const entity = entityAt(source, position, this.entities === 'html');
      if (entity) return entity;
    }
    const unicode = this.unicode;
    if (unicode && source.startsWith(unicode.head, position)) {
      unicode.regex.lastIndex = position;
      const match = unicode.regex.exec(source);
      if (match) {
        let code = Number(match[1]);
        if (unicode.signed && code < 0) code += 0x10000;
        if (unicode.units === 'utf16' ? code >= 0 && code <= 0xffff : code >= 0 && code <= 0x10ffff) {
          return { text: unicode.units === 'utf16' ? String.fromCharCode(code) : String.fromCodePoint(code), end: position + match[0].length };
        }
      }
    }
    return null;
  }

  /** Reads escaped text: every escape replaced by what it stands for. */
  read(source: string): string {
    if (!this.starts.size) return source;
    let out = '';
    let last = 0;
    for (let i = 0; i < source.length; i++) {
      if (!this.starts.has(source[i])) continue;
      const escape = this.readAt(source, i);
      if (!escape) continue;
      out += source.slice(last, i) + escape.text;
      last = escape.end;
      i = escape.end - 1;
    }
    return out + source.slice(last);
  }

  /** Whether the character at a position is escaped (after an escape character that is not itself escaped). */
  isEscaped(source: string, position: number): boolean {
    if (!this.prefix || !this.readChars.has(source[position])) return false;
    let count = 0;
    for (let i = position - 1; i >= 0 && source[i] === this.prefix; i--) count++;
    return count % 2 === 1;
  }
}

/** The options of a compiled template. */
export interface TemplateOptions {
  /** Regular expression sources that a placeholder value must match, by name (source level: they set its extent). */
  patterns?: Readonly<Record<string, string>>;
  /** The escapes of the values. */
  escapes: Escapes;
  /** Placeholders the template may hold besides the node's attributes (`n`). */
  reserved?: Readonly<Record<string, string>>;
  /** The placeholders that hold a URL (attributes of `format: 'url'`): their value may be `MAX_URL_LENGTH` long, unescaped. */
  urls?: ReadonlySet<string>;
  /** The placeholders whose value is percent-encoded (`TemplateAtomRule.percentEncoded`). */
  percent?: ReadonlySet<string>;
  /** Called with a reason when the template cannot be honoured. */
  fail: (reason: string) => never;
}

/**
 * Something computed once per source, kept for the last few sources: a reader may ask in any order, and read other sources
 * in between (the content of a block, an embedded document, what a writer checks).
 */
class BySource<T> {
  // Not a map by source: a long string hashes by its length only, so that looking one up would compare whole sources.
  private readonly recent: { source: string; value: T }[] = [];

  constructor(private readonly create: (source: string) => T) {}

  get(source: string): T {
    const recent = this.recent;
    if (recent.length && recent[0].source === source) {
      // The same text may be another string: this one is kept, so that the next look-up is the same string (no comparison).
      recent[0].source = source;
      return recent[0].value;
    }
    const index = recent.findIndex(entry => entry.source.length === source.length && entry.source === source);
    // First, with this very string.
    const entry = index === -1 ? { source, value: this.create(source) } : { source, value: recent.splice(index, 1)[0].value };
    recent.unshift(entry);
    if (recent.length > 8) recent.pop();
    return entry.value;
  }
}

/**
 * Where something occurs in a source: every position, found once per source (a linear scan), then the next one after a
 * position by a binary search.
 */
export class Occurrences {
  private readonly lists: BySource<number[]>;

  constructor(all: (source: string) => number[]) {
    this.lists = new BySource(all);
  }

  /** The first occurrence at or after a position; -1 when there is none. */
  next(source: string, from: number): number {
    const list = this.lists.get(source);
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle] < from) low = middle + 1;
      else high = middle;
    }
    return low < list.length ? list[low] : -1;
  }
}

/** The positions of a text in a source (overlapping ones too), but those a test refuses. */
const positionsOf =
  (text: string, keep: (source: string, at: number) => boolean = () => true) =>
  (source: string) => {
    const out: number[] = [];
    for (let at = source.indexOf(text); at !== -1; at = source.indexOf(text, at + 1)) if (keep(source, at)) out.push(at);
    return out;
  };

/**
 * What reading may spend, per character of a source, on what goes past the ordinary bounds: the URLs of more than
 * `TEMPLATE_WINDOW` characters, and the openings whose literals lie that far. A long link costs about two and a half times
 * its length (its pattern within the ordinary window, then within its bound, then its text): a document made of long links
 * spends less than half of it.
 */
const WIDE_BUDGET = 8;

/** What a read keeps of one source while it reads it, and drops when it ends. */
interface SourceState {
  /**
   * The characters that the values past the ordinary bounds may still take: when there are none left, the rest of the source
   * is read with the ordinary bounds (a URL of more than `TEMPLATE_WINDOW` characters is not read).
   */
  budget: number;
  /** Where the value of a pattern ends, by pattern and by where it starts; -1 when there is none. */
  ends: Map<string, Map<number, number>>;
  /** The last URL read: where it starts (-1 for none) and ends, and its text (`null` when it is longer than `MAX_URL_LENGTH`). */
  lastStart: number;
  lastEnd: number;
  lastText: string | null;
}

const sourceState = (source: string): SourceState => ({ budget: WIDE_BUDGET * source.length, ends: new Map(), lastStart: -1, lastEnd: -1, lastText: null });

/** The states of the sources of the read that runs, if one does. */
let scope: BySource<SourceState> | undefined;

/**
 * Runs a read: what the templates keep of its sources (the values found, the budget) lives as long as it does, and is
 * dropped when it ends, so that a compiled syntax holds nothing of what it read. A read inside another one shares its scope,
 * unless it is `fresh` (a reader of one source: its budget is its own).
 */
export const readScope = <T>(work: () => T, fresh = false): T => {
  if (scope && !fresh) return work();
  const outer = scope;
  scope = new BySource(sourceState);
  try {
    return work();
  } finally {
    scope = outer;
  }
};

/** How a placeholder is matched: its name, the most it spans in the source, whether it is a URL. */
interface ValueStep {
  name: string;
  /** The longest value, in the source. */
  bound: number;
  /** A URL: no longer than `MAX_URL_LENGTH` once read. */
  url: boolean;
  /**
   * The value comes after another one: there, openings that share the end of the first value (`![a![b![c](url)`: one
   * destination) find it once, not once each.
   */
  later: boolean;
}

/** How a template is matched, part by part. */
type MatchStep =
  | { kind: 'literal'; text: string }
  /** A value with a pattern: the pattern's match, as it is (no backtracking into it); `key` names the pattern and its bound. */
  | (ValueStep & { kind: 'pattern'; regex: RegExp; key: string; next: string | undefined })
  /** A value before a literal: up to its first occurrence that is not escaped, on one line. */
  | (ValueStep & { kind: 'lazy'; follower: Occurrences })
  /** A value at the end: a run of non-space characters. */
  | (ValueStep & { kind: 'rest' });

/** The line ends of a source. */
const newlines = new Occurrences(positionsOf('\n'));

/** The whitespace of a source. */
const spaces = new Occurrences(source => Array.from(source.matchAll(/\s/gu), match => match.index));

/** A template compiled to match a source and to be filled. */
export class CompiledTemplate {
  readonly source: Template;
  readonly parts: readonly TemplatePart[];
  readonly placeholders: readonly string[];
  /** The literal text before the first placeholder: what a match starts with. */
  readonly head: string;
  private readonly steps: readonly MatchStep[];
  /** The literals after the head, in order, with where each occurs next: a match needs them all, within its span. */
  private readonly literals: readonly { length: number; index: Occurrences }[];
  /** The longest text a match spans with the ordinary bounds: its literals, and `TEMPLATE_WINDOW` for each value. */
  private readonly span: number;
  /** The longest text a match may span: its literals and the bounds of its values (a URL's is wider). */
  private readonly wideSpan: number;
  private readonly full: ReadonlyMap<string, RegExp>;
  private readonly escapes: Escapes;
  /** The literal following each lazy placeholder, which its written value must not contain. */
  private readonly followers: ReadonlyMap<string, string>;
  /** The longest value of each placeholder, written (escaped). */
  private readonly bounds: ReadonlyMap<string, number>;
  private readonly urls: ReadonlySet<string>;
  private readonly percent: ReadonlySet<string>;

  constructor(template: Template, options: TemplateOptions) {
    const { patterns = {}, escapes, reserved = {}, urls = new Set<string>(), percent = new Set<string>(), fail } = options;
    this.source = template;
    this.percent = percent;
    this.parts = templateParts(template);
    this.placeholders = this.parts.flatMap(part => ('placeholder' in part ? [part.placeholder] : []));
    this.escapes = escapes;
    this.urls = urls;
    this.head = this.parts.length && 'literal' in this.parts[0] ? this.parts[0].literal : '';
    const full = new Map<string, RegExp>();
    const followers = new Map<string, string>();
    const bounds = new Map<string, number>();
    const steps: MatchStep[] = [];
    const literals: { length: number; index: Occurrences }[] = [];
    let span = 0;
    let wideSpan = 0;
    this.parts.forEach((part, index) => {
      if ('literal' in part) {
        steps.push({ kind: 'literal', text: part.literal });
        span += part.literal.length;
        wideSpan += part.literal.length;
        if (index > 0) literals.push({ length: part.literal.length, index: new Occurrences(positionsOf(part.literal)) });
        return;
      }
      const name = part.placeholder;
      const next = this.parts[index + 1];
      if (next && 'placeholder' in next) fail(`the placeholders {${name}} and {${next.placeholder}} of "${template}" must be separated by literal text`);
      const url = urls.has(name);
      const bound = url ? Math.max(TEMPLATE_WINDOW, MAX_URL_LENGTH * escapes.expansion) : TEMPLATE_WINDOW;
      bounds.set(name, bound);
      span += TEMPLATE_WINDOW;
      wideSpan += bound;
      const value = { name, bound, url, later: steps.some(step => step.kind !== 'literal') };
      const pattern = reserved[name] ?? patterns[name];
      if (pattern !== undefined) {
        let regex: RegExp | undefined;
        try {
          full.set(name, new RegExp(`^(?:${pattern})$`, 'u'));
          regex = new RegExp(`(?:${pattern})`, 'uy');
        } catch (error) {
          fail(`the pattern of {${name}} is not a valid regular expression (${(error as Error).message})`);
        }
        steps.push({
          ...value,
          kind: 'pattern',
          regex: regex as RegExp,
          key: `${url ? 'url' : ''}${bound}:${pattern}`,
          next: next && 'literal' in next ? next.literal : undefined,
        });
      } else if (next && 'literal' in next) {
        const follower = next.literal;
        followers.set(name, follower);
        // An escaped occurrence of the literal is part of the value.
        steps.push({ ...value, kind: 'lazy', follower: new Occurrences(positionsOf(follower, (source, at) => !escapes.isEscaped(source, at))) });
      } else {
        steps.push({ ...value, kind: 'rest' });
      }
    });
    this.steps = steps;
    this.literals = literals;
    this.span = span;
    this.wideSpan = wideSpan;
    this.full = full;
    this.followers = followers;
    this.bounds = bounds;
  }

  /**
   * Matches the template at a position: where the match ends and the placeholder values, unescaped. A value must match its
   * pattern (its first match, which is not tried shorter); a placeholder without one takes the text up to the first
   * occurrence of the literal that follows it that is not escaped, on one line. A value spans at most `TEMPLATE_WINDOW`
   * characters of the source, a URL at most `MAX_URL_LENGTH` once read, and as many times as writing a character can take
   * in the source; a longer value is no match, never a shorter one. A pattern runs from where its value starts, within
   * `TEMPLATE_WINDOW` characters and one, and sees nothing else of the source; a URL's runs again within its bound when that
   * match does not end before the literal that follows the value.
   *
   * Reading a source is linear in its length, but for the patterns, which run in the ordinary bounds. The literals and line
   * ends are found once per source, and the values after another value once per place; values are read once the whole
   * template matches. What goes past the ordinary bounds (a URL of more than `TEMPLATE_WINDOW` characters, an opening whose
   * literals lie farther) is charged to a budget of `WIDE_BUDGET` characters per character of the source: once it is spent,
   * the rest of the source is read with the ordinary bounds.
   */
  match(source: string, position: number): { end: number; values: Record<string, string> } | null {
    if (this.head && !source.startsWith(this.head, position)) return null;
    // Literal text only (`[/url]`): nothing else to look for.
    if (this.steps.length === 1) return { end: position + this.head.length, values: {} };
    const limit = position + this.span;
    const wideLimit = position + this.wideSpan;
    let wide = false;
    // The literals must all be there, in order: most positions that cannot match end here.
    let cursor = position + this.head.length;
    for (const literal of this.literals) {
      const at = literal.index.next(source, cursor);
      if (at === -1) return null;
      cursor = at + literal.length;
      if (cursor > limit) {
        if (cursor > wideLimit) return null;
        wide = true;
      }
    }
    const state = (scope ?? new BySource(sourceState)).get(source);
    if (wide && state.budget <= 0) return null;
    // Where each value starts and ends, in turn.
    const found: number[] = [];
    let at = position;
    for (const step of this.steps) {
      if (step.kind === 'literal') {
        if (!source.startsWith(step.text, at)) return null;
        at += step.text.length;
        continue;
      }
      const end = this.find(step, source, at, state, wide);
      if (end === -1) return null;
      found.push(at, end);
      at = end;
    }
    // The values are read once the whole template matches: an opening that does not match reads nothing.
    const values: Record<string, string> = {};
    let index = 0;
    for (const step of this.steps) {
      if (step.kind === 'literal') continue;
      const start = found[index++];
      const end = found[index++];
      const read = step.url ? this.readUrl(source, start, end, state, wide) : this.readValue(source, start, end, state, wide);
      // A percent-encoded value, decoded: a malformed escape is no value.
      const text = read !== null && this.percent.has(step.name) ? decodeEntityId(read) : read;
      if (text === null) return null;
      values[step.name] = text;
    }
    return { end: at, values };
  }

  /** Where the value of a placeholder that starts at a position ends; -1 when there is none. */
  private find(step: Exclude<MatchStep, { kind: 'literal' }>, source: string, at: number, state: SourceState, wide: boolean): number {
    switch (step.kind) {
      case 'pattern': {
        let known = step.later || (step.url && state.ends.size) ? state.ends.get(step.key) : undefined;
        const end = known?.get(at);
        if (end !== undefined) return end;
        const ordinary = TEMPLATE_WINDOW + 1;
        let length = this.run(step.regex, source, at, ordinary, wide ? state : undefined);
        let wider = false;
        // A URL may go on past the ordinary window, unless the match there is final: there is none, it covers the rest of the
        // source, or it ends in the window before the literal that follows the value. Else the pattern runs again within the
        // bound of the URL, charged; with no budget left, the ordinary window is its bound.
        const final = length === -1 || at + ordinary >= source.length || (length < ordinary && step.next !== undefined && source.startsWith(step.next, at + length));
        if (step.url && !final && state.budget > 0) {
          wider = true;
          length = this.run(step.regex, source, at, step.bound + 1, state);
        }
        // A value longer than its bound is no value, not a shorter one.
        const result = length === -1 || length > (step.url && (wider || final) ? step.bound : TEMPLATE_WINDOW) ? -1 : at + length;
        if (step.later || wider) {
          if (!known) state.ends.set(step.key, (known = new Map()));
          known.set(at, result);
        }
        return result;
      }
      case 'lazy': {
        const end = step.follower.next(source, at);
        if (end === -1 || end - at > step.bound) return -1;
        const newline = newlines.next(source, at);
        return newline !== -1 && newline < end ? -1 : end;
      }
      case 'rest': {
        const space = spaces.next(source, at);
        const end = space === -1 ? source.length : space;
        return end === at || end - at > step.bound ? -1 : end;
      }
    }
  }

  /**
   * The length of the match of a pattern at a position, within a number of characters; -1 when there is none. What it scans
   * is charged to the budget of a source, if one is given.
   */
  private run(regex: RegExp, source: string, at: number, length: number, charged?: SourceState): number {
    const stop = Math.min(source.length, at + length);
    const window = at || stop < source.length ? source.slice(at, stop) : source;
    regex.lastIndex = 0;
    const match = regex.exec(window);
    if (charged) charged.budget -= match ? Math.min(window.length, match[0].length + 1) : window.length;
    return match ? match[0].length : -1;
  }

  /** A value that is not a URL, read. */
  private readValue(source: string, start: number, end: number, state: SourceState, wide: boolean): string {
    if (wide) state.budget -= end - start;
    return this.escapes.read(source.slice(start, end));
  }

  /**
   * A URL, read: `null` when it is longer than `MAX_URL_LENGTH`, or longer than `TEMPLATE_WINDOW` in the source once the
   * budget is spent. The last one read is kept: openings that share it read it once.
   */
  private readUrl(source: string, start: number, end: number, state: SourceState, wide: boolean): string | null {
    if (state.lastStart === start && state.lastEnd === end) return state.lastText;
    if (end - start > TEMPLATE_WINDOW || wide) {
      if (state.budget <= 0) return null;
      state.budget -= end - start;
    }
    const text = this.escapes.read(source.slice(start, end));
    state.lastStart = start;
    state.lastEnd = end;
    state.lastText = text.length > MAX_URL_LENGTH ? null : text;
    return state.lastText;
  }

  /**
   * The template filled with values (`null` and `undefined` written empty), escaped; `null` when a value could not be read
   * back (it does not match its pattern, it holds what ends it, or it is longer than its bound: a URL of more than
   * `MAX_URL_LENGTH` characters, another value of more than `TEMPLATE_WINDOW` once escaped).
   */
  fill(values: Readonly<Record<string, unknown>>): string | null {
    let out = '';
    for (const part of this.parts) {
      if ('literal' in part) {
        out += part.literal;
        continue;
      }
      const value = values[part.placeholder];
      const plain = value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      const text = this.percent.has(part.placeholder) ? encodeEntityId(plain) : plain;
      if (text === null) return null;
      if (this.urls.has(part.placeholder) && text.length > MAX_URL_LENGTH) return null;
      const escaped = this.escapes.write(text);
      if (escaped.length > (this.bounds.get(part.placeholder) as number)) return null;
      const pattern = this.full.get(part.placeholder);
      if (pattern && !pattern.test(escaped)) return null;
      if (!pattern) {
        const follower = this.followers.get(part.placeholder);
        if (text.includes('\n')) return null;
        if (follower !== undefined) {
          for (let at = escaped.indexOf(follower); at !== -1; at = escaped.indexOf(follower, at + 1)) if (!this.escapes.isEscaped(escaped, at)) return null;
        } else if (!/^\S+$/u.test(escaped)) return null;
      }
      out += escaped;
    }
    return out;
  }
}

/** Fails with a `SyntaxDefinitionError` of a type and a rule. */
export const failer =
  (textType: string, rule: string) =>
  (reason: string): never => {
    throw new SyntaxDefinitionError(textType, rule, reason);
  };

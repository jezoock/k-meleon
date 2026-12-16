// Templates (`[url={href}]`, `{n}. `, `\u{code}?`) and escapes, compiled once per syntax: how a template is matched in a
// source and filled when written, and how text is escaped and unescaped in each context (text, attribute, raw).

import type { EscapeRules, Template } from '../syntax';
import { SyntaxDefinitionError } from './errors';

/** The longest text a template match may span: a placeholder value longer than this is not read (it stays text). */
export const TEMPLATE_WINDOW = 4096;

const PLACEHOLDER = /\{([A-Za-z][\w-]*)\}/g;

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A character in a character class of a regular expression (`u` flag). */
const classEscape = (char: string) => (/[\]\\^\-[]/.test(char) ? `\\${char}` : char);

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
  /** Escapes every escapable character (`when: 'always'`), not only where it would read as syntax. */
  readonly always: boolean;
  private readonly replace: ReadonlyMap<string, string>;
  /** The sequences that read as a character, longest first. */
  private readonly reverse: readonly (readonly [string, string])[];
  private readonly unicode: { above: number; template: Template; units: 'codepoint' | 'utf16'; signed: boolean; regex: RegExp; head: string } | undefined;
  /** The characters an escape starts with: where reading looks for one. */
  readonly starts: ReadonlySet<string>;

  constructor(rules: EscapeRules | undefined, fail: (reason: string) => never) {
    const prefix = rules?.prefix;
    if (prefix && [...prefix.char].length !== 1) fail('the escape character must be one character');
    this.prefix = prefix?.char;
    this.chars = new Set(prefix ? [...prefix.chars] : []);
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
    this.starts = new Set([...(this.prefix ? [this.prefix] : []), ...this.reverse.map(([sequence]) => sequence[0]), ...(this.unicode ? [this.unicode.head[0]] : [])]);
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
      else out += char;
      index += char.length;
    }
    return out;
  }

  /** Whether `write()` changes a text at all (to skip work for most text). */
  touches(text: string): boolean {
    for (const char of text) if (this.replace.has(char) || this.chars.has(char) || (this.unicode && (char.codePointAt(0) as number) > this.unicode.above)) return true;
    return false;
  }

  /** The escape at a position of a source: the text it stands for and where it ends; `null` when there is none. */
  readAt(source: string, position: number): { text: string; end: number } | null {
    const char = source[position];
    if (char === this.prefix && position + 1 < source.length) {
      const next = String.fromCodePoint(source.codePointAt(position + 1) as number);
      if (this.chars.has(next)) return { text: next, end: position + 1 + next.length };
    }
    for (const [sequence, replaced] of this.reverse) if (source.startsWith(sequence, position)) return { text: replaced, end: position + sequence.length };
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
    if (!this.prefix || !this.chars.has(source[position])) return false;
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
  /** Called with a reason when the template cannot be honoured. */
  fail: (reason: string) => never;
}

/** A template compiled to match a source and to be filled. */
export class CompiledTemplate {
  readonly source: Template;
  readonly parts: readonly TemplatePart[];
  readonly placeholders: readonly string[];
  /** The literal text before the first placeholder: what a match starts with. */
  readonly head: string;
  /** The literal after the first placeholder that has no pattern: found first, to skip a match that cannot succeed. */
  private anchor: string | undefined;
  private readonly regex: RegExp;
  private readonly full: ReadonlyMap<string, RegExp>;
  private readonly escapes: Escapes;
  /** The literal following each lazy placeholder, which its written value must not contain. */
  private readonly followers: ReadonlyMap<string, string>;
  /** The last occurrence found of the anchor, by source, to keep the search linear. */
  private anchorCache: { source: string; from: number; at: number } | undefined;

  constructor(template: Template, options: TemplateOptions) {
    const { patterns = {}, escapes, reserved = {}, fail } = options;
    this.source = template;
    this.parts = templateParts(template);
    this.placeholders = this.parts.flatMap(part => ('placeholder' in part ? [part.placeholder] : []));
    this.escapes = escapes;
    this.head = this.parts.length && 'literal' in this.parts[0] ? this.parts[0].literal : '';
    const full = new Map<string, RegExp>();
    const followers = new Map<string, string>();
    let source = '^';
    let group = 0;
    this.parts.forEach((part, index) => {
      if ('literal' in part) {
        source += escapeRegExp(part.literal);
        return;
      }
      const name = part.placeholder;
      const next = this.parts[index + 1];
      if (next && 'placeholder' in next) fail(`the placeholders {${name}} and {${next.placeholder}} of "${template}" must be separated by literal text`);
      const pattern = reserved[name] ?? patterns[name];
      const id = `p${group++}`;
      if (pattern !== undefined) {
        try {
          full.set(name, new RegExp(`^(?:${pattern})$`, 'u'));
          new RegExp(pattern, 'u');
        } catch (error) {
          fail(`the pattern of {${name}} is not a valid regular expression (${(error as Error).message})`);
        }
        // Atomic: the pattern matches once, without backtracking into it.
        source += `(?=(?<${id}>${pattern}))\\k<${id}>`;
      } else if (next && 'literal' in next) {
        followers.set(name, next.literal);
        this.anchor ??= next.literal;
        // Escape-aware: an escaped character never ends the value.
        const unit = escapes.prefix && escapes.chars.size ? `(?:${escapeRegExp(escapes.prefix)}[${[...escapes.chars].map(classEscape).join('')}]|[^\\n])` : '[^\\n]';
        source += `(?<${id}>${unit}*?)`;
      } else {
        source += `(?<${id}>\\S+)`;
      }
    });
    try {
      this.regex = new RegExp(source, 'u');
    } catch (error) {
      fail(`the template "${template}" cannot be compiled (${(error as Error).message})`);
    }
    this.full = full;
    this.followers = followers;
  }

  /** The next occurrence of the anchor at or after a position, not escaped; -1 when there is none. */
  private nextAnchor(source: string, from: number): number {
    const anchor = this.anchor as string;
    const cache = this.anchorCache;
    if (cache && cache.source === source && cache.from <= from && (cache.at === -1 || cache.at >= from)) return cache.at;
    let at = source.indexOf(anchor, from);
    while (at !== -1 && this.escapes.isEscaped(source, at)) at = source.indexOf(anchor, at + 1);
    this.anchorCache = { source, from, at };
    return at;
  }

  /**
   * Matches the template at a position: where the match ends and the placeholder values, unescaped. A value must match its
   * pattern; a placeholder without one takes the shortest text up to the literal that follows it, on one line.
   */
  match(source: string, position: number): { end: number; values: Record<string, string> } | null {
    if (this.head && !source.startsWith(this.head, position)) return null;
    if (this.anchor !== undefined) {
      const at = this.nextAnchor(source, position + this.head.length);
      if (at === -1 || at - position > TEMPLATE_WINDOW) return null;
    }
    const window = source.length - position > TEMPLATE_WINDOW ? source.slice(position, position + TEMPLATE_WINDOW) : position ? source.slice(position) : source;
    const match = this.regex.exec(window);
    if (!match) return null;
    const values: Record<string, string> = {};
    let group = 0;
    for (const part of this.parts) {
      if (!('placeholder' in part)) continue;
      const raw = match.groups?.[`p${group++}`] ?? '';
      values[part.placeholder] = this.escapes.read(raw);
    }
    return { end: position + match[0].length, values };
  }

  /**
   * The template filled with values (`null` and `undefined` written empty), escaped; `null` when a value could not be read
   * back (it does not match its pattern, or it holds what ends it).
   */
  fill(values: Readonly<Record<string, unknown>>): string | null {
    let out = '';
    for (const part of this.parts) {
      if ('literal' in part) {
        out += part.literal;
        continue;
      }
      const value = values[part.placeholder];
      const text = value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      const escaped = this.escapes.write(text);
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

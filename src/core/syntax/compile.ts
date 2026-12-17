// Compiles a syntax definition for a text type, once: checks what the engine needs (every node in the schema, templates it
// can read back, valid regular expressions, rules it can combine) and builds what the readers and writers use. A definition
// it cannot honour throws a `SyntaxDefinitionError` that names the type, the rule and the reason.

import type { Attrs, TextType } from '../index';
import type {
  AttrMapping,
  BlockRule,
  CommentBlockRule,
  DelimiterMarkRule,
  FenceBlockRule,
  MarkRule,
  PrefixBlockRule,
  Separator,
  SyntaxDefinition,
  TagAtomRule,
  TagBlockRule,
  TagMarkRule,
  TemplateAtomRule,
  TemplateBlockRule,
  TemplateMarkRule,
} from '../syntax';
import { SchemaModel } from './model';
import type { BlockInfo } from './model';
import { CompiledTemplate, Escapes, escapeRegExp, failer, placeholderNames } from './templates';

/** A separator, compiled: the form written, and how it is read. */
export interface CompiledSeparator {
  write: string;
  /** Finds the next separator (global). */
  find: RegExp;
  /** Matches a separator at a position (sticky). */
  at: RegExp;
  /** The separator also follows the last item (RTF's `\par`). */
  terminates: boolean;
  /** Two separators in a row read as one (a blank line of Markdown): an empty item cannot be written between two others. */
  absorbs: boolean;
}

/** A tag attribute mapping, compiled. */
export interface CompiledAttrMapping {
  attr: string;
  name: string;
  prefix: string;
}

interface CompiledRuleBase {
  /** Where the rule is in the definition (`blocks[2]`), for messages. */
  where: string;
  priority: number;
  index: number;
  /** Its fixed attributes. */
  attrs: Attrs;
}

export interface CompiledPrefixRule extends CompiledRuleBase {
  kind: 'prefix';
  rule: PrefixBlockRule;
  block: string;
  /** The forms read, the written one first: a sticky regular expression at a line start (its groups: `repeat`, `n`, then `v0`, `v1`… for `placeholders`), and the template. */
  forms: { regex: RegExp; template: CompiledTemplate; placeholders: string[] }[];
  repeat?: { attr: string; char: string; min: number; max: number };
  content: 'inline' | 'blocks';
  continuation?: string;
  /** The children of a block with block content: their separator. */
  separator: CompiledSeparator;
  container?: { block: string; attrs: Attrs; separator: CompiledSeparator; numbering?: string };
}

export interface CompiledFenceRule extends CompiledRuleBase {
  kind: 'fence';
  rule: FenceBlockRule;
  block: string;
  /** The fences read, the written one first. */
  fences: string[];
  info?: string;
}

export interface CompiledTemplateBlockRule extends CompiledRuleBase {
  kind: 'template';
  rule: TemplateBlockRule;
  block: string;
  forms: { open: CompiledTemplate; close: CompiledTemplate }[];
  content: 'inline' | 'blocks' | 'raw';
  separator: CompiledSeparator;
}

export interface CompiledCommentRule extends CompiledRuleBase {
  kind: 'comment';
  rule: CommentBlockRule;
  /** A block name, or `'*'`. */
  block: string;
  namespace: string;
  embed?: { typeAttr: string; documentAttr: string };
}

export interface CompiledTagBlockRule extends CompiledRuleBase {
  kind: 'tag';
  rule: TagBlockRule;
  block: string;
  /** The tag name written, filled with the node's attributes (`h{level}`). */
  tag: CompiledTemplate;
  /** Matches a tag name read (lowercase for HTML), with the placeholder values. */
  names: { regex: RegExp; placeholders: string[] }[];
  attrMap: CompiledAttrMapping[];
  inner?: { tag: string; attrMap: CompiledAttrMapping[] };
  content: 'inline' | 'blocks' | 'raw';
}

export type CompiledBlockRule = CompiledPrefixRule | CompiledFenceRule | CompiledTemplateBlockRule | CompiledCommentRule | CompiledTagBlockRule;

export interface CompiledDelimiterRule extends CompiledRuleBase {
  kind: 'delimiter';
  rule: DelimiterMarkRule;
  mark: string;
  /** The delimiters, the written one first: each a run of one character. */
  forms: { char: string; length: number }[];
  flanking: 'markdown' | 'none';
  raw: boolean;
}

export interface CompiledTemplateMarkRule extends CompiledRuleBase {
  kind: 'template';
  rule: TemplateMarkRule;
  mark: string;
  forms: { open: CompiledTemplate; close: CompiledTemplate }[];
  raw: boolean;
}

export interface CompiledTagMarkRule extends CompiledRuleBase {
  kind: 'tag';
  rule: TagMarkRule;
  mark: string;
  tag: string;
  names: string[];
  attrMap: CompiledAttrMapping[];
}

export type CompiledMarkRule = CompiledDelimiterRule | CompiledTemplateMarkRule | CompiledTagMarkRule;

export interface CompiledTemplateAtomRule extends CompiledRuleBase {
  kind: 'template';
  rule: TemplateAtomRule;
  atom: string;
  forms: CompiledTemplate[];
}

export interface CompiledTagAtomRule extends CompiledRuleBase {
  kind: 'tag';
  rule: TagAtomRule;
  atom: string;
  tag: string;
  attrMap: CompiledAttrMapping[];
  text?: string;
  void: boolean;
}

export type CompiledAtomRule = CompiledTemplateAtomRule | CompiledTagAtomRule;

/** The emphasis delimiters of one character: the mark of each run length, and the flanking rules. */
export interface EmphasisChar {
  char: string;
  lengths: ReadonlyMap<number, CompiledDelimiterRule>;
  /** The lengths, longest first. */
  sorted: readonly number[];
  flanking: 'markdown' | 'none';
}

/** A syntax definition compiled for a text type. */
export interface CompiledSyntax {
  type: TextType;
  syntax: SyntaxDefinition;
  model: SchemaModel;
  /** `markup`: tag rules, read as HTML or XML; `text`: every other kind of rule. */
  mode: 'text' | 'markup';
  markup: 'html' | 'xml';
  defaultBlock: string;
  separator: CompiledSeparator;
  wrapper?: { open: CompiledTemplate; close: CompiledTemplate };
  escapes: { text: Escapes; attribute: Escapes; raw: Escapes };
  whitespace: { collapse: boolean; ignoreNewlines: boolean; softBreak: 'space' | 'newline'; newline: '\n' | '\r\n' };
  /** By priority, then by order. */
  blocks: CompiledBlockRule[];
  marks: CompiledMarkRule[];
  atoms: CompiledAtomRule[];
  /** The marks and atoms of text mode, by priority (marks first among equals). */
  inline: (CompiledDelimiterRule | CompiledTemplateMarkRule | CompiledTemplateAtomRule)[];
  /** The emphasis delimiters, by character. */
  emphasis: ReadonlyMap<string, EmphasisChar>;
  /** The raw delimiters (inline code), by character. */
  rawDelimiters: ReadonlyMap<string, CompiledDelimiterRule>;
  /** The deepest nesting of blocks read; deeper syntax is read as text. */
  maxDepth: number;
}

/** The deepest nesting of blocks the readers build: deeper markers stay text, so input cannot exhaust the stack. */
export const MAX_DEPTH = 48;

const bySpec = <T extends { priority: number; index: number }>(rules: T[]): T[] => rules.sort((a, b) => b.priority - a.priority || a.index - b.index);

const compileSeparator = (separator: Separator | undefined, fallback: Separator, fail: (reason: string) => never, ignoreNewlines = false): CompiledSeparator => {
  const value = separator ?? fallback;
  const write = typeof value === 'string' ? value : value.write;
  // With `ignoreNewlines`, the line ends of the source are gone before it is read.
  const read = (text: string) => (ignoreNewlines ? text.replace(/\n/g, '') : text);
  const source = typeof value === 'string' || value.read === undefined ? escapeRegExp(write) : value.read;
  if (!write) fail('a separator must not be empty');
  let find: RegExp;
  let at: RegExp;
  try {
    find = new RegExp(source, 'gu');
    at = new RegExp(source, 'yu');
  } catch (error) {
    return fail(`its read form is not a valid regular expression (${(error as Error).message})`);
  }
  const reads = (text: string) => {
    at.lastIndex = 0;
    const match = at.exec(text);
    return match?.[0].length === text.length;
  };
  if (!reads(read(write))) fail(`its read form does not read its written form ${JSON.stringify(write)}`);
  if (reads('')) fail('its read form matches the empty string');
  return { write, find, at, terminates: typeof value === 'object' && !!value.terminates, absorbs: reads(read(write + write)) };
};

/** Whether a string is one character repeated (`**`, `~~`, `` ` ``). */
const runOf = (delimiter: string): { char: string; length: number } | null => {
  const chars = [...delimiter];
  return chars.length && chars.every(char => char === chars[0]) ? { char: chars[0], length: chars.length } : null;
};

const compileAttrMap = (map: Readonly<Record<string, AttrMapping>> | undefined): CompiledAttrMapping[] =>
  Object.entries(map ?? {}).map(([attr, mapping]) =>
    typeof mapping === 'string' ? { attr, name: mapping, prefix: '' } : { attr, name: mapping.name, prefix: mapping.prefix ?? '' },
  );

const compiledCache = new WeakMap<TextType, WeakMap<SyntaxDefinition, CompiledSyntax>>();

/** The compiled syntax of a type (cached): `syntax` is the type's, or the one its codec reads with. */
export const compileSyntax = (type: TextType, syntax: SyntaxDefinition): CompiledSyntax => {
  let byType = compiledCache.get(type);
  if (!byType) compiledCache.set(type, (byType = new WeakMap()));
  let compiled = byType.get(syntax);
  if (!compiled) byType.set(syntax, (compiled = compile(type, syntax)));
  return compiled;
};

const compile = (type: TextType, syntax: SyntaxDefinition): CompiledSyntax => {
  const name = type.name;
  const defaultBlock = syntax.defaultBlock ?? 'paragraph';
  if (!(defaultBlock in type.schema.blocks)) failer(name, 'defaultBlock')(`the schema has no block "${defaultBlock}"`);
  const model = new SchemaModel(type, defaultBlock);
  const defaultInfo = model.blocks.get(defaultBlock) as BlockInfo;
  if (!defaultInfo.textblock) failer(name, 'defaultBlock')(`"${defaultBlock}" is not a textblock (it must hold inline content)`);

  const escapes = {
    text: new Escapes(syntax.escapes?.text, failer(name, 'escapes.text')),
    attribute: new Escapes(syntax.escapes?.attribute, failer(name, 'escapes.attribute')),
    raw: new Escapes(syntax.escapes?.raw, failer(name, 'escapes.raw')),
  };
  const ws = syntax.whitespace ?? {};
  const whitespace = { collapse: !!ws.collapse, ignoreNewlines: !!ws.ignoreNewlines, softBreak: ws.softBreak ?? 'newline', newline: ws.newline ?? '\n' } as const;
  const separator = compileSeparator(syntax.blockSeparator, '\n', failer(name, 'blockSeparator'), whitespace.ignoreNewlines);

  const hasTag = [...(syntax.blocks ?? []), ...(syntax.marks ?? []), ...(syntax.atoms ?? [])].some(rule => rule.kind === 'tag');
  const mode = hasTag ? 'markup' : 'text';
  const markup = syntax.markup ?? 'html';

  const template = (
    value: string,
    where: string,
    attrNames: readonly string[],
    options: { patterns?: Readonly<Record<string, string>>; reserved?: Record<string, string> } = {},
  ) => {
    const fail = failer(name, where);
    for (const [placeholder, pattern] of Object.entries(options.patterns ?? {})) {
      try {
        new RegExp(pattern, 'u');
      } catch (error) {
        fail(`the pattern of {${placeholder}} is not a valid regular expression (${(error as Error).message})`);
      }
    }
    for (const placeholder of placeholderNames(value)) {
      if (!(placeholder in (options.reserved ?? {})) && !attrNames.includes(placeholder))
        fail(`the template "${value}" has the placeholder {${placeholder}}, which is no attribute`);
    }
    return new CompiledTemplate(value, { patterns: options.patterns, escapes: escapes.attribute, reserved: options.reserved, fail });
  };

  const wrapper = syntax.document && {
    open: template(syntax.document.open, 'document.open', []),
    close: template(syntax.document.close, 'document.close', []),
  };

  const blockAttrs = (block: string, where: string): string[] => {
    const info = model.blocks.get(block);
    if (!info) failer(name, where)(`the schema has no block "${block}"`);
    return Object.keys((info as BlockInfo).attrs);
  };
  const checkFixed = (attrs: Attrs | undefined, known: string[], where: string) => {
    for (const attr of Object.keys(attrs ?? {})) if (!known.includes(attr)) failer(name, where)(`the fixed attribute "${attr}" is not an attribute of the node`);
  };
  const checkMapped = (map: CompiledAttrMapping[], known: string[], where: string) => {
    for (const { attr } of map) if (!known.includes(attr)) failer(name, where)(`the attribute "${attr}" of its attrMap is not an attribute of the node`);
  };
  const textOnly = (where: string, kind: string) => {
    if (mode === 'markup') failer(name, where)(`a ${kind} rule cannot be read in a syntax that has tag rules (markup): use tag rules, or no tag rule`);
  };

  const blocks: CompiledBlockRule[] = (syntax.blocks ?? []).map((rule: BlockRule, index) => {
    const where = `blocks[${index}] (${rule.kind} rule of "${rule.block}")`;
    const fail = failer(name, where);
    const base = { where, priority: rule.priority ?? 0, index, attrs: rule.attrs ?? {} };
    if (rule.kind === 'comment') {
      if (!rule.namespace || !/^[A-Za-z][\w-]*$/.test(rule.namespace)) fail('its namespace must be a word');
      const known = rule.block === '*' ? [] : blockAttrs(rule.block, where);
      let embed: CompiledCommentRule['embed'];
      if (typeof rule.inner === 'object') {
        if (rule.block === '*') fail('an embedded document needs a block, not "*"');
        const { typeAttr, documentAttr } = rule.inner.embed;
        if (!known.includes(typeAttr) || !known.includes(documentAttr))
          fail(`the attributes of its embedded document ("${typeAttr}", "${documentAttr}") must be attributes of the block`);
        embed = { typeAttr, documentAttr };
      }
      return { ...base, kind: 'comment', rule, block: rule.block, namespace: rule.namespace, embed };
    }
    const known = blockAttrs(rule.block, where);
    const info = model.blocks.get(rule.block) as BlockInfo;
    checkFixed(rule.attrs, known, where);
    switch (rule.kind) {
      case 'prefix': {
        textOnly(where, 'prefix');
        const content = rule.content ?? 'inline';
        if (content === 'inline' && !info.textblock) fail(`"${rule.block}" is not a textblock: its content must be 'blocks'`);
        if (content === 'blocks' && (info.textblock || !info.content)) fail(`"${rule.block}" does not hold blocks: its content must be 'inline'`);
        const reserved = { n: '\\d{1,9}' };
        let repeat: CompiledPrefixRule['repeat'];
        if (rule.repeat) {
          if (!known.includes(rule.repeat.attr)) fail(`the attribute "${rule.repeat.attr}" of repeat is not an attribute of the block`);
          const char = [...rule.prefix][0];
          if (!char || char === '{') fail('a repeated prefix must start with a literal character');
          const min = rule.repeat.min ?? 1;
          const max = rule.repeat.max ?? 9;
          if (!(min >= 1 && max >= min)) fail('repeat needs 1 <= min <= max');
          repeat = { attr: rule.repeat.attr, char, min, max };
        }
        const forms = [rule.prefix, ...(rule.alternatives ?? [])].map(prefix => {
          if (!prefix.trim()) fail('a prefix must hold more than whitespace');
          const compiled = template(prefix, where, known, { reserved });
          // At a line start: the prefix (its first character repeated, for `repeat`), then its trailing whitespace or the end of the line.
          const trimmed = prefix.replace(/[ \t]+$/, '');
          const trailing = prefix.slice(trimmed.length);
          const { source, placeholders } = prefixSource(trimmed, repeat && trimmed.startsWith(repeat.char) ? repeat : undefined);
          return { regex: new RegExp(source + (trailing ? `(?:${escapeRegExp(trailing)}|(?=\\n|$))` : ''), 'yu'), template: compiled, placeholders };
        });
        let container: CompiledPrefixRule['container'];
        if (rule.container) {
          const containerKnown = blockAttrs(rule.container.block, where);
          const containerInfo = model.blocks.get(rule.container.block) as BlockInfo;
          if (!containerInfo.content?.start.step(rule.block)) fail(`its container "${rule.container.block}" cannot hold a "${rule.block}"`);
          checkFixed(rule.container.attrs, containerKnown, where);
          if (rule.container.numbering && !containerKnown.includes(rule.container.numbering))
            fail(`the numbering attribute "${rule.container.numbering}" is not an attribute of "${rule.container.block}"`);
          container = {
            block: rule.container.block,
            attrs: rule.container.attrs ?? {},
            separator: compileSeparator(rule.container.separator, syntax.blockSeparator ?? '\n', fail, whitespace.ignoreNewlines),
            numbering: rule.container.numbering,
          };
        }
        return {
          ...base,
          kind: 'prefix',
          rule,
          block: rule.block,
          forms,
          repeat,
          content,
          continuation: rule.continuation,
          separator: compileSeparator(rule.separator, syntax.blockSeparator ?? '\n', fail, whitespace.ignoreNewlines),
          container,
        };
      }
      case 'fence': {
        textOnly(where, 'fence');
        if (!info.textblock) fail(`"${rule.block}" is not a textblock`);
        const fences = [rule.fence, ...(rule.alternatives ?? [])];
        if (fences.some(fence => !fence.trim() || /\s/.test(fence))) fail('a fence must be non-empty, without whitespace');
        if (rule.info && !known.includes(rule.info)) fail(`the info attribute "${rule.info}" is not an attribute of the block`);
        return { ...base, kind: 'fence', rule, block: rule.block, fences, info: rule.info };
      }
      case 'template': {
        textOnly(where, 'template');
        const content = rule.content ?? 'inline';
        if (content === 'blocks' ? info.textblock || !info.content : !info.textblock) fail(`its content '${content}' does not fit the block "${rule.block}"`);
        const forms = [{ open: rule.open, close: rule.close }, ...(rule.alternatives ?? [])].map(form => {
          if (!form.open || !form.close) fail('a block template needs an opening and a closing text');
          const open = template(form.open, where, known, { patterns: rule.patterns });
          const close = template(form.close, where, known, { patterns: rule.patterns });
          if (!open.head || !close.head) fail('a block template must start with literal text, opening and closing');
          return { open, close };
        });
        return {
          ...base,
          kind: 'template',
          rule,
          block: rule.block,
          forms,
          content,
          separator: compileSeparator(rule.separator, syntax.blockSeparator ?? '\n', fail, whitespace.ignoreNewlines),
        };
      }
      case 'tag': {
        const content = rule.content ?? 'inline';
        if (content === 'blocks' ? info.textblock || !info.content : info.content && !info.textblock) fail(`its content '${content}' does not fit the block "${rule.block}"`);
        const attrMap = compileAttrMap(rule.attrMap);
        checkMapped(attrMap, known, where);
        const innerMap = compileAttrMap(rule.inner?.attrMap);
        checkMapped(innerMap, known, where);
        const names = [rule.tag, ...(rule.alternatives ?? [])].map(tag => tagName(tag, known, markup, fail));
        return {
          ...base,
          kind: 'tag',
          rule,
          block: rule.block,
          tag: template(rule.tag, where, known, {}),
          names,
          attrMap,
          inner: rule.inner && { tag: rule.inner.tag, attrMap: innerMap },
          content,
        };
      }
    }
  });

  const markAttrs = (mark: string, where: string): string[] => {
    const info = model.marks.get(mark);
    if (!info) failer(name, where)(`the schema has no mark "${mark}"`);
    return Object.keys((info as { attrs: object }).attrs);
  };

  const marks: CompiledMarkRule[] = (syntax.marks ?? []).map((rule: MarkRule, index) => {
    const where = `marks[${index}] (${rule.kind} rule of "${rule.mark}")`;
    const fail = failer(name, where);
    const known = markAttrs(rule.mark, where);
    checkFixed(rule.attrs, known, where);
    const base = { where, priority: rule.priority ?? 0, index, attrs: rule.attrs ?? {} };
    switch (rule.kind) {
      case 'delimiter': {
        textOnly(where, 'delimiter');
        const forms = [rule.delimiter, ...(rule.alternatives ?? [])].map(
          delimiter => runOf(delimiter) ?? fail(`the delimiter "${delimiter}" must be one character, repeated or not`),
        );
        if (rule.content === 'raw' && forms.some(form => form.char !== forms[0].char)) fail('the forms of a raw delimiter must use one character');
        return { ...base, kind: 'delimiter', rule, mark: rule.mark, forms, flanking: rule.flanking ?? 'markdown', raw: rule.content === 'raw' };
      }
      case 'template': {
        textOnly(where, 'template');
        const forms = [{ open: rule.open, close: rule.close }, ...(rule.alternatives ?? [])].map(form => {
          const open = template(form.open, where, known, { patterns: rule.patterns });
          const close = template(form.close, where, known, { patterns: rule.patterns });
          if (!open.head || !close.head) fail('a mark template must start with literal text, opening and closing');
          return { open, close };
        });
        return { ...base, kind: 'template', rule, mark: rule.mark, forms, raw: rule.content === 'raw' };
      }
      case 'tag': {
        const attrMap = compileAttrMap(rule.attrMap);
        checkMapped(attrMap, known, where);
        const names = [rule.tag, ...(rule.alternatives ?? [])].map(tag => {
          if (!/^[A-Za-z][\w:.-]*$/.test(tag)) fail(`"${tag}" is not a tag name`);
          return markup === 'html' ? tag.toLowerCase() : tag;
        });
        return { ...base, kind: 'tag', rule, mark: rule.mark, tag: rule.tag, names, attrMap };
      }
    }
  });

  const atoms: CompiledAtomRule[] = (syntax.atoms ?? []).map((rule, index) => {
    const where = `atoms[${index}] (${rule.kind} rule of "${rule.atom}")`;
    const fail = failer(name, where);
    const info = model.atoms.get(rule.atom);
    if (!info) return fail(`the schema has no atom "${rule.atom}"`);
    const known = Object.keys(info.attrs);
    checkFixed(rule.attrs, known, where);
    const base = { where, priority: rule.priority ?? 0, index, attrs: rule.attrs ?? {} };
    if (rule.kind === 'template') {
      textOnly(where, 'template');
      const forms = [rule.template, ...(rule.alternatives ?? [])].map(value => {
        const compiled = template(value, where, known, { patterns: rule.patterns });
        if (!compiled.head) fail('an atom template must start with literal text');
        return compiled;
      });
      return { ...base, kind: 'template', rule, atom: rule.atom, forms } satisfies CompiledTemplateAtomRule;
    }
    const attrMap = compileAttrMap((rule as TagAtomRule).attrMap);
    checkMapped(attrMap, known, where);
    if (rule.text && !known.includes(rule.text)) fail(`its text attribute "${rule.text}" is not an attribute of the atom`);
    if (!/^[A-Za-z][\w:.-]*$/.test(rule.tag)) fail(`"${rule.tag}" is not a tag name`);
    return {
      ...base,
      kind: 'tag',
      rule,
      atom: rule.atom,
      tag: markup === 'html' ? rule.tag.toLowerCase() : rule.tag,
      attrMap,
      text: rule.text,
      void: !!rule.void,
    } satisfies CompiledTagAtomRule;
  });

  const emphasis = new Map<string, EmphasisChar>();
  const rawDelimiters = new Map<string, CompiledDelimiterRule>();
  const sortedMarks = bySpec([...marks]);
  for (const rule of sortedMarks) {
    if (rule.kind !== 'delimiter') continue;
    for (const form of rule.forms) {
      if (rule.raw) {
        if (!rawDelimiters.has(form.char)) rawDelimiters.set(form.char, rule);
        continue;
      }
      let entry = emphasis.get(form.char);
      if (!entry) emphasis.set(form.char, (entry = { char: form.char, lengths: new Map(), sorted: [], flanking: rule.flanking }));
      const lengths = entry.lengths as Map<number, CompiledDelimiterRule>;
      if (!lengths.has(form.length)) lengths.set(form.length, rule);
    }
  }
  for (const entry of emphasis.values()) (entry as { sorted: readonly number[] }).sorted = [...entry.lengths.keys()].sort((a, b) => b - a);
  for (const char of rawDelimiters.keys()) {
    if (emphasis.has(char)) failer(name, 'marks')(`the character "${char}" is both a raw delimiter and an emphasis delimiter`);
  }

  const sortedAtoms = bySpec([...atoms]);
  const inline = [...sortedMarks, ...sortedAtoms]
    .filter((rule): rule is CompiledDelimiterRule | CompiledTemplateMarkRule | CompiledTemplateAtomRule => rule.kind !== 'tag')
    .map((rule, order) => ({ rule, order }))
    .sort((a, b) => b.rule.priority - a.rule.priority || a.order - b.order)
    .map(entry => entry.rule);

  return {
    type,
    syntax,
    model,
    mode,
    markup,
    defaultBlock,
    separator,
    wrapper,
    escapes,
    whitespace,
    blocks: bySpec(blocks),
    marks: sortedMarks,
    atoms: sortedAtoms,
    inline,
    emphasis,
    rawDelimiters,
    maxDepth: MAX_DEPTH,
  };
};

/** The regular expression of a tag name with placeholders (`h{level}`): the value of each is a word. */
const tagName = (tag: string, known: string[], markup: 'html' | 'xml', fail: (reason: string) => never) => {
  const placeholders = placeholderNames(tag);
  for (const placeholder of placeholders) if (!known.includes(placeholder)) fail(`the tag "${tag}" has the placeholder {${placeholder}}, which is no attribute`);
  const literal = tag.replace(/\{[A-Za-z][\w-]*\}/g, '');
  if (!/^[A-Za-z]?[\w:.-]*$/.test(literal) || !/^[A-Za-z{]/.test(tag)) fail(`"${tag}" is not a tag name`);
  const source = tag
    .split(/(\{[A-Za-z][\w-]*\})/)
    .map(part => (/^\{[A-Za-z][\w-]*\}$/.test(part) ? '([\\w-]+)' : escapeRegExp(markup === 'html' ? part.toLowerCase() : part)))
    .join('');
  return { regex: new RegExp(`^${source}$`), placeholders };
};

/** The regular expression source of a prefix at a line start, and its placeholders (groups `v0`, `v1`…). */
const prefixSource = (prefix: string, repeat: { char: string; min: number; max: number } | undefined): { source: string; placeholders: string[] } => {
  let text = prefix;
  let source = '';
  if (repeat) {
    source += `(?<repeat>${escapeRegExp(repeat.char)}{${repeat.min},${repeat.max}})(?!${escapeRegExp(repeat.char)})`;
    text = text.slice(repeat.char.length);
  }
  const placeholders: string[] = [];
  for (const part of text.split(/(\{[A-Za-z][\w-]*\})/)) {
    if (!part) continue;
    const placeholder = /^\{([A-Za-z][\w-]*)\}$/.exec(part)?.[1];
    if (!placeholder) source += escapeRegExp(part);
    else if (placeholder === 'n') source += '(?<n>\\d{1,9})';
    else source += `(?<v${placeholders.push(placeholder) - 1}>[^\\n]*?)`;
  }
  return { source, placeholders };
};

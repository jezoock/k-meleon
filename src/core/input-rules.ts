// The input rules of a text type: the ones it lists (`TextType.inputRules`) and the ones its syntax implies (the rules marked
// `inputRule: true`: `## ` makes a heading, `**bold**` makes bold). Both are data (`InputRule`); the engine compiles them.

import type { InputRule, MatchGroup } from './commands';
import type { PrefixBlockRule, SyntaxDefinition, Template } from './syntax';
import { SchemaDefinitionError } from './render';
import type { TextType } from './text-type';
import { regexpError } from './regexp';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** A template as a regular expression source: its text, with `{n}` (the number of a list item) as a group of digits. */
const prefixPattern = (template: Template): { source: string; number: boolean } | undefined => {
  const parts = template.split(/(\{[A-Za-z][\w-]*\})/);
  let number = false;
  let source = '';
  for (const part of parts) {
    if (!part) continue;
    if (part === '{n}') {
      if (number) return undefined;
      number = true;
      source += '([0-9]{1,9})';
    } else if (/^\{[A-Za-z][\w-]*\}$/.test(part)) return undefined;
    else source += escapeRegExp(part);
  }
  return { source, number };
};

/** A space of a template as it is typed: Chrome types a no-break space (U+00A0) where a space would collapse, so both match. */
const typedSpaces = (source: string): string => source.replace(/ /g, '[ \\u00a0]');

const group = (index: number, as: MatchGroup['as']): MatchGroup => ({ group: index, as });

const prefixRules = (rule: PrefixBlockRule, defaultBlock: string): InputRule[] => {
  const rules: InputRule[] = [];
  const inDefault = [defaultBlock];
  for (const template of [rule.prefix, ...(rule.alternatives ?? [])]) {
    // Typing the last character, a space, triggers it: a form that does not end in whitespace would fire while typing.
    if (!/\s$/.test(template)) continue;
    const pattern = prefixPattern(template);
    if (!pattern) continue;
    if (rule.repeat && !pattern.number) {
      // The first character repeated: `#`, `##`… then the rest of the prefix.
      const char = [...template][0];
      const rest = template.slice(char.length);
      const { min = 1, max = 6 } = rule.repeat;
      rules.push({
        match: typedSpaces(`^(${escapeRegExp(char)}{${min},${max}})${escapeRegExp(rest)}`),
        setBlock: rule.block,
        in: inDefault,
        attrs: { ...rule.attrs, [rule.repeat.attr]: group(1, 'length') },
      });
    } else if (rule.container) {
      const numbering = rule.container.numbering;
      const attrs = { ...rule.container.attrs, ...(numbering && pattern.number ? { [numbering]: group(1, 'number') } : {}) };
      rules.push({ match: typedSpaces(`^${pattern.source}`), wrap: rule.container.block, in: inDefault, ...(Object.keys(attrs).length ? { attrs } : {}) });
    } else if (rule.content === 'blocks') {
      rules.push({ match: typedSpaces(`^${pattern.source}`), wrap: rule.block, in: inDefault, ...(rule.attrs ? { attrs: rule.attrs } : {}) });
    } else {
      rules.push({ match: typedSpaces(`^${pattern.source}`), setBlock: rule.block, in: inDefault, ...(rule.attrs ? { attrs: rule.attrs } : {}) });
    }
  }
  return rules;
};

/** The typed markers of a rule's checkbox, each followed by a space, at the start of the first paragraph of the block. */
const checkboxRules = (rule: PrefixBlockRule, defaultBlock: string): InputRule[] => {
  const { checkbox } = rule;
  if (!checkbox) return [];
  return [false, true].flatMap(checked => {
    const state = checked ? 'checked' : 'unchecked';
    return [checkbox[state], ...(checkbox.alternatives?.[state] ?? [])].map(marker => ({
      match: typedSpaces(`^${escapeRegExp(marker)} `),
      setWrapper: rule.block,
      in: [defaultBlock],
      attrs: { ...rule.attrs, [checkbox.attr]: checked },
    }));
  });
};

/** The rules a syntax implies, from its rules marked `inputRule: true` (prefix, fence and delimiter rules). */
export const syntaxInputRules = (syntax: SyntaxDefinition): InputRule[] => {
  const defaultBlock = syntax.defaultBlock ?? 'paragraph';
  const rules: InputRule[] = [];
  const delimiters: { mark: string; char: string; length: number; word: boolean }[] = [];
  for (const rule of syntax.blocks ?? []) {
    if (rule.kind !== 'prefix' && rule.kind !== 'fence') continue;
    if (!rule.inputRule || rule.readOnly) continue;
    if (rule.kind === 'prefix') rules.push(...prefixRules(rule, defaultBlock), ...checkboxRules(rule, defaultBlock));
    else {
      for (const fence of [rule.fence, ...(rule.alternatives ?? [])]) {
        const char = [...fence][0];
        if (![...fence].every(c => c === char)) continue;
        const opening = `^${escapeRegExp(char)}{${[...fence].length},}`;
        const info = `([^\\s${escapeRegExp(char)}]*)`;
        const attrs = { ...rule.attrs, ...(rule.info ? { [rule.info]: group(1, 'string') } : {}) };
        const result = { setBlock: rule.block, in: [defaultBlock], ...(Object.keys(attrs).length ? { attrs } : {}) };
        // The opening fence and its info string, then a space or Enter.
        rules.push({ match: typedSpaces(`${opening}${rule.info ? info : ''} `), ...result }, { match: `${opening}${rule.info ? info : ''}`, trigger: 'enter', ...result });
      }
    }
  }
  for (const rule of syntax.marks ?? []) {
    if (rule.kind !== 'delimiter' || !rule.inputRule || rule.readOnly) continue;
    for (const delimiter of [rule.delimiter, ...(rule.alternatives ?? [])]) {
      const char = [...delimiter][0];
      if (![...delimiter].every(c => c === char)) continue;
      delimiters.push({ mark: rule.mark, char, length: [...delimiter].length, word: /\w/.test(char) });
    }
  }
  // The longest delimiter first: `**bold**` is not `*` and `*`.
  delimiters.sort((a, b) => b.length - a.length);
  for (const { mark, char, length, word } of delimiters) {
    const c = escapeRegExp(char);
    // Not preceded by the delimiter character (a `*` inside a `**` that is still being typed) or a backslash, nor, for a
    // character that is part of words, by a word character (`snake_case_name`); the text does not start or end with a space.
    const before = `(?<![${c}\\\\${word ? '\\w' : ''}])`;
    rules.push({ match: `${before}${c}{${length}}(?![${c}\\s])([^${c}]*?[^${c}\\s])${c}{${length}}`, mark, group: 1, ...(word ? { notFollowedBy: '[\\p{L}\\p{N}_]' } : {}) });
  }
  return rules;
};

/** The input rules of a text type: its own, then its syntax's. */
export const inputRulesOf = (type: TextType): InputRule[] => [...(type.inputRules ?? []), ...(type.syntax ? syntaxInputRules(type.syntax) : [])];

/** An input rule that does not hold: its place in `inputRulesOf()` (the type's own first), and why. */
export interface InputRuleProblem {
  index: number;
  match: string;
  reason: string;
}

/** Every input rule of a type whose regular expression does not compile, or that names a block or mark the schema does not have. */
export const inputRuleProblems = (type: TextType, rules: readonly InputRule[] = inputRulesOf(type)): InputRuleProblem[] =>
  rules.flatMap((rule, index) => {
    const found: InputRuleProblem[] = [];
    const fail = (reason: string) => found.push({ index, match: rule.match, reason });
    if (
      typeof rule.match !== 'string' ||
      regexpError(rule.match, rule.ignoreCase ? 'i' : '') !== undefined ||
      ('notFollowedBy' in rule && rule.notFollowedBy && regexpError(rule.notFollowedBy, 'u') !== undefined)
    )
      fail('is not a valid regular expression.');
    const blocks = type.schema.blocks;
    const names = 'setBlock' in rule ? [rule.setBlock] : 'wrap' in rule ? [rule.wrap] : 'setWrapper' in rule ? [rule.setWrapper] : [];
    for (const name of names) if (!(name in blocks)) fail(`names the block "${name}", which the schema does not have.`);
    if ('mark' in rule && !(rule.mark in (type.schema.marks ?? {}))) fail(`names the mark "${rule.mark}", which the schema does not have.`);
    for (const name of rule.in ?? []) if (!(name in blocks)) fail(`applies in the block "${name}", which the schema does not have.`);
    return found;
  });

/**
 * Checks the input rules of a type: each regular expression compiles, and the blocks and the mark they name exist in its schema.
 * Throws a `SchemaDefinitionError` for the first that does not.
 */
export const checkInputRules = (type: TextType): void => {
  const [problem] = inputRuleProblems(type);
  if (problem) throw new SchemaDefinitionError(type.name, `input rule ${problem.index + 1} (${problem.match})`, problem.reason);
};

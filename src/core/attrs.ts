// What a value of an attribute may be (`AttrSpec`): the engine checks every value with it, the validation of a text type the
// defaults and the values a definition gives.

import type { Attrs, JsonValue } from './document';
import type { AttrSpec } from './schema';
import { isSafeUrl } from './url';

type AttrSpecs = Readonly<Record<string, AttrSpec>>;

/** A value of `format: 'token'`. */
const TOKEN = /^[\w+#.-]+$/;

/** The first token of a string (`'js {.numbered}'` gives `js`), or `undefined` when it has none. */
export const firstToken = (value: unknown): string | undefined => (typeof value === 'string' ? /[\w+#.-]+/.exec(value)?.[0] : undefined);

/** The most characters a value of `format: 'line'` has. */
export const LINE_MAX_LENGTH = 1024;

/** Line ends and tabs: a space in one line of text. */
const LINE_BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
/** The other control characters: not in one line of text. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;

/** A text made one line: line ends and tabs are spaces, other control characters are removed, and the ends are trimmed. */
export const oneLine = (text: string): string => text.replace(LINE_BREAKS, ' ').replace(CONTROLS, '').trim();

/** A value as `format: 'line'` has it (`oneLine()`), or `undefined` when it has none: not a string, empty, or too long. */
export const lineValue = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const line = oneLine(value);
  return line && line.length <= LINE_MAX_LENGTH ? line : undefined;
};

/** What a `format` that changes a value makes of one (`undefined`: the value cannot be one); `undefined` for the others. */
export const formatterOf = (spec: AttrSpec): ((value: unknown) => string | undefined) | undefined =>
  spec.format === 'token' ? firstToken : spec.format === 'line' ? lineValue : undefined;

/**
 * The attribute specs of a node or mark as they are checked: `codeBlock.language` of the standard vocabulary is a token
 * whether or not the type says so, as its renderings put it in a class.
 */
export const attrSpecsOf = (kind: 'blocks' | 'marks' | 'atoms', name: string, specs: AttrSpecs | undefined): AttrSpecs | undefined => {
  const language = kind === 'blocks' && name === 'codeBlock' ? specs?.language : undefined;
  return language?.type === 'string' && !language.format ? { ...specs, language: { ...language, format: 'token' } } : specs;
};

/**
 * Attributes with those of a `format` that changes a value (`formatterOf()`) made to fit it: a token is cut to the first
 * one, a line is made one line. A value that cannot be one takes the default (left out when the attribute has none). The same
 * object when there is nothing to change.
 */
export const withFormats = (specs: AttrSpecs | undefined, attrs: Attrs | undefined): Attrs | undefined => {
  if (!specs || !attrs) return attrs;
  let result: Record<string, JsonValue> | undefined;
  for (const [name, spec] of Object.entries(specs)) {
    const format = formatterOf(spec);
    if (!format || attrs[name] === undefined || !attrValueProblem(spec, attrs[name])) continue;
    result ??= { ...attrs };
    const value = format(attrs[name]);
    if (value !== undefined) result[name] = value;
    else if ('default' in spec) result[name] = spec.default as JsonValue;
    else delete result[name];
  }
  return result ?? attrs;
};

/** Why a value is not one of an attribute, or `undefined` when it is. Nothing is converted: a number attribute takes numbers only. */
export const attrValueProblem = (spec: AttrSpec, value: unknown): string | undefined => {
  if (value === null && spec.default === null) return undefined;
  if (spec.type !== 'json' && typeof value !== spec.type) return `must be a ${spec.type}`;
  if (spec.values && !spec.values.includes(value as never)) return 'has a value it does not allow';
  if (spec.format === 'url' && !isSafeUrl(value)) return 'must be a safe URL (relative, #fragment, http, https, mailto or tel)';
  // Its default is the type's own choice (`''`: none); what renders it takes its first token all the same.
  if (spec.format === 'token' && value !== spec.default && !TOKEN.test(value as string)) return 'must be one token (letters, digits, "_", "+", "#", "." and "-")';
  if (spec.format === 'line' && value !== spec.default && lineValue(value) !== value)
    return `must be one line of text of at most ${LINE_MAX_LENGTH} characters, without control characters or spaces at its ends`;
  return undefined;
};

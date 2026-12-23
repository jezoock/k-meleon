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

/**
 * The attribute specs of a node or mark as they are checked: `codeBlock.language` of the standard vocabulary is a token
 * whether or not the type says so, as its renderings put it in a class.
 */
export const attrSpecsOf = (kind: 'blocks' | 'marks' | 'atoms', name: string, specs: AttrSpecs | undefined): AttrSpecs | undefined => {
  const language = kind === 'blocks' && name === 'codeBlock' ? specs?.language : undefined;
  return language?.type === 'string' && !language.format ? { ...specs, language: { ...language, format: 'token' } } : specs;
};

/**
 * Attributes with those of `format: 'token'` made tokens: cut to their first one, else the default (left out when the
 * attribute has none). The same object when there is nothing to change.
 */
export const withTokens = (specs: AttrSpecs | undefined, attrs: Attrs | undefined): Attrs | undefined => {
  if (!specs || !attrs) return attrs;
  let result: Record<string, JsonValue> | undefined;
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.format !== 'token' || attrs[name] === undefined || !attrValueProblem(spec, attrs[name])) continue;
    result ??= { ...attrs };
    const token = firstToken(attrs[name]);
    if (token !== undefined) result[name] = token;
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
  return undefined;
};

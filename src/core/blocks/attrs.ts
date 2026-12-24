// The attributes of blocks: their values checked with the rules of text types (src/core/attrs.ts: types, enumerations,
// `format: 'url' | 'token' | 'line'`), plus what JSON needs (finite numbers, plain data, bounded depth and size). Reading
// untrusted attributes (a value, JSON) drops what is refused for the default and reports it; operations refuse it.

import { attrValueProblem, formatterOf } from '../attrs';
import type { JsonValue } from '../document';
import type { ContentLoss } from '../editor';
import type { AttrSpec } from '../schema';
import { TEXT_TYPE_NAME } from '../text-type-name';
import { FORBIDDEN_KEYS, MAX_ATTRS_LENGTH, MAX_JSON_DEPTH, TEXT_TYPE_KEY, hasOwn, isPlainObject } from './limits';
import type { BlockAttrs, BlockType } from './types';

/** Why a value is not plain JSON of a bounded depth and size (no `undefined`, function, `NaN`, class instance or `__proto__` key), or `undefined`. */
export const jsonProblem = (value: unknown): string | undefined => {
  const stack: [unknown, number][] = [[value, 0]];
  let nodes = 0;
  while (stack.length) {
    const [item, depth] = stack.pop() as [unknown, number];
    if (++nodes > MAX_ATTRS_LENGTH) return `is larger than ${MAX_ATTRS_LENGTH} values`;
    if (item === null || typeof item === 'string' || typeof item === 'boolean') continue;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) return 'holds a number that JSON cannot write';
      continue;
    }
    if (depth >= MAX_JSON_DEPTH) return `nests deeper than ${MAX_JSON_DEPTH} levels`;
    if (Array.isArray(item)) {
      for (let i = 0; i < item.length; i++) {
        if (!(i in item)) return 'is an array with holes';
        stack.push([item[i], depth + 1]);
      }
      continue;
    }
    if (!isPlainObject(item)) return 'is not JSON';
    for (const key of Object.keys(item)) {
      if (FORBIDDEN_KEYS.includes(key)) return `has the key "${key}"`;
      stack.push([item[key], depth + 1]);
    }
  }
  return undefined;
};

/** A frozen copy of a value that `jsonProblem()` accepts. */
export const frozenJson = (value: JsonValue): JsonValue => {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return Object.freeze(value.map(frozenJson)) as JsonValue;
  const copy: Record<string, JsonValue> = {};
  for (const key of Object.keys(value)) copy[key] = frozenJson(value[key]);
  return Object.freeze(copy);
};

/** Whether two JSON values are equal. */
export const jsonEqual = (a: JsonValue | undefined, b: JsonValue | undefined): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => jsonEqual(item, b[i]));
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => hasOwn(b, key) && jsonEqual(a[key], (b as Record<string, JsonValue>)[key]));
};

/** Why a value is not one of an attribute, or `undefined`: the rules of text types, then those of JSON. */
export const blockAttrProblem = (spec: AttrSpec, value: unknown): string | undefined => {
  if (value === undefined) return 'is missing';
  return attrValueProblem(spec, value) ?? jsonProblem(value);
};

/** Whether a name is one of a text type: kebab-case, and none of the keys never copied from input (`constructor`, `prototype`). */
export const isTextTypeName = (name: unknown): name is string => typeof name === 'string' && name.length <= 128 && TEXT_TYPE_NAME.test(name) && !FORBIDDEN_KEYS.includes(name);

/** Why a text type may not be the one of a block of a type, or `undefined`. */
export const textTypeProblem = (type: BlockType, textType: unknown): string | undefined => {
  if (!isTextTypeName(textType)) return 'is not the name of a text type (kebab-case)';
  const types = type.text?.types;
  return types && !types.includes(textType) ? `is not a text type of "${type.name}" (it has ${types.map(name => `"${name}"`).join(', ')})` : undefined;
};

/** The attributes of a new block of a type: the defaults. */
export const defaultAttrs = (type: BlockType): Record<string, JsonValue> => {
  const attrs: Record<string, JsonValue> = {};
  for (const [name, spec] of Object.entries(type.attrs ?? {})) if (hasOwn(spec, 'default')) attrs[name] = spec.default as JsonValue;
  return attrs;
};

/** The names of the required attributes of a type: those without a default. */
export const requiredAttrs = (type: BlockType): string[] => Object.entries(type.attrs ?? {}).flatMap(([name, spec]) => (hasOwn(spec, 'default') ? [] : [name]));

/** Reports a loss: what was lost, of which kind, and what it became. */
export type LossReport = (kind: ContentLoss['kind'], name: string, fallback?: string) => void;

/** What the attributes read from untrusted input were: unusable as a whole (not an object, too long), or an object. */
export type RawAttrs = Record<string, unknown> | 'invalid' | undefined;

/**
 * The attributes of a block read from untrusted input, checked against its type: a value that is refused is cut to its
 * format (a token, a line) or takes the default, an attribute not declared is dropped, and each is reported. `missing`
 * names the required attributes it has no value for: the block cannot be read. A text block's `textType` comes from the
 * same object: refused, it is the type's default.
 */
export const readAttrs = (
  type: BlockType,
  raw: RawAttrs,
  report: LossReport,
  /** Where the text type is, when it is not a key of the attributes (the JSON form). */
  textTypeField?: { value: unknown; given: boolean },
): { attrs: BlockAttrs; textType: string | undefined; missing: string[] } => {
  const attrs = defaultAttrs(type);
  const missing: string[] = [];
  const specs = type.attrs ?? {};
  const object = raw === 'invalid' ? undefined : raw;
  if (raw === 'invalid') report('attr', `${type.name}.*`, 'defaults');
  for (const [name, spec] of Object.entries(specs)) {
    if (!object || !hasOwn(object, name)) {
      if (!hasOwn(spec, 'default')) missing.push(name);
      continue;
    }
    let value = object[name];
    if (blockAttrProblem(spec, value)) {
      const formatted = formatterOf(spec)?.(value);
      value = formatted !== undefined && !blockAttrProblem(spec, formatted) ? formatted : undefined;
      if (value === undefined && !hasOwn(spec, 'default')) {
        missing.push(name);
        continue;
      }
      report('attr', `${type.name}.${name}`, value === undefined ? JSON.stringify(spec.default) : undefined);
      if (value === undefined) continue;
    }
    attrs[name] = frozenJson(value as JsonValue);
  }
  let textType: string | undefined;
  const inAttrs = !textTypeField && !!type.text;
  if (type.text) {
    textType = type.text.defaultType;
    const given = textTypeField ? textTypeField.given : !!object && hasOwn(object, TEXT_TYPE_KEY);
    const value = textTypeField ? textTypeField.value : object?.[TEXT_TYPE_KEY];
    if (given) {
      if (textTypeProblem(type, value)) report('attr', `${type.name}.${TEXT_TYPE_KEY}`, textType);
      else textType = value as string;
    }
  }
  if (object) for (const key of Object.keys(object)) if (!hasOwn(specs, key) && !(inAttrs && key === TEXT_TYPE_KEY)) report('attr', `${type.name}.${key}`);
  return { attrs: Object.freeze(attrs), textType, missing };
};

/**
 * The attributes of a block as they are written (in its delimiter, in JSON): the `textType` of a text block when it is not
 * the default, then the attributes that are not their default, in the order of the type. Without a type (no longer
 * registered), every attribute, in the block's order.
 */
export const attrsToWrite = (type: BlockType | undefined, attrs: BlockAttrs, textType?: string): Record<string, JsonValue> => {
  const written: Record<string, JsonValue> = {};
  if (textType !== undefined && textType !== type?.text?.defaultType) written[TEXT_TYPE_KEY] = textType;
  if (!type) return Object.assign(written, attrs);
  for (const [name, spec] of Object.entries(type.attrs ?? {}))
    if (hasOwn(attrs, name) && !(hasOwn(spec, 'default') && jsonEqual(attrs[name], spec.default as JsonValue))) written[name] = attrs[name];
  return written;
};

/**
 * JSON for a delimiter: `--`, `<` and `>` as `\u002d\u002d`, `\u003c` and `\u003e`, so that a string cannot end the comment
 * (`-->`) or open another, and the HTML comment stays valid. `''` for no attributes.
 */
export const delimiterJson = (attrs: Record<string, JsonValue>): string =>
  Object.keys(attrs).length ? JSON.stringify(attrs).replace(/--/g, '\\u002d\\u002d').replace(/</g, '\\u003c').replace(/>/g, '\\u003e') : '';

/**
 * The length of the attributes of a block as its delimiter writes them: `textType` included, defaults left out, `<`, `>` and
 * `--` escaped. `MAX_ATTRS_LENGTH` bounds this length, the same for every way into a tree (reading a value or JSON, making a
 * block, an operation), so that what one accepts the others read back.
 */
export const attrsLength = (type: BlockType | undefined, attrs: BlockAttrs, textType?: string): number => delimiterJson(attrsToWrite(type, attrs, textType)).length;

/**
 * `readAttrs()`, then the bound on their length as written: attributes that would be written longer than
 * `MAX_ATTRS_LENGTH` are dropped for the defaults, reported as `type.*`, as attributes too long to read are.
 */
export const readBlockAttrs = (
  type: BlockType,
  raw: RawAttrs,
  report: LossReport,
  textTypeField?: { value: unknown; given: boolean },
): { attrs: BlockAttrs; textType: string | undefined; missing: string[] } => {
  const pending: [ContentLoss['kind'], string, string | undefined][] = [];
  const collect: LossReport = (kind, name, fallback) => pending.push([kind, name, fallback]);
  let read = readAttrs(type, raw, collect, textTypeField);
  if (raw !== 'invalid' && attrsLength(type, read.attrs, read.textType) > MAX_ATTRS_LENGTH) {
    pending.length = 0;
    read = readAttrs(type, 'invalid', collect, textTypeField);
  }
  for (const [kind, name, fallback] of pending) report(kind, name, fallback);
  return read;
};

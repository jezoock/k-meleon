// `defineBlockType()`: the way to write a block type. It checks the whole definition and returns it frozen, with every
// problem in one `BlockTypeDefinitionError`, as `defineTextType()` does for text types.

import { attrValueProblem } from '../attrs';
import type { JsonValue } from '../document';
import type { AttrSpec } from '../schema';
import { blockAttrProblem, isTextTypeName, jsonProblem } from './attrs';
import { BLOCK_TYPE_NAME_MAX, FORBIDDEN_KEYS, ROOT, TEXT_TYPE_KEY, hasOwn, isBlockTypeName, isPlainObject } from './limits';
import type { BlockType, BlockTypeSpec } from './types';

/** One problem of a block type definition. */
export interface BlockTypeIssue {
  /** Where in the definition: `attrs.level.default`, `container.max`. */
  path: string;
  /** What is wrong, and what to do about it. */
  message: string;
}

/** A definition that cannot be used as a block type: `issues` holds every problem found. */
export class BlockTypeDefinitionError extends TypeError {
  constructor(
    readonly blockType: string,
    readonly issues: readonly BlockTypeIssue[],
  ) {
    const list = issues.map((issue, index) => `  ${index + 1}. ${issue.path}: ${issue.message}`).join('\n');
    super(`The definition of the block type "${blockType}" has ${issues.length === 1 ? '1 problem' : `${issues.length} problems`}:\n${list}`);
    this.name = 'BlockTypeDefinitionError';
  }
}

const KEYS = ['name', 'label', 'description', 'groups', 'attrs', 'text', 'container', 'parents', 'render'];
const RENDER_FUNCTIONS = ['html', 'preview', 'classes'];
const ATTR_KEYS = ['type', 'default', 'values', 'format'];
const ATTR_TYPES = ['string', 'number', 'boolean', 'json'];
const FORMATS = ['url', 'token', 'line'];
/** An attribute name, as text types have them. */
const ATTR_NAME = /^[A-Za-z][\w-]*$/;
/** A group: kebab-case. */
const GROUP = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const quoted = (names: readonly string[]) => names.map(name => `"${name}"`).join(', ');

/** Every problem of a block type definition; none for a good one. */
export const blockTypeProblems = (spec: unknown): BlockTypeIssue[] => {
  const issues: BlockTypeIssue[] = [];
  const report = (path: string, message: string): void => void issues.push({ path, message });
  if (!isPlainObject(spec)) {
    report('(definition)', 'is not an object. Give { name, label, attrs?, text? | container?, parents? }.');
    return issues;
  }
  for (const key of Object.keys(spec)) if (!KEYS.includes(key)) report(key, `is not a property of a block type (it has ${quoted(KEYS)}). Remove it.`);

  if (typeof spec.name !== 'string' || !isBlockTypeName(spec.name))
    report(
      'name',
      spec.name === ROOT
        ? '"root" is reserved: in `parents`, it is the top level. Choose another name.'
        : `${JSON.stringify(spec.name)} is not a name for a block type: kebab-case, at most ${BLOCK_TYPE_NAME_MAX} characters, with an optional namespace ("paragraph", "acme/pricing-table").`,
    );
  if (typeof spec.label !== 'string' || !spec.label.trim()) report('label', 'is missing. Give the name shown in menus.');
  if (spec.description !== undefined && typeof spec.description !== 'string') report('description', 'is not a string.');

  const names = (path: string, value: unknown, check: (name: unknown) => boolean, what: string): void => {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.length === 0) return report(path, `is not a list of ${what}. Give at least one, or leave it out.`);
    value.forEach((name, i) => check(name) || report(`${path}[${i}]`, `${JSON.stringify(name)} is not ${what.replace(/s$/, '')}.`));
  };
  const isGroup = (name: unknown) => typeof name === 'string' && GROUP.test(name);
  names('groups', spec.groups, isGroup, 'groups (kebab-case)');
  names('parents', spec.parents, name => name === ROOT || isBlockTypeName(name), 'block type names or "root"');

  if (spec.attrs !== undefined) {
    if (!isPlainObject(spec.attrs)) report('attrs', 'is not an object of attribute specs.');
    else
      for (const [name, attr] of Object.entries(spec.attrs)) {
        const path = `attrs.${name}`;
        if (!ATTR_NAME.test(name) || FORBIDDEN_KEYS.includes(name) || name === TEXT_TYPE_KEY) {
          report(path, `"${name}" is not a name for an attribute: letters, digits, "_" or "-", starting with a letter, and not "textType", "constructor" or "prototype".`);
          continue;
        }
        if (!isPlainObject(attr)) {
          report(path, 'is not an attribute spec. Give { type, default?, values?, format? }.');
          continue;
        }
        for (const key of Object.keys(attr)) if (!ATTR_KEYS.includes(key)) report(`${path}.${key}`, `is not a property of an attribute spec (it has ${quoted(ATTR_KEYS)}).`);
        if (!ATTR_TYPES.includes(attr.type as string)) report(`${path}.type`, `${JSON.stringify(attr.type)} is not a type of attribute. Use ${quoted(ATTR_TYPES)}.`);
        if (attr.format !== undefined && !FORMATS.includes(attr.format as string))
          report(`${path}.format`, `${JSON.stringify(attr.format)} is not a format. Use ${quoted(FORMATS)}.`);
        else if (attr.format !== undefined && attr.type !== 'string') report(`${path}.format`, `'${String(attr.format)}' needs an attribute of type 'string'.`);
        if (attr.values !== undefined) {
          if (!Array.isArray(attr.values) || attr.values.length === 0) report(`${path}.values`, 'is not a list of values.');
          else
            attr.values.forEach((value, i) => {
              const problem = attrValueProblem({ ...(attr as unknown as AttrSpec), values: undefined }, value) ?? jsonProblem(value);
              if (problem) report(`${path}.values[${i}]`, `${JSON.stringify(value)} ${problem}.`);
            });
        }
        if (hasOwn(attr, 'default') && ATTR_TYPES.includes(attr.type as string)) {
          const problem = blockAttrProblem(attr as unknown as AttrSpec, attr.default as JsonValue);
          if (problem) report(`${path}.default`, `${JSON.stringify(attr.default)} ${problem}. Give a default the attribute allows, or none (the attribute is then required).`);
        }
      }
  }

  if (spec.text !== undefined && spec.container !== undefined) report('text', 'a block type is a text block or a container, not both. Remove one.');
  if (spec.text !== undefined) {
    const text = spec.text;
    if (!isPlainObject(text)) report('text', 'is not an object. Give { defaultType, types? }.');
    else {
      for (const key of Object.keys(text))
        if (key !== 'defaultType' && key !== 'types') report(`text.${key}`, 'is not a property of a text block (it has "defaultType", "types").');
      if (!isTextTypeName(text.defaultType)) report('text.defaultType', `${JSON.stringify(text.defaultType)} is not the name of a text type (kebab-case: "plain", "markdown").`);
      names('text.types', text.types, isTextTypeName, 'text type names');
      if (Array.isArray(text.types) && isTextTypeName(text.defaultType) && !text.types.includes(text.defaultType))
        report('text.types', `does not include the default type "${text.defaultType}". Add it.`);
    }
  }
  if (spec.container !== undefined) {
    const container = spec.container;
    if (!isPlainObject(container)) report('container', 'is not an object. Give { types?, groups?, min?, max? }.');
    else {
      for (const key of Object.keys(container))
        if (!['types', 'groups', 'min', 'max'].includes(key)) report(`container.${key}`, 'is not a property of a container (it has "types", "groups", "min", "max").');
      names('container.types', container.types, isBlockTypeName, 'block type names');
      names('container.groups', container.groups, isGroup, 'groups (kebab-case)');
      if (container.types === undefined && container.groups === undefined) report('container', 'takes no child. Give the child `types`, or `groups`, or both.');
      const count = (key: 'min' | 'max') => {
        const value = container[key];
        if (value !== undefined && !(Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000))
          report(`container.${key}`, `${JSON.stringify(value)} is not a number of children (an integer, 0 or more).`);
      };
      count('min');
      count('max');
      if (Number.isInteger(container.min) && Number.isInteger(container.max) && (container.min as number) > (container.max as number))
        report('container.max', `is less than min (${String(container.min)}).`);
      if (container.max === 0) report('container.max', 'is 0: the container could hold nothing. Make it a leaf.');
    }
  }
  if (spec.render !== undefined) {
    const render = spec.render;
    if (!isPlainObject(render)) report('render', 'is not a plain object. Give { html?, preview?, classes?, orientation? }.');
    else {
      for (const [key, value] of Object.entries(render)) {
        if (RENDER_FUNCTIONS.includes(key)) {
          if (value !== undefined && typeof value !== 'function') report(`render.${key}`, 'is not a function.');
        } else if (key !== 'orientation') report(`render.${key}`, `is not a property of a rendering (it has ${quoted([...RENDER_FUNCTIONS, 'orientation'])}).`);
      }
      if (render.orientation !== undefined && render.orientation !== 'vertical' && render.orientation !== 'horizontal')
        report('render.orientation', 'is "vertical" or "horizontal".');
      if (render.orientation !== undefined && spec.container === undefined) report('render.orientation', 'is for a container. Remove it.');
      if (render.preview !== undefined && spec.text !== undefined) report('render.preview', 'is not for a text block, whose body is its editor. Remove it.');
    }
  }
  return issues;
};

/**
 * The mark of the base block types (base.ts). What k-meleon does for one of them by name (its rendering, its keys, its static
 * HTML, its columns, its image upload) is for a type with this mark only: a type of the page under the same name has other
 * attributes and other content. A symbol of the global registry, since each bundle of the package holds a copy of the base
 * types; a property and not enumerable, so that a copy of a base type (`{ ...image, label }`) does not have it.
 */
const BASE_BLOCK = Symbol.for('k-meleon.base-block.v1');

/** Whether a block type is a base one, of this bundle or of another. */
export const isBaseBlockType = (type: object | undefined): boolean => !!type && (type as { [BASE_BLOCK]?: unknown })[BASE_BLOCK] === true;

/** Marks an object as a base block type, and gives it back. */
export const markBaseBlockType = <T extends object>(type: T): T => Object.defineProperty(type, BASE_BLOCK, { value: true });

/** The block types `defineBlockType()` made: checked and frozen, the registry does not check them again. */
const defined = new WeakSet<object>();

/** Whether a block type was made by `defineBlockType()`. */
export const isDefinedBlockType = (type: object): boolean => defined.has(type);

/** A deep, frozen copy of plain data. */
const freeze = <V>(value: V): V => {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return Object.freeze(value.map(freeze)) as V;
  const copy: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) copy[key] = freeze(child);
  return Object.freeze(copy) as V;
};

/** Checks a block type definition, throwing a `BlockTypeDefinitionError` that lists every problem. */
export const assertBlockType = (spec: unknown): void => {
  const issues = blockTypeProblems(spec);
  if (issues.length) throw new BlockTypeDefinitionError(isPlainObject(spec) && typeof spec.name === 'string' ? spec.name : '(unnamed)', issues);
};

/**
 * Defines a block type: checks the whole definition (name, label, attributes, text or container, groups and parents) and
 * returns a frozen copy of it, which a registry of block types takes. Throws one `BlockTypeDefinitionError` listing every
 * problem.
 */
export const defineBlockType = <const T extends BlockTypeSpec>(spec: T): T & BlockType => {
  assertBlockType(spec);
  // A base type checked again (another bundle's, by the registry of this one) keeps its mark.
  const type = isBaseBlockType(spec) ? Object.freeze(markBaseBlockType({ ...freeze(spec) })) : freeze(spec);
  defined.add(type);
  return type;
};

import { afterEach, describe, expect, it, vi } from 'vitest';
import { blockTypes, columns, image } from '../../../test/fixtures/block-types';
import { BlockTypeDefinitionError, blockTypeProblems, defineBlockType } from './define';
import { createBlockTypeRegistry, getBlockTypeRegistry } from './registry';
import type { BlockTypeSpec } from './types';

const problems = (spec: unknown) => blockTypeProblems(spec).map(issue => `${issue.path}: ${issue.message}`);

describe('defineBlockType()', () => {
  it('accepts the fixtures, and returns them frozen all the way down', () => {
    for (const type of blockTypes) expect(problems(type), type.name).toEqual([]);
    expect(Object.isFrozen(columns)).toBe(true);
    expect(Object.isFrozen(columns.container)).toBe(true);
    expect(Object.isFrozen(columns.container?.types)).toBe(true);
    expect(Object.isFrozen(image.attrs?.src)).toBe(true);
  });

  it('copies what it is given, so that changing the definition afterwards changes nothing', () => {
    const spec = { name: 'quote', label: 'Quote', groups: ['content'] } as { name: string; label: string; groups: string[] };
    const type = defineBlockType(spec);
    spec.groups.push('layout');
    expect(type.groups).toEqual(['content']);
  });

  it.each<[string, unknown, RegExp]>([
    ['not an object', 'paragraph', /^\(definition\): is not an object/],
    ['no name', { label: 'X' }, /^name: undefined is not a name/],
    ['a name in camelCase', { name: 'myBlock', label: 'X' }, /^name: "myBlock" is not a name/],
    ['a name with two namespaces', { name: 'a/b/c', label: 'X' }, /^name: /],
    ['the reserved name root', { name: 'root', label: 'X' }, /^name: "root" is reserved/],
    ['a name too long', { name: `a${'b'.repeat(200)}`, label: 'X' }, /^name: /],
    ['no label', { name: 'x' }, /^label: is missing/],
    ['an unknown property', { name: 'x', label: 'X', children: [] }, /^children: is not a property of a block type/],
    ['groups that are not kebab-case', { name: 'x', label: 'X', groups: ['Layout'] }, /^groups\[0\]: "Layout" is not/],
    ['empty parents', { name: 'x', label: 'X', parents: [] }, /^parents: is not a list/],
    ['an attribute named textType', { name: 'x', label: 'X', attrs: { textType: { type: 'string', default: '' } } }, /^attrs\.textType: "textType" is not a name/],
    ['an attribute named constructor', { name: 'x', label: 'X', attrs: { constructor: { type: 'string', default: '' } } }, /^attrs\.constructor: /],
    ['an attribute of an unknown type', { name: 'x', label: 'X', attrs: { a: { type: 'date' } } }, /^attrs\.a\.type: "date" is not a type/],
    ['a format on a number', { name: 'x', label: 'X', attrs: { a: { type: 'number', format: 'url', default: 1 } } }, /^attrs\.a\.format: 'url' needs/],
    [
      'an unsafe default URL',
      { name: 'x', label: 'X', attrs: { a: { type: 'string', format: 'url', default: 'javascript:x' } } },
      /^attrs\.a\.default: "javascript:x" must be a safe URL/,
    ],
    [
      'a default that is not a value',
      { name: 'x', label: 'X', attrs: { a: { type: 'number', default: 1, values: [2, 3] } } },
      /^attrs\.a\.default: 1 has a value it does not allow/,
    ],
    ['a default NaN', { name: 'x', label: 'X', attrs: { a: { type: 'number', default: NaN } } }, /^attrs\.a\.default: null holds a number/],
    [
      'a json default with a prototype key',
      { name: 'x', label: 'X', attrs: { a: { type: 'json', default: JSON.parse('{"__proto__":1}') } } },
      /^attrs\.a\.default: .* has the key "__proto__"/,
    ],
    ['text and container', { name: 'x', label: 'X', text: { defaultType: 'plain' }, container: { types: ['y'] } }, /^text: a block type is a text block or a container, not both/],
    ['a text type in camelCase', { name: 'x', label: 'X', text: { defaultType: 'richText' } }, /^text\.defaultType: "richText" is not the name/],
    ['text types without the default', { name: 'x', label: 'X', text: { defaultType: 'plain', types: ['markdown'] } }, /^text\.types: does not include the default type "plain"/],
    ['a container that takes nothing', { name: 'x', label: 'X', container: {} }, /^container: takes no child/],
    ['min above max', { name: 'x', label: 'X', container: { types: ['y'], min: 3, max: 2 } }, /^container\.max: is less than min \(3\)/],
    ['a negative min', { name: 'x', label: 'X', container: { types: ['y'], min: -1 } }, /^container\.min: -1 is not a number of children/],
    ['max 0', { name: 'x', label: 'X', container: { types: ['y'], max: 0 } }, /^container\.max: is 0/],
  ])('refuses %s', (_name, spec, message) => {
    expect(
      problems(spec).some(problem => message.test(problem)),
      problems(spec).join('\n'),
    ).toBe(true);
    expect(() => defineBlockType(spec as BlockTypeSpec)).toThrow(BlockTypeDefinitionError);
  });

  it('lists every problem in one error, which names the type', () => {
    let error: unknown;
    try {
      defineBlockType({ name: 'x', label: '', container: { types: ['Y'], min: 5, max: 1 } } as BlockTypeSpec);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(BlockTypeDefinitionError);
    expect(error).toBeInstanceOf(TypeError);
    const definitionError = error as BlockTypeDefinitionError;
    expect(definitionError.blockType).toBe('x');
    expect(definitionError.issues.map(issue => issue.path)).toEqual(['label', 'container.types[0]', 'container.max']);
    expect(definitionError.message).toMatch(/^The definition of the block type "x" has 3 problems:\n {2}1\. label: /);
  });
});

describe('the registry of block types', () => {
  it('holds the types it is given, and those registered, in order', () => {
    const registry = createBlockTypeRegistry(blockTypes.slice(0, 2));
    registry.register(columns);
    expect(registry.names()).toEqual(['paragraph', 'heading', 'columns']);
    expect(registry.get('columns')).toBe(columns);
    expect(registry.has('image')).toBe(false);
    expect(registry.get('constructor')).toBeUndefined();
    expect(registry.has('__proto__')).toBe(false);
  });

  it('checks a type that defineBlockType() did not make, and keeps a frozen copy', () => {
    const registry = createBlockTypeRegistry();
    const spec = { name: 'quote', label: 'Quote', text: { defaultType: 'plain' } };
    registry.register(spec);
    expect(registry.get('quote')).toEqual(spec);
    expect(Object.isFrozen(registry.get('quote')?.text)).toBe(true);
    expect(() => registry.register({ name: 'Bad', label: 'B' })).toThrow(BlockTypeDefinitionError);
    expect(() => registry.register(null as unknown as BlockTypeSpec)).toThrow(TypeError);
  });

  it('replaces a registered type, but not a built-in one', () => {
    const registry = createBlockTypeRegistry([columns]);
    expect(() => registry.register(defineBlockType({ name: 'columns', label: 'Other' }))).toThrow(/built in/);
    registry.register(defineBlockType({ name: 'quote', label: 'A' }));
    registry.register(defineBlockType({ name: 'quote', label: 'B' }));
    expect(registry.get('quote')?.label).toBe('B');
    expect(registry.names()).toEqual(['columns', 'quote']);
  });

  describe('of the page', () => {
    const key = Symbol.for('k-meleon.block-type-registry.v1');
    afterEach(() => {
      delete (globalThis as Record<symbol, unknown>)[key];
      vi.restoreAllMocks();
    });

    it('lives on globalThis, apart from the registry of text types, and is created empty once', () => {
      const registry = getBlockTypeRegistry();
      expect((globalThis as Record<symbol, unknown>)[key]).toBe(registry);
      expect(getBlockTypeRegistry()).toBe(registry);
      expect(registry.names()).toEqual([]);
      expect(Symbol.for('k-meleon.text-type-registry.v1')).not.toBe(key);
    });

    it('is shared with another copy of the module that finds it there', () => {
      const other = createBlockTypeRegistry();
      (globalThis as Record<symbol, unknown>)[key] = other;
      expect(getBlockTypeRegistry()).toBe(other);
    });

    it('replaces what is not a registry, and says so', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      (globalThis as Record<symbol, unknown>)[key] = { register: 1 };
      const registry = getBlockTypeRegistry();
      expect(typeof registry.register).toBe('function');
      expect(warn).toHaveBeenCalledOnce();
    });
  });
});

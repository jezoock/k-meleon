import { describe, expect, it, vi } from 'vitest';
import { TEXT_TYPE_NAME, createTextTypeRegistry, resolveTextType } from './registry';
import type { TextType } from './text-type';

const type = (name: string): TextType => ({ name, label: name, schema: { blocks: { paragraph: {} } }, syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' } });
const plain = type('plain');
const markdown = type('markdown');

/** A promise settled from outside, to hold a load open. */
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)));
  return { promise, resolve, reject };
};

describe('createTextTypeRegistry', () => {
  describe('built-in types', () => {
    it('has them from the start, loaded', async () => {
      const registry = createTextTypeRegistry([plain]);
      expect(registry.has('plain')).toBe(true);
      expect(registry.get('plain')).toBe(plain);
      expect(await registry.load('plain')).toBe(plain);
      expect(registry.names()).toEqual(['plain']);
    });

    it('cannot replace them, by an object or by a loader', () => {
      const registry = createTextTypeRegistry([plain]);
      expect(() => registry.register(type('plain'))).toThrow(/built in/);
      expect(() => registry.register('plain', async () => type('plain'))).toThrow(/built in/);
      expect(registry.get('plain')).toBe(plain);
    });
  });

  describe('eager types', () => {
    it('registers an object, there at once', async () => {
      const registry = createTextTypeRegistry([plain]);
      registry.register(markdown);
      expect(registry.has('markdown')).toBe(true);
      expect(registry.get('markdown')).toBe(markdown);
      expect(await registry.load('markdown')).toBe(markdown);
      expect(registry.names()).toEqual(['plain', 'markdown']);
    });
  });

  describe('lazy types', () => {
    it('does not run the loader before the first load, then once', async () => {
      const registry = createTextTypeRegistry([plain]);
      const loader = vi.fn(async () => markdown);
      registry.register('markdown', loader);
      expect(registry.has('markdown')).toBe(true);
      expect(registry.get('markdown')).toBeUndefined();
      expect(loader).not.toHaveBeenCalled();

      expect(await registry.load('markdown')).toBe(markdown);
      expect(await registry.load('markdown')).toBe(markdown);
      expect(loader).toHaveBeenCalledTimes(1);
      expect(registry.get('markdown')).toBe(markdown);
    });

    it('shares a load in progress between concurrent calls', async () => {
      const registry = createTextTypeRegistry([plain]);
      const gate = deferred<TextType>();
      const loader = vi.fn(() => gate.promise);
      registry.register('markdown', loader);

      const loads = [registry.load('markdown'), registry.load('markdown'), registry.load('markdown')];
      gate.resolve(markdown);
      expect(await Promise.all(loads)).toEqual([markdown, markdown, markdown]);
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the type', async () => markdown],
      ['a module with the type as its default export', async () => ({ default: markdown })],
      ['a module with the type as an export named after it', async () => ({ markdown, other: 1 })],
      ['a module of a kebab-case name, the export in camelCase', async () => ({ blockBuilder: type('block-builder') }), 'block-builder'],
    ] as const)('accepts %s', async (_, loader, name = 'markdown') => {
      const registry = createTextTypeRegistry([plain]);
      registry.register(name, loader);
      expect((await registry.load(name)).name).toBe(name);
    });

    it('runs a loader that is not asynchronous', async () => {
      const registry = createTextTypeRegistry([plain]);
      registry.register('markdown', (() => ({ default: markdown })) as never);
      expect(await registry.load('markdown')).toBe(markdown);
    });

    it('rejects a loader that gives no text type, or one of another name, and can be tried again', async () => {
      const registry = createTextTypeRegistry([plain]);
      let result: unknown = { nothing: true };
      const loader = vi.fn(async () => result as TextType);
      registry.register('markdown', loader);
      await expect(registry.load('markdown')).rejects.toThrow(TypeError);
      result = type('html');
      await expect(registry.load('markdown')).rejects.toThrow(/gave the text type "html"/);
      result = markdown;
      expect(await registry.load('markdown')).toBe(markdown);
      expect(loader).toHaveBeenCalledTimes(3);
    });
  });

  describe('failed loads', () => {
    it('rejects with the error of the loader, forgets the failure, and loads again on the next call', async () => {
      const registry = createTextTypeRegistry([plain]);
      const failure = new Error('network down');
      const loader = vi.fn<() => Promise<TextType>>().mockRejectedValueOnce(failure).mockResolvedValueOnce(markdown);
      registry.register('markdown', loader);

      await expect(registry.load('markdown')).rejects.toBe(failure);
      expect(registry.get('markdown')).toBeUndefined();
      expect(registry.has('markdown')).toBe(true);
      expect(await registry.load('markdown')).toBe(markdown);
      expect(loader).toHaveBeenCalledTimes(2);
    });

    it('rejects every caller that shared the failed load, once', async () => {
      const registry = createTextTypeRegistry([plain]);
      const gate = deferred<TextType>();
      const loader = vi.fn(() => gate.promise);
      registry.register('markdown', loader);
      const loads = [registry.load('markdown'), registry.load('markdown')].map(load =>
        load.then(
          () => 'loaded',
          error => (error as Error).message,
        ),
      );
      gate.reject(new Error('boom'));
      expect(await Promise.all(loads)).toEqual(['boom', 'boom']);
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it('rejects a loader that throws', async () => {
      const registry = createTextTypeRegistry([plain]);
      registry.register('markdown', () => {
        throw new Error('sync');
      });
      await expect(registry.load('markdown')).rejects.toThrow('sync');
    });

    it('rejects an unknown name, including the names of object members', async () => {
      const registry = createTextTypeRegistry([plain]);
      for (const name of ['markdown', 'constructor', 'toString', '__proto__']) {
        expect(registry.has(name)).toBe(false);
        expect(registry.get(name)).toBeUndefined();
        await expect(registry.load(name)).rejects.toThrow(/not registered/);
      }
    });
  });

  describe('registering a name again', () => {
    it('replaces an object by an object, for the next loads', async () => {
      const registry = createTextTypeRegistry([plain]);
      const other = type('markdown');
      registry.register(markdown);
      registry.register(other);
      expect(await registry.load('markdown')).toBe(other);
      expect(registry.names()).toEqual(['plain', 'markdown']);
    });

    it('replaces a loader by an object, and an object by a loader', async () => {
      const registry = createTextTypeRegistry([plain]);
      const loader = vi.fn(async () => type('markdown'));
      registry.register('markdown', loader);
      registry.register(markdown);
      expect(await registry.load('markdown')).toBe(markdown);
      expect(loader).not.toHaveBeenCalled();

      const lazy = type('markdown');
      registry.register('markdown', async () => lazy);
      expect(registry.get('markdown')).toBeUndefined();
      expect(await registry.load('markdown')).toBe(lazy);
    });

    it('keeps the replacement when a load of the former one ends later', async () => {
      const registry = createTextTypeRegistry([plain]);
      const gate = deferred<TextType>();
      registry.register('markdown', () => gate.promise);
      const former = registry.load('markdown');
      registry.register(markdown);
      gate.resolve(type('markdown'));
      await former;
      expect(registry.get('markdown')).toBe(markdown);
      expect(await registry.load('markdown')).toBe(markdown);
    });
  });

  describe('names', () => {
    it.each(['markdown', 'screenplay', 'block-builder', 'a1', 'x-2-y'])('accepts %s', name => {
      expect(TEXT_TYPE_NAME.test(name)).toBe(true);
      const registry = createTextTypeRegistry([plain]);
      registry.register(type(name));
      expect(registry.has(name)).toBe(true);
    });

    it.each(['', 'Markdown', 'block_builder', 'blockBuilder', '1a', '-a', 'a-', 'a--b', 'a b', '__proto__', 'constructor!'])('rejects %j, registering nothing', name => {
      const registry = createTextTypeRegistry([plain]);
      expect(() => registry.register(type(name))).toThrow(TypeError);
      expect(() => registry.register(name, async () => type(name))).toThrow(TypeError);
      expect(registry.names()).toEqual(['plain']);
    });

    it('rejects what is not a type, or not a loader', () => {
      const registry = createTextTypeRegistry([plain]);
      expect(() => registry.register({ name: 'x' } as never)).toThrow(/name and a schema/);
      expect(() => registry.register(undefined as never)).toThrow(/name and a schema/);
      expect(() => (registry.register as (...args: unknown[]) => void)('x')).toThrow(/not a function/);
      expect(() => (registry.register as (name: string, loader: unknown) => void)('x', {})).toThrow(/not a function/);
    });

    it('tells the names in order of registration, loaded or not', async () => {
      const registry = createTextTypeRegistry([plain]);
      registry.register('rtf', async () => type('rtf'));
      registry.register(markdown);
      expect(registry.names()).toEqual(['plain', 'rtf', 'markdown']);
      await registry.load('rtf');
      expect(registry.names()).toEqual(['plain', 'rtf', 'markdown']);
    });
  });

  it('keeps registries apart', () => {
    const one = createTextTypeRegistry([plain]);
    const two = createTextTypeRegistry([plain]);
    one.register(markdown);
    expect(two.has('markdown')).toBe(false);
  });
});

describe('resolveTextType', () => {
  it('tells what a module is expected to give', () => {
    expect(() => resolveTextType('markdown', null)).toThrow(/expected the type/);
    expect(() => resolveTextType('block-builder', {})).toThrow(/"blockBuilder"/);
  });
});

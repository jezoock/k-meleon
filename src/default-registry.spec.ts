import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_TYPES, registerBuiltInTypes } from './built-in-types';
import { createTextTypeRegistry } from './core';
import type { TextType } from './core';
import { getDefaultRegistry, registerTextType } from './default-registry';
import globalScript from './global';
import { plain } from './types/plain';

const type = (name: string): TextType => ({ ...plain, name, label: name });

describe('the default registry', () => {
  it('is one for the page, with plain', async () => {
    const registry = getDefaultRegistry();
    expect(getDefaultRegistry()).toBe(registry);
    expect((globalThis as Record<symbol, unknown>)[Symbol.for('k-meleon.text-type-registry.v1')]).toBe(registry);
    expect(registry.get('plain')).toBe(plain);
    expect(await registry.load('plain')).toBe(plain);
  });

  it('registers what registerTextType() is given: an object, or a name and a loader', async () => {
    const eager = type('default-registry-eager');
    const lazy = type('default-registry-lazy');
    registerTextType(eager);
    registerTextType('default-registry-lazy', async () => ({ default: lazy }));
    const registry = getDefaultRegistry();
    expect(registry.get('default-registry-eager')).toBe(eager);
    expect(await registry.load('default-registry-lazy')).toBe(lazy);
  });

  it('does not use a value under its key that is not a registry: it makes its own, and warns once', () => {
    const key = Symbol.for('k-meleon.text-type-registry.v1');
    const page = globalThis as Record<symbol, unknown>;
    const original = page[key];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      page[key] = { has: () => true, load: () => undefined };
      const registry = getDefaultRegistry();
      expect(registry.get('plain')).toBe(plain);
      expect(getDefaultRegistry()).toBe(registry);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/lacks register, get, names/);
      page[key] = 'nonsense';
      expect(getDefaultRegistry().has('plain')).toBe(true);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      page[key] = original;
    }
  });

  it('does not register a type by importing it', () => {
    expect(getDefaultRegistry().names()).not.toContain('constructor');
    expect(() => registerTextType(plain)).toThrow(/built in/);
  });
});

describe('the built-in types of the lazy build', () => {
  it('has markdown, screenplay, html and rtf (with plain, always there), and the global script registers them in the default registry', () => {
    expect(BUILT_IN_TYPES.map(([name]) => name)).toEqual(['markdown', 'screenplay', 'html', 'rtf']);
    expect(() => globalScript()).not.toThrow();
    expect(getDefaultRegistry().has('plain')).toBe(true);
    expect(getDefaultRegistry().has('markdown')).toBe(true);
  });

  it('registers each as a lazy loader that costs nothing until used', async () => {
    const registry = createTextTypeRegistry([plain]);
    const markdown = type('markdown');
    const loader = vi.fn(async () => ({ default: markdown }));
    registerBuiltInTypes(registry, [['markdown', loader]]);
    expect(registry.has('markdown')).toBe(true);
    expect(loader).not.toHaveBeenCalled();
    expect(await registry.load('markdown')).toBe(markdown);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('leaves alone a name the application registered, and the application can still replace one', async () => {
    const registry = createTextTypeRegistry([plain]);
    const mine = type('markdown');
    const loader = vi.fn(async () => type('markdown'));
    registry.register(mine);
    registerBuiltInTypes(registry, [['markdown', loader]]);
    expect(await registry.load('markdown')).toBe(mine);

    const html = type('html');
    registerBuiltInTypes(registry, [['html', loader]]);
    registry.register(html);
    expect(await registry.load('html')).toBe(html);
    expect(loader).not.toHaveBeenCalled();
  });
});

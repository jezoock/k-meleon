import { describe, expect, it, vi } from 'vitest';
import { paragraph, withBaseBlockTypes } from './base';
import { BlockTypeDefinitionError, defineBlockType } from './define';
import { createBlockModel } from './model';
import { createBlockTypeRegistry, getBlockTypeRegistry, onBlockTypeRegistered, registerBlockType } from './registry';
import { hasRevivable, keepIds } from './revive';
import type { BlockTypeSpec } from './types';

// `registerBlockType()`: the public registration of a type of the page. The registry of the page is one per test file, so
// each test registers names of its own.

const note = (name: string): BlockTypeSpec => ({ name, label: 'Note', text: { defaultType: 'plain' } });

const refusal = (spec: unknown) => {
  try {
    registerBlockType(spec as BlockTypeSpec);
  } catch (error) {
    expect(error).toBeInstanceOf(BlockTypeDefinitionError);
    return (error as BlockTypeDefinitionError).issues.map(issue => `${issue.path}: ${issue.message}`).join('\n');
  }
  return undefined;
};

describe('registerBlockType()', () => {
  it('registers a namespaced type, checked and frozen, in the registry of the page', () => {
    registerBlockType(note('acme/note'));
    const type = getBlockTypeRegistry().get('acme/note');
    expect(type).toEqual(note('acme/note'));
    expect(Object.isFrozen(type)).toBe(true);
  });

  it.each(['note', 'paragraph', 'image', 'columns'])('refuses "%s": a name without a namespace', name => {
    expect(refusal(note(name))).toContain(`name: "${name}" has no namespace`);
    expect(getBlockTypeRegistry().has(name)).toBe(false);
  });

  it('refuses a name registered already, and keeps the first type', () => {
    registerBlockType(note('acme/twice'));
    const first = getBlockTypeRegistry().get('acme/twice');
    expect(refusal({ ...note('acme/twice'), label: 'Other' })).toContain('registered already');
    expect(refusal(first)).toContain('registered already');
    // One registered with register() too.
    getBlockTypeRegistry().register(note('acme/direct'));
    expect(refusal(note('acme/direct'))).toContain('registered already');
    expect(getBlockTypeRegistry().get('acme/twice')).toBe(first);
  });

  it.each<[unknown, string]>([
    [undefined, 'is not an object'],
    [{ name: 'Acme/Note', label: 'x' }, 'name:'],
    [{ name: 'a/b/c', label: 'x' }, 'name:'],
    [{ name: 'acme/x' }, 'label:'],
    [{ name: 'acme/x', label: 'x', render: 'html' }, 'render: is not a plain object'],
    [{ name: 'acme/x', label: 'x', render: { html: '<p>' } }, 'render.html: is not a function'],
    [{ name: 'acme/x', label: 'x', render: { toHtml: () => '' } }, 'render.toHtml: is not a property'],
    [{ name: 'acme/x', label: 'x', render: { orientation: 'horizontal' } }, 'render.orientation: is for a container'],
    [{ name: 'acme/x', label: 'x', container: { types: ['paragraph'] }, render: { orientation: 'row' } }, 'render.orientation: is "vertical" or "horizontal"'],
    [{ name: 'acme/x', label: 'x', text: { defaultType: 'plain' }, render: { preview: () => [] } }, 'render.preview: is not for a text block'],
  ])('refuses %j as defineBlockType() does', (spec, message) => {
    expect(refusal(spec)).toContain(message);
  });

  it('tells its listeners, once each registration, and survives one that throws', () => {
    const heard: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stopFailing = onBlockTypeRegistered(() => {
      throw new Error('no');
    });
    const stop = onBlockTypeRegistered(name => heard.push(name));
    registerBlockType(note('acme/heard'));
    refusal(note('acme/heard'));
    stop();
    stopFailing();
    registerBlockType(note('acme/unheard'));
    expect(heard).toEqual(['acme/heard']);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('a value read before its types were registered', () => {
  const slide = '<!-- km:acme/slide -->\n<!-- km:paragraph -->\nx\n<!-- /km:paragraph -->\n<!-- /km:acme/slide -->';
  const value = `<!-- km:paragraph -->\nfirst\n<!-- /km:paragraph -->\n<!-- km:acme/deck -->\n${slide}\n<!-- /km:acme/deck -->`;

  it('reads the blocks once registered, keeping the ids and the blocks that did not change', () => {
    const registry = createBlockTypeRegistry([paragraph]);
    const model = createBlockModel({ registry: withBaseBlockTypes(registry) });
    const { tree } = model.parse(value);
    expect(tree.blocks[1].kind).toBe('opaque');
    expect(hasRevivable(registry, tree)).toBe(false);

    registry.register(defineBlockType({ name: 'acme/deck', label: 'Deck', container: { types: ['acme/slide'] } }));
    expect(hasRevivable(registry, tree)).toBe(true);
    const deck = keepIds(tree.blocks, model.parse(value).tree.blocks);
    expect(deck[0]).toBe(tree.blocks[0]);
    expect(deck[1]).toMatchObject({ kind: 'container', id: tree.blocks[1].id, children: [{ kind: 'opaque', type: 'acme/slide' }] });

    registry.register(defineBlockType({ name: 'acme/slide', label: 'Slide', container: { types: ['paragraph'] } }));
    const slides = keepIds(deck, model.parse(value).tree.blocks);
    const inner = (blocks: typeof deck) => (blocks[1].kind === 'container' ? blocks[1].children[0] : undefined);
    expect(inner(slides)).toMatchObject({ kind: 'container', id: inner(deck)?.id });
    expect(keepIds(slides, model.parse(value).tree.blocks)).toBe(slides);
    expect(model.serialize({ blocks: slides })).toBe(value);
  });
});

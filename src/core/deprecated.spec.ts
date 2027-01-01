import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectDeprecatedOnce } from '../../test/helpers/deprecation';
import { blockBuilder } from '../../test/fixtures/text-types/block-builder';
import { createTextTypeRegistry, defineTextType } from '../core';
import type { TextType } from '../core';
import { registerTextType } from '../default-registry';
import { plain } from '../types/plain';
import * as entry from '../index';
import * as core from './index';
import { deprecated, resetDeprecationWarnings } from './deprecated';
import { checkSyntax } from './format';

// The deprecations of 0.7.0 that the run time sees (docs/adr/0013-public-api-for-1.0.md, items 11, 12 and 18).

const spy = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

describe('deprecated()', () => {
  afterEach(() => resetDeprecationWarnings());

  it('warns once for a name, with what to do instead', () => {
    resetDeprecationWarnings();
    const warn = spy();
    deprecated('thing()', 'use other()');
    deprecated('thing()', 'use other()');
    deprecated('another()', 'use other()');
    expect(warn.mock.calls).toEqual([
      ['k-meleon: thing() is deprecated and is removed in 1.0.0: use other().'],
      ['k-meleon: another() is deprecated and is removed in 1.0.0: use other().'],
    ]);
    resetDeprecationWarnings();
    deprecated('thing()', 'use other()');
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('warns once for the copies of the core of a page', async () => {
    resetDeprecationWarnings();
    const warn = spy();
    deprecated('shared()', 'x');
    vi.resetModules();
    const copy = await import('./deprecated');
    expect(copy.deprecated).not.toBe(deprecated);
    copy.deprecated('shared()', 'x');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('is not public', () => {
    for (const module of [entry, core]) expect(Object.keys(module)).not.toContain('deprecated');
  });
});

describe('a text type named "source" (item 11)', () => {
  const name = 'a text type named "source"';
  const replacement = 'give the type another name (`km-editor--source` is the class of the source view)';
  const source: TextType = { ...plain, name: 'source' };

  it('is registered with a warning, as an object and as a loader', async () => {
    await expectDeprecatedOnce(name, replacement, () => registerTextType(source));
    await expectDeprecatedOnce(name, replacement, () => registerTextType('source', async () => source));
  });

  it('is warned of by a registry of its own, and by defineTextType()', async () => {
    const registry = createTextTypeRegistry();
    await expectDeprecatedOnce(name, replacement, () => registry.register(source));
    expect(registry.get('source')).toBe(source);
    await expectDeprecatedOnce(name, replacement, () => defineTextType(source));
  });

  it('is the only name warned of', () => {
    resetDeprecationWarnings();
    const warn = spy();
    createTextTypeRegistry().register({ ...plain, name: 'sources' });
    defineTextType({ ...plain, name: 'open-source' });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the comment rule (item 12)', () => {
  const name = 'the `comment` rule of a syntax (CommentBlockRule, EmbedContent)';
  const replacement = 'read and write the format in a `codec`';

  it('is warned of when a syntax that has one is compiled', async () => {
    await expectDeprecatedOnce(name, replacement, () => checkSyntax({ ...blockBuilder, syntax: { ...blockBuilder.syntax } }));
  });

  it('is warned of by defineTextType()', async () => {
    await expectDeprecatedOnce(name, replacement, () => defineTextType(blockBuilder));
  });

  it('is not warned of for a syntax without it', () => {
    resetDeprecationWarnings();
    const warn = spy();
    checkSyntax({ ...plain, syntax: { ...plain.syntax } } as TextType);
    expect(warn).not.toHaveBeenCalled();
  });
});

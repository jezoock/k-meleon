import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ProviderContext as AutocompleteProviderContext } from '../autocomplete';
import type { DataProvider, Dispose, EditorMethods, Entity, EditorPlugin, EditorProperties, PluginContext, ProviderContext, Suggestion } from './index';

// The types of the APIs that leave their experimental status in 0.6.0 (docs/adr/0012-stable-plugin-and-autocomplete-apis.md),
// as a host application writes against them. `npm run typecheck` is the test, under the settings of the repository and under
// `strict` (tsconfig.strict.json), as most applications compile: each `@ts-expect-error` must be an error under both. What
// the components take is in contracts.spec.ts: their declarations bring the components into the program, which are not strict.

describe('the stable APIs, as types', () => {
  it('let a setup be asynchronous, or answer with any thenable', () => {
    const thenable = {} as PromiseLike<Dispose>;
    const setups: EditorPlugin[] = [
      { name: 'async-disposer', setup: async () => () => undefined },
      { name: 'async-nothing', async setup() {} },
      { name: 'thenable', setup: () => thenable },
      { name: 'disposer', setup: () => () => undefined },
      { name: 'nothing', setup: () => undefined },
    ];
    // @ts-expect-error A setup resolves with a disposer or nothing.
    const wrong: EditorPlugin = { name: 'wrong', setup: async () => 42 };
    expect([...setups, wrong]).toHaveLength(6);
  });

  it('give a provider the reads of the editor only', () => {
    expectTypeOf<keyof ProviderContext>().toEqualTypeOf<
      'host' | 'textType' | 'mode' | 'readOnly' | 'selection' | 'getDocument' | 'textBefore' | 'textBetween' | 'is' | 'canExec' | 'canApply' | 'coordsAt' | 'onUpdate'
    >();
    expectTypeOf<AutocompleteProviderContext>().toEqualTypeOf<ProviderContext>();
    expectTypeOf<Parameters<NonNullable<DataProvider['connect']>>[0]>().toEqualTypeOf<ProviderContext>();
    // A plugin's context is one, so a test of a provider can give it.
    expectTypeOf<PluginContext>().toExtend<ProviderContext>();
    const connect = (context: ProviderContext) => [
      // @ts-expect-error setDecorations() is no read of the editor.
      context.setDecorations,
      // @ts-expect-error setAttributes() is no read of the editor.
      context.setAttributes,
      // @ts-expect-error mount() is no read of the editor.
      context.mount,
      // @ts-expect-error onKey() is no read of the editor.
      context.onKey,
      // @ts-expect-error apply() is no read of the editor.
      context.apply,
      // @ts-expect-error exec() is no read of the editor.
      context.exec,
    ];
    expect(connect).toBeTypeOf('function');
  });

  it('take any data of the host with a suggestion, and give it back as unknown', () => {
    interface User {
      name: string;
    }
    const user: User = { name: 'Léa' };
    const suggestions: Suggestion[] = [
      { id: '1', label: 'a', data: user },
      { id: '2', label: 'b', data: new Date() },
    ];
    // @ts-expect-error Narrow it before reading it.
    const read = () => suggestions[0].data.name;
    expect((suggestions[0].data as User).name).toBe('Léa');
    expect(read).toBeTypeOf('function');
  });

  it('have in the contracts of the editor the plugins and the entities the component has', () => {
    expectTypeOf<EditorProperties['plugins']>().toEqualTypeOf<readonly EditorPlugin[]>();
    expectTypeOf<EditorMethods['getEntities']>().toEqualTypeOf<() => Promise<Entity[]>>();
  });
});

import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { EditorPlugin, TextType } from '../../core';
import { defineBlockType, getBlockTypeRegistry } from '../../core/blocks';
import { registerTextType } from '../../default-registry';
import { characterNames, createAutocomplete, staticSource } from '../../autocomplete';
import { markdown } from '../../types/markdown';
import { mount, nextFrame } from '../../../test/helpers/browser';
import { contentOf, item, itemsOf, mountBuilder, rootList, settle, texts } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';

// The plugins of the host in the block builder, and its entities (KM-43): `builder.plugins` reaches the editor of every text
// block, existing, new, nested and drawn again; one plugin object serves them all; its keys and its choices go with the keys
// and the history of the builder; and `getEntities()` lists the mentions of the whole page from the model.

type Editor = HTMLKmEditorElement;
type List = HTMLDsSuggestionsElement;

const listOf = (editor: Element) => editor.querySelector<List>('.km-editor__overlay ds-suggestions.km-autocomplete');
const labelsOf = (editor: Element) =>
  listOf(editor)?.open ? Array.from(listOf(editor)?.querySelectorAll('.ds-suggestions__label') ?? [], label => label.textContent) : ([] as (string | null)[]);
// The next animation frame before a poll: the list draws at one, which WebKit in CI can give up to 2 s late (KM-43).
const shows = async (editor: Element, ...names: string[]) => {
  await nextFrame();
  await expect.poll(() => !!listOf(editor)?.classList.contains('--placed') && labelsOf(editor)).toEqual(names);
};
const closed = async (editor: Element) => {
  await nextFrame();
  await expect.poll(() => labelsOf(editor)).toEqual([]);
};

const block = (text: string, textType = 'markdown', type = 'paragraph') =>
  `<!-- km:${type}${textType === 'plain' ? '' : ` {"textType":"${textType}"}`} -->\n${text}\n<!-- /km:${type} -->`;
const inside = (type: string, ...blocks: string[]) => `<!-- km:${type} -->\n${blocks.join('\n')}\n<!-- /km:${type} -->`;

/** Every editor of a builder, in the order of the page. */
const editorsOf = (builder: Builder) => Array.from(builder.querySelectorAll<Editor>('km-editor'));

const PEOPLE = [
  { id: '42', label: 'Léa Martin' },
  { id: '7', label: 'Léon Durand' },
];
const mentions = () => createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: staticSource(PEOPLE) }] });

/** A plugin that keeps a count of the editors it runs in. */
const counting = (name = 'counting') => {
  const seen = { setups: 0, running: new Set<HTMLElement>() };
  const plugin: EditorPlugin = {
    name,
    setup: context => {
      seen.setups++;
      const host = context.host;
      seen.running.add(host);
      return () => void seen.running.delete(host);
    },
  };
  return { plugin, seen };
};

/** The editors run the plugins: the type of each is loaded, and its engine is the one of the type. */
const running = (builder: Builder, seen: ReturnType<typeof counting>['seen']) => expect.poll(() => editorsOf(builder).every(editor => seen.running.has(editor))).toBe(true);

/** Gives a builder plugins, and waits until it has drawn: its editors have them then. */
const give = async (builder: Builder, ...plugins: EditorPlugin[]) => {
  builder.plugins = plugins;
  await expect.poll(() => editorsOf(builder).every(editor => editor.plugins.length === plugins.length && editor.plugins.every((plugin, i) => plugin === plugins[i]))).toBe(true);
  await nextFrame();
};

const consoleCalls = (method: 'warn' | 'error') => {
  const spy = vi.spyOn(console, method).mockImplementation(() => undefined);
  onTestFinished(() => spy.mockRestore());
  return () => spy.mock.calls.map(call => String(call[0]));
};

/** Types `@lé` at the end of an editor, and chooses the first suggestion. */
const mention = async (editor: Editor) => {
  await editor.setFocus({ at: 'end' });
  await userEvent.keyboard(' @lé');
  await shows(editor, 'Léa Martin', 'Léon Durand');
  await userEvent.keyboard('{Enter}');
  await closed(editor);
};

const undo = () => userEvent.keyboard('{Control>}z{/Control}');

describe('km-block-builder: plugins', () => {
  it('gives them to the editor of every text block: existing, in containers, new and added by code', async () => {
    const { plugin, seen } = counting();
    const builder = await mount<Builder>('<km-block-builder></km-block-builder>');
    builder.plugins = [plugin];
    builder.value = [block('One'), inside('columns', inside('column', block('Left')), inside('column', block('Right'))), inside('quote', block('Quoted'))].join('\n');
    await settle(builder);
    expect(editorsOf(builder)).toHaveLength(4);
    await running(builder, seen);
    for (const editor of editorsOf(builder)) expect(editor.plugins).toEqual([plugin]);
    // A block the user adds: Enter at the end of the first one.
    await editorsOf(builder)[0].setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}Two');
    await settle(builder);
    expect(editorsOf(builder)).toHaveLength(5);
    await running(builder, seen);
    // Blocks of a value set afterwards.
    builder.value = [block('a'), block('b', 'plain')].join('\n');
    await settle(builder);
    await running(builder, seen);
    expect(seen.running.size).toBe(2);
  });

  it('updates every editor with a new array, and does nothing for the same objects in a new array', async () => {
    const first = counting('first');
    const second = counting('second');
    const builder = await mountBuilder([block('One'), block('Two')].join('\n'));
    builder.plugins = [first.plugin];
    await running(builder, first.seen);
    const setups = first.seen.setups;
    builder.plugins = [first.plugin];
    await nextFrame();
    await nextFrame();
    expect(first.seen.setups).toBe(setups);
    expect(first.seen.running.size).toBe(2);
    builder.plugins = [first.plugin, second.plugin];
    await running(builder, second.seen);
    await running(builder, first.seen);
    builder.plugins = [second.plugin];
    await expect.poll(() => first.seen.running.size).toBe(0);
    expect(second.seen.running.size).toBe(2);
    builder.plugins = [];
    await expect.poll(() => second.seen.running.size).toBe(0);
  });

  it('runs one autocompletion in every block, one after the other, each with its own list', async () => {
    const builder = await mountBuilder([block('One'), inside('quote', block('Two'))].join('\n'));
    await give(builder, mentions());
    const [first, second] = editorsOf(builder);
    await mention(first);
    await mention(second);
    await settle(builder);
    expect(builder.value).toBe([block('One [@Léa Martin](km:user/42)'), inside('quote', block('Two [@Léa Martin](km:user/42)'))].join('\n'));
    expect(listOf(first)).not.toBe(listOf(second));
  });

  it('puts them before those of the text type of the block', async () => {
    const order: string[] = [];
    const logging = (name: string): EditorPlugin => ({
      name,
      setup: context => {
        context.onKey('Enter', () => {
          order.push(name);
          return false;
        });
      },
    });
    const kind = 'plugin-order';
    registerTextType({ ...markdown, name: kind, plugins: [logging('type')] } as TextType);
    const registry = getBlockTypeRegistry();
    if (!registry.has('ordered')) registry.register(defineBlockType({ name: 'ordered', label: 'Ordered', text: { defaultType: kind, types: [kind] } }));
    const builder = await mountBuilder('<!-- km:ordered -->\nOne\n<!-- /km:ordered -->');
    await give(builder, logging('host'));
    const editor = editorsOf(builder)[0];
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}');
    expect(order).toEqual(['host', 'type']);
  });

  it('their list takes Enter, Escape and the arrows before the builder; then the keys are the builder’s again', async () => {
    const builder = await mountBuilder([block('Hi'), block('Next')].join('\n'));
    await give(builder, mentions());
    const editor = editorsOf(builder)[0];
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard(' @l');
    await shows(editor, 'Léa Martin', 'Léon Durand');
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(() => listOf(editor)?.querySelector('.--active .ds-suggestions__label')?.textContent).toBe('Léon Durand');
    expect(document.activeElement).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('{ArrowUp}{Escape}');
    await closed(editor);
    expect(document.activeElement).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('é');
    await shows(editor, 'Léa Martin', 'Léon Durand');
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['Hi @Léa Martin ', 'Next']);
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toHaveLength(3);
  });

  it('a plugin that returns false for Enter leaves the split of a block to the builder', async () => {
    const enter = vi.fn(() => false);
    const builder = await mountBuilder([block('Hi'), block('Next')].join('\n'));
    await give(builder, { name: 'listening', setup: context => void context.onKey('Enter', enter) });
    await editorsOf(builder)[0].setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    await userEvent.keyboard('Two');
    await settle(builder);
    expect(texts(builder)).toEqual(['Hi', 'Two', 'Next']);
    expect(enter).toHaveBeenCalledTimes(1);
  });

  it('a choice is one step of the history of the builder, and Undo gives back the typed query', async () => {
    const builder = await mountBuilder(block('Hi'));
    await give(builder, mentions());
    const editor = editorsOf(builder)[0];
    await mention(editor);
    await settle(builder);
    expect(builder.value).toBe(block('Hi [@Léa Martin](km:user/42)'));
    await undo();
    await settle(builder);
    expect(builder.value).toBe(block('Hi @lé'));
    await closed(editor);
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await settle(builder);
    expect(builder.value).toBe(block('Hi [@Léa Martin](km:user/42)'));
  });

  it('the "/" menu and their list do not fight', async () => {
    const commands = createAutocomplete({
      name: 'commands',
      triggers: [{ pattern: new RegExp('^/(?<query>le\\w*)$'), insert: 'text', provider: staticSource(['lettrine']) }],
    });
    const builder = await mountBuilder(block(''));
    await give(builder, commands, mentions());
    const editor = editorsOf(builder)[0];
    await editor.setFocus({ at: 'end' });
    // "/" alone: the menu of the builder, which the mentions leave alone.
    await userEvent.keyboard('/');
    await expect.poll(() => builder.querySelector('.km-block-builder__slash')).not.toBeNull();
    // "/le": the list of the plugin; the menu of the builder closes, and the combobox is the list's.
    await userEvent.keyboard('le');
    await shows(editor, 'lettrine');
    await expect.poll(() => builder.querySelector('.km-block-builder__slash')).toBeNull();
    expect(contentOf(item(builder, 0))?.getAttribute('aria-controls')).toBe(listOf(editor)?.listId);
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['lettrine ']);
  });

  it('a trigger that cannot open in a block is told once for the plugin, not once for each block', async () => {
    const warnings = consoleCalls('warn');
    const builder = await mountBuilder([block('a', 'plain'), block('b', 'plain'), block('c', 'plain')].join('\n'));
    await give(builder, mentions(), createAutocomplete({ name: 'cast', triggers: [characterNames({ names: ['June'] })] }));
    for (const editor of editorsOf(builder)) {
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard(' @le');
      await nextFrame();
      expect(labelsOf(editor)).toEqual([]);
    }
    expect(warnings().filter(message => message.includes('inserts entities'))).toHaveLength(1);
    expect(warnings().filter(message => message.includes('no such textblock'))).toHaveLength(1);
  });

  it('a plugin the editors refuse is told once, not once for each block', async () => {
    const errors = consoleCalls('error');
    const { plugin, seen } = counting();
    const bad = { name: 'bad', keymap: { 'Ctlr-x': 'bold' } } as EditorPlugin;
    const builder = await mountBuilder([block('a'), block('b'), block('c')].join('\n'));
    builder.plugins = [bad, plugin];
    await running(builder, seen);
    expect(errors().filter(message => message.startsWith('k-meleon: the plugin "bad" was refused:'))).toHaveLength(1);
  });

  it('suggests the characters of a screenplay block', async () => {
    const script = 'JUNE\nHi.\n\nThey wait.';
    const builder = await mountBuilder(block(script, 'screenplay'));
    const editor = editorsOf(builder)[0];
    await expect.poll(() => editor.classList.contains('km-editor--screenplay')).toBe(true);
    await give(builder, createAutocomplete({ triggers: [characterNames()] }));
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}{Enter}j');
    await shows(editor, 'JUNE');
    await userEvent.keyboard('{Enter}{Enter}Bye.');
    await settle(builder);
    expect(builder.value).toBe(block(`${script}\n\nJUNE\nBye.`, 'screenplay'));
  });
});

describe('km-block-builder: the characters of the page', () => {
  /** The editors of the screenplay blocks, once their type is loaded, with `characterNames()`. */
  const screenplays = async (builder: Builder) => {
    const editors = () => editorsOf(builder).filter(editor => editor.type === 'screenplay');
    await expect.poll(() => editors().every(editor => editor.classList.contains('km-editor--screenplay'))).toBe(true);
    return editors();
  };
  const cast = () => createAutocomplete({ triggers: [characterNames()] });

  it('suggests the characters of every screenplay block, in containers too, and drops one another block no longer has', async () => {
    const builder = await mountBuilder(
      [block('NORA\nHi.', 'screenplay'), block('NOBODY\nNot a script.'), inside('quote', block('NEIL\nNo.', 'screenplay')), block('They wait.', 'screenplay')].join('\n'),
    );
    const [first, quoted, last] = await screenplays(builder);
    await give(builder, cast());
    await last.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}{Enter}n');
    // As often: the first to speak in the page, first.
    await shows(last, 'NORA', 'NEIL');
    // Renamed in its block, by the user.
    await first.setFocus({ at: 'start' });
    await userEvent.keyboard('{Shift>}{End}{/Shift}ada');
    await settle(builder);
    await last.setFocus({ at: 'end' });
    await userEvent.keyboard('e');
    await shows(last, 'NEIL');
    await userEvent.keyboard('{Backspace}');
    await shows(last, 'NEIL');
    // Changed while the caret stays in the cue (an editor of another block tells the builder of a new text).
    quoted.dispatchEvent(new CustomEvent('kmInput', { bubbles: true, detail: { value: 'NADIA\nNo.' } }));
    await userEvent.keyboard('a');
    await shows(last, 'NADIA');
  });

  it('reads a block whose editor is not there, from the model', async () => {
    const builder = await mountBuilder([block('NORA\nHi.', 'screenplay'), block('They wait.', 'screenplay')].join('\n'));
    const [first, last] = await screenplays(builder);
    await give(builder, cast());
    first.remove();
    await last.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}{Enter}n');
    await shows(last, 'NORA');
  });
});

describe('km-block-builder: getEntities()', () => {
  const lea = '[@Léa](km:user/42)';
  const paul = '[@Paul](km:user/9)';
  const tag = '[#design](km:tag/design)';
  const value = [
    block(`${lea} and ${paul}`),
    inside('columns', inside('column', block(tag)), inside('column', block('<p><span data-km-entity="page" data-id="p1">Plan</span></p>', 'html'))),
    // The default type has no entity: the source is text.
    block(lea, 'plain'),
    inside('quote', block(`Again ${lea}`)),
    '<!-- km:acme/gallery -->\n[@Hidden](km:user/1)\n<!-- /km:acme/gallery -->',
    block('[@Gone](km:user/2)', 'not-registered'),
  ].join('\n');
  const expected = [
    { kind: 'user', id: '42', label: '@Léa' },
    { kind: 'user', id: '9', label: '@Paul' },
    { kind: 'tag', id: 'design', label: '#design' },
    { kind: 'page', id: 'p1', label: 'Plan' },
    { kind: 'user', id: '42', label: '@Léa' },
  ];

  it('lists the entities of the whole page in order, before its editors are loaded and after', async () => {
    const builder = await mount<Builder>('<km-block-builder></km-block-builder>');
    builder.value = value;
    // At once: the model holds them, whether an editor is drawn or not.
    expect(await builder.getEntities()).toEqual(expected);
    await settle(builder);
    expect(await builder.getEntities()).toEqual(expected);
  });

  it('follows what the user writes and chooses', async () => {
    const builder = await mountBuilder(block('Hi'));
    await give(builder, mentions());
    expect(await builder.getEntities()).toEqual([]);
    await mention(editorsOf(builder)[0]);
    expect(await builder.getEntities()).toEqual([{ kind: 'user', id: '42', label: '@Léa Martin' }]);
    await undo();
    await settle(builder);
    expect(await builder.getEntities()).toEqual([]);
    expect(itemsOf(rootList(builder))).toHaveLength(1);
  });
});

import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { DataProvider, SearchOptions, Suggestion, TextType } from '../core';
import { defineBlockType, getBlockTypeRegistry } from '../core/blocks';
import { registerTextType } from '../default-registry';
import { accessibleNode, clipboardEvent, compose, emulateMedia, hasAccessibilityTree, hasChromiumInput, mount, nextFrame } from '../../test/helpers/browser';
import { contentOf, item, mountBuilder, settle, texts } from '../../test/helpers/block-builder';
import { markdown } from '../types/markdown';
import { createAutocomplete } from './index';

// The autocompletion in a browser (KM-42, docs/guides/autocomplete.md): `createAutocomplete()` on <km-editor> and in a block of
// <km-block-builder>, with the list of dot-stash (`<ds-suggestions>`): its keys, the pointer, its ARIA attributes, its placement,
// the providers (synchronous, late, out of order, failing), the choice and its history, and its life (read-only, source view,
// plugins taken away, two editors). The tests hold in Chromium, Firefox and WebKit.

type Editor = HTMLKmEditorElement;
type List = HTMLDsSuggestionsElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
/**
 * `vi.waitFor()` once the next animation frame came: the editor and the list draw at a frame, which WebKit in CI can give up to
 * 2 s late, later than the whole of a `waitFor` (KM-43). The frame is waited for, not raced against the clock.
 */
const eventually = async <T>(check: () => T | Promise<T>, options?: { timeout?: number }): Promise<T> => {
  await nextFrame();
  return vi.waitFor(check, options);
};
const listOf = (editor: Element) => editor.querySelector<List>('.km-editor__overlay ds-suggestions.km-autocomplete');
const optionsOf = (editor: Element) => Array.from(listOf(editor)?.querySelectorAll<HTMLElement>('.ds-suggestions__option') ?? []);
const labelsOf = (editor: Element) => optionsOf(editor).map(option => option.querySelector('.ds-suggestions__label')?.textContent);
/** Whether the list is open, shows options and is placed next to the text (it takes keys then). */
const isOpen = (editor: Element) => !!listOf(editor)?.open && optionsOf(editor).length > 0 && !!listOf(editor)?.classList.contains('--placed');
const activeLabel = (editor: Element) => listOf(editor)?.querySelector('.ds-suggestions__option.--active .ds-suggestions__label')?.textContent;
const messageOf = (editor: Element) => listOf(editor)?.querySelector('.ds-suggestions__message')?.textContent ?? null;

const PEOPLE: Suggestion[] = [
  { id: '42', label: 'Léa Martin', description: 'Design' },
  { id: '7', label: 'Léon Durand', description: 'Sales' },
  { id: '9', label: 'Paul Roux' },
];

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** The suggestions with a word that starts with the query, accents aside. */
const matching = (list: readonly Suggestion[], query: string) => list.filter(entry => ` ${fold(entry.label)}`.includes(` ${fold(query)}`));

/** A synchronous provider over a list. */
const people = (list: readonly Suggestion[] = PEOPLE): DataProvider => ({ search: query => matching(list, query) });

/** An asynchronous provider whose answers the test gives, query by query, in any order. */
const deferred = (list: readonly Suggestion[] = PEOPLE) => {
  const pending: { query: string; signal: AbortSignal; resolve: () => void }[] = [];
  const provider: DataProvider = {
    search: (query: string, { signal }: SearchOptions) =>
      new Promise<readonly Suggestion[]>(resolve => {
        pending.push({ query, signal, resolve: () => resolve(matching(list, query)) });
      }),
  };
  const answer = (query: string) => {
    const index = pending.findIndex(entry => entry.query === query);
    if (index < 0) throw new Error(`no search of "${query}"`);
    pending.splice(index, 1)[0].resolve();
  };
  return { provider, pending, answer };
};

const editorOf = async (value = 'Hi', attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" ${attributes}></km-editor>`);
  await eventually(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  if (value) await editor.setValue(value);
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

const mentions = (provider: DataProvider = people(), more = {}) => createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider, ...more }] });

const consoleErrors = () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(() => spy.mockRestore());
  return () => spy.mock.calls.map(call => String(call[0]));
};

const undo = () => userEvent.keyboard('{Control>}z{/Control}');
const redo = () => userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');

/** The color a system color (`CanvasText`, `HighlightText`) is in the page now. */
const systemColor = (name: string) => {
  const probe = Object.assign(document.createElement('span'), { textContent: 'x' });
  probe.style.color = name;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
};

describe('createAutocomplete: a mention', () => {
  it('@lé shows the list; the arrows move in it; Enter inserts the entity, in the Markdown value', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @lé');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']);
    expect(activeLabel(editor)).toBe('Léa Martin');
    // What matches the query is marked, accents aside. The list draws it at the next animation frame, which WebKit in CI can
    // give more than a second late (no frame in the whole of a `waitFor`, the list already given the mark): it is waited for,
    // not raced against the clock. The value and the query with the mark: a failure then says where the last letter stopped.
    const asked = performance.now();
    await nextFrame();
    const waited = performance.now() - asked;
    if (waited > 500) console.warn(`The next animation frame came after ${waited.toFixed(0)} ms.`);
    await eventually(() =>
      expect({
        value: editor.value,
        query: editor.querySelector('.km-autocomplete-query')?.textContent,
        mark: listOf(editor)?.querySelector('.ds-suggestions__mark')?.textContent,
      }).toEqual({ value: 'Hi @lé', query: '@lé', mark: 'Lé' }),
    );
    await userEvent.keyboard('{ArrowDown}');
    expect(activeLabel(editor)).toBe('Léon Durand');
    // The arrows stop at the ends.
    await userEvent.keyboard('{ArrowDown}');
    expect(activeLabel(editor)).toBe('Léon Durand');
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42)');
    expect(content(editor).textContent).toBe('Hi @Léa Martin ');
    expect(listOf(editor)?.open).toBe(false);
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    expect(await editor.getEntities()).toEqual([{ kind: 'user', id: '42', label: '@Léa Martin' }]);
    // The caret is after the space: typing goes on.
    await userEvent.keyboard('x');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42) x');
  });

  it('opens at the start of a word only, follows the query, and closes when it is no query any more', async () => {
    const editor = await editorOf('mail lea');
    editor.plugins = [mentions()];
    await userEvent.keyboard('@');
    expect(listOf(editor)?.open ?? false).toBe(false);
    await userEvent.keyboard(' @');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand', 'Paul Roux']);
    await userEvent.keyboard('p');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Paul Roux']));
    // A space ends a query without spaces; Backspace brings it back.
    await userEvent.keyboard(' ');
    expect(listOf(editor)?.open).toBe(false);
    await userEvent.keyboard('{Backspace}');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    // No suggestion: no list, and Enter is a new paragraph.
    await userEvent.keyboard('zz');
    await eventually(() => expect(isOpen(editor)).toBe(false));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('mail lea@ @pzz');
  });

  it('a click or a tap chooses, and the focus stays in the text', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.click(optionsOf(editor)[1]);
    expect(editor.value).toBe('Hi [@Léon Durand](km:user/7)');
    expect(document.activeElement).toBe(content(editor));
    await userEvent.keyboard('!');
    expect(editor.value).toBe('Hi [@Léon Durand](km:user/7) !');
  });

  it('Escape closes it and keeps the text; it stays closed until the query changes', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Escape}');
    expect(listOf(editor)?.open).toBe(false);
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    // The caret moves in the query: still closed.
    await userEvent.keyboard('{ArrowLeft}{ArrowRight}');
    expect(listOf(editor)?.open).toBe(false);
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Escape}{Enter}x');
    expect(editor.value).toBe('Hi @lé\n\nx');
  });

  it('Tab chooses too, unless the trigger says no', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Tab}');
    expect(editor.value).toBe('Hi [@Paul Roux](km:user/9)');
    editor.plugins = [mentions(people(), { tabChooses: false })];
    await userEvent.keyboard('@pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [@Paul Roux](km:user/9) [@Paul Roux](km:user/9)');
  });

  it('adds a space after the choice, but before a space or a punctuation mark', async () => {
    const editor = await editorOf('a b');
    editor.plugins = [mentions()];
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('{ArrowRight}{ArrowRight}@pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('a [@Paul Roux](km:user/9) b');
    await editor.setValue('a b');
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('{ArrowRight} @pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('a [@Paul Roux](km:user/9) b');
    await editor.setValue('Hi .');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{ArrowLeft}@pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [@Paul Roux](km:user/9).');
  });

  it('is one undo step: Undo gives back the query typed, closed; Redo the entity', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @lé');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42)');
    await undo();
    expect(editor.value).toBe('Hi @lé');
    await nextFrame();
    expect(listOf(editor)?.open).toBe(false);
    await redo();
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42)');
    await undo();
    await undo();
    expect(editor.value).toBe('Hi');
  });

  it('tells kmInput as an edit of the user', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    const inputs: string[] = [];
    editor.addEventListener('kmInput', () => inputs.push(editor.value));
    await userEvent.keyboard(' @pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    inputs.length = 0;
    await userEvent.keyboard('{Enter}');
    expect(inputs).toEqual(['Hi [@Paul Roux](km:user/9)']);
  });

  it('opens neither in inline code nor in a code block', async () => {
    const editor = await editorOf('```\nx\n```');
    editor.plugins = [mentions()];
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard(' @l');
    await nextFrame();
    expect(isOpen(editor)).toBe(false);
    await editor.setValue('a `b` c');
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight} @l');
    await nextFrame();
    expect(editor.value).toBe('a `b @l` c');
    expect(isOpen(editor)).toBe(false);
  });
});

describe('createAutocomplete: the data of a suggestion', () => {
  it('is given back to onChoose as it is, whatever it is: the same object, not a copy (ADR 0012)', async () => {
    class Account {
      constructor(readonly since: Date) {}
    }
    const data = new Account(new Date());
    const chosen: unknown[] = [];
    const editor = await editorOf('');
    editor.plugins = [mentions(people([{ id: '42', label: 'Léa Martin', data }]), { onChoose: (suggestion: Suggestion) => chosen.push(suggestion.data) })];
    await userEvent.keyboard('@lé');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    await eventually(() => expect(chosen).toHaveLength(1));
    expect(chosen[0]).toBe(data);
  });
});

describe('createAutocomplete: accessibility', () => {
  it('makes the text a combobox that points to the list and its active option while it is open, and gives its role back', async () => {
    const editor = await editorOf('', 'label="Message"');
    const text = content(editor);
    expect(text.getAttribute('role')).toBe('textbox');
    expect(text.getAttribute('aria-multiline')).toBe('true');
    editor.plugins = [mentions()];
    await userEvent.keyboard('@l');
    await eventually(() => expect(text.getAttribute('aria-activedescendant')).toBeTruthy());
    expect(text.getAttribute('role')).toBe('combobox');
    expect(text.getAttribute('aria-expanded')).toBe('true');
    expect(text.getAttribute('aria-autocomplete')).toBe('list');
    expect(text.getAttribute('aria-haspopup')).toBe('listbox');
    expect(text.hasAttribute('aria-multiline')).toBe(false);
    const listbox = document.getElementById(text.getAttribute('aria-controls') as string);
    expect(listbox?.getAttribute('role')).toBe('listbox');
    expect(listOf(editor)?.contains(listbox as Node)).toBe(true);
    const active = () => document.getElementById(text.getAttribute('aria-activedescendant') as string);
    expect(active()?.getAttribute('role')).toBe('option');
    expect(active()?.getAttribute('aria-selected')).toBe('true');
    expect(active()?.textContent).toContain('Léa Martin');
    await userEvent.keyboard('{ArrowDown}');
    await eventually(() => expect(active()?.textContent).toContain('Léon Durand'));
    if (hasAccessibilityTree) {
      const node = await accessibleNode('.km-editor__content');
      expect(node?.role).toBe('combobox');
      expect(node?.name).toBe('Message');
      expect(node?.properties.expanded).toBe(true);
    }
    await userEvent.keyboard('{Escape}');
    expect(text.getAttribute('role')).toBe('textbox');
    expect(text.getAttribute('aria-multiline')).toBe('true');
    for (const name of ['aria-expanded', 'aria-controls', 'aria-activedescendant', 'aria-autocomplete', 'aria-haspopup']) expect(text.hasAttribute(name), name).toBe(false);
  });

  it('takes its texts from the labels of the editor', async () => {
    const editor = await editorOf();
    editor.labels = { autocompleteList: 'Personnes', autocompleteCount: '{count} personnes', autocompleteCountOne: '{count} personne' };
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await eventually(() => expect(listOf(editor)?.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe('Personnes'));
    await eventually(() => expect(listOf(editor)?.querySelector('.ds-suggestions__status')?.textContent).toBe('2 personnes'), { timeout: 3000 });
  });
});

describe('createAutocomplete: providers', () => {
  it('waits for a late answer: says it is loading after a while, drops an answer out of order, aborts what is of no use', async () => {
    const { provider, pending, answer } = deferred();
    const editor = await editorOf();
    editor.plugins = [mentions(provider, { debounce: 0 })];
    await userEvent.keyboard(' @l');
    // `@` alone asked for everything; `l` aborted that request.
    expect(pending.map(entry => [entry.query, entry.signal.aborted])).toEqual([
      ['', true],
      ['l', false],
    ]);
    await eventually(() => expect(messageOf(editor)).toBe('Loading…'), { timeout: 3000 });
    await userEvent.keyboard('é');
    expect(pending.map(entry => [entry.query, entry.signal.aborted])).toEqual([
      ['', true],
      ['l', true],
      ['lé', false],
    ]);
    // The answers of the requests aborted, when they come, are dropped.
    answer('lé');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    answer('l');
    await nextFrame();
    expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']);
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42)');
  });

  it('asks an asynchronous provider at once when the list opens, then once the user pauses, and keeps its answers', async () => {
    const { provider, pending, answer } = deferred();
    const editor = await editorOf();
    editor.plugins = [mentions(provider, { debounce: 200 })];
    await userEvent.keyboard(' @');
    expect(pending.map(entry => entry.query)).toEqual(['']);
    answer('');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('lé');
    expect(pending.map(entry => entry.query)).toEqual([]);
    await eventually(() => expect(pending.map(entry => entry.query)).toEqual(['lé']));
    answer('lé');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    // Back to the first query: answered from the cache, without asking.
    await userEvent.keyboard('{Backspace}{Backspace}');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand', 'Paul Roux']));
    await nextFrame();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(pending.filter(entry => entry.query === '')).toEqual([]);
  });

  it('shows "No suggestions" for an empty answer with showEmpty, and nothing without', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions(people(), { showEmpty: true })];
    await userEvent.keyboard(' @zz');
    await eventually(() => expect(messageOf(editor)).toBe('No suggestions'));
    expect(content(editor).getAttribute('aria-expanded')).toBe('true');
    expect(content(editor).hasAttribute('aria-activedescendant')).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi @zz');
  });

  it('a provider that throws or rejects empties the list, is told once on the console, and the editor goes on', async () => {
    const errors = consoleErrors();
    const editor = await editorOf();
    let calls = 0;
    const failing: DataProvider = {
      search: () => {
        calls++;
        if (calls % 2) throw new Error('down');
        return Promise.reject(new Error('still down'));
      },
    };
    editor.plugins = [mentions(failing, { debounce: 0 })];
    await userEvent.keyboard(' @l');
    await userEvent.keyboard('é');
    await nextFrame();
    // `@`, `@l`, `@lé`.
    expect(calls).toBe(3);
    expect(isOpen(editor)).toBe(false);
    expect(errors().filter(message => message.includes('autocompletion'))).toHaveLength(1);
    await userEvent.keyboard('{Enter}x');
    expect(editor.value).toBe('Hi @lé\n\nx');
  });

  it('leaves out the suggestions that cannot make an entity, and shows text as text', async () => {
    const editor = await editorOf();
    const answers = [
      { id: '', label: 'No id' },
      { id: '1', label: 'x'.repeat(300) },
      { id: '2', label: '<b>Bold</b>\nwrapped' },
      { id: '2', label: 'Again' },
      { id: 3, label: 'A number' },
      null,
    ] as unknown as Suggestion[];
    editor.plugins = [mentions({ search: () => answers })];
    await userEvent.keyboard(' @');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    expect(labelsOf(editor)).toEqual(['<b>Bold</b> wrapped', 'A number']);
    expect(listOf(editor)?.querySelector('b')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(await editor.getEntities()).toEqual([{ kind: 'user', id: '2', label: '@<b>Bold</b> wrapped' }]);
  });
});

describe('createAutocomplete: triggers', () => {
  const TAGS: Suggestion[] = [
    { id: 'design', label: 'design' },
    { id: 'dev', label: 'dev' },
  ];
  const PAGES: Suggestion[] = [
    { id: 'p1', label: 'Projet Alpha' },
    { id: 'p2', label: 'Projet Beta' },
  ];

  it('a text with two spaces follows the whitespace rule of the text type, as typed text: one in the value of the html type', async () => {
    const editor = await mount<Editor>('<km-editor type="html"></km-editor>');
    await eventually(() => expect(editor.classList.contains('km-editor--html')).toBe(true));
    await editor.setFocus({ at: 'end' });
    // Typed: two in the document, one in the value.
    await userEvent.keyboard('a  b');
    expect((await editor.getDocument()).content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'a  b' }] }]);
    expect(editor.value).toBe('<p>a b</p>');
    // Inserted by a choice: the same.
    await editor.setValue('');
    editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', insert: 'text', space: false, provider: { search: () => [{ id: '1', label: 'c  d' }] } }] })];
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('@');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect((await editor.getDocument()).content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: '@c  d' }] }]);
    expect(editor.value).toBe('<p>@c d</p>');
  });

  it('two triggers in one plugin: a mention and a tag inserted as text', async () => {
    const editor = await editorOf();
    editor.plugins = [
      createAutocomplete({
        triggers: [
          { trigger: '@', kind: 'user', provider: people() },
          { trigger: '#', insert: 'text', provider: people(TAGS) },
        ],
      }),
    ];
    await userEvent.keyboard(' #de');
    await eventually(() => expect(labelsOf(editor)).toEqual(['design', 'dev']));
    await userEvent.keyboard('{ArrowDown}{Enter}@pa');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Paul Roux']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi #dev [@Paul Roux](km:user/9)');
  });

  it('a pair: [[ opens it with spaces in the query, and a choice replaces the closing after the caret', async () => {
    const editor = await editorOf();
    editor.plugins = [createAutocomplete({ triggers: [{ trigger: '[[', close: ']]', kind: 'page', provider: people(PAGES) }] })];
    // `[[` types one `[`.
    await userEvent.keyboard(' [[[[projet b');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Projet Beta']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [Projet Beta](km:page/p2)');
    await editor.setValue('See ]].');
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}[[[[al');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Projet Alpha']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('See [Projet Alpha](km:page/p1).');
  });

  it('a pattern: its group is the query', async () => {
    const editor = await editorOf();
    const emoji = [
      { id: 'smile', label: '😄 smile' },
      { id: 'smirk', label: '😏 smirk' },
    ];
    editor.plugins = [
      createAutocomplete({
        triggers: [{ pattern: new RegExp('(?<!\\S):(?<query>[a-z]+)$'), insert: suggestion => suggestion.label.split(' ')[0], minLength: 2, provider: people(emoji) }],
      }),
    ];
    await userEvent.keyboard(' :s');
    await nextFrame();
    expect(isOpen(editor)).toBe(false);
    await userEvent.keyboard('mil');
    await eventually(() => expect(labelsOf(editor)).toEqual(['😄 smile']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi 😄');
  });

  it('a block: the whole text of a heading before the caret is the query; the choice adds no space', async () => {
    const editor = await editorOf('');
    const names = [
      { id: 'jo', label: 'JONATHAN' },
      { id: 'ma', label: 'MARIE' },
    ];
    editor.plugins = [createAutocomplete({ triggers: [{ block: 'heading', insert: 'text', provider: people(names) }] })];
    await userEvent.keyboard('Jo');
    await nextFrame();
    expect(isOpen(editor)).toBe(false);
    await userEvent.keyboard('{Enter}# m');
    await eventually(() => expect(labelsOf(editor)).toEqual(['MARIE']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Jo\n\n# MARIE');
    // What the choice left is no new opening.
    await nextFrame();
    expect(listOf(editor)?.open).toBe(false);
    await userEvent.keyboard('{Enter}x');
    expect(editor.value).toBe('Jo\n\n# MARIE\n\nx');
  });

  it('refuses options it cannot run, when it is created', () => {
    const provider = people();
    expect(() => createAutocomplete({ triggers: [] })).toThrow(TypeError);
    expect(() => createAutocomplete({ triggers: [{ trigger: '@', provider }] })).toThrow(/kind/);
    expect(() => createAutocomplete({ triggers: [{ trigger: '@', block: 'heading', kind: 'user', provider }] })).toThrow(/exactly one/);
    expect(() => createAutocomplete({ triggers: [{ trigger: 'a b', kind: 'user', provider }] })).toThrow(/without spaces/);
    expect(() => createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider, maxLength: 1000 }] })).toThrow(/maxLength/);
  });
});

describe('createAutocomplete: its life', () => {
  it('closes when the editor becomes read-only, and when it loses the focus', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    editor.readonly = true;
    // The editor makes its text read-only when it renders, at an animation frame (late in WebKit, at times: see above).
    await nextFrame();
    await vi.waitFor(() => expect(listOf(editor)?.open).toBe(false));
    expect(content(editor).getAttribute('role')).toBe('textbox');
    editor.readonly = false;
    await nextFrame();
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('é');
    expect(editor.value).toBe('Hi @lé');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    content(editor).blur();
    await eventually(() => expect(listOf(editor)?.open).toBe(false));
  });

  it('closes when read-only takes effect after the attribute, the list drawing at that moment', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await nextFrame();
    editor.readonly = true;
    // Asked to draw again after the editor was: Stencil then ends the editor's render, which makes the text read-only, only
    // once the list has drawn, later than the `readonly` attribute.
    (listOf(editor) as List).label = 'Other';
    await nextFrame();
    await vi.waitFor(() => expect(content(editor).getAttribute('contenteditable')).toBe('false'));
    await eventually(() => expect(listOf(editor)?.open).toBe(false));
    expect(content(editor).getAttribute('role')).toBe('textbox');
  });

  it('follows the caret in the query, and closes when it leaves it, or on a selection', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    // In the query still: the query is what is before the caret.
    await userEvent.keyboard('{ArrowLeft}');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand', 'Paul Roux']));
    await userEvent.keyboard('{ArrowLeft}');
    await eventually(() => expect(listOf(editor)?.open).toBe(false));
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await editor.exec('select-all');
    await eventually(() => expect(listOf(editor)?.open).toBe(false));
  });

  it('stops in the source view and when the plugins are taken away: no list, no attribute, no decoration left', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await editor.exec('toggle-source');
    await eventually(() => expect(editor.mode).toBe('source'));
    expect(listOf(editor)).toBeNull();
    await editor.exec('toggle-source');
    await eventually(() => expect(editor.mode).toBe('rich'));
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    editor.plugins = [];
    expect(listOf(editor)).toBeNull();
    expect(content(editor).getAttribute('role')).toBe('textbox');
    expect(content(editor).hasAttribute('aria-controls')).toBe(false);
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    await userEvent.keyboard('{Enter}x');
    expect(editor.value).toBe('Hi @lé\n\nx');
  });

  it('two editors with the same plugin share nothing', async () => {
    document.body.innerHTML = '<km-editor type="markdown"></km-editor><km-editor type="markdown"></km-editor>';
    const [one, two] = Array.from(document.querySelectorAll<Editor>('km-editor'));
    await Promise.all([one.componentOnReady(), two.componentOnReady()]);
    await eventually(() => expect(two.classList.contains('km-editor--markdown')).toBe(true));
    const plugin = mentions();
    one.plugins = [plugin];
    two.plugins = [plugin];
    await one.setFocus();
    await userEvent.keyboard('@l');
    await eventually(() => expect(isOpen(one)).toBe(true));
    expect(listOf(two)).toBeNull();
    const ids = optionsOf(one).map(option => option.id);
    await two.setFocus();
    await userEvent.keyboard('@l');
    await eventually(() => expect(isOpen(two)).toBe(true));
    expect(listOf(one)?.open).toBe(false);
    expect(optionsOf(two).some(option => ids.includes(option.id))).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(two.value).toBe('[@Léa Martin](km:user/42)');
    expect(one.value).toBe('@l');
  });
});

describe('createAutocomplete: on typing only', () => {
  it('a paste that ends with a trigger opens no list: Enter after it is a new line', async () => {
    const editor = await editorOf('');
    editor.plugins = [mentions()];
    const data = new DataTransfer();
    data.setData('text/plain', 'thanks @lé');
    content(editor).dispatchEvent(clipboardEvent('paste', data));
    await nextFrame();
    expect(editor.value).toBe('thanks @lé');
    expect(listOf(editor)?.open ?? false).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(editor.value).not.toContain('km:user');
    expect(content(editor).children).toHaveLength(2);
  });

  it('undo after Escape opens no list, nor a forward Delete that leaves a trigger before the caret', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    // A pause: the next character is an undo step of its own.
    await new Promise(resolve => setTimeout(resolve, 700));
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Escape}');
    await undo();
    expect(editor.value).toBe('Hi @l');
    await nextFrame();
    expect(listOf(editor)?.open).toBe(false);
    // "@l" then a space and more: the caret after "@l", Delete takes the space.
    await editor.setValue('Hi @l zz');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{Delete}');
    expect(editor.value).toBe('Hi @lzz');
    await nextFrame();
    expect(listOf(editor)?.open).toBe(false);
    // Typing there opens it.
    await userEvent.keyboard('é');
    await eventually(() => expect(listOf(editor)?.open).toBe(true));
  });

  it.runIf(hasChromiumInput)('an input method or a dead key that replaces its text keeps the list open (Chromium)', async () => {
    const editor = await editorOf('');
    editor.plugins = [mentions(people([...PEOPLE, { id: '3', label: '你好' }]))];
    await userEvent.keyboard('@');
    await compose(['n', 'ni'], '你');
    expect(editor.value).toBe('@你');
    await eventually(() => expect(isOpen(editor) && labelsOf(editor)).toEqual(['你好']));
    await editor.setValue('');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('@l');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await compose(['´'], 'é');
    expect(editor.value).toBe('@lé');
    await eventually(() => expect(isOpen(editor) && labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('[@Léa Martin](km:user/42)');
  });

  it('a choice that leaves its query before the caret closes the list (insert: text, a block trigger, no space): Enter is the editor’s again', async () => {
    const editor = await editorOf('');
    const chosen: string[] = [];
    const names: DataProvider = { search: query => ['ALICE', 'ALBERT'].filter(name => name.startsWith(query.toUpperCase())).map(name => ({ id: name, label: name })) };
    editor.plugins = [createAutocomplete({ triggers: [{ block: 'paragraph', insert: 'text', provider: names, onChoose: suggestion => chosen.push(suggestion.id) }] })];
    await userEvent.keyboard('AL');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('ALICE');
    await nextFrame();
    expect(listOf(editor)?.open).toBe(false);
    expect(content(editor).getAttribute('aria-expanded')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(content(editor).children).toHaveLength(2);
    expect(chosen).toEqual(['ALICE']);
    // A prefix inserted as text without a space: "#ta" gives "#tagada", and the list stays closed.
    const tags = await editorOf('');
    tags.plugins = [
      createAutocomplete({ triggers: [{ trigger: '#', insert: 'text', keepTrigger: true, space: false, provider: { search: () => [{ id: 't', label: 'tagada' }] } }] }),
    ];
    await userEvent.keyboard('#ta');
    await eventually(() => expect(isOpen(tags)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(tags.value).toBe('#tagada');
    await nextFrame();
    expect(listOf(tags)?.open).toBe(false);
  });

  it('while the answer of a new query is pending, only the suggestions that hold it stay, and Enter never inserts another one', async () => {
    const editor = await editorOf();
    const { provider, answer } = deferred();
    editor.plugins = [mentions(provider)];
    await userEvent.keyboard(' @');
    answer('');
    await eventually(() => expect(isOpen(editor) && labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand', 'Paul Roux']));
    // "lé": its answer is not there; Léa and Léon hold it, Paul does not.
    await userEvent.keyboard('lé');
    await eventually(() => expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    // "lézz": none holds it: nothing is shown, and Enter is a new line, no mention.
    await userEvent.keyboard('zz');
    await eventually(() => expect(labelsOf(editor)).toEqual([]));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).not.toContain('km:user');
    expect(content(editor).children).toHaveLength(2);
  });

  it('an entity trigger does not open where the text type has no entity (plain), and says so once; insert: text does', async () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warnings.mockRestore());
    const editor = await mount<Editor>('<km-editor></km-editor>');
    await editor.setFocus({ at: 'end' });
    editor.plugins = [mentions()];
    await userEvent.keyboard('@l');
    await nextFrame();
    expect(listOf(editor)?.open ?? false).toBe(false);
    expect(content(editor).getAttribute('role')).toBe('textbox');
    await userEvent.keyboard('{Enter}@l');
    expect(editor.value).toBe('@l\n@l');
    expect(warnings.mock.calls.filter(call => String(call[0]).includes('does not take'))).toHaveLength(1);
    editor.plugins = [mentions(people(), { insert: 'text' })];
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('@l\n@Léa Martin ');
  });

  it('no space after a block an insert() gives (a heading, a rule)', async () => {
    const editor = await editorOf('x');
    editor.plugins = [
      createAutocomplete({
        triggers: [{ trigger: '@', provider: people(), insert: () => [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'T' }] }] }],
      }),
    ];
    await userEvent.keyboard(' @');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('x\n\n## T');
    expect(Array.from(content(editor).children, child => child.tagName)).toEqual(['P', 'H2']);
  });

  it('takes its decorations away when the editor is disabled, also by a fieldset', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(editor.querySelector('.km-autocomplete-query')).not.toBeNull());
    editor.disabled = true;
    await eventually(() => expect(listOf(editor)?.open).toBe(false));
    await nextFrame();
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    editor.disabled = false;
    const fieldset = document.createElement('fieldset');
    editor.replaceWith(fieldset);
    fieldset.append(editor);
    await eventually(() => expect(content(editor).getAttribute('contenteditable')).toBe('true'));
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('é');
    await eventually(() => expect(editor.querySelector('.km-autocomplete-query')).not.toBeNull());
    fieldset.disabled = true;
    await eventually(() => expect(content(editor).getAttribute('contenteditable')).toBe('false'));
    await nextFrame();
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
  });

  it.runIf(hasChromiumInput)('in forced colors, the marks of the query are in the color of their option, active or not (Chromium)', async () => {
    await emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    onTestFinished(() => emulateMedia({ forcedColors: null, colorScheme: null }));
    // The styles of k-meleon alone: without the theme of dot-stash, which the tests load.
    const dotStash = document.querySelector<HTMLLinkElement>('link[href*="dot-stash"]');
    if (dotStash) dotStash.disabled = true;
    onTestFinished(() => {
      if (dotStash) dotStash.disabled = false;
    });
    // The theme of k-meleon, which styles the list (the tests have dot-stash's).
    const theme = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/dist/css/k-meleon.css' });
    await new Promise(resolve => {
      theme.onload = resolve;
      document.head.append(theme);
    });
    onTestFinished(() => theme.remove());
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(isOpen(editor) && listOf(editor)?.querySelectorAll('.ds-suggestions__mark').length).toBe(2));
    for (const option of optionsOf(editor)) {
      const mark = option.querySelector('.ds-suggestions__mark') as HTMLElement;
      // CanvasText (white in a dark theme) on Canvas, HighlightText on Highlight in the active option.
      expect(getComputedStyle(mark).color).toBe(systemColor(option.classList.contains('--active') ? 'HighlightText' : 'CanvasText'));
    }
  });
});

describe('createAutocomplete: placement', () => {
  it('goes under the start of the trigger, and stays above a bar docked at the bottom', async () => {
    const editor = await editorOf();
    editor.plugins = [mentions()];
    await userEvent.keyboard(' @l');
    await eventually(() => expect(listOf(editor)?.classList.contains('--placed')).toBe(true));
    const query = (editor.querySelector('.km-autocomplete-query') as HTMLElement).getBoundingClientRect();
    const list = (listOf(editor) as HTMLElement).getBoundingClientRect();
    expect(list.top).toBeGreaterThanOrEqual(query.bottom - 1);
    expect(Math.abs(list.left - query.left)).toBeLessThan(2);
    // A docked bar takes the lower part of the screen: the list stays above it.
    const bar = document.createElement('div');
    bar.setAttribute('data-km-docked', '');
    bar.style.cssText = `position: fixed; inset-inline: 0; bottom: 0; height: ${Math.round(window.innerHeight - query.bottom - 40)}px`;
    document.body.append(bar);
    onTestFinished(() => bar.remove());
    await userEvent.keyboard('é');
    await eventually(() => expect((listOf(editor) as HTMLElement).getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top + 1));
  });

  it('on a phone, within the screen; from right to left too', async () => {
    await page.viewport(360, 640);
    onTestFinished(() => page.viewport(1280, 800));
    const editor = await editorOf('', 'dir="rtl"');
    editor.plugins = [mentions()];
    await userEvent.keyboard('שלום @l');
    await eventually(() => expect(listOf(editor)?.classList.contains('--placed')).toBe(true));
    const list = listOf(editor) as HTMLElement;
    expect(list.dir).toBe('rtl');
    const rect = list.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(360);
  });
});

describe('createAutocomplete: in a block of the block builder', () => {
  const kind = 'mention-text';
  const block = 'mention-block';
  const setUp = () => {
    registerTextType({ ...markdown, name: kind, plugins: [mentions()] } as TextType);
    const registry = getBlockTypeRegistry();
    if (!registry.has(block)) registry.register(defineBlockType({ name: block, label: 'Mention', text: { defaultType: kind, types: [kind] } }));
  };
  const value = (...lines: string[]) => lines.map(text => `<!-- km:${block} -->\n${text}\n<!-- /km:${block} -->`).join('\n');
  const editorIn = (builder: HTMLKmBlockBuilderElement, index: number) => item(builder, index).querySelector('km-editor') as Editor;

  it('Enter chooses (no new block), Escape closes (the caret stays), the arrows move in the list (not to another block)', async () => {
    setUp();
    const builder = await mountBuilder(value('Hi', 'Next'));
    const editor = editorIn(builder, 0);
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard(' @l');
    // The options of "l" (those of "" may show first: new options make the first one active again).
    await eventually(() => expect(isOpen(editor) && labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']));
    await userEvent.keyboard('{ArrowDown}');
    await eventually(() => expect(activeLabel(editor)).toBe('Léon Durand'));
    expect(document.activeElement).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('{ArrowUp}{Escape}');
    expect(listOf(editor)?.open).toBe(false);
    expect(document.activeElement).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('é');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['Hi @Léa Martin ', 'Next']);
    expect(builder.value).toBe(value('Hi [@Léa Martin](km:user/42)', 'Next'));
    // Closed, the keys are the builder's again: Enter splits the block.
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toHaveLength(3);
  });

  it('the choice is one step of the history of the builder', async () => {
    setUp();
    const builder = await mountBuilder(value('Hi'));
    const editor = editorIn(builder, 0);
    expect(editor.getAttribute('data-km-history')).toBe('host');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard(' @pa');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(builder.value).toBe(value('Hi [@Paul Roux](km:user/9)'));
    await undo();
    await settle(builder);
    expect(builder.value).toBe(value('Hi @pa'));
    await redo();
    await settle(builder);
    expect(builder.value).toBe(value('Hi [@Paul Roux](km:user/9)'));
  });

  it('and the "/" menu do not fight: while its list is open on a line that starts with "/", no "/" menu, and the combobox is the list’s', async () => {
    // A trigger that opens on "/para…", where the "/" menu also would: a text type of commands.
    const commands = 'command-text';
    const commandBlock = 'command-block';
    const { provider, answer } = deferred([{ id: 'p', label: 'PARAGRAPHE' }]);
    const words: DataProvider = { search: (query, options) => provider.search(query, options) };
    const plugin = createAutocomplete({ triggers: [{ pattern: new RegExp('^/(?<query>para\\w*)$'), insert: 'text', debounce: 0, cache: false, provider: words }] });
    registerTextType({ ...markdown, name: commands, plugins: [plugin] } as TextType);
    const registry = getBlockTypeRegistry();
    if (!registry.has(commandBlock)) registry.register(defineBlockType({ name: commandBlock, label: 'Command', text: { defaultType: commands, types: [commands] } }));
    const builder = await mountBuilder(`<!-- km:${commandBlock} -->\n\n<!-- /km:${commandBlock} -->`);
    const editor = editorIn(builder, 0);
    await editor.setFocus({ at: 'end' });
    // "/par": the "/" menu, the combobox of its list.
    await userEvent.keyboard('/par');
    await eventually(() => expect(builder.querySelector('.km-block-builder__slash')).not.toBeNull());
    await eventually(() => expect(content(editor).getAttribute('aria-controls')).toBe(builder.querySelector<List>('.km-block-builder__slash')?.listId));
    // "/para": the plugin's list opens once its answer comes; the menu closes, and the text is the combobox of the plugin's list.
    await userEvent.keyboard('a');
    await eventually(() => answer('para'));
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await eventually(() => expect(builder.querySelector('.km-block-builder__slash')).toBeNull());
    const listId = listOf(editor)?.listId;
    expect(content(editor).getAttribute('role')).toBe('combobox');
    expect(content(editor).getAttribute('aria-expanded')).toBe('true');
    expect(content(editor).getAttribute('aria-controls')).toBe(listId);
    expect(document.getElementById(content(editor).getAttribute('aria-activedescendant') ?? '')).not.toBeNull();
    // "/parag": still the plugin's list; the "/" menu, whose filter matches, stays closed.
    await userEvent.keyboard('g');
    await eventually(() => answer('parag'));
    await eventually(() => expect(isOpen(editor) && labelsOf(editor)).toEqual(['PARAGRAPHE']));
    await nextFrame();
    await nextFrame();
    expect(builder.querySelector('.km-block-builder__slash')).toBeNull();
    expect(content(editor).getAttribute('aria-controls')).toBe(listId);
    // Escape: no list, the editor's own attributes.
    await userEvent.keyboard('{Escape}');
    await eventually(() => expect(content(editor).getAttribute('role')).toBe('textbox'));
    expect(content(editor).getAttribute('aria-expanded')).toBeNull();
    expect(content(editor).getAttribute('aria-controls')).toBeNull();
  });

  it('"/" typed in the query of an "@" list in a block stays in the query: no "/" menu, and the list still works', async () => {
    // A provider that answers every query with everyone, so that the list stays open with "/" in its query. The "/" menu opens
    // only on a line that is "/" alone: the guard against it while a list is open is the next test's.
    const everyone = 'everyone-text';
    const everyoneBlock = 'everyone-block';
    registerTextType({ ...markdown, name: everyone, plugins: [mentions({ search: () => PEOPLE })] } as TextType);
    const registry = getBlockTypeRegistry();
    if (!registry.has(everyoneBlock)) registry.register(defineBlockType({ name: everyoneBlock, label: 'Everyone', text: { defaultType: everyone, types: [everyone] } }));
    const builder = await mountBuilder(`<!-- km:${everyoneBlock} -->\n\n<!-- /km:${everyoneBlock} -->`);
    const editor = editorIn(builder, 0);
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('@');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    await userEvent.keyboard('/');
    await settle(builder);
    await nextFrame();
    expect(editor.querySelector('.km-autocomplete-query')?.textContent).toBe('@/');
    expect(builder.querySelector('.km-block-builder__slash')).toBeNull();
    expect(isOpen(editor)).toBe(true);
    expect(content(editor).getAttribute('aria-controls')).toBe(listOf(editor)?.listId);
    await userEvent.keyboard('{ArrowDown}');
    await eventually(() => expect(activeLabel(editor)).toBe('Léon Durand'));
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(builder.value).toBe(`<!-- km:${everyoneBlock} -->\n[@Léon Durand](km:user/7)\n<!-- /km:${everyoneBlock} -->`);
  });

  it('and the "/" menu do not fight: "/" typed in an empty block while the list of a plugin is open there opens no "/" menu', async () => {
    // A trigger on the whole text of the block, from an empty one on (minLength 0): its list stays open while the block is
    // emptied, and "/" is typed in an empty block with it open.
    const lines = 'command-line-text';
    const lineBlock = 'command-line-block';
    const commands: DataProvider = { search: () => [{ id: 'c', label: '/clear' }] };
    const plugin = createAutocomplete({ triggers: [{ block: 'paragraph', minLength: 0, insert: 'text', provider: commands }] });
    registerTextType({ ...markdown, name: lines, plugins: [plugin] } as TextType);
    const registry = getBlockTypeRegistry();
    if (!registry.has(lineBlock)) registry.register(defineBlockType({ name: lineBlock, label: 'Command line', text: { defaultType: lines, types: [lines] } }));
    const builder = await mountBuilder(`<!-- km:${lineBlock} -->\n\n<!-- /km:${lineBlock} -->`);
    const editor = editorIn(builder, 0);
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('x{Backspace}');
    await eventually(() => expect(isOpen(editor)).toBe(true));
    expect(texts(builder)).toEqual(['']);
    await userEvent.keyboard('/');
    await settle(builder);
    await nextFrame();
    expect(isOpen(editor)).toBe(true);
    expect(builder.querySelector('.km-block-builder__slash')).toBeNull();
    expect(content(editor).getAttribute('aria-controls')).toBe(listOf(editor)?.listId);
  });
});

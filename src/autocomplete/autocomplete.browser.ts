import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { DataProvider, Suggestion } from '../core';
import { mount, nextFrame } from '../../test/helpers/browser';
import { createAutocomplete } from './index';

// The autocompletion in a browser (KM-42, docs/guides/autocomplete.md): `createAutocomplete()` on <km-editor>, with the list of
// dot-stash (`<ds-suggestions>`), its keys, its ARIA attributes, its placement, its providers, the choice and its history.

type Editor = HTMLKmEditorElement;
type List = HTMLDsSuggestionsElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
const listOf = (editor: Element) => editor.querySelector<List>('.km-editor__overlay ds-suggestions.km-autocomplete');
const labelsOf = (editor: Element) => Array.from(listOf(editor)?.querySelectorAll('.ds-suggestions__label') ?? []).map(label => label.textContent);
const isOpen = (editor: Element) => !!listOf(editor)?.open && !!listOf(editor)?.querySelector('.ds-suggestions__option');
const activeLabel = (editor: Element) => listOf(editor)?.querySelector('.ds-suggestions__option.--active .ds-suggestions__label')?.textContent;

const PEOPLE: Suggestion[] = [
  { id: '42', label: 'Léa Martin', description: 'Design' },
  { id: '7', label: 'Léon Durand', description: 'Sales' },
  { id: '9', label: 'Paul Roux' },
];

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A provider over a list, synchronous: the labels with a word that starts with the query, accents aside. */
const people = (list: readonly Suggestion[] = PEOPLE): DataProvider => ({
  search: query =>
    list.filter(person =>
      fold(person.label)
        .split(' ')
        .some(word => word.startsWith(fold(query))),
    ),
});

const editorOf = async (value = 'Hi', attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  if (value) await editor.setValue(value);
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

const consoleErrors = () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(() => spy.mockRestore());
  return () => spy.mock.calls.map(call => String(call[0]));
};

describe('createAutocomplete: a mention', () => {
  it('@lé shows the list; the arrows move in it; Enter inserts the entity, in the Markdown value', async () => {
    const editor = await editorOf();
    editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: people() }] })];
    await userEvent.keyboard(' @lé');
    await vi.waitFor(() => expect(isOpen(editor)).toBe(true));
    expect(labelsOf(editor)).toEqual(['Léa Martin', 'Léon Durand']);
    expect(activeLabel(editor)).toBe('Léa Martin');
    expect(listOf(editor)?.querySelector('.ds-suggestions__mark')?.textContent).toBe('Lé');
    expect(editor.querySelector('.km-autocomplete-query')?.textContent).toBe('@lé');
    await userEvent.keyboard('{ArrowDown}');
    expect(activeLabel(editor)).toBe('Léon Durand');
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42)');
    expect(content(editor).textContent).toBe('Hi @Léa Martin ');
    expect(listOf(editor)?.open).toBe(false);
    expect(editor.querySelector('.km-autocomplete-query')).toBeNull();
    await userEvent.keyboard('x');
    expect(editor.value).toBe('Hi [@Léa Martin](km:user/42) x');
  });
});

describe('createAutocomplete: providers', () => {
  it('a provider that throws empties the list, is told once on the console, and the editor goes on', async () => {
    const errors = consoleErrors();
    const editor = await editorOf();
    const failing: DataProvider = {
      search: () => {
        throw new Error('down');
      },
    };
    editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: failing }] })];
    await userEvent.keyboard(' @l');
    await userEvent.keyboard('é');
    expect(isOpen(editor)).toBe(false);
    expect(errors().filter(message => message.includes('autocompletion'))).toHaveLength(1);
    await userEvent.keyboard('{Enter}x');
    expect(editor.value).toBe('Hi @lé\n\nx');
  });
});

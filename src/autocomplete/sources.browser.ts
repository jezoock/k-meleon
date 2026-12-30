import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { AutocompleteTrigger, DataProvider, EditorPlugin, PluginContext, ProviderContext } from '../core';
import { mount, nextFrame } from '../../test/helpers/browser';
import { characterNames, createAutocomplete, jsonSource } from './index';

// The ready-made sources in a browser (KM-43, docs/guides/autocomplete.md): the character names on the character lines of a
// screenplay, in a writer's flow (action, Enter twice, the cue, Enter to the dialogue), and `jsonSource()` over a JSON file
// that the page's own server serves.

type Editor = HTMLKmEditorElement;
type List = HTMLDsSuggestionsElement;

const listOf = (editor: Element) => editor.querySelector<List>('.km-editor__overlay ds-suggestions.km-autocomplete');
const labelsOf = (editor: Element) =>
  listOf(editor)?.open ? Array.from(listOf(editor)?.querySelectorAll('.ds-suggestions__label') ?? [], label => label.textContent) : ([] as (string | null)[]);
const isOpen = (editor: Element) => labelsOf(editor).length > 0 && !!listOf(editor)?.classList.contains('--placed');
/**
 * The list shows these names (it renders in an update of its own, and takes keys once placed). The next animation frame first,
 * which WebKit in CI can give up to 2 s late, later than the whole of a poll (KM-43).
 */
const shows = async (editor: Element, ...names: string[]) => {
  await nextFrame();
  await expect.poll(() => isOpen(editor) && labelsOf(editor)).toEqual(names);
};
/** The list shows nothing, and the text is no combobox any more: the keys are the editor's. */
const closed = async (editor: Element) => {
  await nextFrame();
  await expect.poll(() => labelsOf(editor)).toEqual([]);
  expect(editor.querySelector('.km-editor__content')?.getAttribute('aria-expanded')).toBeNull();
};

const editorOf = async (type: string, value: string, plugins: EditorPlugin[]): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="${type}"></km-editor>`);
  await nextFrame();
  await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${type}`)).toBe(true));
  editor.plugins = plugins;
  await editor.setValue(value);
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

const SCRIPT = `INT. CAFE - DAY

JUNE
Hi.

MARC (V.O.)
Hello.

@McAVOY
Aye.

MARC (CONT'D)
Again.

They wait.`;

const screenplayOf = (trigger: AutocompleteTrigger = characterNames(), value = SCRIPT) => editorOf('screenplay', value, [createAutocomplete({ triggers: [trigger] })]);

describe('a provider that connects to each editor', () => {
  it('says once for the plugin that connect() threw or returned no provider, whatever the editors', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => errors.mockRestore());
    const search = () => [{ id: '1', label: 'Lea' }];
    const connect = vi.fn(() => {
      throw new Error('no');
    });
    const nothing = vi.fn(() => undefined as never);
    const plugin = createAutocomplete({
      triggers: [
        { trigger: '@', insert: 'text', provider: { search, connect } },
        { trigger: '#', insert: 'text', provider: { search, connect: nothing } },
      ],
    });
    await mount('<km-editor type="markdown" value="a"></km-editor><km-editor type="markdown"></km-editor>');
    const [first, second] = Array.from(document.querySelectorAll<Editor>('km-editor'));
    for (const editor of [first, second]) {
      await nextFrame();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      editor.plugins = [plugin];
    }
    await nextFrame();
    await vi.waitFor(() => expect(connect.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(nothing.mock.calls.length).toBeGreaterThanOrEqual(2);
    const told = errors.mock.calls.map(call => String(call[0])).filter(message => message.includes('connect()'));
    expect(told).toEqual([expect.stringContaining('"@" threw'), expect.stringContaining('"#" returned no provider')]);
    // The provider itself is searched.
    await first.setFocus({ at: 'end' });
    await userEvent.keyboard(' @');
    await shows(first, 'Lea');
  });
});

describe('the context a provider connects to', () => {
  it('holds the reads of the editor only, which follow it, and its updates (ADR 0012)', async () => {
    let given: ProviderContext | undefined;
    const heard: string[] = [];
    const provider: DataProvider = {
      search: () => [],
      connect(context) {
        given = context;
        context.onUpdate(() => heard.push(context.textBefore()));
        return { search: () => [] };
      },
    };
    const editor = await editorOf('markdown', 'Hi', [createAutocomplete({ triggers: [{ trigger: '@', insert: 'text', provider }] })]);
    const context = given as ProviderContext;
    expect(Object.keys(context).sort()).toEqual(
      ['canApply', 'canExec', 'coordsAt', 'getDocument', 'host', 'is', 'mode', 'onUpdate', 'readOnly', 'selection', 'textBefore', 'textBetween', 'textType'].sort(),
    );
    // Nothing that acts in the name of the autocompletion, whatever the types say.
    for (const name of ['setDecorations', 'setAttributes', 'mount', 'onKey', 'apply', 'exec']) expect(name in context, name).toBe(false);
    // Bound to the editor as it is when asked, not as it was at the setup.
    await userEvent.keyboard(' you');
    await vi.waitFor(() => expect(heard.at(-1)).toBe('Hi you'));
    expect(context.host).toBe(editor);
    expect([context.textType, context.mode]).toEqual(['markdown', 'rich']);
    expect(context.selection.head).toBe(7);
    expect(context.textBetween(1, 3)).toBe('Hi');
    expect(context.getDocument().type).toBe('doc');
    expect(context.canExec('undo')).toBe(true);
    expect(context.canApply([{ op: 'insertText', text: 'x' }])).toBe(true);
    expect(context.coordsAt(1).bottom).toBeGreaterThan(0);
    expect(context.readOnly).toBe(false);
    editor.readonly = true;
    await vi.waitFor(() => expect(context.readOnly).toBe(true));
    // Its listeners go with the plugin.
    editor.readonly = false;
    editor.plugins = [];
    const count = heard.length;
    await editor.setValue('Bye');
    expect(heard).toHaveLength(count);
  });
});

describe('characterNames in a screenplay', () => {
  it('action, Enter twice, a cue: the names of the script; Enter chooses, and Enter goes to the dialogue', async () => {
    const editor = await screenplayOf();
    await userEvent.keyboard('{Enter}{Enter}');
    await nextFrame();
    // An empty cue shows no list: Enter there is still the editor's.
    expect(listOf(editor)?.open ?? false).toBe(false);
    await userEvent.keyboard('m');
    await shows(editor, 'MARC', 'McAVOY');
    await userEvent.keyboard('{Enter}');
    await closed(editor);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('Yes.');
    expect(editor.value.endsWith('They wait.\n\nMARC\nYes.')).toBe(true);
    // The next cue: the script is read again, with the last speech.
    await userEvent.keyboard('{Enter}{Enter}ju');
    await shows(editor, 'JUNE');
    await userEvent.keyboard('{Tab}');
    await userEvent.keyboard('{Enter}No.');
    expect(editor.value.endsWith('MARC\nYes.\n\nJUNE\nNo.')).toBe(true);
  });

  it('keeps the name as the script writes it, and closes once it is typed in full: Enter leads to the dialogue', async () => {
    const editor = await screenplayOf();
    await userEvent.keyboard('{Enter}{Enter}mc');
    await shows(editor, 'McAVOY');
    await userEvent.keyboard('{Enter}{Enter}Aye.');
    expect(editor.value.endsWith('@McAVOY\nAye.')).toBe(true);
    await userEvent.keyboard('{Enter}{Enter}jun');
    await shows(editor, 'JUNE');
    await userEvent.keyboard('e');
    await closed(editor);
    await userEvent.keyboard('{Enter}Bye.');
    expect(editor.value.endsWith('\n\nJUNE\nBye.')).toBe(true);
  });

  it('adds the names of the application, never the cue being written, and Escape keeps the text', async () => {
    const editor = await screenplayOf(characterNames({ names: ['Jane Doe'] }));
    await userEvent.keyboard('{Enter}{Enter}j');
    await shows(editor, 'JUNE', 'JANE DOE');
    await userEvent.keyboard('{Escape}');
    await closed(editor);
    await userEvent.keyboard('{Backspace}z');
    await nextFrame();
    expect(labelsOf(editor)).toEqual([]);
    await userEvent.keyboard('{Backspace}jan');
    await shows(editor, 'JANE DOE');
    await userEvent.keyboard('{Enter}{Enter}Hi.');
    expect(editor.value.endsWith('\n\nJANE DOE\nHi.')).toBe(true);
  });

  it('on a long script, reads it once for a cue', async () => {
    const value = Array.from({ length: 600 }, (_, i) => `INT. ROOM ${i} - DAY\n\nThey talk.\n\nJUNE\nHi.\n\nMARC\nHello.`).join('\n\n');
    // The trigger, with the reads of the document counted.
    const trigger = characterNames();
    const reads = vi.fn();
    const connect = trigger.provider.connect!;
    trigger.provider.connect = context =>
      connect(
        new Proxy(context, {
          get: (target, key) => {
            if (key === 'getDocument') reads();
            const member: unknown = Reflect.get(target, key);
            return typeof member === 'function' ? member.bind(target) : member;
          },
        }),
      );
    const editor = await screenplayOf(trigger, `${value}\n\nThey wait.`);
    await userEvent.keyboard('{Enter}{Enter}');
    const start = performance.now();
    await userEvent.keyboard('m');
    await shows(editor, 'MARC');
    const first = performance.now() - start;
    const again = performance.now();
    await userEvent.keyboard('a');
    await shows(editor, 'MARC');
    console.log(`characterNames, 3,000 blocks: the first letter of a cue shows its list in ${first.toFixed(0)} ms, the next in ${(performance.now() - again).toFixed(0)} ms`);
    expect(reads).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Enter}');
    await closed(editor);
    // A cue without its speech yet is written as a forced one.
    expect(editor.value.endsWith('They wait.\n\n@MARC')).toBe(true);
  });

  it('drops the names when a change reaches out of the cue, also one that edits the cue and removes a later one', async () => {
    let context!: PluginContext;
    const spy: EditorPlugin = { name: 'spy', setup: given => void (context = given) };
    const editor = await editorOf('screenplay', 'They wait.\n\nMARC\nHello.', [createAutocomplete({ triggers: [characterNames({ names: ['Mo'] })] }), spy]);
    /** A cue before the one of MARC, its first letter typed: the list is open on it. */
    const cue = async () => {
      await editor.setValue('They wait.\n\nMARC\nHello.');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{End}{Enter}{Enter}m');
      await shows(editor, 'MARC', 'MO');
    };
    /** Where the cue of MARC and its dialogue are, after the cue of one letter the caret is in. */
    const marc = () => ({ from: context.selection.head + 1, to: context.selection.head + 1 + 'MARC'.length + 2 + 'Hello.'.length + 2 });
    await cue();
    // One transaction: a letter in the cue, where the caret stays, and the later cue removed.
    const { head } = context.selection;
    expect(
      context.apply([
        { op: 'replace', from: head, to: head, content: 'O' },
        { op: 'replace', ...marc(), content: [] },
      ]),
    ).toBe(true);
    expect(editor.value).toBe('They wait.\n\n@MO');
    await userEvent.keyboard('{Backspace}');
    await shows(editor, 'MO');
    // A change of another block only, the cue left as it is.
    await cue();
    expect(context.apply([{ op: 'replace', ...marc(), content: [] }])).toBe(true);
    await userEvent.keyboard('o{Backspace}');
    await shows(editor, 'MO');
    // A new value: the names are those it has.
    await editor.setValue('NINA\nHi.\n\nThey wait.');
    await editor.setFocus({ at: 'end' });
    await userEvent.keyboard('{Enter}{Enter}n');
    await shows(editor, 'NINA');
  });

  it('a block trigger outside a screenplay says once that it cannot open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const editor = await editorOf('markdown', '', [createAutocomplete({ triggers: [characterNames()] })]);
    await userEvent.keyboard('june and more');
    await nextFrame();
    expect(listOf(editor)?.open ?? false).toBe(false);
    expect(warn.mock.calls.map(call => String(call[0])).filter(message => message.includes('no such textblock'))).toHaveLength(1);
  });
});

describe('jsonSource in the page', () => {
  const people = (options = {}) =>
    createAutocomplete({
      triggers: [{ trigger: '@', kind: 'user', provider: jsonSource({ url: '/test/fixtures/autocomplete/people.json', items: 'people', filter: true, ...options }) }],
    });

  it('fetches a JSON file of the page once, filters it, and inserts the mention', async () => {
    const fetched = vi.spyOn(window, 'fetch');
    onTestFinished(() => fetched.mockRestore());
    const editor = await editorOf('markdown', '', [people()]);
    await userEvent.keyboard('Hi @lé');
    await shows(editor, 'Léa Martin', 'Léon Durand');
    await userEvent.keyboard('o');
    await shows(editor, 'Léon Durand');
    await userEvent.keyboard('{Enter}');
    expect(editor.value).toBe('Hi [@Léon Durand](km:user/7)');
    await userEvent.keyboard('@pa');
    await shows(editor, 'Paul Roux');
    expect(fetched.mock.calls.filter(([url]) => String(url).includes('people.json'))).toHaveLength(1);
  });

  it('a response it refuses is told once, and the editor goes on', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    const editor = await editorOf('markdown', '', [people({ maxBytes: 20 })]);
    await userEvent.keyboard('Hi @');
    await nextFrame();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    await userEvent.keyboard('lea');
    await nextFrame();
    expect(listOf(editor)?.open && labelsOf(editor).length).toBeFalsy();
    await userEvent.keyboard('{Enter}ok');
    expect(editor.value).toBe('Hi @lea\n\nok');
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][1])).toContain('longer than 20 bytes');
  });

  it('a query typed while a request runs aborts it, and nothing is told', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    const signals: AbortSignal[] = [];
    const answers: (() => void)[] = [];
    const fetch = (url: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        signals.push(init.signal as AbortSignal);
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        const query = new URL(url).searchParams.get('q') as string;
        answers.push(() => resolve(new Response(JSON.stringify([{ id: '1', label: `${query}x` }]), { headers: { 'content-type': 'application/json' } })));
      });
    const source = jsonSource({ url: '/people?q={query}', fetch });
    const editor = await editorOf('markdown', '', [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: source, debounce: 0 }] })]);
    await userEvent.keyboard('@ab');
    await nextFrame();
    await expect.poll(() => answers.length).toBe(3);
    expect(signals.map(signal => signal.aborted)).toEqual([true, true, false]);
    answers[2]();
    await shows(editor, 'abx');
    expect(error).not.toHaveBeenCalled();
  });
});

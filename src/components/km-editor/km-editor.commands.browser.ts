import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { CommandSpec, TextType, ValueChangeDetail } from '../../core';
import { registerTextType } from '../../default-registry';
import { mount, nextFrame } from '../../../test/helpers/browser';
import { markdown } from '../../../test/fixtures/text-types';

// The edit operations of KM-10 as a user runs them: the buttons and the menu of `<km-editor toolbar>`, and the key bindings,
// on a type with the schema and the syntax of the Markdown fixture. The value is Markdown: it says what the document became.

type Editor = HTMLKmEditorElement;

let counter = 0;

/** Bold, italic, the block types in a menu, the lists, indent and outdent, the blockquote, and the history. */
const commandsType = (): TextType => ({
  ...markdown,
  name: `km-commands-test-${++counter}`,
  commands: [...((markdown.commands ?? []) as CommandSpec[]), { id: 'indent', label: 'indent', run: [{ op: 'sink' }] }, { id: 'outdent', label: 'outdent', run: [{ op: 'lift' }] }],
  toolbar: [
    {
      label: 'formatting',
      items: [
        { command: 'bold', icon: 'bold' },
        { command: 'italic', icon: 'italic' },
      ],
    },
    { label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'paragraph' }, { command: 'heading-1' }, { command: 'heading-2' }] },
    {
      label: 'blocks',
      items: [
        { command: 'bullet-list', icon: 'list-bullet' },
        { command: 'ordered-list', icon: 'list-ordered' },
        { command: 'outdent', icon: 'outdent' },
        { command: 'indent', icon: 'indent' },
        { command: 'blockquote', icon: 'blockquote' },
      ],
    },
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
  labels: { ...markdown.labels, indent: 'Indent', outdent: 'Outdent' },
});

/** An editor with its toolbar, focused with the caret at the end of its value, and the events it emitted. */
const create = async (value: string) => {
  const type = commandsType();
  registerTextType(type);
  const root = await mount<HTMLDivElement>(`<div><km-editor toolbar type="${type.name}"></km-editor><input id="out" /></div>`);
  const editor = root.querySelector('km-editor') as Editor;
  editor.value = value;
  const toolbar = editor.querySelector('km-toolbar') as HTMLKmToolbarElement;
  await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  const inputs: string[] = [];
  const changes: string[] = [];
  editor.addEventListener('kmInput', event => inputs.push((event as CustomEvent<ValueChangeDetail>).detail.value));
  editor.addEventListener('kmChange', event => changes.push((event as CustomEvent<ValueChangeDetail>).detail.value));
  const button = (command: string) => toolbar.querySelector<HTMLButtonElement>(`[data-command="${command}"]`) as HTMLButtonElement;
  const click = async (command: string) => {
    await userEvent.click(button(command));
    await nextFrame();
  };
  const pressed = (command: string) => button(command).getAttribute('aria-pressed');
  const disabled = (command: string) => button(command).getAttribute('aria-disabled') === 'true';
  const menuButton = toolbar.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') as HTMLButtonElement;
  /** Chooses an item of the block type menu, by its command. */
  const choose = async (command: string) => {
    await userEvent.click(menuButton);
    const item = await vi.waitFor(() => {
      const found = toolbar.querySelector<HTMLElement>(`.km-toolbar__menu [data-command="${command}"]`);
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    await userEvent.click(item);
    await nextFrame();
  };
  return { editor, toolbar, inputs, changes, button, click, pressed, disabled, menuButton, choose };
};

describe('commands in <km-editor toolbar>', () => {
  it('toggles bold and italic on the selection with the buttons, the value and aria-pressed following, one kmInput each', async () => {
    const { editor, click, pressed, inputs } = await create('word');
    await userEvent.keyboard('{Control>}a{/Control}');
    await vi.waitFor(() => expect(pressed('bold')).toBe('false'));
    await click('bold');
    await vi.waitFor(() => expect(editor.value).toBe('**word**'));
    await vi.waitFor(() => expect(pressed('bold')).toBe('true'));
    await click('italic');
    await vi.waitFor(() => expect(editor.value).toBe('***word***'));
    await vi.waitFor(() => expect(pressed('italic')).toBe('true'));
    await click('bold');
    await vi.waitFor(() => expect(editor.value).toBe('*word*'));
    await vi.waitFor(() => expect(pressed('bold')).toBe('false'));
    expect(inputs).toEqual(['**word**', '***word***', '*word*']);
  });

  it('toggles marks with their keys, at a caret for what is typed next', async () => {
    const { editor, pressed } = await create('a');
    await userEvent.keyboard('{Control>}b{/Control}');
    await vi.waitFor(() => expect(pressed('bold')).toBe('true'));
    await userEvent.keyboard('bc');
    expect(editor.value).toBe('a**bc**');
    await userEvent.keyboard('{Control>}b{/Control}{Control>}i{/Control}d');
    expect(editor.value).toBe('a**bc***d*');
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}{Control>}i{/Control}');
    expect(editor.value).toBe('a**bc**d');
  });

  it('sets the block type from the menu and with the keys, toggling back to a paragraph', async () => {
    const { editor, choose, menuButton } = await create('Title');
    await choose('heading-2');
    await vi.waitFor(() => expect(editor.value).toBe('## Title'));
    await vi.waitFor(() => expect(menuButton.getAttribute('aria-label')).toBe('Block type: Heading 2'));
    await choose('paragraph');
    await vi.waitFor(() => expect(editor.value).toBe('Title'));
    await editor.setFocus();
    await userEvent.keyboard('{Control>}{Alt>}1{/Alt}{/Control}');
    expect(editor.value).toBe('# Title');
    await userEvent.keyboard('{Control>}{Alt>}1{/Alt}{/Control}');
    expect(editor.value).toBe('Title');
  });

  it('makes lists, switches their kind, indents and outdents their items, with the buttons and the keys', async () => {
    const { editor, click, pressed, disabled } = await create('one');
    await click('bullet-list');
    await vi.waitFor(() => expect(editor.value).toBe('- one'));
    await vi.waitFor(() => expect(pressed('bullet-list')).toBe('true'));
    await userEvent.keyboard('{Enter}two');
    expect(editor.value).toBe('- one\n- two');
    await vi.waitFor(() => expect(disabled('indent')).toBe(false));
    await click('indent');
    await vi.waitFor(() => expect(editor.value).toBe('- one\n  - two'));
    await vi.waitFor(() => expect(disabled('indent')).toBe(true));
    await click('ordered-list');
    await vi.waitFor(() => expect(editor.value).toBe('- one\n  1. two'));
    await vi.waitFor(() => expect(pressed('ordered-list')).toBe('true'));
    await click('outdent');
    await vi.waitFor(() => expect(editor.value).toBe('- one\n- two'));
    // Tab and Shift+Tab, bound to the list item commands of the type.
    await userEvent.keyboard('{Tab}');
    expect(editor.value).toBe('- one\n  - two');
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(editor.value).toBe('- one\n- two');
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(editor.value).toBe('- one\n\ntwo');
    await vi.waitFor(() => expect(pressed('bullet-list')).toBe('false'));
    await userEvent.keyboard('{Control>}{Shift>}7{/Shift}{/Control}');
    expect(editor.value).toBe('- one\n\n1. two');
  });

  it('wraps in a blockquote and lifts out of it', async () => {
    const { editor, click, pressed } = await create('quote');
    await click('blockquote');
    await vi.waitFor(() => expect(editor.value).toBe('> quote'));
    await vi.waitFor(() => expect(pressed('blockquote')).toBe('true'));
    await click('blockquote');
    await vi.waitFor(() => expect(editor.value).toBe('quote'));
    await vi.waitFor(() => expect(pressed('blockquote')).toBe('false'));
  });

  it('undoes each command in one step, with the button and the keys', async () => {
    const { editor, click, choose, inputs } = await create('one');
    await userEvent.keyboard('{Control>}a{/Control}');
    await click('bold');
    await choose('heading-1');
    await click('blockquote');
    await vi.waitFor(() => expect(editor.value).toBe('> # **one**'));
    await click('undo');
    await vi.waitFor(() => expect(editor.value).toBe('# **one**'));
    await editor.setFocus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('**one**');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('one');
    await click('redo');
    await vi.waitFor(() => expect(editor.value).toBe('**one**'));
    expect(inputs).toEqual(['**one**', '# **one**', '> # **one**', '# **one**', '**one**', 'one', '**one**']);
  });

  it('emits kmChange once when the focus leaves after commands, with the value then', async () => {
    const { editor, click, changes } = await create('one');
    await click('bullet-list');
    await click('blockquote');
    await vi.waitFor(() => expect(editor.value).toBe('> - one'));
    expect(changes).toEqual([]);
    const out = document.getElementById('out') as HTMLElement;

    await userEvent.click(out);
    await vi.waitFor(() => expect(changes).toEqual(['> - one']));
  });
});

import { describe, expect, it, vi } from 'vitest';
import './km-editor';
import type { PromptDetail } from '../../core';
import { registerTextType } from '../../default-registry';
import { markdown } from '../../types/markdown';

// Stencil's simulated DOM has no MutationObserver nor selection: the engine cannot show an editor there. These tests use
// an element that is not in the document, whose methods work on the content alone; km-editor.browser.ts tests the rest.

const create = (attributes: Record<string, string> = {}) => {
  const editor = document.createElement('km-editor') as HTMLKmEditorElement;
  Object.entries(attributes).forEach(([name, value]) => editor.setAttribute(name, value));
  return editor;
};

describe('km-editor, not in a document', () => {
  it('has the value it was given, as is', async () => {
    const editor = create();
    editor.value = 'a\r\nb';
    expect(editor.value).toBe('a\r\nb');
    expect(await editor.getValue()).toBe('a\r\nb');
    expect(await editor.getDocument()).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
      ],
    });
  });

  it('gives its toolbar as data and the state of commands', async () => {
    const editor = create();
    expect(await editor.getToolbar()).toMatchObject({ type: 'plain', items: [{ command: 'undo' }, { command: 'redo' }], shortcuts: { undo: ['Mod-z'] } });
    await editor.setValue('a');
    await editor.setValue('a\nb', { addToHistory: true });
    expect(await editor.getCommandStates(['undo', 'redo', 'bold'])).toEqual({
      undo: { enabled: true, active: false, toggle: false },
      redo: { enabled: false, active: false, toggle: false },
      bold: { enabled: false, active: false, toggle: false },
    });
  });

  it('runs its methods: setValue, exec, undo, setDocument', async () => {
    const editor = create();
    await editor.setValue('a');
    await editor.setValue('a\nb', { addToHistory: true });
    expect(await editor.canExec('undo')).toBe(true);
    expect(await editor.undo()).toBe(true);
    expect(editor.value).toBe('a');
    expect(await editor.redo()).toBe(true);
    expect(await editor.exec('select-all')).toBe(true);
    await editor.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }, { type: 'paragraph' }] });
    expect(editor.value).toBe('x\n');
    expect(await editor.exec('unknown')).toBe(false);
    // The source view is for a type that has one: the plain text is its own source.
    expect(await editor.exec('toggle-source')).toBe(false);
  });
});

/** The callbacks of a form-associated custom element, which the browser calls (the runtime puts them on the element). */
type FormAssociated = HTMLKmEditorElement & {
  formResetCallback(): void;
  formStateRestoreCallback(state: unknown, mode: string): void;
  formDisabledCallback(isDisabled: boolean): void;
};

const createField = (attributes: Record<string, string> = {}) => create(attributes) as FormAssociated;

describe('km-editor as a form field, not in a document', () => {
  it('a form reset gives back the value set before the first edit by the user', async () => {
    // An element out of the document cannot dispatch events: Stencil warns of it.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const editor = createField({ value: 'initial' });
    editor.value = 'second';
    await editor.setValue('third');
    await editor.setValue('fourth', { addToHistory: true });
    // The first change by the user (an undo is one): the default value stays the one before it.
    await editor.undo();
    expect(editor.value).toBe('third');
    await editor.setValue('after');
    editor.formResetCallback();
    expect(editor.value).toBe('fourth');
    // The next edit by the user is the first again.
    await editor.setValue('fifth', { addToHistory: true });
    await editor.undo();
    editor.formResetCallback();
    expect(editor.value).toBe('fifth');
  });

  it('a form reset keeps the value that was set at the load when nothing changed', () => {
    const editor = createField({ value: 'initial' });
    editor.value = 'changed';
    editor.formResetCallback();
    expect(editor.value).toBe('changed');
  });

  it('the state the browser gives back is the value', () => {
    const editor = createField();
    editor.formStateRestoreCallback('restored\ntext', 'restore');
    expect(editor.value).toBe('restored\ntext');
    // Something that is not the text it gave is ignored.
    editor.formStateRestoreCallback(null, 'restore');
    expect(editor.value).toBe('restored\ntext');
  });

  it('emits kmInput and kmChange at once for a change from code that emits, nothing for the others', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const editor = createField();
    const events: string[] = [];
    ['kmInput', 'kmChange', 'kmFocus', 'kmBlur', 'kmSelectionChange'].forEach(name =>
      editor.addEventListener(name, event => events.push(`${name}:${(event as CustomEvent).detail?.value ?? ''}`)),
    );

    editor.value = 'a';
    await editor.setValue('b');
    expect(events).toEqual([]);
    await editor.setValue('c', { emit: true });
    expect(events).toEqual(['kmInput:c', 'kmChange:c']);
  });

  it('does not take the focus while disabled, by its property or by a disabled fieldset', async () => {
    const editor = createField();
    editor.disabled = true;
    await expect(editor.setFocus()).resolves.toBeUndefined();
    editor.disabled = false;
    editor.formDisabledCallback(true);
    await expect(editor.setFocus({ at: 'end' })).resolves.toBeUndefined();
  });

  it('checks its validity without form internals: valid', async () => {
    const editor = createField();
    editor.required = true;
    expect(await editor.checkValidity()).toBe(true);
    expect(await editor.reportValidity()).toBe(true);
  });

  describe('runCommand', () => {
    const markdownEditor = async (value: string) => {
      registerTextType(markdown);
      const editor = create({ type: 'markdown' });
      await editor.setValue(value);
      await editor.exec('select-all');
      return editor;
    };

    it('runs a command as exec() does, and has the same answer for what cannot run', async () => {
      const editor = create();
      await editor.setValue('abc');
      expect(await editor.runCommand('select-all')).toBe(true);
      expect(await editor.runCommand('no-such-command')).toBe(false);
    });

    it('emits kmPrompt for a command that asks for what it is not given, and lets the host answer', async () => {
      const editor = await markdownEditor('select me');
      const prompts: PromptDetail[] = [];
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        prompts.push((event as CustomEvent<PromptDetail>).detail);
      });
      expect(await editor.runCommand('link')).toBe(true);
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toMatchObject({
        command: 'link',
        label: 'Link',
        editing: false,
        fields: [
          { name: 'href', label: 'URL', required: true, value: '' },
          { name: 'title', label: 'Title' },
        ],
      });
      expect(prompts[0].remove).toBeUndefined();
      expect(prompts[0].apply({ href: 'javascript:alert(1)' })).toBe(false);
      expect(await editor.getValue()).toBe('select me');
      expect(prompts[0].apply({ href: 'https://example.com', title: '' })).toBe(true);
      expect(await editor.getValue()).toBe('[select me](https://example.com)');
      // Answered once.
      expect(prompts[0].cancel()).toBeUndefined();
      expect(prompts[0].apply({ href: 'https://other.example' })).toBe(false);
      expect(await editor.getValue()).toBe('[select me](https://example.com)');
    });

    it('translates the texts of the prompt with the labels of the editor', async () => {
      const editor = await markdownEditor('x');
      editor.labels = { link: 'Lien', url: 'Adresse' };
      let detail: PromptDetail | undefined;
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        detail = (event as CustomEvent<PromptDetail>).detail;
      });
      await editor.runCommand('link');
      expect(detail?.label).toBe('Lien');
      expect(detail?.fields[0].label).toBe('Adresse');
      expect(detail?.fields[1].label).toBe('Title');
    });

    it('does not emit kmPrompt for exec(), nor ask a read-only editor', async () => {
      const editor = await markdownEditor('x');
      const prompt = vi.fn();
      editor.addEventListener('kmPrompt', prompt);
      expect(await editor.exec('link')).toBe(false);
      editor.readonly = true;
      expect(await editor.runCommand('link')).toBe(false);
      expect(prompt).not.toHaveBeenCalled();
    });

    it('signals its toolbars after a change from code, without kmInput nor kmChange', async () => {
      const editor = create();
      const signal = vi.fn();
      const emitted = vi.fn();
      editor.addEventListener('kmToolbarRefresh', signal);
      editor.addEventListener('kmInput', emitted);
      editor.addEventListener('kmChange', emitted);
      await editor.setValue('a');
      editor.value = 'b';
      expect(signal).toHaveBeenCalledTimes(2);
      expect(emitted).not.toHaveBeenCalled();
    });
  });
});

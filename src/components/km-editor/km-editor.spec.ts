import { describe, expect, it, vi } from 'vitest';
import './km-editor';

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
    await expect(editor.exec('toggle-source')).rejects.toThrow(/not supported yet/);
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
});

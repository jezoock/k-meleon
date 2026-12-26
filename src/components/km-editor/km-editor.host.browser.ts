import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { SelectionChangeDetail, ValueChangeDetail } from '../../core';
import { accessibleNode, clipboardEvent, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// The editor as a field of a page: forms, events, states and accessibility (KM-04), with a real keyboard, focus, forms
// and, in Chromium, the accessibility tree (test/helpers/browser.ts). km-editor.browser.ts tests its content.

type Editor = HTMLKmEditorElement;

/** The editable element of an editor (the engine's). */
const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

/** The node of the editable element of the first editor in the accessibility tree: Chromium only (hasAccessibilityTree). */
const textbox = () => accessibleNode('km-editor .km-editor__content');

/** The name of the editable element of the first editor, as its ARIA attributes give it: in every browser. */
const domName = () => {
  const area = content(document.body);
  const ids = area.getAttribute('aria-labelledby');
  if (!ids) return area.getAttribute('aria-label') ?? '';
  return ids
    .split(' ')
    .map(id => document.getElementById(id)?.textContent?.trim())
    .join(' ');
};

/** The entries a form would submit (its form data, which a submission builds), as one object. */
const entries = (form: HTMLFormElement) => {
  const data: Record<string, FormDataEntryValue> = {};
  new FormData(form).forEach((value, name) => (data[name] = value));
  return data;
};

/** Records the events of an element: their names, with `detail.value` for those that have one (read when they are dispatched). */
const record = (target: EventTarget, names: string[]) => {
  const events: string[] = [];
  names.forEach(name =>
    target.addEventListener(name, event => {
      const detail = (event as CustomEvent<ValueChangeDetail | undefined>).detail;
      events.push(detail && 'value' in detail ? `${name}:${detail.value}` : name);
    }),
  );
  return events;
};

/** Focuses an editor with the caret at the end, and waits for the selection to reach the engine. */
const focusEnd = async (editor: Editor) => {
  await editor.setFocus({ at: 'end' });
  await nextFrame();
};

/** Moves the focus to the button of the page. */
const leave = async () => {
  (document.querySelector('#other') as HTMLElement).focus();
  await nextFrame();
};

describe('km-editor as a form field', () => {
  describe('submission', () => {
    it('submits its value under its name, as the text of a textarea', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="one"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      expect(entries(form)).toEqual({ body: 'one' });

      await focusEnd(editor);
      await userEvent.keyboard('{Enter}two');
      expect(entries(form)).toEqual({ body: 'one\ntwo' });

      await editor.setValue('from code');
      expect(entries(form)).toEqual({ body: 'from code' });
      editor.value = 'from the property';
      expect(entries(form)).toEqual({ body: 'from the property' });
      expect(form.elements.namedItem('body')).toBe(editor);
    });

    it('submits through a real submission, with the value the user typed', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body"></km-editor><button>Send</button></form>');
      const editor = form.querySelector('km-editor') as Editor;
      const submitted: Record<string, FormDataEntryValue>[] = [];
      form.addEventListener('submit', event => {
        event.preventDefault();
        submitted.push(entries(form));
      });

      await focusEnd(editor);
      await userEvent.keyboard('Hello');
      await userEvent.click(form.querySelector('button') as HTMLElement);

      expect(submitted).toEqual([{ body: 'Hello' }]);
    });

    it('submits nothing without a name, and an empty value as the empty string', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor value="x"></km-editor><km-editor name="empty"></km-editor></form>');
      expect(entries(form)).toEqual({ empty: '' });
    });

    it('is a form-associated element: it belongs to its form, from a form attribute too', async () => {
      await mount('<form id="f"></form><km-editor name="a" form="f" value="x"></km-editor>');
      const form = document.getElementById('f') as HTMLFormElement;
      expect(entries(form)).toEqual({ a: 'x' });
      expect((document.querySelector('km-editor') as Editor).validity.valid).toBe(true);
    });
  });

  describe('required', () => {
    const mountRequired = async (attributes = '') => {
      const form = await mount<HTMLFormElement>(
        `<form><km-editor name="body" required ${attributes} label="Body"></km-editor><button id="send">Send</button></form><button id="other">Other</button>`,
      );
      const editor = form.querySelector('km-editor') as Editor;
      const submits: string[] = [];
      form.addEventListener('submit', event => {
        event.preventDefault();
        submits.push('submit');
      });
      return { form, editor, submits };
    };

    it('is invalid while empty: valueMissing with a message, no submission, an invalid event', async () => {
      const { form, editor, submits } = await mountRequired();
      const events = record(editor, ['invalid']);

      expect(form.checkValidity()).toBe(false);
      expect(editor.validity.valueMissing).toBe(true);
      expect(editor.willValidate).toBe(true);
      expect(editor.validationMessage).not.toBe('');
      expect(events).toEqual(['invalid']);

      form.requestSubmit();
      expect(submits).toEqual([]);
      expect(events).toEqual(['invalid', 'invalid']);

      await editor.setValue('text');
      expect(form.checkValidity()).toBe(true);
      expect(editor.validity.valid).toBe(true);
      form.requestSubmit();
      expect(submits).toEqual(['submit']);
    });

    it('anchors its validity to the editable element: reporting it shows the message there and focuses it', async () => {
      const { form, editor } = await mountRequired();

      expect(form.reportValidity()).toBe(false);
      await nextFrame();

      expect(document.activeElement).toBe(content(editor));
    });

    it('checkValidity() and reportValidity() of the element behave as a native control', async () => {
      const { editor } = await mountRequired();
      const events = record(editor, ['invalid']);

      expect(await editor.checkValidity()).toBe(false);
      expect(events).toEqual(['invalid']);
      expect(await editor.reportValidity()).toBe(false);
      await nextFrame();
      expect(document.activeElement).toBe(content(editor));

      await editor.setValue('x');
      expect(await editor.checkValidity()).toBe(true);
      expect(events).toHaveLength(2);
    });

    it('an editor with only an empty line is empty; a blank line is not', async () => {
      const { editor } = await mountRequired();
      await editor.setValue('\n');
      expect(editor.validity.valueMissing).toBe(false);
      await editor.setValue('');
      expect(editor.validity.valueMissing).toBe(true);
    });

    it('shows the invalid state after an invalid event or a change by the user, not before', async () => {
      const { form, editor } = await mountRequired();
      expect(editor.classList.contains('--invalid')).toBe(false);
      expect(editor.matches(':state(user-invalid)')).toBe(false);
      expect(content(editor).getAttribute('aria-invalid')).toBe('false');
      if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ invalid: 'false' });

      form.checkValidity();
      await nextFrame();
      expect(editor.classList.contains('--invalid')).toBe(true);
      expect(editor.matches(':state(user-invalid)')).toBe(true);
      expect(content(editor).getAttribute('aria-invalid')).toBe('true');
      if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ invalid: 'true' });
      expect(content(editor).getAttribute('aria-invalid')).toBe('true');

      await focusEnd(editor);
      await userEvent.keyboard('a');
      await nextFrame();
      expect(editor.classList.contains('--invalid')).toBe(false);
      expect(editor.matches(':state(user-invalid)')).toBe(false);
      expect(content(editor).hasAttribute('aria-invalid')).toBe(false);

      await userEvent.keyboard('{Backspace}');
      await nextFrame();
      expect(editor.classList.contains('--invalid')).toBe(true);
      expect(editor.matches(':state(user-invalid)')).toBe(true);
    });

    it('shows the invalid state after a change by the user without an earlier invalid event', async () => {
      const { editor } = await mountRequired();
      await focusEnd(editor);
      await userEvent.keyboard('a{Backspace}');
      await nextFrame();
      expect(editor.classList.contains('--invalid')).toBe(true);
    });

    it('takes its message from labels.valueMissing, an object or a JSON string', async () => {
      const { editor } = await mountRequired();
      editor.labels = { valueMissing: 'Write something.' };
      await nextFrame();
      expect(editor.validationMessage).toBe('Write something.');
      editor.labels = '{"valueMissing": "Écrivez un texte."}';
      await nextFrame();
      expect(editor.validationMessage).toBe('Écrivez un texte.');
      editor.labels = {};
      await nextFrame();
      expect(editor.validationMessage).not.toBe('Écrivez un texte.');
      expect(editor.validationMessage).not.toBe('');
    });

    it('is not validated while readonly or disabled, as a native field', async () => {
      const { form, editor } = await mountRequired('readonly');
      expect(form.checkValidity()).toBe(true);
      expect(editor.willValidate).toBe(false);
      editor.readonly = false;
      await nextFrame();
      expect(form.checkValidity()).toBe(false);
      editor.disabled = true;
      await nextFrame();
      expect(form.checkValidity()).toBe(true);
      expect(editor.willValidate).toBe(false);
    });
  });

  describe('reset and restore', () => {
    it('a form reset gives back the value set before the first edit by the user', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="initial"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      const events = record(editor, ['kmInput', 'kmChange']);
      await focusEnd(editor);
      await userEvent.keyboard(' edited');
      expect(editor.value).toBe('initial edited');
      events.length = 0;

      form.reset();
      await nextFrame();

      expect(editor.value).toBe('initial');
      expect(entries(form)).toEqual({ body: 'initial' });
      expect(content(editor).textContent).toBe('initial');
      expect(events).toEqual([]);
      // The history starts again.
      expect(await editor.canExec('undo')).toBe(false);
    });

    it('a value set from code before the first edit is the default one; after it, it is not', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="a"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      await editor.setValue('b');
      editor.value = 'c';

      await focusEnd(editor);
      await userEvent.keyboard('d');
      await editor.setValue('set after the edit');
      form.reset();
      await nextFrame();
      expect(editor.value).toBe('c');

      // After a reset, the next edit by the user is the first again.
      await editor.setValue('e');
      form.reset();
      await nextFrame();
      expect(editor.value).toBe('e');
    });

    it('a form reset hides the invalid state', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" required label="Body"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      form.checkValidity();
      await nextFrame();
      expect(editor.classList.contains('--invalid')).toBe(true);

      form.reset();
      await nextFrame();

      expect(editor.classList.contains('--invalid')).toBe(false);
      expect(editor.matches(':state(user-invalid)')).toBe(false);
      expect(editor.validity.valueMissing).toBe(true);
    });

    it('formStateRestoreCallback gives back the value (history navigation, autofill)', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="a"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      const events = record(editor, ['kmInput']);

      (editor as unknown as { formStateRestoreCallback(state: string, mode: string): void }).formStateRestoreCallback('restored\ntext', 'restore');
      await nextFrame();

      expect(editor.value).toBe('restored\ntext');
      expect(entries(form)).toEqual({ body: 'restored\ntext' });
      expect(events).toEqual([]);
    });
  });

  describe('reset and restore together', () => {
    it('a restored value is not the default one: a reset after it gives back the value of the load', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="orig"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;

      (editor as unknown as { formStateRestoreCallback(state: string, mode: string): void }).formStateRestoreCallback('restored', 'restore');
      expect(editor.value).toBe('restored');
      await focusEnd(editor);
      await userEvent.keyboard('!');
      form.reset();
      await nextFrame();

      expect(editor.value).toBe('orig');
      // And a reset itself does not change it either.
      form.reset();
      expect(editor.value).toBe('orig');
    });
  });

  describe('disabled', () => {
    it('a disabled editor is not submitted, not editable, not focusable and dimmed by a class', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="x" disabled label="Body"></km-editor></form><button id="other">Other</button>');
      const editor = form.querySelector('km-editor') as Editor;
      const events = record(editor, ['kmFocus', 'kmInput']);

      expect(entries(form)).toEqual({});
      expect(editor.classList.contains('--disabled')).toBe(true);
      expect(Number(getComputedStyle(editor).opacity)).toBeLessThan(1);
      expect(content(editor).getAttribute('contenteditable')).toBe('false');
      expect(content(editor).hasAttribute('tabindex')).toBe(false);
      expect(editor.hasAttribute('tabindex')).toBe(false);

      await editor.setFocus();
      editor.focus();
      // A user cannot click a disabled control (the tools of the test refuse to): its events are sent.
      content(editor).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      content(editor).focus();
      content(editor).click();
      await userEvent.keyboard('typed');
      expect(document.activeElement).not.toBe(content(editor));
      expect(document.activeElement).not.toBe(editor);
      expect(editor.value).toBe('x');
      expect(events).toEqual([]);

      await userEvent.tab();
      expect(document.activeElement?.id).toBe('other');
    });

    it('a disabled fieldset disables it, without changing its disabled property', async () => {
      const form = await mount<HTMLFormElement>('<form><fieldset><km-editor name="body" value="x" label="Body"></km-editor></fieldset></form>');
      const editor = form.querySelector('km-editor') as Editor;
      const fieldset = form.querySelector('fieldset') as HTMLFieldSetElement;
      expect(entries(form)).toEqual({ body: 'x' });

      fieldset.disabled = true;
      await nextFrame();
      expect(entries(form)).toEqual({});
      expect(editor.disabled).toBeFalsy();
      expect(editor.classList.contains('--disabled')).toBe(true);
      expect(content(editor).getAttribute('contenteditable')).toBe('false');
      expect(content(editor).getAttribute('aria-disabled')).toBe('true');
      if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ disabled: true });

      fieldset.disabled = false;
      await nextFrame();
      expect(entries(form)).toEqual({ body: 'x' });
      expect(editor.classList.contains('--disabled')).toBe(false);
      expect(content(editor).getAttribute('contenteditable')).toBe('true');
      await focusEnd(editor);
      expect(document.activeElement).toBe(content(editor));
    });

    it('an editor that gets disabled while it has the focus loses it', async () => {
      const editor = await mount<Editor>('<km-editor value="x"></km-editor>');
      await focusEnd(editor);
      expect(document.activeElement).toBe(content(editor));

      editor.disabled = true;
      await nextFrame();

      expect(document.activeElement).not.toBe(content(editor));
    });
  });

  describe('readonly', () => {
    const mountReadonly = async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" readonly value="one&#10;two" label="Body"></km-editor></form><button id="other">Other</button>');
      return { form, editor: form.querySelector('km-editor') as Editor };
    };

    it('shows the content, takes the focus, and typing does nothing', async () => {
      const { editor } = await mountReadonly();
      const events = record(editor, ['kmInput', 'kmChange', 'kmFocus']);
      expect(content(editor).getAttribute('contenteditable')).toBe('false');
      expect(editor.classList.contains('--readonly')).toBe(true);

      await focusEnd(editor);
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard('typed{Enter}{Backspace}{Delete}');
      await userEvent.keyboard('{Control>}z{/Control}');

      expect(editor.value).toBe('one\ntwo');
      expect(content(editor).textContent).toBe('onetwo');
      expect(events).toEqual(['kmFocus']);
    });

    it('is submitted with its form', async () => {
      const { form } = await mountReadonly();
      expect(entries(form)).toEqual({ body: 'one\ntwo' });
    });

    it('does not trap the focus: Tab goes on, Shift+Tab goes back', async () => {
      const { editor } = await mountReadonly();
      await userEvent.tab();
      expect(document.activeElement).toBe(content(editor));
      await userEvent.tab();
      expect(document.activeElement?.id).toBe('other');
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(content(editor));
    });

    it('lets the user select the content, with the mouse and the keyboard, and copy it', async () => {
      const { editor } = await mountReadonly();
      await userEvent.dblClick(content(editor).firstElementChild as HTMLElement);
      expect(getSelection()?.toString()).toBe('one');

      await focusEnd(editor);
      await userEvent.keyboard('{Control>}a{/Control}');
      expect(getSelection()?.toString().replace(/\s+/g, ' ').trim()).toBe('one two');
      expect(content(editor).contains(getSelection()?.anchorNode ?? null)).toBe(true);

      const clipboardData = new DataTransfer();
      content(editor).dispatchEvent(clipboardEvent('copy', clipboardData));
      expect(clipboardData.getData('text/plain')).toBe('one\ntwo');
    });

    it('emits kmSelectionChange when the selection moves', async () => {
      const { editor } = await mountReadonly();
      const events: SelectionChangeDetail[] = [];
      editor.addEventListener('kmSelectionChange', event => events.push((event as CustomEvent<SelectionChangeDetail>).detail));
      await userEvent.dblClick(content(editor).firstElementChild as HTMLElement);
      await nextFrame();
      expect(events.length).toBeGreaterThan(0);
      expect(events.at(-1)?.selection.empty).toBe(false);
    });

    it('code keeps its power over the content: exec(), undo() and redo() still edit, as the value does', async () => {
      const { editor } = await mountReadonly();
      await editor.setValue('b', { addToHistory: true });
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('one\ntwo');
      expect(await editor.redo()).toBe(true);
      expect(editor.value).toBe('b');
      expect(await editor.exec('undo')).toBe(true);
      expect(editor.value).toBe('one\ntwo');
    });

    it('the value can still be set from code; the editor is editable again without readonly', async () => {
      const { editor } = await mountReadonly();
      await editor.setValue('from code');
      expect(content(editor).textContent).toBe('from code');

      editor.readonly = false;
      await nextFrame();
      expect(content(editor).getAttribute('contenteditable')).toBe('true');
      expect(editor.classList.contains('--readonly')).toBe(false);
      await focusEnd(editor);
      await userEvent.keyboard('!');
      expect(editor.value).toBe('from code!');
    });
  });

  describe('placeholder', () => {
    const placeholderOf = (editor: Element) => {
      const block = content(editor).firstElementChild as HTMLElement;
      return getComputedStyle(block, '::before').content;
    };

    it('is shown while the editor is empty, and not part of the value nor of the document', async () => {
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" placeholder="Write here" label="Body"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;

      expect(placeholderOf(editor)).toBe('"Write here"');
      expect(getComputedStyle(content(editor).firstElementChild as HTMLElement, '::before').position).toBe('absolute');
      expect(editor.value).toBe('');
      expect(content(editor).textContent).toBe('');
      expect(entries(form)).toEqual({ body: '' });
      expect(await editor.getDocument()).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(content(editor).getAttribute('aria-placeholder')).toBe('Write here');
      expect(editor.classList.contains('--empty')).toBe(true);
    });

    it('goes when there is content, and comes back when it is empty again', async () => {
      const editor = await mount<Editor>('<km-editor placeholder="Write here"></km-editor>');
      await focusEnd(editor);

      // The placeholder is drawn by the view at once; the class of the host comes with the next render, a later frame.
      await userEvent.keyboard('a');
      expect(placeholderOf(editor)).toBe('none');
      await vi.waitFor(() => expect(editor.classList.contains('--empty')).toBe(false));
      await userEvent.keyboard('{Backspace}');
      expect(placeholderOf(editor)).toBe('"Write here"');
      await vi.waitFor(() => expect(editor.classList.contains('--empty')).toBe(true));

      // An empty line is content: two blocks.
      await userEvent.keyboard('{Enter}');
      expect(placeholderOf(editor)).toBe('none');
      expect(editor.value).toBe('\n');
      await editor.setValue('');
      expect(placeholderOf(editor)).toBe('"Write here"');
      await editor.setValue('text');
      expect(placeholderOf(editor)).toBe('none');
    });

    it('can be set and changed later, and removed', async () => {
      const editor = await mount<Editor>('<km-editor></km-editor>');
      expect(placeholderOf(editor)).toBe('none');
      expect(content(editor).hasAttribute('aria-placeholder')).toBe(false);

      editor.placeholder = 'First';
      await nextFrame();
      expect(placeholderOf(editor)).toBe('"First"');
      editor.placeholder = 'Second';
      await nextFrame();
      expect(placeholderOf(editor)).toBe('"Second"');
      expect(content(editor).getAttribute('aria-placeholder')).toBe('Second');
      editor.placeholder = '';
      await nextFrame();
      expect(placeholderOf(editor)).toBe('none');
      expect(content(editor).hasAttribute('aria-placeholder')).toBe(false);
    });

    it('does not take the pointer: a click on it puts the caret in the editor', async () => {
      const editor = await mount<Editor>('<km-editor placeholder="Write here"></km-editor>');
      await userEvent.click(content(editor));
      await userEvent.keyboard('hi');
      expect(editor.value).toBe('hi');
    });
  });
});

describe('km-editor events', () => {
  const mountEditor = async (attributes = '') => {
    await mount(`<km-editor value="start" ${attributes}></km-editor><button id="other">Other</button>`);
    return document.querySelector('km-editor') as Editor;
  };

  it('kmFocus and kmBlur: the editable element got or lost the focus, kmChange comes first', async () => {
    const editor = await mountEditor();
    const events = record(editor, ['kmFocus', 'kmBlur', 'kmChange']);

    await editor.setFocus();
    await nextFrame();
    expect(events).toEqual(['kmFocus']);
    await userEvent.keyboard('!');
    await leave();

    expect(events).toEqual(['kmFocus', 'kmChange:!start', 'kmBlur']);
  });

  it('focusing the host puts the focus in the editable element, with one kmFocus', async () => {
    const editor = await mountEditor();
    const events = record(editor, ['kmFocus', 'kmBlur']);

    editor.focus();
    await nextFrame();

    expect(document.activeElement).toBe(content(editor));
    expect(events).toEqual(['kmFocus']);
    expect(editor.matches(':focus-within')).toBe(true);
  });

  it('kmFocus and kmBlur bubble out of the element', async () => {
    const editor = await mountEditor();
    const events = record(document.body, ['kmFocus', 'kmBlur']);
    await editor.setFocus();
    await leave();
    expect(events).toEqual(['kmFocus', 'kmBlur']);
  });

  it('kmChange: once when the focus leaves with another value, with the value', async () => {
    const editor = await mountEditor();
    const events = record(editor, ['kmChange', 'kmInput']);
    await focusEnd(editor);

    await userEvent.keyboard('ab');
    await userEvent.keyboard('{Enter}c');
    expect(events).toEqual(['kmInput:starta', 'kmInput:startab', 'kmInput:startab\n', 'kmInput:startab\nc']);
    await leave();

    expect(events.filter(event => event.startsWith('kmChange'))).toEqual(['kmChange:startab\nc']);
  });

  it('kmChange: once per focus session with a change, never without one', async () => {
    const editor = await mountEditor();
    const changes = record(editor, ['kmChange']);

    // Focus and leave, with no change.
    await focusEnd(editor);
    await leave();
    expect(changes).toEqual([]);

    // A change, then undone: the value is the one it had at focus.
    await focusEnd(editor);
    await userEvent.keyboard('x');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(editor.value).toBe('start');
    await leave();
    expect(changes).toEqual([]);

    // A change: one event, however many edits.
    await focusEnd(editor);
    await userEvent.keyboard('one');
    await userEvent.keyboard('two');
    await leave();
    expect(changes).toEqual(['kmChange:startonetwo']);

    // Focus again, no change: nothing more.
    await focusEnd(editor);
    await leave();
    expect(changes).toHaveLength(1);

    // Another session with a change: another event.
    await focusEnd(editor);
    await userEvent.keyboard('!');
    await leave();
    expect(changes).toEqual(['kmChange:startonetwo', 'kmChange:startonetwo!']);
  });

  it('kmChange: not from the value set from code, while focused or not', async () => {
    const editor = await mountEditor();
    const events = record(editor, ['kmChange', 'kmInput']);

    editor.value = 'a';
    await editor.setValue('b');
    await editor.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'c' }] }] });
    await focusEnd(editor);
    editor.value = 'd';
    await editor.setValue('e', { addToHistory: true });
    await leave();

    expect(events).toEqual([]);
  });

  it('kmChange: a change from code with emit follows kmInput, at once, or when the focus leaves', async () => {
    const editor = await mountEditor();
    const events = record(editor, ['kmChange', 'kmInput']);

    await editor.setValue('a', { emit: true });
    expect(events).toEqual(['kmInput:a', 'kmChange:a']);
    events.length = 0;

    await focusEnd(editor);
    await editor.setValue('b', { emit: true });
    expect(events).toEqual(['kmInput:b']);
    await leave();
    expect(events).toEqual(['kmInput:b', 'kmChange:b']);
  });

  it('kmChange: a change from code that does not emit becomes the value the focus is compared with', async () => {
    const editor = await mountEditor();
    const changes = record(editor, ['kmChange']);
    await focusEnd(editor);
    await userEvent.keyboard('!');
    await editor.setValue('replaced');
    await leave();
    expect(changes).toEqual([]);

    // The user changes it after that: a change.
    await focusEnd(editor);
    await editor.setValue('again');
    await userEvent.keyboard('?');
    await leave();
    expect(changes).toEqual(['kmChange:?again']);
  });

  it('kmChange: a form reset during the focus gives none', async () => {
    const form = await mount<HTMLFormElement>('<form><km-editor name="body" value="start"></km-editor></form><button id="other">Other</button>');
    const editor = form.querySelector('km-editor') as Editor;
    const events = record(editor, ['kmChange', 'kmBlur']);
    await focusEnd(editor);
    await userEvent.keyboard('typed');

    form.reset();
    await nextFrame();
    expect(editor.value).toBe('start');
    await leave();

    expect(events).toEqual(['kmBlur']);
  });

  it('a click on the padding while the editor has the focus keeps the focus session', async () => {
    await mount('<km-editor value="start" style="padding: 20px"></km-editor><button id="other">Other</button>');
    const editor = document.querySelector('km-editor') as Editor;
    const events = record(editor, ['kmFocus', 'kmBlur', 'kmChange']);
    await focusEnd(editor);
    await userEvent.keyboard('!');

    await userEvent.click(editor, { position: { x: 4, y: 4 } });
    await nextFrame();
    expect(document.activeElement).toBe(content(editor));
    expect(events).toEqual(['kmFocus']);

    await userEvent.keyboard('?');
    await leave();
    expect(events).toEqual(['kmFocus', 'kmChange:start!?', 'kmBlur']);
  });

  it('kmChange: an editor removed from the document while it has the focus commits once at most, never later', async () => {
    const editor = await mountEditor();
    const changes = record(document.body, ['kmChange']);
    await focusEnd(editor);
    await userEvent.keyboard('!');

    // The browser decides whether it fires the focus events of a removed element (Chromium does): nothing is made up.
    editor.remove();
    await nextFrame();
    const atRemoval = [...changes];
    expect(atRemoval.length).toBeLessThanOrEqual(1);
    document.body.appendChild(editor);
    await nextFrame();
    await focusEnd(editor);
    await leave();

    expect(changes).toEqual(atRemoval);
  });

  it('kmSelectionChange: the selection moved, with where it is', async () => {
    const editor = await mountEditor();
    const details: SelectionChangeDetail[] = [];
    editor.addEventListener('kmSelectionChange', event => details.push((event as CustomEvent<SelectionChangeDetail>).detail));

    await focusEnd(editor);
    expect(details.at(-1)?.selection).toEqual({ anchor: 6, head: 6, from: 6, to: 6, empty: true, marks: [], block: { type: 'paragraph', attrs: {} }, code: false });

    details.length = 0;
    await userEvent.keyboard('{ArrowLeft}');
    expect(details).toHaveLength(1);
    expect(details[0].selection).toMatchObject({ anchor: 5, head: 5, empty: true });

    await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    expect(details.at(-1)?.selection).toMatchObject({ anchor: 5, head: 3, from: 3, to: 5, empty: false });
  });

  it('kmSelectionChange: not from the value set from code, nor when the selection stays', async () => {
    const editor = await mountEditor();
    await focusEnd(editor);
    const events = record(editor, ['kmSelectionChange']);

    editor.value = 'other';
    await editor.setValue('another');
    await nextFrame();

    expect(events).toEqual([]);
  });

  it('kmSelectionChange: typing moves the caret', async () => {
    const editor = await mountEditor();
    await focusEnd(editor);
    const events = record(editor, ['kmSelectionChange']);
    await userEvent.keyboard('ab');
    expect(events).toHaveLength(2);
  });
});

describe('km-editor accessibility', () => {
  it('the editable element is a textbox that is multiline, with the name of its label property', async () => {
    await mount('<km-editor label="Message" value="Hello"></km-editor>');
    if (hasAccessibilityTree) expect(await textbox()).toMatchObject({ role: 'textbox', name: 'Message', properties: { multiline: true } });
    expect(content(document.body).getAttribute('role')).toBe('textbox');
    expect(content(document.body).getAttribute('aria-multiline')).toBe('true');
    expect(content(document.body).getAttribute('aria-label')).toBe('Message');
  });

  it('is named by a label for it (and a click on the label focuses the editor)', async () => {
    await mount('<label for="msg">Your message</label> <km-editor id="msg" name="msg"></km-editor><button id="other">Other</button>');
    const editor = document.querySelector('km-editor') as Editor;

    if (hasAccessibilityTree) expect(await textbox()).toMatchObject({ role: 'textbox', name: 'Your message' });
    expect(content(editor).getAttribute('role')).toBe('textbox');
    expect(domName()).toBe('Your message');
    expect((document.querySelector('label') as HTMLLabelElement).control).toBe(editor);

    await userEvent.click(document.querySelector('label') as HTMLElement);
    await nextFrame();
    expect(document.activeElement).toBe(content(editor));
    await userEvent.keyboard('typed');
    expect(editor.value).toBe('typed');
  });

  it('is named by a label around it, without its content in the name', async () => {
    await mount('<label>Comment <km-editor value="Some content"></km-editor></label>');
    const editor = document.querySelector('km-editor') as Editor;

    if (hasAccessibilityTree) expect(await textbox()).toMatchObject({ role: 'textbox', name: 'Comment' });
    expect(content(editor).getAttribute('role')).toBe('textbox');
    expect(domName()).toBe('Comment');
    await userEvent.click(document.querySelector('label') as HTMLElement, { position: { x: 4, y: 4 } });
    await nextFrame();
    expect(document.activeElement).toBe(content(editor));
  });

  it('has several labels in its name, and the label property comes first', async () => {
    await mount('<label for="a">First</label><label for="a">Second</label><km-editor id="a"></km-editor>');
    expect(domName()).toBe('First Second');
    if (hasAccessibilityTree) expect((await textbox())?.name).toBe('First Second');

    const editor = document.querySelector('km-editor') as Editor;
    editor.label = 'Own name';
    await nextFrame();
    expect(domName()).toBe('Own name');
    if (hasAccessibilityTree) expect((await textbox())?.name).toBe('Own name');
    editor.label = undefined as unknown as string;
    await nextFrame();
    expect(domName()).toBe('First Second');
    if (hasAccessibilityTree) expect((await textbox())?.name).toBe('First Second');
  });

  it('a label added after the editor names it', async () => {
    await mount('<km-editor id="a"></km-editor><div id="place"></div>');
    expect(domName()).toBe('');
    if (hasAccessibilityTree) expect((await textbox())?.name).toBe('');
    document.getElementById('place')?.insertAdjacentHTML('beforebegin', '<label for="a">Late label</label>');
    // The name is read again when the editor gets the focus.
    await (document.querySelector('km-editor') as Editor).setFocus();
    await nextFrame();
    expect(domName()).toBe('Late label');
    if (hasAccessibilityTree) expect((await textbox())?.name).toBe('Late label');
  });

  it('tells readonly, required and invalid to assistive technologies, and not disabled', async () => {
    await mount('<km-editor label="Body" readonly required></km-editor>');
    const editor = document.querySelector('km-editor') as Editor;
    const area = content(editor);

    expect(area.getAttribute('aria-readonly')).toBe('true');
    expect(area.getAttribute('aria-required')).toBe('true');
    expect(area.hasAttribute('aria-disabled')).toBe(false);
    if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ readonly: true, required: true, multiline: true });

    editor.readonly = false;
    await nextFrame();
    expect(area.hasAttribute('aria-readonly')).toBe(false);
    // Required and empty: invalid, but not shown before the user acts.
    expect(area.getAttribute('aria-invalid')).toBe('false');
    await editor.checkValidity();
    await nextFrame();
    expect(area.getAttribute('aria-invalid')).toBe('true');
    if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ invalid: 'true', required: true });

    editor.disabled = true;
    await nextFrame();
    expect(area.getAttribute('aria-disabled')).toBe('true');
    expect(area.hasAttribute('aria-required')).toBe(false);
    expect(area.hasAttribute('aria-invalid')).toBe(false);
    if (hasAccessibilityTree) expect((await textbox())?.properties).toMatchObject({ disabled: true });
  });

  it('the host delegates its focus: focus() and a click on its padding land in the editable element', async () => {
    await mount('<km-editor style="padding: 20px" value="x"></km-editor>');
    const editor = document.querySelector('km-editor') as Editor;

    editor.focus();
    await nextFrame();
    expect(document.activeElement).toBe(content(editor));

    (document.activeElement as HTMLElement).blur();
    await userEvent.click(editor, { position: { x: 4, y: 4 } });
    await nextFrame();
    expect(document.activeElement).toBe(content(editor));
  });

  it('is in the Tab order once, at the editable element', async () => {
    await mount('<button id="before">Before</button><km-editor label="Body"></km-editor><button id="after">After</button>');
    const editor = document.querySelector('km-editor') as Editor;
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(content(editor));
    await userEvent.tab();
    expect(document.activeElement?.id).toBe('after');
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(content(editor));
    await userEvent.tab({ shift: true });
    expect(document.activeElement?.id).toBe('before');
  });
});

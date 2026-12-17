import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { EditorErrorDetail, ValueChangeDetail } from '../../core';
import { mount, nextFrame } from '../../../test/helpers/browser';

type Editor = HTMLKmEditorElement;

/** The editable element of an editor (the engine's). */
const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content');

/** The text of each paragraph of an editor, as shown. */
const lines = (editor: Element) => Array.from(content(editor)?.children ?? []).map(paragraph => paragraph.textContent);

/** Records the `detail.value` of the `kmInput` events of an editor, read when the event is dispatched. */
const recordInput = (editor: EventTarget) => {
  const values: string[] = [];
  editor.addEventListener('kmInput', event => values.push((event as CustomEvent<ValueChangeDetail>).detail.value));
  return values;
};

/** Pastes clipboard data into an editor, as the browser does (a `paste` event on the editable element). */
const paste = (editor: Element, data: Record<string, string>) => {
  const clipboardData = new DataTransfer();
  Object.entries(data).forEach(([format, value]) => clipboardData.setData(format, value));
  content(editor)?.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
};

/** Focuses an editor with the caret at the end, and waits for the selection to reach the engine. */
const focusEnd = async (editor: Editor) => {
  await editor.setFocus({ at: 'end' });
  await nextFrame();
};

describe('km-editor in a browser', () => {
  describe('rendering', () => {
    it('shows its value, one paragraph per line, in an editable element', async () => {
      const editor = await mount<Editor>('<km-editor value="Hello"></km-editor>');
      expect(customElements.get('km-editor')).toBeDefined();
      expect(editor.classList.contains('km-editor')).toBe(true);
      expect(editor.classList.contains('km-editor--plain')).toBe(true);
      expect(getComputedStyle(editor).display).toBe('block');
      expect(content(editor)?.getAttribute('contenteditable')).toBe('true');
      expect(content(editor)?.parentElement?.classList.contains('km-editor__surface')).toBe(true);
      expect(lines(editor)).toEqual(['Hello']);

      await editor.setValue('a\n\nb');
      expect(lines(editor)).toEqual(['a', '', 'b']);
    });

    it('keeps spaces and line breaks as typed, without space between lines', async () => {
      const editor = await mount<Editor>('<km-editor></km-editor>');
      expect(getComputedStyle(content(editor) as HTMLElement).whiteSpace).toMatch(/^(pre-wrap|break-spaces)$/);
      expect(getComputedStyle(content(editor)?.firstElementChild as HTMLElement).marginTop).toBe('0px');
    });
  });

  describe('editing with the keyboard', () => {
    it('types text, Enter splits a line, Backspace joins lines', async () => {
      const editor = await mount<Editor>('<km-editor value="ab"></km-editor>');
      await focusEnd(editor);

      await userEvent.keyboard('cd');
      expect(editor.value).toBe('abcd');
      await userEvent.keyboard('{Enter}ef');
      expect(editor.value).toBe('abcd\nef');
      expect(lines(editor)).toEqual(['abcd', 'ef']);
      await userEvent.keyboard('{Backspace}{Backspace}{Backspace}');
      expect(editor.value).toBe('abcd');
      await userEvent.keyboard('{Enter}{Enter}');
      expect(editor.value).toBe('abcd\n\n');
    });

    it('undoes with Mod-z, redoes with Mod-Shift-z and Mod-y', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      await focusEnd(editor);
      await userEvent.keyboard('b');

      await userEvent.keyboard('{Control>}z{/Control}');
      expect(editor.value).toBe('a');
      await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
      expect(editor.value).toBe('ab');
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(editor.value).toBe('a');
      await userEvent.keyboard('{Control>}y{/Control}');
      expect(editor.value).toBe('ab');
    });

    it('selects all with Mod-a', async () => {
      const editor = await mount<Editor>('<km-editor value="one&#10;two"></km-editor>');
      await focusEnd(editor);

      await userEvent.keyboard('{Control>}a{/Control}x');

      expect(editor.value).toBe('x');
    });

    it('puts the caret at the start with setFocus({ at: "start" })', async () => {
      const editor = await mount<Editor>('<km-editor value="b"></km-editor>');
      await editor.setFocus({ at: 'start' });
      await nextFrame();

      await userEvent.keyboard('a');

      expect(editor.value).toBe('ab');
      expect(document.activeElement).toBe(content(editor));
    });
  });

  describe('pasting', () => {
    it('inserts the text of rich content, without its formatting', async () => {
      const editor = await mount<Editor>('<km-editor value="Start: "></km-editor>');
      await focusEnd(editor);

      paste(editor, { 'text/html': '<h1>Title</h1><p><b>bold</b> <a href="https://example.com">link</a></p>', 'text/plain': 'Title\nbold link' });

      expect(editor.value).toBe('Start: Title\nbold link');
      expect(content(editor)?.querySelectorAll('h1, b, strong, a')).toHaveLength(0);
    });

    it('inserts the text of HTML without plain text', async () => {
      const editor = await mount<Editor>('<km-editor></km-editor>');
      await focusEnd(editor);

      paste(editor, { 'text/html': '<p><em>one</em></p><p>two</p>' });

      expect(editor.value).toBe('one\ntwo');
      expect(content(editor)?.querySelectorAll('em')).toHaveLength(0);
    });
  });

  describe('dropping', () => {
    it('inserts dropped text with its blank lines, as a paste does', async () => {
      const editor = await mount<Editor>('<km-editor value="x"></km-editor>');
      const text = content(editor)?.querySelector('p')?.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 1);
      const { right, top, height } = range.getBoundingClientRect();
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/plain', 'a\n\nb');

      content(editor)?.dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: right, clientY: top + height / 2, bubbles: true, cancelable: true }));
      await nextFrame();

      expect(editor.value).toBe('xa\n\nb');
    });
  });

  describe('kmInput', () => {
    it('is emitted on each change by the user, with the value after it', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      const values = recordInput(editor);
      await focusEnd(editor);

      await userEvent.keyboard('bc');
      await editor.exec('undo');
      await focusEnd(editor);
      paste(editor, { 'text/plain': 'z' });

      expect(values).toEqual(['ab', 'abc', 'a', 'az']);
    });

    it('bubbles out of the element', async () => {
      const wrapper = await mount('<div><km-editor></km-editor></div>');
      const values = recordInput(document.body);
      await focusEnd(wrapper.querySelector('km-editor') as Editor);

      await userEvent.keyboard('x');

      expect(values).toEqual(['x']);
    });

    it('is not emitted by a change from code, unless asked', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      const values = recordInput(editor);

      editor.value = 'b';
      await editor.setValue('c');
      await editor.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'd' }] }] });
      await editor.setValue('e', { emit: true });

      expect(values).toEqual(['e']);
    });
  });

  describe('value and history', () => {
    it('is the string it was set to until the first edit, then the canonical form', async () => {
      const editor = await mount<Editor>('<km-editor></km-editor>');
      editor.value = 'a\r\nb';
      expect(editor.value).toBe('a\r\nb');
      expect(lines(editor)).toEqual(['a', 'b']);

      await focusEnd(editor);
      await userEvent.keyboard('c');

      expect(editor.value).toBe('a\nbc');
    });

    it('a value from code does not enter the undo history, unless asked', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      await focusEnd(editor);
      await userEvent.keyboard('b');

      editor.value = 'new';
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(editor.value).toBe('new');
      expect(await editor.canExec('undo')).toBe(false);

      await editor.setValue('newer', { addToHistory: true });
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('new');
    });

    it('setting the value it already has changes nothing', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      await focusEnd(editor);
      await userEvent.keyboard('b');

      // A host that writes back the value of each kmInput (a controlled field).
      // eslint-disable-next-line no-self-assign
      editor.value = editor.value;
      await userEvent.keyboard('c');

      expect(editor.value).toBe('abc');
      expect(await editor.canExec('undo')).toBe(true);
    });
  });

  describe('robustness', () => {
    it('a re-render does not touch the content the engine owns', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      const errors: EditorErrorDetail[] = [];
      editor.addEventListener('kmError', event => errors.push((event as CustomEvent<EditorErrorDetail>).detail));
      await focusEnd(editor);
      await userEvent.keyboard('b');
      const editable = content(editor);
      const paragraph = editable?.firstElementChild;

      // A change of a prop renders the component again.
      editor.type = 'unknown';
      await nextFrame();
      editor.type = 'plain';
      await nextFrame();

      expect(errors.map(error => error.code)).toEqual(['type-unknown']);
      expect(content(editor)).toBe(editable);
      expect(content(editor)?.firstElementChild).toBe(paragraph);
      expect(editor.querySelector('.km-editor__surface')?.childElementCount).toBe(1);
      expect(editor.value).toBe('ab');
      await userEvent.keyboard('c');
      expect(editor.value).toBe('abc');
    });

    it('moved in the document, keeps its content and history, with one editable element', async () => {
      await mount('<div id="from"><km-editor value="a"></km-editor></div><div id="to"></div>');
      const editor = document.querySelector('km-editor') as Editor;
      await focusEnd(editor);
      await userEvent.keyboard('b');

      document.getElementById('to')?.appendChild(editor);
      await nextFrame();

      expect(editor.querySelectorAll('.km-editor__content')).toHaveLength(1);
      expect(editor.querySelector('.km-editor__surface')?.childElementCount).toBe(1);
      expect(lines(editor)).toEqual(['ab']);
      await focusEnd(editor);
      await userEvent.keyboard('c');
      expect(editor.value).toBe('abc');
      // The history goes back to before the move: what was typed before and after it, in quick succession, is one step.
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('a');
    });

    it('removed and added back later, shows its content again', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      editor.remove();
      await editor.setValue('while away');
      document.body.appendChild(editor);
      await nextFrame();

      expect(editor.querySelectorAll('.km-editor__content')).toHaveLength(1);
      expect(lines(editor)).toEqual(['while away']);
    });

    it('two editors of a page are independent', async () => {
      await mount('<km-editor value="one"></km-editor><km-editor value="two"></km-editor>');
      const [first, second] = Array.from(document.querySelectorAll<Editor>('km-editor'));
      const firstValues = recordInput(first);
      const secondValues = recordInput(second);

      await focusEnd(first);
      await userEvent.keyboard('!');
      await focusEnd(second);
      await userEvent.keyboard('?');
      await userEvent.keyboard('{Control>}z{/Control}');

      expect(first.value).toBe('one!');
      expect(second.value).toBe('two');
      expect(firstValues).toEqual(['one!']);
      expect(secondValues).toEqual(['two?', 'two']);
    });
  });

  describe('type', () => {
    it('an unknown type emits kmError and the editor stays plain text', async () => {
      const errors: EditorErrorDetail[] = [];
      const listener = (event: Event) => errors.push((event as CustomEvent<EditorErrorDetail>).detail);
      document.addEventListener('kmError', listener);
      const editor = await mount<Editor>('<km-editor type="screenplay" value="**a**"></km-editor>');
      document.removeEventListener('kmError', listener);

      expect(errors).toEqual([{ code: 'type-unknown', message: expect.stringContaining('"screenplay"'), type: 'screenplay' }]);
      expect(editor.classList.contains('km-editor--plain')).toBe(true);
      expect(editor.value).toBe('**a**');
      expect(lines(editor)).toEqual(['**a**']);
    });

    it.each(['constructor', 'toString', '__proto__'])('a name of an object member, %s, is an unknown type', async name => {
      const errors: EditorErrorDetail[] = [];
      const listener = (event: Event) => errors.push((event as CustomEvent<EditorErrorDetail>).detail);
      document.addEventListener('kmError', listener);
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a"></km-editor>`);
      document.removeEventListener('kmError', listener);

      expect(errors.map(error => [error.code, error.type])).toEqual([['type-unknown', name]]);
      expect(editor.value).toBe('a');
    });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { KmDocument, ModeChangeDetail, SelectionChangeDetail, TextType, TextTypeName } from '../../core';
import { registerTextType } from '../../default-registry';
import { markdown as markdownType } from '../../types/markdown';
import { accessibleNode, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// The source view (KM-14): `mode="source"` and the `toggle-source` command show the value of the active type as plain text, which
// is edited as typed; going back reads it, as one undo step of the rich history. Real keys, focus and layout.

type Editor = HTMLKmEditorElement;
type Toolbar = HTMLKmToolbarElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
const button = (toolbar: Element, command: string) => toolbar.querySelector<HTMLButtonElement>(`[data-command="${command}"]`) as HTMLButtonElement;

/** The HTML that the editor shows, without the attributes the engine adds. */
const html = (editor: Element) =>
  content(editor).innerHTML.replace(/ (class|data-[\w-]+|contenteditable|spellcheck|translate|role|aria-[\w-]+|autocapitalize|autocorrect|tabindex|id)="[^"]*"/g, '');

/** The source text as shown: the text of the editable element. */
const shown = (editor: Element) => content(editor).textContent;

/** An editor of the Markdown type, loaded. */
const markdownEditor = async (value = '', attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  if (value) await editor.setValue(value);
  return editor;
};

/** The caret of the document as the browser has it: the text before it, in the editable element. */
const textBeforeCaret = (editor: Element) => {
  const selection = getSelection();
  if (!selection?.rangeCount) return undefined;
  const range = document.createRange();
  range.selectNodeContents(content(editor));
  range.setEnd(selection.anchorNode as Node, selection.anchorOffset);
  return range.toString();
};

/** Records the events of the editors of the page, as `name` or `name:value`. */
const record = (names = ['kmInput', 'kmChange', 'kmModeChange']) => {
  const events: string[] = [];
  const stops = names.map(name => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail as { value?: string; mode?: string; previousMode?: string } | undefined;
      if (name === 'kmModeChange') events.push(`${name}:${detail?.previousMode}>${detail?.mode}`);
      else events.push(detail && 'value' in detail ? `${name}:${detail.value}` : name);
    };
    document.addEventListener(name, listener);
    return () => document.removeEventListener(name, listener);
  });
  return { events, stop: () => stops.forEach(stop => stop()) };
};

const registered: (() => void)[] = [];
afterEach(() => registered.splice(0).forEach(stop => stop()));

describe('the source view', () => {
  describe('entering and leaving', () => {
    it('shows the value as plain text in monospace, with the class and the attribute, and back', async () => {
      const editor = await markdownEditor('# Title\n\nSome **bold** text');
      expect(editor.mode).toBe('rich');
      expect(html(editor)).toBe('<h1>Title</h1><p>Some <strong>bold</strong> text</p>');

      expect(await editor.exec('toggle-source')).toBe(true);
      expect(editor.mode).toBe('source');
      await vi.waitFor(() => expect(editor.getAttribute('mode')).toBe('source'));
      expect(editor.classList.contains('km-editor--source')).toBe(true);
      // The exact string, in one raw block.
      expect(shown(editor)).toBe('# Title\n\nSome **bold** text');
      expect(editor.querySelector('h1, strong, p')).toBeNull();
      expect(getComputedStyle(content(editor)).fontFamily).toMatch(/mono/i);
      expect(content(editor).getAttribute('spellcheck')).toBe('false');
      expect(content(editor).getAttribute('role')).toBe('textbox');

      expect(await editor.exec('toggle-source')).toBe(true);
      expect(editor.mode).toBe('rich');
      await vi.waitFor(() => expect(editor.getAttribute('mode')).toBe('rich'));
      expect(editor.classList.contains('km-editor--source')).toBe(false);
      expect(html(editor)).toBe('<h1>Title</h1><p>Some <strong>bold</strong> text</p>');
    });

    it('is entered by the attribute or the property, and reflects', async () => {
      const editor = await mount<Editor>('<km-editor type="markdown" mode="source" value="**a**"></km-editor>');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      expect(editor.mode).toBe('source');
      expect(shown(editor)).toBe('**a**');

      editor.mode = 'rich';
      await vi.waitFor(() => expect(html(editor)).toBe('<p><strong>a</strong></p>'));
      await vi.waitFor(() => expect(editor.getAttribute('mode')).toBe('rich'));

      editor.setAttribute('mode', 'source');
      await vi.waitFor(() => expect(shown(editor)).toBe('**a**'));
      // Something else than a view is the rich view.
      editor.mode = 'nonsense' as never;
      await vi.waitFor(() => expect(editor.mode).toBe('rich'));
      expect(html(editor)).toBe('<p><strong>a</strong></p>');
    });

    it('starts in the source view of a type that is registered lazily, once it has loaded', async () => {
      const name = `km-source-lazy-${Math.random().toString(36).slice(2)}`;
      let release!: () => void;
      const gate = new Promise<void>(resolve => (release = resolve));
      registerTextType(name, async () => {
        await gate;
        return { ...markdownType, name };
      });
      const events = record(['kmModeChange']);
      registered.push(events.stop);
      const editor = await mount<Editor>(`<km-editor type="${name}" mode="source" value="# Hi"></km-editor>`);
      // The type is loading: the editor shows the value as plain text, and `mode` waits.
      expect(editor.classList.contains('--loading')).toBe(true);
      expect(editor.mode).toBe('source');
      expect(editor.classList.contains('km-editor--source')).toBe(false);
      release();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      expect(shown(editor)).toBe('# Hi');
      expect(events.events).toEqual(['kmModeChange:rich>source']);
    });

    it('keeps the plain type in the rich view: its source is its text', async () => {
      const editor = await mount<Editor>('<km-editor value="a **b**" toolbar></km-editor>');
      expect(await editor.canExec('toggle-source')).toBe(false);
      expect(await editor.exec('toggle-source')).toBe(false);
      editor.mode = 'source';
      await vi.waitFor(() => expect(editor.mode).toBe('rich'));
      expect(editor.classList.contains('km-editor--source')).toBe(false);
      expect(html(editor)).toBe('<p>a **b**</p>');
      const states = await editor.getCommandStates(['toggle-source']);
      expect(states['toggle-source']).toEqual({ enabled: false, active: false, toggle: true });
    });

    it('tells a host that mirrors mode that the source view is refused, at the start and later', async () => {
      const events = record(['kmModeChange']);
      registered.push(events.stop);
      // What a two-way binding does: it follows the event.
      let mirrored = 'source';
      const follow = (event: Event) => (mirrored = (event as CustomEvent<ModeChangeDetail>).detail.mode);
      document.addEventListener('kmModeChange', follow);
      registered.push(() => document.removeEventListener('kmModeChange', follow));

      const editor = await mount<Editor>('<km-editor mode="source" value="a"></km-editor>');
      expect(editor.mode).toBe('rich');
      expect(mirrored).toBe('rich');
      expect(events.events).toEqual(['kmModeChange:rich>rich']);

      mirrored = 'source';
      editor.mode = 'source';
      await vi.waitFor(() => expect(mirrored).toBe('rich'));
      expect(editor.mode).toBe('rich');
      expect(events.events).toEqual(['kmModeChange:rich>rich', 'kmModeChange:rich>rich']);
    });

    it('tells of a refusal once a type that was loading has no source view', async () => {
      let resolve: (type: TextType) => void = () => undefined;
      const name = 'km-source-test-no-view';
      registerTextType(name, () => new Promise(done => (resolve = done)));
      const events = record(['kmModeChange']);
      registered.push(events.stop);
      const editor = await mount<Editor>(`<km-editor type="${name}" mode="source"></km-editor>`);
      // Still loading: the type that arrives may have a source view.
      expect(editor.mode).toBe('source');
      expect(events.events).toEqual([]);
      resolve({ ...markdownType, name, sourceView: false });
      await vi.waitFor(() => expect(events.events).toEqual(['kmModeChange:rich>rich']));
      expect(editor.mode).toBe('rich');
    });

    it('gives the typed source back as the value, and emits kmModeChange', async () => {
      const editor = await markdownEditor('a');
      const events = record(['kmModeChange', 'kmInput']);
      registered.push(events.stop);
      editor.mode = 'source';
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      editor.mode = 'rich';
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(false));
      // No edit: no kmInput.
      expect(events.events).toEqual(['kmModeChange:rich>source', 'kmModeChange:source>rich']);
    });
  });

  describe('the value while in the source view', () => {
    it('is the text as typed, with no normalisation, and kmInput fires on edits', async () => {
      const editor = await markdownEditor('__a__  \n\n\n  * b');
      expect(editor.value).toBe('__a__  \n\n\n  * b');
      await editor.exec('toggle-source');
      // Whitespace, the other form of bold and the extra blank lines are shown as they are.
      expect(shown(editor)).toBe('__a__  \n\n\n  * b');
      expect(editor.value).toBe('__a__  \n\n\n  * b');

      const events = record(['kmInput']);
      registered.push(events.stop);
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('  {Enter}c');
      expect(editor.value).toBe('__a__  \n\n\n  * b  \nc');
      expect(events.events.at(-1)).toBe('kmInput:__a__  \n\n\n  * b  \nc');
      expect(events.events.length).toBeGreaterThanOrEqual(3);
    });

    it('keeps tabs, trailing spaces and line ends in the typed text, and the Enter key inserts a line end', async () => {
      const editor = await markdownEditor('x', 'mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      await editor.setValue('a\tb \n\nc');
      expect(editor.value).toBe('a\tb \n\nc');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{Enter}');
      expect(editor.value).toBe('\na\tb \n\nc');
      expect((await editor.getValue()).length).toBe(8);
    });

    it('treats a typed Markdown marker as text: no input rule converts in the source view', async () => {
      const editor = await markdownEditor('', 'mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      await editor.setFocus();
      await userEvent.keyboard('# Title{Enter}- item **b** ');
      expect(editor.value).toBe('# Title\n- item **b** ');
    });

    it('shows the placeholder while the source is empty', async () => {
      const editor = await markdownEditor('', 'placeholder="Write here" mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      expect(content(editor).querySelector('[data-placeholder]')?.getAttribute('data-placeholder')).toBe('Write here');
      await editor.setFocus();
      await userEvent.keyboard('x');
      expect(content(editor).querySelector('[data-placeholder]')).toBeNull();
    });

    it('is the value of the form while in the source view, and kmChange comes when the focus leaves', async () => {
      document.body.innerHTML = '<form><km-editor type="markdown" name="doc" value="a"></km-editor></form><button id="other">other</button>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      const form = document.querySelector('form') as HTMLFormElement;
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      const events = record(['kmChange']);
      registered.push(events.stop);
      await userEvent.keyboard('__b__');
      expect(new FormData(form).get('doc')).toBe('a__b__');
      expect(events.events).toEqual([]);
      await userEvent.click(document.getElementById('other') as HTMLElement);
      await vi.waitFor(() => expect(events.events).toEqual(['kmChange:a__b__']));
    });

    it('applies setValue and value to the source text, and getValue() is it', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setValue('__x__');
      expect(shown(editor)).toBe('__x__');
      editor.value = '*y*';
      expect(shown(editor)).toBe('*y*');
      expect(await editor.getValue()).toBe('*y*');
      // The document is the source, read in the syntax of the type.
      expect(await editor.getDocument()).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'y', marks: [{ type: 'italic' }] }] }] });
      // A document is shown as its source.
      await editor.setDocument({ type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Z' }] }] });
      expect(shown(editor)).toBe('## Z');
      await editor.exec('toggle-source');
      expect(html(editor)).toBe('<h2>Z</h2>');
    });
  });

  describe('going back to the rich view', () => {
    it('reads the source, and the whole source session is one undo step of the rich history', async () => {
      const editor = await markdownEditor('plain');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard(' one');
      expect(editor.value).toBe('plain one');

      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('{Enter}{Enter}# Heading{Enter}{Enter}**bold** and more');
      expect(editor.value).toBe('plain one\n\n# Heading\n\n**bold** and more');
      await editor.exec('toggle-source');

      expect(html(editor)).toBe('<p>plain one</p><h1>Heading</h1><p><strong>bold</strong> and more</p>');
      // The value is what was typed, not its canonical form.
      expect(editor.value).toBe('plain one\n\n# Heading\n\n**bold** and more');
      // One undo step brings the whole thing back (the typed word before is its own step).
      expect(await editor.undo()).toBe(true);
      expect(html(editor)).toBe('<p>plain one</p>');
      expect(editor.value).toBe('plain one');
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('plain');
      expect(await editor.redo()).toBe(true);
      expect(await editor.redo()).toBe(true);
      expect(html(editor)).toBe('<p>plain one</p><h1>Heading</h1><p><strong>bold</strong> and more</p>');
    });

    it('keeps the value as typed until the next edit in the rich view, which writes the canonical form', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setValue('__b__  \n\n\nc');
      await editor.exec('toggle-source');
      expect(editor.value).toBe('__b__  \n\n\nc');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('!');
      expect(editor.value).toBe('**b**\n\nc!');
    });

    it('applies nothing, and keeps the history, when the source was not changed', async () => {
      const editor = await markdownEditor('a');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('b');
      await editor.exec('toggle-source');
      await editor.exec('toggle-source');
      expect(editor.value).toBe('ab');
      // One undo undoes the typing, not an empty source session.
      expect(await editor.undo()).toBe(true);
      expect(editor.value).toBe('a');
      // Typed and typed back: the same text, nothing applied.
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('z{Backspace}');
      await editor.exec('toggle-source');
      expect(await editor.undo()).toBe(false);
      expect(editor.value).toBe('a');
    });

    it('reads a source that is not valid Markdown as text, and never fails', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setValue('[unclosed](  **x  `y\n\n<script>alert(1)</script> ![i](javascript:x) [l](javascript:y)');
      await editor.exec('toggle-source');
      expect(editor.mode).toBe('rich');
      expect(html(editor)).not.toMatch(/<script|javascript:/);
      expect(content(editor).textContent).toContain('[unclosed]');
    });

    it('has its own undo history in the source view, apart from the rich one', async () => {
      const editor = await markdownEditor('rich');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard(' text');
      await editor.exec('toggle-source');
      // Nothing to undo yet in the source view, whatever the rich view has.
      expect(await editor.canExec('undo')).toBe(false);
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('!');
      expect(await editor.undo()).toBe(true);
      expect(shown(editor)).toBe('rich text');
      expect(await editor.redo()).toBe(true);
      expect(shown(editor)).toBe('rich text!');
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(shown(editor)).toBe('rich text');
    });
  });

  describe('the caret', () => {
    it('goes to the same place in the text, both ways', async () => {
      const editor = await markdownEditor('# Title\n\nSome **bold** words here');
      await editor.setFocus({ at: 'end' });
      // In the rich view: after "Some bold wo" (the caret in the second block).
      await userEvent.keyboard('{ArrowLeft}'.repeat(' here'.length));
      const richBefore = textBeforeCaret(editor);
      expect(richBefore).toBe('TitleSome bold words');

      const selections: SelectionChangeDetail[] = [];
      editor.addEventListener('kmSelectionChange', event => selections.push((event as CustomEvent<SelectionChangeDetail>).detail));
      await editor.exec('toggle-source');
      await nextFrame();
      // The same characters are before it, with the markup between them.
      expect(textBeforeCaret(editor)?.replace(/[#*\s]/g, '')).toBe('TitleSomeboldwords');
      expect(textBeforeCaret(editor)).toBe('# Title\n\nSome **bold** words');
      expect(content(editor).ownerDocument.activeElement).toBe(content(editor));

      await editor.exec('toggle-source');
      await nextFrame();
      expect(textBeforeCaret(editor)).toBe(richBefore);
      expect(content(editor).ownerDocument.activeElement).toBe(content(editor));
    });

    it('puts the caret at the start of a block after the markup and blank lines that come before', async () => {
      const editor = await markdownEditor('# One\n\n## Two');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('{Home}');
      expect(textBeforeCaret(editor)).toBe('One');
      await editor.exec('toggle-source');
      await nextFrame();
      expect(textBeforeCaret(editor)).toBe('# One\n\n## ');
    });

    it.each([
      ['a repeated word after a URL that has it', '[docs](/the) the| the'],
      ['a letter of bold text that the markup does not have', '**bo|ld** bold'],
      ['an escaped character', 'a \\*| b'],
      ['a numbered list item', '1. 1 ap|ple\n2. 2 pears'],
      ['the text of a link', '[li|nk](http://link.example/link) link'],
    ])('keeps the caret, both ways: %s', async (_name, marked) => {
      const source = marked.replace('|', '');
      const editor = await markdownEditor(source, 'mode="source"');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}'.repeat(marked.indexOf('|')));
      await editor.exec('toggle-source');
      await nextFrame();
      await editor.exec('toggle-source');
      await nextFrame();
      expect(textBeforeCaret(editor)).toBe(source.slice(0, marked.indexOf('|')));
    });

    it('goes to the start when nothing before it is in the text, and keeps a selection as one', async () => {
      const editor = await markdownEditor('abc **def** ghi');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}');
      expect(getSelection()?.toString()).toBe('abc d');
      await editor.exec('toggle-source');
      await nextFrame();
      expect(getSelection()?.toString()).toBe('abc **d');
      await editor.exec('toggle-source');
      await nextFrame();
      expect(getSelection()?.toString()).toBe('abc d');
    });
  });

  describe('changes while in the source view', () => {
    it('keeps the source view when the type changes, reading the text in the new syntax', async () => {
      const editor = await markdownEditor('**a**');
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('!');
      const events = record(['kmModeChange', 'kmTypeChange', 'kmInput']);
      registered.push(events.stop);
      editor.type = 'plain';
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--plain')).toBe(true));
      // Plain has no source view: the editor is back in the rich view, showing the text.
      expect(editor.mode).toBe('rich');
      expect(editor.classList.contains('km-editor--source')).toBe(false);
      expect(html(editor)).toBe('<p>**a**!</p>');
      expect(editor.value).toBe('**a**!');
      expect(events.events).toEqual(['kmTypeChange', 'kmModeChange:source>rich']);
    });

    it('stays in the source view across types that have one', async () => {
      const name = `km-source-other-${Math.random().toString(36).slice(2)}`;
      registerTextType({ ...markdownType, name, label: 'Other' });
      const editor = await markdownEditor('**a**');
      await editor.exec('toggle-source');
      editor.type = name;
      await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${name}`)).toBe(true));
      expect(editor.mode).toBe('source');
      expect(editor.classList.contains('km-editor--source')).toBe(true);
      expect(shown(editor)).toBe('**a**');
      await editor.exec('toggle-source');
      expect(html(editor)).toBe('<p><strong>a</strong></p>');
    });

    it('stays in the source view when the editor is disabled or read-only, which only stop the editing', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      editor.readonly = true;
      await nextFrame();
      expect(editor.mode).toBe('source');
      expect(content(editor).getAttribute('contenteditable')).toBe('false');
      expect(content(editor).getAttribute('aria-readonly')).toBe('true');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('x');
      expect(editor.value).toBe('a');
      // Code can still change it, as with the rich view; and leave the source view.
      await editor.setValue('**b**');
      await editor.exec('toggle-source');
      expect(html(editor)).toBe('<p><strong>b</strong></p>');
      await editor.exec('toggle-source');
      editor.readonly = false;
      editor.disabled = true;
      await nextFrame();
      expect(editor.mode).toBe('source');
      expect(content(editor).getAttribute('aria-disabled')).toBe('true');
      expect(content(editor).getAttribute('contenteditable')).toBe('false');
      editor.disabled = false;
      await nextFrame();
      expect(content(editor).getAttribute('contenteditable')).toBe('true');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('!');
      expect(editor.value).toBe('**b**!');
    });

    it('keeps the source view, its text and its history when it leaves the document and comes back', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('__b');
      const parent = editor.parentElement as HTMLElement;
      editor.remove();
      expect(editor.mode).toBe('source');
      parent.appendChild(editor);
      await nextFrame();
      expect(shown(editor)).toBe('a__b');
      expect(editor.classList.contains('km-editor--source')).toBe(true);
      expect(await editor.undo()).toBe(true);
      await editor.exec('toggle-source');
      expect(html(editor)).toBe('<p>a</p>');
    });

    it('closes the prompt of a command that was open when the view changes', async () => {
      const editor = await markdownEditor('text', 'toolbar');
      await editor.exec('select-all');
      await editor.runCommand('link');
      await vi.waitFor(() => expect(editor.querySelector('[role="dialog"]')).not.toBeNull());
      await editor.exec('toggle-source');
      await vi.waitFor(() => expect(editor.querySelector('[role="dialog"]')).toBeNull());
      expect(shown(editor)).toBe('text');
    });

    it('emits the form value of the source: the same text', async () => {
      const editor = await markdownEditor('', 'required');
      expect(await editor.checkValidity()).toBe(false);
      await editor.exec('toggle-source');
      expect(await editor.checkValidity()).toBe(false);
      await editor.setFocus();
      await userEvent.keyboard('x');
      expect(await editor.checkValidity()).toBe(true);
    });
  });

  describe('the toolbar', () => {
    it('shows the source button pressed in the source view and every other button unavailable', async () => {
      const editor = await markdownEditor('**a**', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(button(toolbar, 'toggle-source')).not.toBeNull());
      await vi.waitFor(() => expect(button(toolbar, 'bold').getAttribute('aria-disabled')).not.toBe('true'));
      expect(button(toolbar, 'toggle-source').getAttribute('aria-pressed')).toBe('false');

      await userEvent.click(button(toolbar, 'toggle-source'));
      await vi.waitFor(() => expect(editor.mode).toBe('source'));
      await vi.waitFor(() => expect(button(toolbar, 'toggle-source').getAttribute('aria-pressed')).toBe('true'));
      const others = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('[data-command]')).filter(element => element.dataset.command !== 'toggle-source');
      expect(others.length).toBeGreaterThan(5);
      expect(others.every(element => element.getAttribute('aria-disabled') === 'true' || element.disabled)).toBe(true);
      expect(button(toolbar, 'toggle-source').getAttribute('aria-disabled')).not.toBe('true');
      expect(button(toolbar, 'toggle-source').textContent).toBe('Source');
      if (hasAccessibilityTree) expect(await accessibleNode('[data-command="toggle-source"]')).toMatchObject({ name: 'Source' });

      await userEvent.click(button(toolbar, 'toggle-source'));
      await vi.waitFor(() => expect(editor.mode).toBe('rich'));
      await vi.waitFor(() => expect(button(toolbar, 'toggle-source').getAttribute('aria-pressed')).toBe('false'));
      await vi.waitFor(() => expect(button(toolbar, 'bold').getAttribute('aria-disabled')).not.toBe('true'));
    });

    it('keeps the focus in the editor when the button is used, and the typing goes on there', async () => {
      const editor = await markdownEditor('a', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      await editor.setFocus({ at: 'end' });
      const focus = record(['kmFocus', 'kmBlur', 'kmChange']);
      registered.push(focus.stop);
      await userEvent.click(button(toolbar, 'toggle-source'));
      await vi.waitFor(() => expect(editor.mode).toBe('source'));
      await nextFrame();
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard(' __b__');
      await userEvent.click(button(toolbar, 'toggle-source'));
      await vi.waitFor(() => expect(editor.mode).toBe('rich'));
      expect(document.activeElement).toBe(content(editor));
      // The focus never left the editor: no blur, no change event yet.
      expect(focus.events).toEqual([]);
      await userEvent.keyboard('!');
      expect(editor.value).toBe('a **b!**');
    });
  });

  describe('events', () => {
    it('emits kmModeChange with the new and the previous mode', async () => {
      const editor = await markdownEditor('a');
      const details: ModeChangeDetail[] = [];
      editor.addEventListener('kmModeChange', event => details.push((event as CustomEvent<ModeChangeDetail>).detail));
      await editor.exec('toggle-source');
      await editor.exec('toggle-source');
      expect(details).toEqual([
        { mode: 'source', previousMode: 'rich' },
        { mode: 'rich', previousMode: 'source' },
      ]);
    });

    it('emits no kmChange for a toggle alone, and one for a rich edit and a toggle, when the focus leaves', async () => {
      document.body.innerHTML = '<km-editor type="markdown" value="a"></km-editor><button id="other">other</button>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      const events = record(['kmChange']);
      registered.push(events.stop);

      // Only the toggles: the value is the one the focus session began with.
      await editor.setFocus({ at: 'end' });
      await editor.exec('toggle-source');
      await editor.exec('toggle-source');
      await userEvent.click(document.getElementById('other') as HTMLElement);
      await nextFrame();
      expect(events.events).toEqual([]);

      // An edit in the rich view, then a pass through the source view.
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('b');
      await editor.exec('toggle-source');
      await editor.exec('toggle-source');
      await userEvent.click(document.getElementById('other') as HTMLElement);
      await vi.waitFor(() => expect(events.events).toEqual(['kmChange:ab']));
    });

    it('is left from the keyboard with the key a type binds to toggle-source', async () => {
      const name = `km-source-key-${Math.random().toString(36).slice(2)}`;
      registerTextType({ ...markdownType, name, keymap: { ...markdownType.keymap, 'Mod-Alt-s': 'toggle-source' } } as typeof markdownType);
      const editor = await mount<Editor>(`<km-editor type="${name}" value="**a**"></km-editor>`);
      await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${name}`)).toBe(true));
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('{Control>}{Alt>}s{/Alt}{/Control}');
      await vi.waitFor(() => expect(editor.mode).toBe('source'));
      await nextFrame();
      await userEvent.keyboard('{Control>}{Alt>}s{/Alt}{/Control}');
      await vi.waitFor(() => expect(editor.mode).toBe('rich'));
    });
  });

  describe('the types', () => {
    it('does not mix up the types: a fixture type name works as a plain string', async () => {
      const name: TextTypeName = 'markdown';
      const editor = await markdownEditor('x');
      expect(editor.type).toBe(name);
      const document: KmDocument = await editor.getDocument();
      expect(document.content.length).toBe(1);
    });
  });
});

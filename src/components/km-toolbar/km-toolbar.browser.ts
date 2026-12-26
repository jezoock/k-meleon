import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { KmDocument, TextType } from '../../core';
import { registerTextType } from '../../default-registry';
import { accessibleNode, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// `<km-toolbar>` in Chromium, with the build of the components. The text type is defined here: its commands are ones the engine
// of KM-03 can run (inserting text, splitting a block), with the state queries that make them toggles (`isActive`, `isEnabled`).

type Editor = HTMLKmEditorElement;
type Toolbar = HTMLKmToolbarElement;

let counter = 0;

const heading = (level: number) => [{ op: 'splitBlock', block: 'heading', attrs: { level } }] as const;

/** A text type whose toolbar has a group (bold, italic), a menu (block types), a command with an unknown icon, an unknown command and the core ones. */
const toolbarType = (toolbar?: TextType['toolbar']): TextType => ({
  name: `km-toolbar-test-${++counter}`,
  label: 'Toolbar test',
  schema: {
    blocks: { paragraph: {}, heading: { attrs: { level: { type: 'number', default: 1, values: [1, 2, 3] } } } },
    marks: { bold: {}, italic: {} },
  },
  syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
  commands: [
    { id: 'bold', label: 'bold', run: [{ op: 'insertText', text: '*' }], isActive: { mark: 'bold' } },
    { id: 'italic', label: 'italic', run: [{ op: 'insertText', text: '_' }], isActive: { mark: 'italic' } },
    { id: 'paragraph', label: 'paragraph', run: [{ op: 'splitBlock', block: 'paragraph' }], isActive: { block: 'paragraph' } },
    { id: 'heading-1', label: 'heading1', run: heading(1), isActive: { block: 'heading', attrs: { level: 1 } } },
    { id: 'heading-2', label: 'heading2', run: heading(2), isActive: { block: 'heading', attrs: { level: 2 } } },
    // No label, no icon of the set: its name is made from its id; it can run in a heading only.
    { id: 'strip', run: [{ op: 'insertText', text: '-' }], isEnabled: { block: 'heading' } },
  ],
  keymap: { 'Mod-b': 'bold', 'Mod-i': 'italic', 'Mod-Alt-1': 'heading-1', 'Mod-Shift-8': 'strip' },
  toolbar: toolbar ?? [
    {
      label: 'formatting',
      items: [
        { command: 'bold', icon: 'bold' },
        { command: 'italic', icon: 'italic' },
      ],
    },
    'separator',
    { label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'paragraph' }, { command: 'heading-1' }, { command: 'heading-2' }] },
    'separator',
    { command: 'strip', icon: 'no-such-icon' },
    { command: 'ghost', icon: 'bold' },
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
    { command: 'toggle-source', icon: 'source-code' },
  ],
  labels: { formatting: 'Formatting', blockType: 'Block type', bold: 'Bold', italic: 'Italic', paragraph: 'Paragraph', heading1: 'Heading 1', heading2: 'Heading 2' },
});

const register = (type = toolbarType()) => {
  // `ghost` is no command: the registry refuses such a type, so the button is put back once it is registered, as a host that
  // changes its type object would (the toolbar leaves it out, with a warning).
  const { toolbar } = type;
  type.toolbar = toolbar?.filter(item => !(typeof item === 'object' && 'command' in item && item.command === 'ghost'));
  registerTextType(type);
  type.toolbar = toolbar;
  return type.name;
};

const bolded: KmDocument = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'plain ' },
        { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      ],
    },
  ],
};

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
const button = (toolbar: Element, command: string) => toolbar.querySelector<HTMLButtonElement>(`[data-command="${command}"]`) as HTMLButtonElement;
const tabStops = (toolbar: Element) => Array.from(toolbar.querySelectorAll('[data-km-item]')).filter(item => item.getAttribute('tabindex') === '0');
const menuButton = (toolbar: Element) => toolbar.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') as HTMLButtonElement;
const menu = (toolbar: Element) => toolbar.querySelector<HTMLElement>('[role="menu"]');

/** An editor and its toolbar, loaded: the buttons are there. */
const create = async (attributes = '', typeName = register()) => {
  const root = await mount<HTMLDivElement>(`<div><km-toolbar for="ed" ${attributes}></km-toolbar><km-editor id="ed" type="${typeName}" value="a"></km-editor></div>`);
  const toolbar = root.querySelector('km-toolbar') as Toolbar;
  const editor = root.querySelector('km-editor') as Editor;
  await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
  return { toolbar, editor, typeName };
};

/** Lets the toolbar read the editor again and draw. */
const settle = async () => {
  await nextFrame();
  await nextFrame();
};

const pressed = (toolbar: Element, command: string) => button(toolbar, command).getAttribute('aria-pressed');
const disabled = (toolbar: Element, command: string) => button(toolbar, command).getAttribute('aria-disabled') === 'true';

describe('km-toolbar in a browser', () => {
  describe('items, roles and names', () => {
    it('is a toolbar named by its label, with the buttons of the text type, a group, a menu and separators', async () => {
      const { toolbar, editor } = await create();
      expect(toolbar.getAttribute('role')).toBe('toolbar');
      expect(toolbar.getAttribute('aria-label')).toBe('Text formatting');
      expect(toolbar.classList.contains('km-toolbar')).toBe(true);
      // aria-controls: the editable element, which has an id.
      expect(content(editor).id).not.toBe('');
      expect(toolbar.getAttribute('aria-controls')).toBe(content(editor).id);

      const group = toolbar.querySelector('[role="group"]') as HTMLElement;
      expect(group.getAttribute('aria-label')).toBe('Formatting');
      expect(Array.from(group.querySelectorAll('button')).map(item => item.dataset.command)).toEqual(['bold', 'italic']);
      const separators = toolbar.querySelectorAll('[role="separator"]');
      expect(separators).toHaveLength(2);
      expect(separators[0].getAttribute('aria-orientation')).toBe('vertical');
      // Left out: the unknown command (`ghost`).
      expect(Array.from(toolbar.querySelectorAll<HTMLElement>('[data-command]')).map(item => item.dataset.command)).toEqual([
        'bold',
        'italic',
        'strip',
        'undo',
        'redo',
        'toggle-source',
      ]);
      expect(menuButton(toolbar).getAttribute('aria-haspopup')).toBe('menu');
      expect(menuButton(toolbar).getAttribute('aria-expanded')).toBe('false');
    });

    it('gives every button an accessible name, the icon hidden: the label of the type, the standard one, or one made from the id', async () => {
      const { toolbar } = await create();
      const bar = document.querySelector('km-toolbar') as HTMLElement;
      expect(bar.getAttribute('role')).toBe('toolbar');
      expect(bar.getAttribute('aria-label')).toBe('Text formatting');
      expect(button(toolbar, 'bold').textContent).toBe('Bold');
      // These buttons are named by their text, out of sight when an icon shows. `undo` has no label in the type: the standard one. `strip`: made from its id.
      expect(button(toolbar, 'undo').textContent).toBe('Undo');
      expect(button(toolbar, 'strip').textContent).toBe('Strip');
      expect(button(toolbar, 'toggle-source').textContent).toBe('Source');
      // The caret is in a paragraph: the menu button says which block type it is, after its group.
      await vi.waitFor(() => expect(menuButton(toolbar).getAttribute('aria-label')).toBe('Block type: Paragraph'));
      if (hasAccessibilityTree) {
        expect(await accessibleNode('km-toolbar')).toMatchObject({ role: 'toolbar', name: 'Text formatting' });
        expect(await accessibleNode('[data-command="bold"]')).toMatchObject({ role: 'button', name: 'Bold' });
        expect(await accessibleNode('[data-command="undo"]')).toMatchObject({ role: 'button', name: 'Undo' });
        expect(await accessibleNode('[data-command="strip"]')).toMatchObject({ role: 'button', name: 'Strip' });
        expect(await accessibleNode('[data-command="toggle-source"]')).toMatchObject({ name: 'Source' });
        await vi.waitFor(async () => expect(await accessibleNode('[aria-haspopup="menu"]')).toMatchObject({ role: 'button', name: 'Block type: Paragraph' }));
      }
      toolbar.querySelectorAll('.km-toolbar__icon').forEach(icon => expect(icon.getAttribute('aria-hidden')).toBe('true'));
    });

    it('draws the icon of a known name and the label as text for an unknown one', async () => {
      const { toolbar } = await create();
      const bold = button(toolbar, 'bold');
      expect(bold.querySelector('.km-toolbar__icon--bold')).not.toBeNull();
      const box = getComputedStyle(bold.querySelector('.km-toolbar__icon') as Element, '::before');
      expect(box.width).toBe(getComputedStyle(bold).fontSize);
      expect(box.maskImage).toContain('url(');
      expect(getComputedStyle(bold.querySelector('.km-toolbar__label') as Element).position).toBe('absolute');
      // No icon of that name: the label is the text of the button.
      const strip = button(toolbar, 'strip');
      expect(strip.querySelector('.km-toolbar__icon')).toBeNull();
      expect(getComputedStyle(strip.querySelector('.km-toolbar__label') as Element).position).toBe('static');
      expect(strip.textContent).toBe('Strip');
    });

    it('warns once for a command nobody defined, whatever the number of toolbars and renders', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const typeName = register();
      await create('', typeName);
      await create('', typeName);
      const ghost = warn.mock.calls.filter(([message]) => String(message).includes('"ghost"') && String(message).includes(typeName));
      expect(ghost).toHaveLength(1);
    });

    it('shows the label and the key binding in the title, and lists the bindings in aria-keyshortcuts', async () => {
      const { toolbar } = await create();
      expect(button(toolbar, 'bold').title).toBe('Bold (Ctrl+B)');
      expect(button(toolbar, 'bold').getAttribute('aria-keyshortcuts')).toBe('Control+B');
      expect(button(toolbar, 'strip').getAttribute('aria-keyshortcuts')).toBe('Control+Shift+8');
      // `redo` has two bindings of the core.
      expect(button(toolbar, 'redo').getAttribute('aria-keyshortcuts')).toBe('Control+Shift+Z Control+Y');
      expect(button(toolbar, 'undo').title).toBe('Undo (Ctrl+Z)');
      // No binding: no attribute, the label alone.
      expect(button(toolbar, 'toggle-source').hasAttribute('aria-keyshortcuts')).toBe(false);
      expect(button(toolbar, 'toggle-source').title).toBe('Source');
    });

    it('translates the labels: its own, then those of the editor, then the type', async () => {
      const typeName = register();
      const root = await mount<HTMLDivElement>(
        `<div><km-toolbar for="ed" labels='{"bold": "Gras", "toolbar": "Mise en forme"}'></km-toolbar><km-editor id="ed" type="${typeName}" labels='{"italic": "Italique", "bold": "Fort"}'></km-editor></div>`,
      );
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
      expect(toolbar.getAttribute('aria-label')).toBe('Mise en forme');
      expect(button(toolbar, 'bold').textContent).toBe('Gras');
      expect(button(toolbar, 'italic').textContent).toBe('Italique');
      expect(button(toolbar, 'undo').textContent).toBe('Undo');
      toolbar.label = 'Barre';
      await settle();
      expect(toolbar.getAttribute('aria-label')).toBe('Barre');
    });

    it('is hidden while it has no buttons (a type without a toolbar)', async () => {
      const bare = register(toolbarType([]));
      const root = await mount<HTMLDivElement>(`<div><km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="${bare}"></km-editor></div>`);
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await settle();
      expect(toolbar.hidden).toBe(true);
      expect(getComputedStyle(toolbar).display).toBe('none');
      expect(toolbar.querySelector('button')).toBeNull();
    });
  });

  describe('the roving tabindex and the keys', () => {
    it('has one tab stop: the first button that can be used', async () => {
      const { toolbar } = await create();
      expect(tabStops(toolbar)).toHaveLength(1);
      expect(tabStops(toolbar)[0]).toBe(button(toolbar, 'bold'));
    });

    it('moves with the arrow keys, Home and End, skipping the buttons that cannot be used, which stay focusable', async () => {
      const { toolbar } = await create();
      // `strip`, `undo` and `redo` cannot run now; the source view can.
      expect(['strip', 'undo', 'redo', 'toggle-source'].map(command => disabled(toolbar, command))).toEqual([true, true, true, false]);
      button(toolbar, 'bold').focus();
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(button(toolbar, 'italic'));
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(menuButton(toolbar));
      // The next ones are unavailable, but the source view: then back to the first one.
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(button(toolbar, 'toggle-source'));
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
      await userEvent.keyboard('{ArrowLeft}');
      expect(document.activeElement).toBe(button(toolbar, 'toggle-source'));
      await userEvent.keyboard('{Home}');
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
      await userEvent.keyboard('{End}');
      expect(document.activeElement).toBe(button(toolbar, 'toggle-source'));
      await userEvent.keyboard('{ArrowLeft}');
      expect(document.activeElement).toBe(menuButton(toolbar));

      // The tab stop follows the focus, and there is still one. The focus moves at once; the `tabindex` comes with a render.
      await vi.waitFor(() => expect(tabStops(toolbar)).toEqual([menuButton(toolbar)]));
      // A button that cannot be used can be focused, as the toolbar pattern asks.
      button(toolbar, 'undo').focus();
      expect(document.activeElement).toBe(button(toolbar, 'undo'));
      await settle();
      expect(tabStops(toolbar)).toEqual([button(toolbar, 'undo')]);
    });

    it('mirrors the arrow keys in a right-to-left page', async () => {
      const { toolbar } = await create('dir="rtl"');
      button(toolbar, 'bold').focus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(document.activeElement).toBe(button(toolbar, 'italic'));
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
    });

    it('takes the focus with Alt+F10 in the editor, and gives it back with Escape', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
      await userEvent.keyboard('{ArrowRight}');
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(content(editor));
    });

    it('leaves Alt+F10 alone when there is no toolbar to go to', async () => {
      const bare = register(toolbarType([]));
      const root = await mount<HTMLDivElement>(`<div><km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="${bare}"></km-editor></div>`);
      const editor = root.querySelector('km-editor') as Editor;
      await editor.setFocus();
      const event = new KeyboardEvent('keydown', { key: 'F10', altKey: true, bubbles: true, cancelable: true });
      content(editor).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    });
  });

  describe('running commands', () => {
    it('runs the command on a click, and the focus and the selection stay in the editor', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      await nextFrame();
      expect(document.activeElement).toBe(content(editor));
      const input = vi.fn();
      editor.addEventListener('kmInput', input);

      await userEvent.click(button(toolbar, 'bold'));
      await vi.waitFor(() => expect(editor.value).toBe('a*'));
      expect(input).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(content(editor));
      // The caret is where it was: typing goes on after the inserted text.
      await userEvent.keyboard('b');
      expect(editor.value).toBe('a*b');
    });

    it('does not run a command that cannot run, nor focus the button', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'strip'), { force: true });
      await settle();
      expect(editor.value).toBe('a');
      expect(document.activeElement).toBe(content(editor));
    });

    it('runs a command from the keyboard, the focus staying on the button', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('a*'));
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
      await userEvent.keyboard('{ArrowRight}{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('a*_'));
    });

    it('does not break when a command throws: it warns', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { toolbar, editor } = await create();
      vi.spyOn(editor, 'runCommand').mockRejectedValue(new Error('boom'));
      await userEvent.click(button(toolbar, 'bold'));
      await vi.waitFor(() => expect(warn.mock.calls.some(([message]) => String(message).includes('"bold"'))).toBe(true));
    });
  });

  describe('a change from code', () => {
    it('refreshes the buttons after a setValue() that emits nothing, without emitting anything', async () => {
      const { toolbar, editor } = await create();
      const emitted = vi.fn();
      editor.addEventListener('kmInput', emitted);
      editor.addEventListener('kmChange', emitted);
      expect(disabled(toolbar, 'undo')).toBe(true);

      // A change of the content, in the undo history: undo can run now.
      await editor.setValue('a\nb', { addToHistory: true });
      await vi.waitFor(() => expect(disabled(toolbar, 'undo')).toBe(false));
      // Back to a new history: it cannot.
      await editor.setValue('c');
      await vi.waitFor(() => expect(disabled(toolbar, 'undo')).toBe(true));
      expect(emitted).not.toHaveBeenCalled();
    });

    it('refreshes after the value is set as a property, and after setDocument()', async () => {
      const root = await mount<HTMLDivElement>('<div><km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="markdown" value="plain"></km-editor></div>');
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      const editor = root.querySelector('km-editor') as Editor;
      await vi.waitFor(() => expect(button(toolbar, 'bold')).not.toBeNull());
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      const emitted = vi.fn();
      editor.addEventListener('kmInput', emitted);
      editor.addEventListener('kmChange', emitted);
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('false'));

      // The caret is at the start of the content, which is bold now.
      editor.value = '**bold** text';
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('true'));
      editor.value = 'not bold';
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('false'));
      await editor.setDocument(bolded);
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('false'));
      expect(emitted).not.toHaveBeenCalled();
    });

    it('refreshes after a change of type, which the editor reads again', async () => {
      const root = await mount<HTMLDivElement>('<div><km-toolbar for="ed"></km-toolbar><km-editor id="ed" value="**bold**"></km-editor></div>');
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      const editor = root.querySelector('km-editor') as Editor;
      await vi.waitFor(() => expect(toolbar.querySelectorAll('[data-command]')).toHaveLength(2));
      editor.type = 'markdown';
      await vi.waitFor(() => expect(button(toolbar, 'bold')).not.toBeNull());
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('true'));
    });
  });

  describe('the toolbar of plain text', () => {
    it('has undo and redo, with their key bindings, and follows the history', async () => {
      const root = await mount<HTMLDivElement>('<km-editor toolbar value="a"></km-editor>');
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(toolbar.querySelectorAll('[data-command]')).toHaveLength(2));
      expect(toolbar.hidden).toBe(false);
      expect(Array.from(toolbar.querySelectorAll<HTMLElement>('[data-command]')).map(item => item.dataset.command)).toEqual(['undo', 'redo']);
      expect(button(toolbar, 'undo').getAttribute('title')).toBe('Undo (Ctrl+Z)');
      expect(button(toolbar, 'redo').getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');
      expect(button(toolbar, 'undo').getAttribute('aria-keyshortcuts')).toBe('Control+Z');
      expect(disabled(toolbar, 'undo')).toBe(true);

      const editor = root as unknown as Editor;
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('b');
      await vi.waitFor(() => expect(disabled(toolbar, 'undo')).toBe(false));
      await userEvent.click(button(toolbar, 'undo'));
      await vi.waitFor(() => expect(editor.value).toBe('a'));
      await vi.waitFor(() => expect(disabled(toolbar, 'redo')).toBe(false));
      expect(document.activeElement).toBe(content(editor));
    });
  });

  describe('states', () => {
    it('presses a toggle where its command is on at the selection, and follows it', async () => {
      const { toolbar, editor } = await create();
      await editor.setDocument(bolded);
      await editor.setFocus({ at: 'end' });
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('true'));
      expect(pressed(toolbar, 'italic')).toBe('false');
      // A command that is not a toggle has no state of pressed.
      expect(button(toolbar, 'undo').hasAttribute('aria-pressed')).toBe(false);

      // Out of the bold text, to its left, and back.
      await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}');
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('false'));
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      await vi.waitFor(() => expect(pressed(toolbar, 'bold')).toBe('true'));
    });

    it('enables a command where it can run, and the history buttons with the history', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      expect(disabled(toolbar, 'strip')).toBe(true);
      expect(disabled(toolbar, 'undo')).toBe(true);

      // A heading: `strip` can run there; the change is in the history.
      expect(await editor.exec('heading-1')).toBe(true);
      await vi.waitFor(() => expect(disabled(toolbar, 'strip')).toBe(false));
      expect(disabled(toolbar, 'undo')).toBe(false);
      expect(disabled(toolbar, 'redo')).toBe(true);

      await userEvent.click(button(toolbar, 'undo'));
      await vi.waitFor(() => expect(disabled(toolbar, 'redo')).toBe(false));
      expect(disabled(toolbar, 'strip')).toBe(true);
      // The source view of the type is there: its button can be used, and is not pressed.
      expect(disabled(toolbar, 'toggle-source')).toBe(false);
      expect(pressed(toolbar, 'toggle-source')).toBe('false');
    });

    it('cannot be used while the editor is readonly or disabled, and can again after', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      await editor.exec('heading-1');
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(false));

      editor.readonly = true;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(true));
      for (const item of Array.from(toolbar.querySelectorAll('[data-command], [aria-haspopup]'))) expect(item.getAttribute('aria-disabled')).toBe('true');
      const value = editor.value;
      await userEvent.click(button(toolbar, 'bold'), { force: true });
      await userEvent.click(button(toolbar, 'undo'), { force: true });
      await userEvent.click(menuButton(toolbar), { force: true });
      await settle();
      expect(editor.value).toBe(value);
      expect(menu(toolbar)).toBeNull();
      // Still focusable.
      button(toolbar, 'bold').focus();
      expect(document.activeElement).toBe(button(toolbar, 'bold'));

      editor.readonly = false;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(false));
      editor.disabled = true;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(true));
      editor.disabled = false;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(false));
    });

    it('cannot be used while a disabled fieldset disables the editor', async () => {
      const typeName = register();
      const root = await mount<HTMLDivElement>(`<fieldset><km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="${typeName}"></km-editor></fieldset>`);
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(false));
      (root as unknown as HTMLFieldSetElement).disabled = true;
      await vi.waitFor(() => expect(disabled(toolbar, 'bold')).toBe(true));
    });
  });

  describe('the text type', () => {
    it('builds its buttons again when the type changes', async () => {
      const second = register(
        toolbarType([
          { command: 'italic', icon: 'italic' },
          { command: 'undo', icon: 'undo' },
        ]),
      );
      const { toolbar, editor } = await create();
      expect(button(toolbar, 'bold')).not.toBeNull();

      editor.type = second;
      await vi.waitFor(() => expect(toolbar.querySelector('[data-command="bold"]')).toBeNull());
      expect(Array.from(toolbar.querySelectorAll<HTMLElement>('[data-command]')).map(item => item.dataset.command)).toEqual(['italic', 'undo']);
      expect(toolbar.querySelector('[aria-haspopup]')).toBeNull();

      // To a type without a toolbar: the toolbar hides.
      editor.type = register(toolbarType([]));
      await vi.waitFor(() => expect(toolbar.hidden).toBe(true));
      expect(toolbar.querySelector('button')).toBeNull();
    });

    it('follows a type that loads late', async () => {
      // Without `ghost`: a loaded type is checked, and refused with a button of no command.
      const type = toolbarType([{ command: 'bold', icon: 'bold' }]);
      registerTextType(type.name, () => new Promise<TextType>(resolve => setTimeout(() => resolve(type), 50)));
      const { toolbar } = await create('', type.name);
      await vi.waitFor(() => expect(button(toolbar, 'bold')).not.toBeNull());
    });
  });

  describe('the menu', () => {
    it('opens with a click, as a menu of radios named by the group, with the focus on its first item', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      const list = menu(toolbar) as HTMLElement;
      expect(menuButton(toolbar).getAttribute('aria-expanded')).toBe('true');
      expect(menuButton(toolbar).getAttribute('aria-controls')).toBe(list.id);
      expect(list.getAttribute('aria-label')).toBe('Block type');
      const items = Array.from(list.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
      expect(items.map(item => item.querySelector('.km-toolbar__menu-label')?.textContent)).toEqual(['Paragraph', 'Heading 1', 'Heading 2']);
      expect(items.map(item => item.getAttribute('role'))).toEqual(['menuitemradio', 'menuitemradio', 'menuitemradio']);
      // The caret is in a paragraph: it is the checked one, and has the focus.
      expect(items.map(item => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
      expect(document.activeElement).toBe(items[0]);
      expect(items[1].getAttribute('aria-keyshortcuts')).toBe('Control+Alt+1');
      expect(items[1].querySelector('.km-toolbar__shortcut')?.textContent).toBe('Ctrl+Alt+1');
      if (hasAccessibilityTree) expect(await accessibleNode('[role="menu"]')).toMatchObject({ role: 'menu' });
    });

    it('moves with the arrow keys, Home, End and letters, and Escape closes it and gives the focus back to the button', async () => {
      const { toolbar } = await create();
      menuButton(toolbar).focus();
      await userEvent.keyboard('{ArrowDown}');
      // The menu is drawn, and takes the focus, with the next frame: waited for as frames, not as time, which a busy runner
      // stretches past the second a `waitFor` gives.
      await settle();
      expect(menu(toolbar)).not.toBeNull();
      const items = Array.from((menu(toolbar) as HTMLElement).querySelectorAll<HTMLElement>('[role^="menuitem"]'));
      expect(document.activeElement).toBe(items[0]);
      await userEvent.keyboard('{ArrowDown}');
      expect(document.activeElement).toBe(items[1]);
      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      expect(document.activeElement).toBe(items[0]);
      await userEvent.keyboard('{ArrowUp}');
      expect(document.activeElement).toBe(items[2]);
      await userEvent.keyboard('{Home}');
      expect(document.activeElement).toBe(items[0]);
      await userEvent.keyboard('{End}');
      expect(document.activeElement).toBe(items[2]);
      await userEvent.keyboard('p');
      expect(document.activeElement).toBe(items[0]);

      const escape = vi.fn();
      document.addEventListener('keydown', escape);
      await userEvent.keyboard('{Escape}');
      document.removeEventListener('keydown', escape);
      // Escape was for the menu alone: the page around does not see it.
      expect(escape).not.toHaveBeenCalled();
      // The focus is back at once (the key was taken); the menu goes with the next frame.
      expect(document.activeElement).toBe(menuButton(toolbar));
      await settle();
      expect(menu(toolbar)).toBeNull();
      expect(menuButton(toolbar).getAttribute('aria-expanded')).toBe('false');

      // ArrowUp opens it on its last item.
      await userEvent.keyboard('{ArrowUp}');
      await settle();
      expect(menu(toolbar)).not.toBeNull();
      const again = Array.from((menu(toolbar) as HTMLElement).querySelectorAll<HTMLElement>('[role^="menuitem"]'));
      expect(document.activeElement).toBe(again[2]);
      // Tab leaves the menu: it closes.
      await userEvent.keyboard('{Tab}');
      await settle();
      expect(menu(toolbar)).toBeNull();
    });

    it('runs the command of the item chosen, closes, and gives the focus to the editor; the button shows the active item', async () => {
      const { toolbar, editor } = await create();
      await editor.setFocus({ at: 'end' });
      menuButton(toolbar).focus();
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      await userEvent.keyboard('{ArrowDown}{Enter}');
      await vi.waitFor(() => expect(menu(toolbar)).toBeNull());
      expect(document.activeElement).toBe(content(editor));
      expect((await editor.getDocument()).content?.map(block => block.type)).toEqual(['paragraph', 'heading']);

      // The caret is in the heading now: the menu button says so.
      await vi.waitFor(() => expect(menuButton(toolbar).getAttribute('aria-label')).toBe('Block type: Heading 1'));
      expect(menuButton(toolbar).textContent).toContain('Heading 1');
      expect(getComputedStyle(menuButton(toolbar).querySelector('.km-toolbar__label') as Element).position).toBe('static');
    });

    it('opens on a click, and closes on another click, a click outside, and when the focus leaves', async () => {
      const { toolbar } = await create();
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).toBeNull());
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      await userEvent.click(document.body);
      await vi.waitFor(() => expect(menu(toolbar)).toBeNull());
    });

    it('is a menu of plain items where the commands are not toggles', async () => {
      const type = toolbarType([{ label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'strip' }, { command: 'undo' }] }]);
      const { toolbar, editor } = await create('', register(type));
      await editor.setFocus({ at: 'end' });
      await editor.exec('heading-1');
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      expect(Array.from((menu(toolbar) as HTMLElement).querySelectorAll('[role^="menuitem"]')).map(item => item.getAttribute('role'))).toEqual(['menuitem', 'menuitem']);
    });
  });

  describe('connecting to an editor', () => {
    it('connects by the id of the editor, the editor coming after the toolbar', async () => {
      const typeName = register();
      const root = await mount<HTMLDivElement>('<div><km-toolbar for="late"></km-toolbar></div>');
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await settle();
      expect(toolbar.hidden).toBe(true);

      root.insertAdjacentHTML('beforeend', `<km-editor id="late" type="${typeName}"></km-editor>`);
      await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
      expect(toolbar.hidden).toBe(false);
      const editor = root.querySelector('km-editor') as Editor;
      await editor.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'italic'));
      await vi.waitFor(() => expect(editor.value).toBe('_'));
    });

    it('follows an editor that is replaced, and lets go of one that is removed', async () => {
      const typeName = register();
      const { toolbar, editor } = await create('', typeName);
      editor.remove();
      await vi.waitFor(() => expect(toolbar.hidden).toBe(true));

      const next = document.createElement('km-editor');
      next.id = 'ed';
      next.setAttribute('type', typeName);
      toolbar.parentElement?.append(next);
      await vi.waitFor(() => expect(toolbar.hidden).toBe(false));
      await next.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'bold'));
      await vi.waitFor(() => expect(next.value).toBe('*'));
      expect(editor.value).toBe('a');
    });

    it('connects to the element of the editor property, which comes before for, and can change it', async () => {
      const typeName = register();
      const root = await mount<HTMLDivElement>(
        `<div><km-toolbar for="nobody"></km-toolbar><km-editor id="one" type="${typeName}"></km-editor><km-editor id="two" type="${typeName}"></km-editor></div>`,
      );
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      const [one, two] = Array.from(root.querySelectorAll<Editor>('km-editor'));
      await settle();
      expect(toolbar.hidden).toBe(true);

      toolbar.editor = one;
      await vi.waitFor(() => expect(toolbar.hidden).toBe(false));
      await one.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'bold'));
      await vi.waitFor(() => expect(one.value).toBe('*'));

      toolbar.editor = two;
      await settle();
      await two.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'italic'));
      await vi.waitFor(() => expect(two.value).toBe('_'));
      expect(one.value).toBe('*');
      // The first editor is let go: Alt+F10 in it does nothing, in the second one it goes to the toolbar.
      await one.setFocus({ at: 'end' });
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      expect(toolbar.contains(document.activeElement)).toBe(false);
      await two.setFocus({ at: 'end' });
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      expect(toolbar.contains(document.activeElement)).toBe(true);
    });

    it('is rendered by the toolbar property of the editor, before its editable area', async () => {
      const typeName = register();
      const editor = await mount<Editor>(`<km-editor toolbar type="${typeName}" value="a"></km-editor>`);
      const toolbar = editor.firstElementChild as Toolbar;
      expect(toolbar.localName).toBe('km-toolbar');
      expect(toolbar.nextElementSibling?.classList.contains('km-editor__surface')).toBe(true);
      await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
      expect(toolbar.getAttribute('aria-controls')).toBe(content(editor).id);

      await editor.setFocus({ at: 'end' });
      await userEvent.click(button(toolbar, 'bold'));
      await vi.waitFor(() => expect(editor.value).toBe('a*'));
      expect(document.activeElement).toBe(content(editor));

      // Alt+F10 and Escape go through the editor and the toolbar inside it.
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      expect(toolbar.contains(document.activeElement)).toBe(true);
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(content(editor));

      editor.toolbar = false;
      await vi.waitFor(() => expect(editor.querySelector('km-toolbar')).toBeNull());
    });

    it('does not render a toolbar by default', async () => {
      const editor = await mount<Editor>('<km-editor></km-editor>');
      expect(editor.querySelector('km-toolbar')).toBeNull();
    });
  });

  describe('the mobile layout', () => {
    it('is forced by layout="mobile": one row that scrolls, touch targets of 44 px, and the class', async () => {
      const { toolbar } = await create('layout="mobile" style="width: 200px"');
      expect(toolbar.classList.contains('km-toolbar--mobile')).toBe(true);
      const style = getComputedStyle(toolbar);
      expect(style.flexWrap).toBe('nowrap');
      expect(style.overflowX).toBe('auto');
      expect(toolbar.scrollWidth).toBeGreaterThan(toolbar.clientWidth);
      for (const item of Array.from(toolbar.querySelectorAll<HTMLElement>('.km-toolbar__button'))) {
        const { width, height } = item.getBoundingClientRect();
        expect(width).toBeGreaterThanOrEqual(44);
        expect(height).toBeGreaterThanOrEqual(44);
      }
    });

    it('is forced off by layout="desktop", even narrow: the buttons wrap', async () => {
      const { toolbar } = await create('layout="desktop" style="width: 200px"');
      expect(toolbar.classList.contains('km-toolbar--mobile')).toBe(false);
      expect(getComputedStyle(toolbar).flexWrap).toBe('wrap');
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
      const sizes = Array.from(toolbar.querySelectorAll<HTMLElement>('.km-toolbar__button')).map(item => item.getBoundingClientRect().height);
      expect(Math.min(...sizes)).toBeLessThan(44);
    });

    it('is chosen by the width when it is auto, and again when the width changes', async () => {
      const typeName = register();
      const root = await mount<HTMLDivElement>(`<div style="width: 300px"><km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="${typeName}"></km-editor></div>`);
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--mobile')).toBe(true));

      root.style.width = '900px';
      await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--mobile')).toBe(false));
      toolbar.mobileWidth = 1000;
      await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--mobile')).toBe(true));
    });

    it('opens its menu as a list that fits the viewport', async () => {
      const { toolbar } = await create('layout="mobile" style="width: 200px"');
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      const list = menu(toolbar) as HTMLElement;
      expect(getComputedStyle(list).position).toBe('fixed');
      const rect = list.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
      for (const item of Array.from(list.querySelectorAll<HTMLElement>('[role^="menuitem"]'))) expect(item.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    });

    it('opens its menu inside the viewport on a small screen too', async () => {
      const { toolbar } = await create('style="margin-top: 760px"');
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      const rect = (menu(toolbar) as HTMLElement).getBoundingClientRect();
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(rect.top).toBeGreaterThanOrEqual(0);
    });
  });

  describe('the focus session of the editor and its toolbars', () => {
    /** The events of focus and content an editor emits, by name, in order. */
    const record = (editor: Element) => {
      const events: string[] = [];
      for (const name of ['kmFocus', 'kmBlur', 'kmChange', 'kmInput']) editor.addEventListener(name, () => events.push(name));
      return events;
    };
    const withInput = async (html: string) => {
      const typeName = register();
      const root = await mount<HTMLDivElement>(`<div>${html.split('TYPE').join(typeName)}<input id="out" /></div>`);
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      const editor = root.querySelector('km-editor') as Editor;
      await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('x');
      return { root, toolbar, editor, events: record(editor) };
    };
    const outside = () => userEvent.click(document.getElementById('out') as HTMLElement);

    it('stays one session when a menu is opened with the mouse and an item chosen', async () => {
      const { toolbar, events } = await withInput('<km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="TYPE"></km-editor>');
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      expect(events).toEqual([]);
      await userEvent.click(toolbar.querySelector('[data-command="heading-1"]') as HTMLElement);
      await vi.waitFor(() => expect(menu(toolbar)).toBeNull());
      expect(events).toEqual(['kmInput']);
      await outside();
      expect(events).toEqual(['kmInput', 'kmChange', 'kmBlur']);
    });

    it('stays one session with a menu opened and used from the keyboard', async () => {
      const { toolbar, events } = await withInput('<km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="TYPE"></km-editor>');
      await userEvent.keyboard('{Alt>}{F10}{/Alt}{ArrowRight}{ArrowRight}{ArrowDown}');
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      await userEvent.keyboard('{ArrowDown}{Enter}');
      await vi.waitFor(() => expect(menu(toolbar)).toBeNull());
      expect(events).toEqual(['kmInput']);
    });

    it('stays one session with Alt+F10 and Escape', async () => {
      const { editor, events } = await withInput('<km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="TYPE"></km-editor>');
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      await userEvent.keyboard('{Escape}');
      expect(document.activeElement).toBe(content(editor));
      expect(events).toEqual([]);
    });

    it('ends once, with kmChange then kmBlur, when Tab leaves the toolbar for an outside field', async () => {
      const { toolbar, events } = await withInput('<km-editor id="ed" type="TYPE"></km-editor><km-toolbar for="ed"></km-toolbar>');
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      expect(toolbar.contains(document.activeElement)).toBe(true);
      expect(events).toEqual([]);
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement?.id).toBe('out');
      expect(events).toEqual(['kmChange', 'kmBlur']);
    });

    it('includes the toolbar rendered by the editor', async () => {
      const typeName = register();
      const editor = await mount<Editor>(`<km-editor toolbar type="${typeName}"></km-editor>`);
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('x');
      const events = record(editor);
      await userEvent.click(menuButton(toolbar));
      await vi.waitFor(() => expect(menu(toolbar)).not.toBeNull());
      await userEvent.keyboard('{Escape}{Escape}');
      expect(document.activeElement).toBe(content(editor));
      expect(events).toEqual([]);
    });

    it('does not take the focus from a toolbar when the type changes', async () => {
      const { toolbar, editor, events } = await withInput('<km-toolbar for="ed"></km-toolbar><km-editor id="ed" type="TYPE"></km-editor>');
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      editor.type = register(toolbarType([{ command: 'bold', icon: 'bold' }]));
      await settle();
      expect(toolbar.contains(document.activeElement)).toBe(true);
      expect(events).toEqual([]);
    });
  });

  describe('the tab stop across rebuilds', () => {
    it('stays on the same command after a change of type, and on the first available one when it is gone', async () => {
      const second = register(
        toolbarType([
          { command: 'undo', icon: 'undo' },
          { command: 'italic', icon: 'italic' },
        ]),
      );
      const { toolbar, editor } = await create();
      button(toolbar, 'italic').focus();
      await settle();
      content(editor).focus();
      editor.type = second;
      await vi.waitFor(() => expect(toolbar.querySelector('[data-command="bold"]')).toBeNull());
      await settle();
      expect(tabStops(toolbar)).toEqual([button(toolbar, 'italic')]);

      // Gone with the type: the first available one.
      const third = register(toolbarType([{ command: 'strip' }, { command: 'undo' }, { command: 'bold', icon: 'bold' }]));
      editor.type = third;
      await vi.waitFor(() => expect(toolbar.querySelector('[data-command="strip"]')).not.toBeNull());
      await settle();
      expect(tabStops(toolbar)).toEqual([button(toolbar, 'bold')]);
    });

    it('moves the focus to the tab stop when the button that has it goes', async () => {
      const second = register(toolbarType([{ command: 'italic', icon: 'italic' }]));
      const { toolbar, editor } = await create();
      await userEvent.keyboard('{Alt>}{F10}{/Alt}');
      await editor.setFocus();
      button(toolbar, 'bold').focus();
      expect(document.activeElement).toBe(button(toolbar, 'bold'));
      editor.type = second;
      await vi.waitFor(() => expect(toolbar.querySelector('[data-command="bold"]')).toBeNull());
      await settle();
      expect(document.activeElement).toBe(button(toolbar, 'italic'));
    });
  });
});

describe('km-toolbar on a narrow screen', () => {
  it('does not widen the page: the visually hidden labels are contained by their buttons (KM-15)', async () => {
    const { width, height } = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(375, 700);
    try {
      const root = await mount<HTMLDivElement>('<div><km-toolbar for="narrow"></km-toolbar><km-editor id="narrow" type="markdown" value="plain"></km-editor></div>');
      const toolbar = root.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(toolbar.querySelector('[data-command="toggle-source"]')).not.toBeNull());
      await nextFrame();
      // The row of the toolbar is wider than the screen, and scrolls in itself.
      expect(toolbar.scrollWidth).toBeGreaterThan(toolbar.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    } finally {
      await page.viewport(width, height);
    }
  });
});

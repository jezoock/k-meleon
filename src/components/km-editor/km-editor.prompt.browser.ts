import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { PromptDetail } from '../../core';
import { accessibleNode, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// The prompt of a command (KM-17): the link of Markdown asks for its URL from a toolbar button, from `Mod-k`, and from an editor
// without a toolbar; the host can answer instead (`kmPrompt`); the built-in dialog is a labelled dialog that fits the viewport.

type Editor = HTMLKmEditorElement;
type Toolbar = HTMLKmToolbarElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
const dialog = (editor: Element) => editor.querySelector<HTMLFormElement>('[role="dialog"]');
const field = (editor: Element, name: string) => editor.querySelector<HTMLInputElement>(`[role="dialog"] [name="${name}"]`) as HTMLInputElement;
const action = (editor: Element, name: 'apply' | 'cancel' | 'remove') => editor.querySelector<HTMLButtonElement>(`.km-prompt__button--${name}`) as HTMLButtonElement;
const linkButton = (toolbar: Element) => toolbar.querySelector<HTMLButtonElement>('[data-command="link"]') as HTMLButtonElement;

/** An editor of the Markdown type, loaded, with its value and the focus in it. */
const markdownEditor = async (value: string, attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  await editor.setValue(value);
  await editor.setFocus({ at: 'end' });
  await nextFrame();
  return editor;
};

/** Waits for the dialog of the editor. */
const openDialog = async (editor: Element) => {
  await vi.waitFor(() => expect(dialog(editor)).not.toBeNull());
  await vi.waitFor(() => expect(dialog(editor)?.style.visibility).toBe('visible'));
  return dialog(editor) as HTMLFormElement;
};

/** Replaces `window.visualViewport` with a stub that tests move (a keyboard shrinks it). */
const stubVisualViewport = (initial: { width: number; height: number; offsetTop?: number; offsetLeft?: number }) => {
  const target = new EventTarget() as EventTarget & { width: number; height: number; offsetTop: number; offsetLeft: number; scale: number };
  Object.assign(target, { offsetTop: 0, offsetLeft: 0, scale: 1 }, initial);
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: target });
  restores.push(() => (original ? Object.defineProperty(window, 'visualViewport', original) : Reflect.deleteProperty(window, 'visualViewport')));
  return target;
};

const restores: (() => void)[] = [];
afterEach(() => {
  restores.splice(0).forEach(restore => restore());
});

describe('the link prompt', () => {
  describe('from the toolbar', () => {
    it('opens a dialog near the selection, and Enter applies the link as one undo step', async () => {
      const editor = await markdownEditor('see this page', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      // Select "page".
      await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}');
      await vi.waitFor(() => expect(linkButton(toolbar).getAttribute('aria-disabled')).not.toBe('true'));
      const input = vi.fn();
      editor.addEventListener('kmInput', input);

      await userEvent.click(linkButton(toolbar));
      const form = await openDialog(editor);
      expect(form.getAttribute('role')).toBe('dialog');
      // The first field has the focus, and what is typed goes there.
      expect(document.activeElement).toBe(field(editor, 'href'));
      await userEvent.keyboard('https://example.com/p{Enter}');

      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.value).toBe('see this [page](https://example.com/p)');
      expect(input).toHaveBeenCalledTimes(1);
      // The focus is back in the editor, and the whole change is one undo step.
      expect(document.activeElement).toBe(content(editor));
      await editor.undo();
      expect(editor.value).toBe('see this page');
    });

    it('is a labelled dialog: its name, labelled fields, the keys of its buttons', async () => {
      const editor = await markdownEditor('text', 'toolbar');
      await editor.exec('select-all');
      await editor.runCommand('link');
      const form = await openDialog(editor);
      form.id = 'prompt-under-test';
      expect(form.getAttribute('role')).toBe('dialog');
      if (hasAccessibilityTree) expect(await accessibleNode('#prompt-under-test')).toMatchObject({ role: 'dialog', name: 'Link' });
      expect(field(editor, 'href').labels?.[0].textContent).toBe('URL');
      expect(field(editor, 'title').labels?.[0].textContent).toBe('Title');
      expect(field(editor, 'href').getAttribute('aria-required')).toBe('true');
      expect(action(editor, 'apply').textContent).toBe('Apply');
      expect(action(editor, 'cancel').textContent).toBe('Cancel');
      // Nothing to remove: the selection is not in a link.
      expect(action(editor, 'remove')).toBeNull();
    });

    it('uses touch targets of 44 pixels', async () => {
      const editor = await markdownEditor('text', 'toolbar');
      await editor.exec('select-all');
      await editor.runCommand('link');
      await openDialog(editor);
      for (const element of [field(editor, 'href'), field(editor, 'title'), action(editor, 'apply'), action(editor, 'cancel')]) {
        const { width, height } = element.getBoundingClientRect();
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
      }
    });
  });

  describe('from a key binding, without a toolbar', () => {
    it('opens with Mod-k on a selection of a bare editor, and applies with the title', async () => {
      const editor = await markdownEditor('bare');
      expect(editor.querySelector('km-toolbar')).toBeNull();
      await editor.exec('select-all');
      await userEvent.keyboard('{Control>}k{/Control}');
      await openDialog(editor);
      await userEvent.keyboard('/docs');
      await userEvent.click(field(editor, 'title'));
      await userEvent.keyboard('Docs{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('[bare](/docs "Docs")'));
      expect(document.activeElement).toBe(content(editor));
    });

    it('asks for the text too without a selection, and inserts a linked text at the caret', async () => {
      const editor = await markdownEditor('see ');
      await editor.setValue('see&#32;');
      await editor.setFocus({ at: 'end' });
      expect(await editor.canExec('link')).toBe(true);
      await userEvent.keyboard('{Control>}k{/Control}');
      await openDialog(editor);
      await userEvent.keyboard('/docs');
      await userEvent.click(field(editor, 'text'));
      await userEvent.keyboard('the docs{Enter}');
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.value).toContain('[the docs](/docs)');
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard('!');
      expect(editor.value).toContain('[the docs](/docs)!');
    });

    it('uses the URL as the text when none is typed', async () => {
      const editor = await markdownEditor('', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      await vi.waitFor(() => expect(linkButton(toolbar).getAttribute('aria-disabled')).not.toBe('true'));
      await userEvent.click(linkButton(toolbar));
      await openDialog(editor);
      expect(field(editor, 'text').labels?.[0].textContent).toBe('Text');
      await userEvent.keyboard('https://example.com{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('[https://example.com](https://example.com)'));
    });

    it('removes a link with Alt-Shift-k, which the tooltip of the button shows', async () => {
      const editor = await markdownEditor('[x](/a)', 'toolbar');
      const unlink = () => editor.querySelector<HTMLButtonElement>('[data-command="unlink"]') as HTMLButtonElement;
      await vi.waitFor(() => expect(unlink().title).toMatch(/\((Alt\+Shift\+K|⌥⇧K)\)/));
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}');
      await userEvent.keyboard('{Alt>}{Shift>}K{/Shift}{/Alt}');
      await vi.waitFor(() => expect(editor.value).toBe('x'));
    });

    it('opens nothing in a read-only editor', async () => {
      const editor = await markdownEditor('bare', 'readonly');
      await editor.exec('select-all');
      await userEvent.keyboard('{Control>}k{/Control}');
      await nextFrame();
      expect(dialog(editor)).toBeNull();
    });
  });

  describe('editing a link', () => {
    it('fills the fields from the link under the caret, applies to the whole link, and removes it', async () => {
      const editor = await markdownEditor('a [site](https://old.example "Old") b');
      await editor.setFocus({ at: 'start' });
      // The caret inside the link.
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
      await userEvent.keyboard('{Control>}k{/Control}');
      await openDialog(editor);
      expect(field(editor, 'href').value).toBe('https://old.example');
      expect(field(editor, 'title').value).toBe('Old');
      // The first field is selected: typing replaces it.
      await userEvent.keyboard('https://new.example{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('a [site](https://new.example "Old") b'));

      await userEvent.keyboard('{Control>}k{/Control}');
      await openDialog(editor);
      await userEvent.click(action(editor, 'remove'));
      await vi.waitFor(() => expect(editor.value).toBe('a site b'));
      // The value changes at once; the dialog goes with the next render.
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(document.activeElement).toBe(content(editor));
    });

    it('has a button that removes the link, enabled only where there is one', async () => {
      const editor = await markdownEditor('a [site](https://old.example) b', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      const unlink = () => toolbar.querySelector<HTMLButtonElement>('[data-command="unlink"]') as HTMLButtonElement;
      await vi.waitFor(() => expect(unlink()).not.toBeNull());
      await editor.setFocus({ at: 'start' });
      // Before "a": no link there.
      await vi.waitFor(() => expect(unlink().getAttribute('aria-disabled')).toBe('true'));
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
      // Inside the link. The toolbar shows it a render after the move, and the button alone could change before the
      // pressed state: both are awaited together.
      await vi.waitFor(() => {
        expect(unlink().getAttribute('aria-disabled')).not.toBe('true');
        expect(linkButton(toolbar).getAttribute('aria-pressed')).toBe('true');
      });
      await userEvent.click(unlink());
      await vi.waitFor(() => expect(editor.value).toBe('a site b'));
    });
  });

  describe('Escape, cancel and the URL check', () => {
    it('cancels with Escape: the focus and the selection come back, nothing changes, nobody else hears the key', async () => {
      const editor = await markdownEditor('select me', 'toolbar');
      const toolbar = editor.querySelector('km-toolbar') as Toolbar;
      await editor.exec('select-all');
      const before = window.getSelection()?.toString();
      await editor.runCommand('link');
      await openDialog(editor);
      const heard = vi.fn();
      toolbar.addEventListener('keydown', heard);
      document.addEventListener('keydown', heard);
      await userEvent.keyboard('{Escape}');
      document.removeEventListener('keydown', heard);
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(heard).not.toHaveBeenCalled();
      expect(editor.value).toBe('select me');
      expect(document.activeElement).toBe(content(editor));
      expect(window.getSelection()?.toString()).toBe(before);
      expect(window.getSelection()?.toString()).toBe('select me');
    });

    it('cancels with the button, and with a press outside', async () => {
      const editor = await markdownEditor('select me');
      await editor.exec('select-all');
      await editor.runCommand('link');
      await openDialog(editor);
      await userEvent.click(action(editor, 'cancel'));
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(document.activeElement).toBe(content(editor));

      await editor.runCommand('link');
      await openDialog(editor);
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.value).toBe('select me');
    });

    it('shows an error for a URL that is not safe, and does not apply it', async () => {
      const editor = await markdownEditor('select me');
      await editor.exec('select-all');
      await editor.runCommand('link');
      await openDialog(editor);
      await userEvent.keyboard('javascript:alert(1){Enter}');
      await vi.waitFor(() => expect(editor.querySelector('.km-prompt__error')).not.toBeNull());
      const error = editor.querySelector('.km-prompt__error') as HTMLElement;
      expect(error.getAttribute('role')).toBe('alert');
      expect(error.textContent).toContain('not allowed');
      expect(field(editor, 'href').getAttribute('aria-invalid')).toBe('true');
      expect(field(editor, 'href').getAttribute('aria-describedby')).toBe(error.id);
      expect(editor.value).toBe('select me');
      expect(dialog(editor)).not.toBeNull();

      // Typing again takes the message away, and a safe URL applies.
      await userEvent.keyboard('{Control>}a{/Control}https://ok.example{Enter}');
      await vi.waitFor(() => expect(editor.value).toBe('[select me](https://ok.example)'));
    });

    it('requires a URL', async () => {
      const editor = await markdownEditor('select me');
      await editor.exec('select-all');
      await editor.runCommand('link');
      await openDialog(editor);
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(editor.querySelector('.km-prompt__error')?.textContent).toBe('This field is required.'));
      expect(editor.value).toBe('select me');
    });
  });

  describe('labels', () => {
    it('are the ones of the editor, then the text type, then the English defaults', async () => {
      const editor = await markdownEditor('x', `labels='{"link": "Lien", "url": "Adresse", "apply": "Valider", "cancel": "Annuler", "required": "Obligatoire", "title": "Titre"}'`);
      await editor.exec('select-all');
      await editor.runCommand('link');
      const form = await openDialog(editor);
      expect(form.getAttribute('aria-label')).toBe('Lien');
      expect(field(editor, 'href').labels?.[0].textContent).toBe('Adresse');
      expect(field(editor, 'title').labels?.[0].textContent).toBe('Titre');
      expect(action(editor, 'apply').textContent).toBe('Valider');
      expect(action(editor, 'cancel').textContent).toBe('Annuler');
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(editor.querySelector('.km-prompt__error')?.textContent).toBe('Obligatoire'));
    });

    it('translates the label of the button that removes the link', async () => {
      const editor = await markdownEditor('[x](/a)', `labels='{"removeLink": "Retirer le lien"}'`);
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}');
      await editor.runCommand('link');
      await openDialog(editor);
      expect(action(editor, 'remove').textContent).toBe('Retirer le lien');
    });
  });

  describe('the host answers instead (kmPrompt)', () => {
    it('is cancelable: the editor shows no dialog, and the host applies, with the current values', async () => {
      const editor = await markdownEditor('a [site](https://old.example) b');
      let detail: PromptDetail | undefined;
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        detail = (event as CustomEvent<PromptDetail>).detail;
      });
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
      await userEvent.keyboard('{Control>}k{/Control}');
      await vi.waitFor(() => expect(detail).toBeDefined());
      expect(dialog(editor)).toBeNull();
      expect(detail).toMatchObject({
        command: 'link',
        label: 'Link',
        editing: true,
        removeLabel: 'Remove link',
        fields: [
          { name: 'href', label: 'URL', kind: 'url', required: true, value: 'https://old.example' },
          { name: 'title', label: 'Title', kind: 'text', required: false, value: '' },
        ],
      });
      // A value that is refused: nothing happens, and the host may try again.
      expect((detail as PromptDetail).apply({ href: 'javascript:alert(1)' })).toBe(false);
      expect((detail as PromptDetail).apply({ href: '' })).toBe(false);
      expect(editor.value).toBe('a [site](https://old.example) b');
      expect((detail as PromptDetail).apply({ href: 'https://host.example', title: 'From the host' })).toBe(true);
      expect(editor.value).toBe('a [site](https://host.example "From the host") b');
      expect(document.activeElement).toBe(content(editor));
      // It answers once.
      expect((detail as PromptDetail).apply({ href: 'https://again.example' })).toBe(false);
      expect((detail as PromptDetail).remove?.()).toBe(false);
      expect(editor.value).toBe('a [site](https://host.example "From the host") b');
    });

    it('lets the host cancel or remove', async () => {
      const editor = await markdownEditor('[x](/a)');
      const details: PromptDetail[] = [];
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        details.push((event as CustomEvent<PromptDetail>).detail);
      });
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight}');
      await editor.runCommand('link');
      details[0].cancel();
      expect(editor.value).toBe('[x](/a)');
      await editor.runCommand('link');
      expect(details[1].remove?.()).toBe(true);
      expect(editor.value).toBe('x');
    });

    it('is not emitted by exec(), which never prompts', async () => {
      const editor = await markdownEditor('x');
      const prompt = vi.fn();
      editor.addEventListener('kmPrompt', prompt);
      await editor.exec('select-all');
      expect(await editor.exec('link')).toBe(false);
      expect(await editor.exec('link', { href: '/ok' })).toBe(true);
      expect(prompt).not.toHaveBeenCalled();
      expect(editor.value).toBe('[x](/ok)');
    });
  });

  describe('in a small viewport, above the keyboard', () => {
    it('stays inside the visual viewport, and follows it when the keyboard moves', async () => {
      const visual = stubVisualViewport({ width: 360, height: 260 });
      const editor = await markdownEditor('text');
      await editor.exec('select-all');
      await editor.runCommand('link');
      const form = await openDialog(editor);
      const inside = () => {
        const rect = form.getBoundingClientRect();
        return rect.left >= 0 && rect.top >= 0 && rect.right <= visual.width + 0.5 && rect.bottom <= visual.offsetTop + visual.height + 0.5;
      };
      expect(inside()).toBe(true);
      // As wide as a phone, less its margins.
      expect(form.getBoundingClientRect().width).toBe(344);

      visual.height = 180;
      visual.dispatchEvent(new Event('resize'));
      await vi.waitFor(() => expect(inside()).toBe(true));
    });
  });

  describe('a prompt the host answers later', () => {
    const open = async () => {
      const editor = await markdownEditor('abc def ghi');
      let detail: PromptDetail | undefined;
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        detail = (event as CustomEvent<PromptDetail>).detail;
      });
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight>4/}{Shift>}{ArrowRight>3/}{/Shift}');
      await editor.runCommand('link');
      return { editor, detail: () => detail as PromptDetail };
    };

    it('applies to the selection it was opened on, mapped through the edits and moves of the caret since', async () => {
      const { editor, detail } = await open();
      // The user goes on: the caret moves, text is typed before and after the range.
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('XYZ');
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('ZZ');
      expect(editor.value).toBe('ZZabc def ghiXYZ');
      expect(detail().apply({ href: 'https://late.example' })).toBe(true);
      expect(editor.value).toBe('ZZabc [def](https://late.example) ghiXYZ');
    });

    it('applies the removal to that selection too', async () => {
      const editor = await markdownEditor('abc [def](/x) ghi');
      let detail: PromptDetail | undefined;
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        detail = (event as CustomEvent<PromptDetail>).detail;
      });
      await editor.setFocus({ at: 'start' });
      await userEvent.keyboard('{ArrowRight>5/}');
      await editor.runCommand('link');
      await userEvent.keyboard('{End}!');
      expect((detail as PromptDetail).remove?.()).toBe(true);
      expect(editor.value).toBe('abc def ghi!');
    });

    it('returns false and ends the prompt when the text it was opened on is gone', async () => {
      const { editor, detail } = await open();
      await userEvent.keyboard('{Backspace}');
      expect(editor.value).toBe('abc  ghi');
      expect(detail().apply({ href: 'https://late.example' })).toBe(false);
      expect(editor.value).toBe('abc  ghi');
      // Over: nothing more to answer.
      expect(detail().apply({ href: 'https://again.example' })).toBe(false);
    });
  });

  describe('the dialog and what happens around it', () => {
    const openOn = async (editor: Editor) => {
      await editor.exec('select-all');
      await editor.runCommand('link');
      return openDialog(editor);
    };

    it('belongs to its editor: opening one in a second editor closes the first (its focus left), and each editor draws only its own', async () => {
      const root = await mount<HTMLDivElement>('<div><km-editor id="a" type="markdown" value="one"></km-editor><km-editor id="b" type="markdown" value="two"></km-editor></div>');
      const [a, b] = Array.from(root.querySelectorAll<Editor>('km-editor'));
      await vi.waitFor(() => expect(b.classList.contains('km-editor--markdown')).toBe(true));
      await vi.waitFor(() => expect(a.classList.contains('km-editor--markdown')).toBe(true));
      await openOn(a);
      expect(a.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      await openOn(b);
      // The focus went to the dialog of B: the session of A is over, and its dialog with it.
      await vi.waitFor(() => expect(dialog(a)).toBeNull());
      expect(b.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      await userEvent.keyboard('/b{Enter}');
      await vi.waitFor(() => expect(b.value).toBe('[two](/b)'));
      expect(a.value).toBe('one');
    });

    it('goes with the editor when it leaves the document: no dialog left, no error', async () => {
      const editor = await markdownEditor('gone');
      await openOn(editor);
      const errors = vi.fn();
      window.addEventListener('error', errors);
      editor.remove();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      window.dispatchEvent(new Event('resize'));
      await nextFrame();
      window.removeEventListener('error', errors);
      expect(errors).not.toHaveBeenCalled();
    });

    it('closes when the text type changes', async () => {
      const editor = await markdownEditor('typed');
      await openOn(editor);
      editor.type = 'plain';
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.value).toBe('typed');
    });

    it.each(['disabled', 'readonly'] as const)('closes when the editor becomes %s', async state => {
      const editor = await markdownEditor('locked');
      await openOn(editor);
      editor[state] = true;
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.value).toBe('locked');
    });
  });
});

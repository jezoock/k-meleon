import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { ConversionReport, PromptDetail, TextType, TypeChangeDetail } from '../../core';
import { registerTextType } from '../../default-registry';
import { accessibleNode, hasAccessibilityTree, mount, nextFrame } from '../../../test/helpers/browser';

// `convertTo()` (KM-14): the content mapped into another text type, the report of what was lost, the dry run, the events, the
// confirmation that lists the losses (the built-in dialog, or the host's through `kmPrompt`), and the errors.

type Editor = HTMLKmEditorElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;
const dialog = (editor: Element) => editor.querySelector<HTMLFormElement>('[role="dialog"]');
const action = (editor: Element, name: 'apply' | 'cancel') => editor.querySelector<HTMLButtonElement>(`.km-prompt__button--${name}`) as HTMLButtonElement;

/** The HTML that the editor shows, without the attributes the engine adds. */
const html = (editor: Element) =>
  content(editor).innerHTML.replace(/ (class|data-[\w-]+|contenteditable|spellcheck|translate|role|aria-[\w-]+|autocapitalize|autocorrect|tabindex|id)="[^"]*"/g, '');

const SOURCE = '# Title\n\nSome **bold** text with a [link](https://example.com) and ![alt](https://example.com/i.png).\n\n- one\n- two';

/** An editor of the Markdown type, loaded. */
const markdownEditor = async (value = SOURCE, attributes = ''): Promise<Editor> => {
  const editor = await mount<Editor>(`<km-editor type="markdown" ${attributes}></km-editor>`);
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  if (value) await editor.setValue(value);
  return editor;
};

/** Records the events of the editors of the page. */
const record = (names = ['kmInput', 'kmChange', 'kmTypeChange', 'kmModeChange', 'kmError']) => {
  const events: string[] = [];
  const stops = names.map(name => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail as { value?: string; type?: string; previousType?: string; code?: string; mode?: string; previousMode?: string } | undefined;
      if (name === 'kmTypeChange') events.push(`${name}:${detail?.previousType}>${detail?.type}`);
      else if (name === 'kmModeChange') events.push(`${name}:${detail?.previousMode}>${detail?.mode}`);
      else if (name === 'kmError') events.push(`${name}:${detail?.code}`);
      else events.push(detail && 'value' in detail ? `${name}:${detail.value}` : name);
    };
    document.addEventListener(name, listener);
    return () => document.removeEventListener(name, listener);
  });
  return { events, stop: () => stops.forEach(stop => stop()) };
};

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach(stop => stop()));

describe('convertTo', () => {
  describe('the report', () => {
    it('lists each loss with its kind, name, count and what it became', async () => {
      const editor = await markdownEditor();
      const report = await editor.convertTo('plain', { dryRun: true });
      expect(report).toMatchObject({ from: 'markdown', to: 'plain', lossless: false, applied: false });
      expect(report.losses).toEqual(
        expect.arrayContaining([
          { kind: 'block', name: 'heading', count: 1, fallback: 'paragraph' },
          { kind: 'mark', name: 'bold', count: 1 },
          { kind: 'mark', name: 'link', count: 1 },
          { kind: 'atom', name: 'image', count: 1, fallback: 'text' },
        ]),
      );
    });

    it('is lossless from plain text to Markdown', async () => {
      const editor = await mount<Editor>('<km-editor value="# a\nb"></km-editor>');
      const report = await editor.convertTo('markdown', { dryRun: true });
      expect(report).toEqual({ from: 'plain', to: 'markdown', lossless: true, losses: [], applied: false });
    });

    it('changes nothing and emits nothing for a dry run', async () => {
      const editor = await markdownEditor();
      const events = record();
      stops.push(events.stop);
      await editor.convertTo('plain', { dryRun: true });
      expect(editor.type).toBe('markdown');
      expect(editor.value).toBe(SOURCE);
      expect(editor.classList.contains('km-editor--markdown')).toBe(true);
      expect(html(editor)).toContain('<h1>Title</h1>');
      expect(events.events).toEqual([]);
    });

    it('converts to the type the editor has: nothing to do', async () => {
      const editor = await markdownEditor();
      const report = await editor.convertTo('markdown');
      expect(report).toEqual({ from: 'markdown', to: 'markdown', lossless: true, losses: [], applied: false });
      expect(editor.value).toBe(SOURCE);
    });
  });

  describe('applying', () => {
    it('makes the target the active type, and the value the converted document written in its syntax', async () => {
      const editor = await markdownEditor();
      const report = await editor.convertTo('plain');
      expect(report.applied).toBe(true);
      expect(report.lossless).toBe(false);
      expect(editor.type).toBe('plain');
      await vi.waitFor(() => expect(editor.getAttribute('type')).toBe('plain'));
      expect(editor.classList.contains('km-editor--plain')).toBe(true);
      expect(editor.classList.contains('km-editor--markdown')).toBe(false);
      expect(editor.value).toBe('Title\nSome bold text with a link and alt.\none\ntwo');
      expect(html(editor)).toBe('<p>Title</p><p>Some bold text with a link and alt.</p><p>one</p><p>two</p>');
    });

    it('converts plain text to Markdown: the text that looks like syntax is escaped, so that it reads back as the same text', async () => {
      const editor = await mount<Editor>('<km-editor value="# a\n**b**"></km-editor>');
      await editor.convertTo('markdown');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      expect(editor.value).toBe('\\# a\n\n\\*\\*b\\*\\*');
      expect(html(editor)).toBe('<p># a</p><p>**b**</p>');
    });

    it('emits kmTypeChange with the report, then kmInput and kmChange of the new value', async () => {
      const editor = await markdownEditor();
      const reports: (ConversionReport | undefined)[] = [];
      editor.addEventListener('kmTypeChange', event => reports.push((event as CustomEvent<TypeChangeDetail>).detail.report));
      const events = record(['kmInput', 'kmChange', 'kmTypeChange']);
      stops.push(events.stop);
      await editor.convertTo('plain');
      const value = 'Title\nSome bold text with a link and alt.\none\ntwo';
      // Not focused: the change is committed at once.
      expect(events.events).toEqual(['kmTypeChange:markdown>plain', `kmInput:${value}`, `kmChange:${value}`]);
      expect(reports[0]).toMatchObject({ from: 'markdown', to: 'plain', applied: true });
      expect(reports[0]?.losses.length).toBeGreaterThan(3);
    });

    it('emits no kmInput when the value did not change, or when asked not to', async () => {
      const editor = await mount<Editor>('<km-editor value="a b"></km-editor>');
      const events = record(['kmInput', 'kmChange', 'kmTypeChange']);
      stops.push(events.stop);
      await editor.convertTo('markdown');
      expect(events.events).toEqual(['kmTypeChange:plain>markdown']);

      const other = await markdownEditor('**a**');
      events.events.length = 0;
      await other.convertTo('plain', { emit: false });
      expect(events.events).toEqual(['kmTypeChange:markdown>plain']);
      expect(other.value).toBe('a');
    });

    it('commits the change when the focus leaves, as an edit does', async () => {
      document.body.innerHTML = '<km-editor type="markdown" value="**a**"></km-editor><button id="other">other</button>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      await editor.setFocus({ at: 'end' });
      const events = record(['kmInput', 'kmChange', 'kmBlur']);
      stops.push(events.stop);
      await editor.convertTo('plain');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--plain')).toBe(true));
      expect(events.events).toEqual(['kmInput:a']);
      await userEvent.click(document.getElementById('other') as HTMLElement);
      await vi.waitFor(() => expect(events.events).toEqual(['kmInput:a', 'kmChange:a', 'kmBlur']));
    });

    it('starts the history again, as a change of type does, and puts the caret at the start', async () => {
      const editor = await markdownEditor('a');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('bc');
      expect(await editor.canExec('undo')).toBe(true);
      await editor.convertTo('plain');
      expect(await editor.canExec('undo')).toBe(false);
      expect(await editor.undo()).toBe(false);
      expect(editor.value).toBe('abc');
      await editor.setFocus();
      await userEvent.keyboard('X');
      expect(editor.value).toBe('Xabc');
    });

    it('keeps the focus in the editor that had it, and the form value follows', async () => {
      document.body.innerHTML = '<form><km-editor type="markdown" name="doc" value="**a**" required></km-editor></form>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      await editor.setFocus({ at: 'end' });
      await editor.convertTo('plain');
      await nextFrame();
      expect(document.activeElement).toBe(content(editor));
      expect(new FormData(document.querySelector('form') as HTMLFormElement).get('doc')).toBe('a');
    });

    it('resets a form to the converted value when nothing was edited by the user', async () => {
      document.body.innerHTML = '<form><km-editor type="markdown" name="doc" value="**a**"></km-editor></form>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      await editor.convertTo('plain');
      (document.querySelector('form') as HTMLFormElement).reset();
      await nextFrame();
      expect(editor.value).toBe('a');
    });

    it('drops the attributes the target does not declare, and says so', async () => {
      const name = `km-convert-bare-${Math.random().toString(36).slice(2)}`;
      const bare: TextType = {
        name,
        label: 'Bare',
        schema: { blocks: { paragraph: {}, codeBlock: { code: true } } },
        syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
      };
      registerTextType(bare);
      const editor = await markdownEditor('```js\nlet x;\n```\n\ntext');
      const report = await editor.convertTo(name, { dryRun: true });
      expect(report.losses).toEqual([{ kind: 'attr', name: 'codeBlock.language', count: 1 }]);
      await editor.convertTo(name);
      expect(await editor.getDocument()).toEqual({
        type: 'doc',
        content: [
          { type: 'codeBlock', content: [{ type: 'text', text: 'let x;' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'text' }] },
        ],
      });
    });

    it('converts the typed source when the editor shows the source, and stays there when the target has one', async () => {
      const name = `km-convert-other-${Math.random().toString(36).slice(2)}`;
      const markdownType = (await import('../../types/markdown')).markdown;
      registerTextType({ ...markdownType, name, label: 'Other' });
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setValue('__typed__ and # not');
      const report = await editor.convertTo(name);
      expect(report).toMatchObject({ lossless: true, applied: true });
      await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${name}`)).toBe(true));
      expect(editor.mode).toBe('source');
      // The source shows the converted value, in the canonical form of the target.
      expect(content(editor).textContent).toBe('**typed** and # not');
      expect(editor.value).toBe('**typed** and # not');
    });

    it('goes back to the rich view when the editor showed the source and the target has none', async () => {
      const editor = await markdownEditor('a');
      await editor.exec('toggle-source');
      await editor.setValue('# Title\n\n**b**');
      const events = record(['kmModeChange', 'kmTypeChange']);
      stops.push(events.stop);
      await editor.convertTo('plain');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--plain')).toBe(true));
      expect(editor.mode).toBe('rich');
      expect(editor.value).toBe('Title\nb');
      expect(html(editor)).toBe('<p>Title</p><p>b</p>');
      expect(events.events).toEqual(['kmTypeChange:markdown>plain', 'kmModeChange:source>rich']);
    });

    it('works before the editor has loaded, and with a type that loads lazily', async () => {
      const name = `km-convert-lazy-${Math.random().toString(36).slice(2)}`;
      const markdownType = (await import('../../types/markdown')).markdown;
      let release!: () => void;
      const gate = new Promise<void>(resolve => (release = resolve));
      registerTextType(name, async () => {
        await gate;
        return { ...markdownType, name };
      });
      const editor = await mount<Editor>('<km-editor value="*a*"></km-editor>');
      const pending = editor.convertTo(name, { dryRun: true });
      release();
      expect(await pending).toEqual({ from: 'plain', to: name, lossless: true, losses: [], applied: false });
      await editor.convertTo(name);
      await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${name}`)).toBe(true));
      expect(html(editor)).toBe('<p>*a*</p>');
      expect(editor.value).toBe('\\*a\\*');
    });
  });

  describe('a target that cannot be used', () => {
    it('rejects for a type that is not registered, and changes nothing', async () => {
      const editor = await markdownEditor();
      const events = record();
      stops.push(events.stop);
      await expect(editor.convertTo('no-such-type')).rejects.toMatchObject({ name: 'ConversionError', code: 'type-unknown', textType: 'no-such-type' });
      await expect(editor.convertTo('no-such-type', { dryRun: true })).rejects.toThrow(/not registered/);
      expect(editor.type).toBe('markdown');
      expect(editor.value).toBe(SOURCE);
      expect(events.events).toEqual([]);
    });

    it('rejects for a type that fails to load, and a type whose schema cannot be rendered', async () => {
      const failing = `km-convert-fails-${Math.random().toString(36).slice(2)}`;
      registerTextType(failing, () => Promise.reject(new Error('offline')));
      const unsafe = `km-convert-unsafe-${Math.random().toString(36).slice(2)}`;
      registerTextType(unsafe, async () => ({ name: unsafe, label: 'Unsafe', schema: { blocks: { paragraph: { render: { tag: 'script' } } } }, syntax: {} }));
      const editor = await markdownEditor();
      await expect(editor.convertTo(failing)).rejects.toMatchObject({ code: 'type-load-failed', textType: failing, message: expect.stringContaining('offline') });
      await expect(editor.convertTo(unsafe)).rejects.toMatchObject({ code: 'type-load-failed' });
      expect(editor.type).toBe('markdown');
      expect(editor.value).toBe(SOURCE);
    });
  });

  describe('the confirmation', () => {
    it('lists the losses in a dialog, and converts nothing when the user cancels', async () => {
      const editor = await markdownEditor();
      const events = record(['kmInput', 'kmTypeChange']);
      stops.push(events.stop);
      const result = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(dialog(editor)).not.toBeNull());
      await vi.waitFor(() => expect(dialog(editor)?.style.visibility).toBe('visible'));
      const form = dialog(editor) as HTMLFormElement;
      form.id = 'conversion-dialog';
      expect(form.getAttribute('role')).toBe('dialog');
      if (hasAccessibilityTree) expect(await accessibleNode('#conversion-dialog')).toMatchObject({ role: 'dialog', name: 'Convert to Plain text' });
      expect(form.querySelector('.km-prompt__message')?.textContent).toBe('Converting to Plain text loses content:');
      const items = Array.from(form.querySelectorAll('.km-prompt__loss')).map(item => item.textContent?.replace(/\s+/g, ' ').trim());
      expect(items).toEqual(expect.arrayContaining(['1 Heading → Paragraph', '1 Bold', '1 Link', '1 Image → Text']));
      expect(action(editor, 'apply').textContent).toBe('Convert');
      // The safe answer has the focus.
      expect(document.activeElement).toBe(action(editor, 'cancel'));

      await userEvent.click(action(editor, 'cancel'));
      const report = await result;
      expect(report).toMatchObject({ applied: false, lossless: false });
      // The result is given before the render that takes the dialog out, which comes with a later frame.
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.type).toBe('markdown');
      expect(editor.value).toBe(SOURCE);
      expect(events.events).toEqual([]);
      expect(document.activeElement).toBe(content(editor));
    });

    it('converts when the user confirms, and Escape cancels', async () => {
      const editor = await markdownEditor('**a**');
      const cancelled = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(dialog(editor)).not.toBeNull());
      await userEvent.keyboard('{Escape}');
      expect((await cancelled).applied).toBe(false);
      expect(editor.type).toBe('markdown');

      const confirmed = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(dialog(editor)?.style.visibility).toBe('visible'));
      await userEvent.click(action(editor, 'apply'));
      expect(await confirmed).toMatchObject({ applied: true, lossless: false });
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.type).toBe('plain');
      expect(editor.value).toBe('a');
    });

    it('cancels when the user presses outside, or the focus leaves', async () => {
      document.body.innerHTML = '<button id="other">other</button><km-editor type="markdown" value="**a**"></km-editor>';
      const editor = document.querySelector('km-editor') as Editor;
      await editor.componentOnReady();
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
      const result = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(dialog(editor)?.style.visibility).toBe('visible'));
      await userEvent.click(document.getElementById('other') as HTMLElement);
      expect((await result).applied).toBe(false);
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      expect(editor.type).toBe('markdown');
    });

    it('does not ask when nothing is lost', async () => {
      const editor = await mount<Editor>('<km-editor value="a\nb"></km-editor>');
      const report = await editor.convertTo('markdown', { confirm: true });
      expect(report).toMatchObject({ applied: true, lossless: true });
      expect(editor.querySelector('[role="dialog"]')).toBeNull();
      const lossless = await markdownEditor('plain words');
      expect(await lossless.convertTo('plain', { confirm: true })).toMatchObject({ applied: true, lossless: true });
    });

    it('uses the labels of the host, and names what was lost with the labels of the types', async () => {
      const editor = await markdownEditor(
        '# T\n\n**b**',
        'labels=\'{"convertTo":"Convertir en {type}","convertLoss":"La conversion en {type} perd :","convert":"Convertir","cancel":"Annuler","heading":"Titre","paragraph":"Paragraphe","bold":"Gras"}\'',
      );
      const result = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(dialog(editor)?.style.visibility).toBe('visible'));
      const form = dialog(editor) as HTMLFormElement;
      expect(form.getAttribute('aria-label')).toBe('Convertir en Plain text');
      expect(form.querySelector('.km-prompt__message')?.textContent).toBe('La conversion en Plain text perd :');
      expect(Array.from(form.querySelectorAll('.km-prompt__loss')).map(item => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['1 Titre → Paragraphe', '1 Gras']);
      expect(action(editor, 'apply').textContent).toBe('Convertir');
      expect(action(editor, 'cancel').textContent).toBe('Annuler');
      await userEvent.click(action(editor, 'cancel'));
      await result;
    });

    it('is the host’s to answer through kmPrompt, which it cancels to show its own', async () => {
      const editor = await markdownEditor('# T\n\n**b** ![i](https://example.com/i.png)');
      const details: PromptDetail[] = [];
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        details.push((event as CustomEvent<PromptDetail>).detail);
      });
      const result = editor.convertTo('plain', { confirm: true });
      await vi.waitFor(() => expect(details).toHaveLength(1));
      // The built-in dialog stays away.
      await vi.waitFor(() => expect(dialog(editor)).toBeNull());
      const [detail] = details;
      expect(detail).toMatchObject({ command: 'convert', label: 'Convert to Plain text', fields: [], editing: false });
      expect(detail.conversion?.message).toBe('Converting to Plain text loses content:');
      expect(detail.conversion?.report).toMatchObject({ from: 'markdown', to: 'plain', applied: false, lossless: false });
      expect(detail.conversion?.losses.map(loss => [loss.text, loss.count])).toEqual(
        expect.arrayContaining([
          ['Heading → Paragraph', 1],
          ['Bold', 1],
          ['Image → Text', 1],
        ]),
      );
      // Nothing is converted until it answers.
      await nextFrame();
      expect(editor.type).toBe('markdown');
      expect(detail.apply({})).toBe(true);
      expect(await result).toMatchObject({ applied: true });
      expect(editor.type).toBe('plain');
      // Answered once.
      expect(detail.apply({})).toBe(false);
      expect(() => detail.cancel()).not.toThrow();
    });

    it('converts nothing when the host cancels its own prompt', async () => {
      const editor = await markdownEditor('**b**');
      editor.addEventListener('kmPrompt', event => {
        event.preventDefault();
        (event as CustomEvent<PromptDetail>).detail.cancel();
      });
      expect(await editor.convertTo('plain', { confirm: true })).toMatchObject({ applied: false });
      expect(editor.type).toBe('markdown');
      expect(editor.value).toBe('**b**');
    });

    it('asks nobody when the editor is disabled: nothing is converted', async () => {
      const editor = await markdownEditor('**b**', 'disabled');
      expect(await editor.convertTo('plain', { confirm: true })).toMatchObject({ applied: false });
      expect(editor.type).toBe('markdown');
    });
  });
});

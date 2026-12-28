import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { EditorErrorDetail, KmDocument, KmElementNode, TextType, TypeChangeDetail, ValueChangeDetail } from '../../core';
import { registerTextType } from '../../default-registry';
import { mount, nextFrame } from '../../../test/helpers/browser';
import { markdown } from '../../../test/fixtures/text-types';
import { markdown as richMarkdown } from '../../types/markdown';

// The text types of the registry in the editor (KM-05): `type` resolves through the registry, loads on demand, and can change
// on a live editor. The registry is the page's (`registerTextType()` of the sources reaches the build the browser loaded, as
// the one of `k-meleon` reaches the components of another bundle), and the types are defined here: a codec each, as the
// declarative syntax engine comes later (KM-10).

type Editor = HTMLKmEditorElement;

let counter = 0;
/** A name of a text type nobody used in this page. */
const uniqueName = () => `km-test-${++counter}`;

const paragraph = (text: string) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });

/**
 * A text type whose value is items separated by `;`, one paragraph each (spaces around an item are not kept, and `-` is the
 * empty document): `a ; b` reads as two paragraphs, `a` and `b`, and is written `a;b`. `plain` reads the same string as one.
 */
const items = (name: string): TextType => ({
  name,
  label: name,
  schema: { blocks: { paragraph: { marks: 'none' } } },
  codec: {
    parse: source => ({ type: 'doc', content: source === '-' ? [paragraph('')] : source.split(';').map(item => paragraph(item.trim())) }) as KmDocument,
    serialize: document =>
      ((document.content as KmElementNode[] | undefined) ?? []).map(block => (block.content ?? []).map(node => ('text' in node ? node.text : '')).join('')).join(';'),
  },
});

/** A promise settled from outside, to hold a load open. */
const gate = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)));
  return { promise, resolve, reject };
};

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

/** The text of each paragraph of an editor, as shown. */
const lines = (editor: Element) => Array.from(content(editor).children).map(block => block.textContent);

/** Records what the editors of the page emit: `name`, or `name:value` for the events with a value, `kmTypeChange:from>to`, `kmError:code`. */
const record = (names = ['kmInput', 'kmChange', 'kmFocus', 'kmBlur', 'kmTypeChange', 'kmError']) => {
  const events: string[] = [];
  const listeners = names.map(name => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail as ValueChangeDetail | TypeChangeDetail | EditorErrorDetail | undefined;
      if (name === 'kmTypeChange') events.push(`${name}:${(detail as TypeChangeDetail).previousType}>${(detail as TypeChangeDetail).type}`);
      else if (name === 'kmError') events.push(`${name}:${(detail as EditorErrorDetail).code}`);
      else events.push(detail && 'value' in detail ? `${name}:${detail.value}` : name);
    };
    document.addEventListener(name, listener);
    return () => document.removeEventListener(name, listener);
  });
  return { events, stop: () => listeners.forEach(stop => stop()) };
};

/** The errors the editors of the page emit. */
const recordErrors = () => {
  const errors: EditorErrorDetail[] = [];
  const listener = (event: Event) => errors.push((event as CustomEvent<EditorErrorDetail>).detail);
  document.addEventListener('kmError', listener);
  return { errors, stop: () => document.removeEventListener('kmError', listener) };
};

const focusEnd = async (editor: Editor) => {
  await editor.setFocus({ at: 'end' });
  await nextFrame();
};

describe('km-editor, text types of the registry', () => {
  describe('an eager type', () => {
    it('is there from the start: no loading, no kmTypeChange', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const recorder = record();
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a ; b"></km-editor>`);
      recorder.stop();

      expect(lines(editor)).toEqual(['a', 'b']);
      expect(editor.value).toBe('a ; b');
      expect(editor.classList.contains(`km-editor--${name}`)).toBe(true);
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(recorder.events).toEqual([]);
    });
  });

  describe('changing type on a live editor', () => {
    it('reads the value in the new syntax, keeps it as given, and emits kmTypeChange only', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>('<km-editor value="a ; b"></km-editor>');
      expect(lines(editor)).toEqual(['a ; b']);
      const recorder = record();

      editor.type = name;
      await nextFrame();

      expect(lines(editor)).toEqual(['a', 'b']);
      expect(await editor.getDocument()).toEqual({ type: 'doc', content: [paragraph('a'), paragraph('b')] });
      // The string it was set to, until the user edits.
      expect(editor.value).toBe('a ; b');
      expect(await editor.getValue()).toBe('a ; b');
      expect(editor.classList.contains(`km-editor--${name}`)).toBe(true);
      expect(editor.classList.contains('km-editor--plain')).toBe(false);
      expect(recorder.events).toEqual([`kmTypeChange:plain>${name}`]);

      // And back: the same string, read as plain text.
      editor.type = 'plain';
      await nextFrame();
      expect(lines(editor)).toEqual(['a ; b']);
      expect(editor.value).toBe('a ; b');
      recorder.stop();
      expect(recorder.events).toEqual([`kmTypeChange:plain>${name}`, `kmTypeChange:${name}>plain`]);
    });

    it('the switch is a new state: the history starts again, and no kmInput, no kmChange, even after the user typed', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      await focusEnd(editor);
      await userEvent.keyboard('b;c');
      expect(await editor.canExec('undo')).toBe(true);
      const recorder = record();

      editor.type = name;
      await nextFrame();
      expect(lines(editor)).toEqual(['ab', 'c']);
      expect(editor.value).toBe('ab;c');
      expect(await editor.canExec('undo')).toBe(false);

      // The editor keeps the focus, without a blur, a focus or a commit: leaving it now is not a change either.
      expect(document.activeElement).toBe(content(editor));
      document.body.insertAdjacentHTML('beforeend', '<button id="other">other</button>');
      (document.querySelector('#other') as HTMLElement).focus();
      await nextFrame();
      recorder.stop();
      expect(recorder.events).toEqual([`kmTypeChange:plain>${name}`, 'kmBlur']);
    });

    it('edits in the syntax of the new type: the value is written in it', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>('<km-editor value="a ; b"></km-editor>');
      editor.type = name;
      await nextFrame();
      await focusEnd(editor);
      const recorder = record(['kmInput']);
      await userEvent.keyboard('{Enter}c');
      recorder.stop();

      expect(editor.value).toBe('a;b;c');
      expect(lines(editor)).toEqual(['a', 'b', 'c']);
      expect(recorder.events).toEqual(['kmInput:a;b;', 'kmInput:a;b;c']);
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(await editor.canExec('undo')).toBe(false);
    });

    it('emits nothing when the type does not change', async () => {
      const editor = await mount<Editor>('<km-editor value="a"></km-editor>');
      const recorder = record();
      editor.type = 'plain';
      editor.setAttribute('type', 'plain');
      await nextFrame();
      recorder.stop();
      expect(recorder.events).toEqual([]);
    });

    it('the form value and the validity follow the new type', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const form = await mount<HTMLFormElement>('<form><km-editor name="body" required value="-"></km-editor></form>');
      const editor = form.querySelector('km-editor') as Editor;
      const entries = () => {
        const data: Record<string, FormDataEntryValue> = {};
        new FormData(form).forEach((value, key) => (data[key] = value));
        return data;
      };
      expect(entries()).toEqual({ body: '-' });
      expect(editor.validity.valueMissing).toBe(false);

      // In this type, `-` is the empty document.
      editor.type = name;
      await nextFrame();
      expect(entries()).toEqual({ body: '-' });
      expect(editor.validity.valueMissing).toBe(true);
      expect(form.checkValidity()).toBe(false);
      expect(editor.classList.contains('--empty')).toBe(true);

      await editor.setValue('x ; y');
      expect(entries()).toEqual({ body: 'x ; y' });
      await focusEnd(editor);
      await userEvent.keyboard('z');
      expect(entries()).toEqual({ body: 'x;yz' });
      expect(editor.validity.valueMissing).toBe(false);

      editor.type = 'plain';
      await nextFrame();
      expect(entries()).toEqual({ body: 'x;yz' });

      // A form reset gives back the default value (the last one set from code before the first edit), read in the type of the moment.
      form.reset();
      await nextFrame();
      expect(editor.value).toBe('x ; y');
      expect(entries()).toEqual({ body: 'x ; y' });
      expect(lines(editor)).toEqual(['x ; y']);
    });

    it('does not lose the typed text of a type that was replaced: the value is read at the switch', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a;b"></km-editor>`);
      await focusEnd(editor);
      await userEvent.keyboard('c');
      editor.type = 'plain';
      await nextFrame();
      expect(lines(editor)).toEqual(['a;bc']);
    });
  });

  describe('a lazy type', () => {
    it('loads on demand, once for the editors that share it; meanwhile they show their value as given', async () => {
      const name = uniqueName();
      const loading = gate<TextType>();
      let loads = 0;
      registerTextType(name, () => {
        loads++;
        return loading.promise;
      });
      const recorder = record();
      document.body.innerHTML = `<km-editor id="one" type="${name}" value="a;b"></km-editor><km-editor id="two" type="${name}" value="c;d"></km-editor>`;
      const [one, two] = Array.from(document.querySelectorAll<Editor>('km-editor'));
      await Promise.all([one.componentOnReady(), two.componentOnReady()]);
      await nextFrame();

      expect(loads).toBe(1);
      for (const [editor, value] of [
        [one, 'a;b'],
        [two, 'c;d'],
      ] as const) {
        expect(lines(editor)).toEqual([value]);
        expect(editor.value).toBe(value);
        expect(await editor.getValue()).toBe(value);
        expect(editor.classList.contains('--loading')).toBe(true);
        expect(content(editor).getAttribute('aria-busy')).toBe('true');
      }

      loading.resolve(items(name));
      await new Promise(resolve => setTimeout(resolve, 50));
      await nextFrame();

      expect(loads).toBe(1);
      for (const [editor, expected] of [
        [one, ['a', 'b']],
        [two, ['c', 'd']],
      ] as const) {
        expect(lines(editor)).toEqual(expected);
        expect(editor.classList.contains('--loading')).toBe(false);
        expect(editor.classList.contains(`km-editor--${name}`)).toBe(true);
        expect(content(editor).hasAttribute('aria-busy')).toBe(false);
      }
      expect(one.value).toBe('a;b');
      expect(two.value).toBe('c;d');
      recorder.stop();
      // The type arrived after the editors had loaded: a change from what they showed.
      expect(recorder.events.sort()).toEqual([`kmTypeChange:plain>${name}`, `kmTypeChange:plain>${name}`]);

      // Loaded: another editor has it at once, and the loader does not run again.
      const third = await mount<Editor>(`<km-editor type="${name}" value="e;f"></km-editor>`);
      expect(lines(third)).toEqual(['e', 'f']);
      expect(loads).toBe(1);
    });

    it('is waited for by getEntities(), which never answers from the plain text shown meanwhile', async () => {
      const name = uniqueName();
      const loading = gate<TextType>();
      registerTextType(name, () => loading.promise);
      const value = 'Ask [@Léa](km:user/42)';
      document.body.innerHTML = `<km-editor type="${name}" value="${value}"></km-editor><km-editor type="${name}" value="${value}"></km-editor>`;
      const [shown, removed] = Array.from(document.querySelectorAll<Editor>('km-editor'));
      await Promise.all([shown.componentOnReady(), removed.componentOnReady()]);
      await nextFrame();

      let answered = false;
      const asked = shown.getEntities().finally(() => (answered = true));
      // Removed while its type loads: it does not take the type, and still answers for its value.
      removed.remove();
      await nextFrame();
      const fromRemoved = removed.getEntities();
      await nextFrame();
      expect(answered).toBe(false);
      expect(await shown.getValue()).toBe(value);

      loading.resolve({ ...richMarkdown, name });
      const entities = [{ kind: 'user', id: '42', label: '@Léa' }];
      expect(await asked).toEqual(entities);
      expect(await fromRemoved).toEqual(entities);
      expect(await shown.getEntities()).toEqual(entities);
    });

    it('is also loaded by a change of type on a live editor, which goes on meanwhile', async () => {
      const name = uniqueName();
      const loading = gate<{ default: TextType }>();
      registerTextType(name, () => loading.promise);
      const editor = await mount<Editor>('<km-editor value="a;b"></km-editor>');
      const recorder = record(['kmInput', 'kmChange', 'kmTypeChange']);

      editor.type = name;
      await nextFrame();
      expect(editor.classList.contains('--loading')).toBe(true);
      expect(lines(editor)).toEqual(['a;b']);

      // The user can still type: the value is read when the type arrives.
      await focusEnd(editor);
      await userEvent.keyboard(';c');
      expect(editor.value).toBe('a;b;c');

      loading.resolve({ default: items(name) });
      await new Promise(resolve => setTimeout(resolve, 50));
      await nextFrame();
      recorder.stop();
      expect(lines(editor)).toEqual(['a', 'b', 'c']);
      expect(editor.value).toBe('a;b;c');
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(recorder.events).toEqual(['kmInput:a;b;', 'kmInput:a;b;c', `kmTypeChange:plain>${name}`]);
    });

    it('a later change of type cancels the load: the type that arrives late is not activated', async () => {
      const slow = uniqueName();
      const other = uniqueName();
      const loading = gate<TextType>();
      registerTextType(slow, () => loading.promise);
      registerTextType(other, async () => items(other));
      const editor = await mount<Editor>('<km-editor value="a;b"></km-editor>');
      const recorder = record();

      editor.type = slow;
      await nextFrame();
      editor.type = other;
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(lines(editor)).toEqual(['a', 'b']);
      expect(editor.classList.contains('--loading')).toBe(false);

      loading.resolve(items(slow));
      await new Promise(resolve => setTimeout(resolve, 50));
      recorder.stop();
      expect(editor.classList.contains(`km-editor--${other}`)).toBe(true);
      expect(recorder.events).toEqual([`kmTypeChange:plain>${other}`]);

      // Back to the type the editor has, while another loads: nothing happens when it arrives.
      const late = uniqueName();
      const lateLoading = gate<TextType>();
      registerTextType(late, () => lateLoading.promise);
      editor.type = late;
      await nextFrame();
      editor.type = other;
      await nextFrame();
      expect(editor.classList.contains('--loading')).toBe(false);
      lateLoading.resolve(items(late));
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(editor.classList.contains(`km-editor--${other}`)).toBe(true);
    });

    it('is registered after the editor asked: the editor stays plain until its type is set again', async () => {
      const name = uniqueName();
      const errors = recordErrors();
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a;b"></km-editor>`);
      expect(errors.errors.map(error => error.code)).toEqual(['type-unknown']);
      registerTextType(name, async () => items(name));
      editor.type = 'plain';
      editor.type = name;
      await new Promise(resolve => setTimeout(resolve, 50));
      errors.stop();
      expect(lines(editor)).toEqual(['a', 'b']);
    });
  });

  describe('errors', () => {
    it('an unknown type emits kmError and the editor keeps the type it has: plain at the start, any type on a live editor', async () => {
      const known = uniqueName();
      registerTextType(items(known));
      const errors = recordErrors();
      const editor = await mount<Editor>('<km-editor type="nobody-registered" value="a;b"></km-editor>');
      expect(errors.errors).toEqual([{ code: 'type-unknown', message: expect.stringContaining('"nobody-registered"'), type: 'nobody-registered' }]);
      expect(lines(editor)).toEqual(['a;b']);
      expect(editor.classList.contains('km-editor--plain')).toBe(true);

      // On a type the editor has: it keeps it, with its value, and says nothing but the error.
      editor.type = known;
      await nextFrame();
      expect(lines(editor)).toEqual(['a', 'b']);
      const recorder = record(['kmTypeChange', 'kmInput', 'kmChange']);
      editor.type = 'nobody-either';
      await nextFrame();
      recorder.stop();
      errors.stop();
      expect(errors.errors.map(error => [error.code, error.type])).toEqual([
        ['type-unknown', 'nobody-registered'],
        ['type-unknown', 'nobody-either'],
      ]);
      expect(errors.errors[1].message).toContain(`"${known}"`);
      expect(lines(editor)).toEqual(['a', 'b']);
      expect(editor.value).toBe('a;b');
      // `type` is the type asked for; the class is the type in use.
      expect(editor.type).toBe('nobody-either');
      expect(editor.classList.contains(`km-editor--${known}`)).toBe(true);
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(recorder.events).toEqual([]);
    });

    it('a failed load emits kmError with its cause, the editor stays plain, and the type loads again when asked again', async () => {
      const name = uniqueName();
      const failure = new Error('network down');
      let attempts = 0;
      registerTextType(name, async () => {
        if (++attempts === 1) throw failure;
        return items(name);
      });
      const errors = recordErrors();
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a;b"></km-editor>`);
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(errors.errors).toEqual([{ code: 'type-load-failed', message: expect.stringContaining('network down'), type: name, cause: failure }]);
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(content(editor).hasAttribute('aria-busy')).toBe(false);
      expect(editor.classList.contains('km-editor--plain')).toBe(true);
      expect(lines(editor)).toEqual(['a;b']);
      expect(editor.value).toBe('a;b');

      // Retried: the failure is not remembered. Setting the same name again does nothing (the property did not change): another one first.
      editor.type = name;
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(attempts).toBe(1);
      editor.type = 'plain';
      editor.type = name;
      await new Promise(resolve => setTimeout(resolve, 50));
      errors.stop();
      expect(attempts).toBe(2);
      expect(errors.errors).toHaveLength(1);
      expect(lines(editor)).toEqual(['a', 'b']);
    });

    it('a failed load on a live editor keeps the type the editor has and its value, and clears the loading state', async () => {
      const known = uniqueName();
      const broken = uniqueName();
      registerTextType(items(known));
      const loading = gate<TextType>();
      registerTextType(broken, () => loading.promise);
      const editor = await mount<Editor>(`<km-editor type="${known}" value="a;b"></km-editor>`);
      const errors = recordErrors();
      const recorder = record(['kmTypeChange', 'kmInput', 'kmChange']);
      editor.type = broken;
      await nextFrame();
      expect(editor.classList.contains('--loading')).toBe(true);
      expect(content(editor).getAttribute('aria-busy')).toBe('true');
      // A module that is not a text type.
      loading.resolve({ nothing: 1 } as unknown as TextType);
      await new Promise(resolve => setTimeout(resolve, 50));
      recorder.stop();
      errors.stop();

      expect(errors.errors.map(error => [error.code, error.type])).toEqual([['type-load-failed', broken]]);
      expect(errors.errors[0].cause).toBeInstanceOf(TypeError);
      expect(errors.errors[0].message).toContain(`"${known}"`);
      expect(lines(editor)).toEqual(['a', 'b']);
      expect(editor.value).toBe('a;b');
      expect(editor.classList.contains(`km-editor--${known}`)).toBe(true);
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(content(editor).hasAttribute('aria-busy')).toBe(false);
      expect(recorder.events).toEqual([]);
    });

    it('a type whose syntax the engine cannot honour does not load: kmError names the rule and the reason', async () => {
      const known = uniqueName();
      const broken = uniqueName();
      registerTextType(items(known));
      registerTextType(broken, async () => ({
        name: broken,
        label: broken,
        schema: { blocks: { paragraph: {} } },
        syntax: { marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '**' }] },
      }));
      const editor = await mount<Editor>(`<km-editor type="${known}" value="a;b"></km-editor>`);
      const errors = recordErrors();
      editor.type = broken;
      await nextFrame();
      errors.stop();
      expect(errors.errors.map(error => [error.code, error.type])).toEqual([['type-load-failed', broken]]);
      expect(errors.errors[0].message).toContain('syntax.marks[0]: the delimiter rule of "bold": the schema has no mark "bold"');
      expect(editor.value).toBe('a;b');
      expect(editor.classList.contains(`km-editor--${known}`)).toBe(true);
    });
  });

  describe('a type that does not render safely (KM-11)', () => {
    it.each([
      ['a script', { tag: 'script' }],
      ['an iframe', { tag: 'iframe' }],
      ['a form control', { tag: 'input' }],
    ])('a block that renders as %s does not load: kmError names the block, and the editor keeps its type', async (_name, render) => {
      const known = uniqueName();
      const broken = uniqueName();
      registerTextType(items(known));
      registerTextType(broken, async () => ({ name: broken, label: broken, schema: { blocks: { paragraph: { render } } }, syntax: { defaultBlock: 'paragraph' } }));
      const editor = await mount<Editor>(`<km-editor type="${known}" value="a;b"></km-editor>`);
      const errors = recordErrors();
      editor.type = broken;
      await nextFrame();
      errors.stop();
      expect(errors.errors.map(error => [error.code, error.type])).toEqual([['type-load-failed', broken]]);
      expect(errors.errors[0].message).toContain('schema.blocks.paragraph.render.tag: renders as');
      expect(editor.value).toBe('a;b');
      expect(editor.classList.contains(`km-editor--${known}`)).toBe(true);
    });

    it('a type with an input rule of a block the schema does not have does not load', async () => {
      const known = uniqueName();
      const broken = uniqueName();
      registerTextType(items(known));
      registerTextType(broken, async () => ({
        name: broken,
        label: broken,
        schema: { blocks: { paragraph: {} } },
        syntax: {},
        inputRules: [{ match: '^# ', setBlock: 'heading' }],
      }));
      const editor = await mount<Editor>(`<km-editor type="${known}" value="a;b"></km-editor>`);
      const errors = recordErrors();
      editor.type = broken;
      await nextFrame();
      errors.stop();
      expect(errors.errors.map(error => [error.code, error.type])).toEqual([['type-load-failed', broken]]);
      expect(errors.errors[0].message).toContain('the block "heading"');
      expect(editor.classList.contains(`km-editor--${known}`)).toBe(true);
    });
  });

  describe('a type with a declarative syntax (the syntax engine)', () => {
    it('reads and writes its syntax: the value as it was set until the first edit, then as the type writes it', async () => {
      const name = uniqueName();
      registerTextType({ ...markdown, name });
      const editor = await mount<Editor>(`<km-editor type="${name}"></km-editor>`);
      editor.value = '__bold__  and *it*\n\n\n* item';
      await nextFrame();
      expect(content(editor).querySelector('strong')?.textContent).toBe('bold');
      expect(content(editor).querySelector('ul li')?.textContent).toBe('item');
      expect(editor.value).toBe('__bold__  and *it*\n\n\n* item');
      await focusEnd(editor);
      await userEvent.keyboard('!');
      expect(editor.value).toBe('**bold**  and *it*\n\n- item!');
    });

    it('reads the value again in the syntax of the type it switches to', async () => {
      const name = uniqueName();
      registerTextType({ ...markdown, name });
      const editor = await mount<Editor>('<km-editor value="# Title"></km-editor>');
      expect(lines(editor)).toEqual(['# Title']);
      editor.type = name;
      await nextFrame();
      expect(content(editor).querySelector('h1')?.textContent).toBe('Title');
      expect(editor.value).toBe('# Title');
      editor.type = 'plain';
      await nextFrame();
      expect(lines(editor)).toEqual(['# Title']);
    });
  });

  describe('the switch keeps the field as it was', () => {
    it('keeps the focus in the editor; the caret goes to the start, so typing goes there', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>('<km-editor value="a;b"></km-editor>');
      await focusEnd(editor);
      editor.type = name;
      await nextFrame();
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard('x');
      expect(lines(editor)).toEqual(['xa', 'b']);
      expect(editor.value).toBe('xa;b');
    });

    it('keeps readonly, the label and the tab stop', async () => {
      const name = uniqueName();
      registerTextType(items(name));
      const editor = await mount<Editor>('<km-editor readonly label="Notes" value="a;b"></km-editor>');
      const attributes = () => ['aria-readonly', 'aria-label', 'tabindex', 'contenteditable', 'role'].map(attribute => content(editor).getAttribute(attribute));
      const before = attributes();
      expect(before).toEqual(['true', 'Notes', '0', 'false', 'textbox']);

      editor.type = name;
      await nextFrame();
      expect(lines(editor)).toEqual(['a', 'b']);
      expect(attributes()).toEqual(before);
      editor.focus();
      await nextFrame();
      await userEvent.keyboard('x');
      expect(editor.value).toBe('a;b');
    });
  });

  describe('leaving the document during a load', () => {
    it('is not shown as loading while it is out, and asks for the type again when it is back', async () => {
      const name = uniqueName();
      const loading = gate<TextType>();
      let loads = 0;
      registerTextType(name, () => {
        loads++;
        return loading.promise;
      });
      const editor = await mount<Editor>(`<km-editor type="${name}" value="a;b"></km-editor>`);
      expect(editor.classList.contains('--loading')).toBe(true);
      expect(content(editor).getAttribute('aria-busy')).toBe('true');

      editor.remove();
      await nextFrame();
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(content(editor)).toBeNull();

      loading.resolve(items(name));
      await new Promise(resolve => setTimeout(resolve, 50));
      // Still out: not activated while away.
      expect(editor.classList.contains(`km-editor--${name}`)).toBe(false);

      const recorder = record(['kmTypeChange']);
      document.body.appendChild(editor);
      await new Promise(resolve => setTimeout(resolve, 50));
      await nextFrame();
      recorder.stop();
      expect(loads).toBe(1);
      expect(lines(editor)).toEqual(['a', 'b']);
      expect(editor.classList.contains(`km-editor--${name}`)).toBe(true);
      expect(editor.classList.contains('--loading')).toBe(false);
      expect(content(editor).hasAttribute('aria-busy')).toBe(false);
      expect(recorder.events).toEqual([`kmTypeChange:plain>${name}`]);
    });
  });
});

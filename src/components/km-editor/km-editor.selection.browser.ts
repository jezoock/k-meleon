import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { SelectedValue } from '../../core';
import { mount, nextFrame } from '../../../test/helpers/browser';

// The selected text as a value, and a value in its place, later: `getSelectedValue()`, `replaceSelection()` and `keepSelection` of
// `setValue()`, with the real selection, focus, scroll and both views. What each type gives and takes is in
// src/engine/selected-value.spec.ts.

type Editor = HTMLKmEditorElement;

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

/** A Markdown editor, and a field and a button elsewhere in the page. */
const markdownEditor = async (value: string, attributes = ''): Promise<Editor> => {
  await mount(`<div><km-editor type="markdown" ${attributes}></km-editor><input id="other" /><button id="accept">Accept</button></div>`);
  const editor = document.querySelector('km-editor') as Editor;
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  await editor.setValue(value);
  return editor;
};

/** The text node that holds a text, and where it starts in it. */
const find = (editor: Editor, text: string): [Node, number] => {
  const walker = document.createTreeWalker(content(editor), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = (node.textContent ?? '').indexOf(text);
    if (index >= 0) return [node, index];
  }
  throw new Error(`no "${text}"`);
};

/** Selects from the start of a text to the end of another one, as the user does: the selection of the page, in the focused editor. */
const select = (editor: Editor, first: string, last = first) => {
  content(editor).focus();
  const [start, from] = find(editor, first);
  const [end, to] = find(editor, last);
  getSelection()?.setBaseAndExtent(start, from, end, to + last.length);
};

/** The events of the page, as `name` or `name:value`. */
const record = () => {
  const events: string[] = [];
  const names = ['kmInput', 'kmChange', 'kmFocus', 'kmBlur'];
  const listener = (event: Event) => {
    const detail = (event as CustomEvent).detail as { value?: string } | undefined;
    events.push(detail && 'value' in detail ? `${event.type}:${detail.value}` : event.type);
  };
  names.forEach(name => document.addEventListener(name, listener));
  stops.push(() => names.forEach(name => document.removeEventListener(name, listener)));
  return events;
};

const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach(stop => stop());
  scrollTo(0, 0);
});

describe('getSelectedValue()', () => {
  it('gives the selection of the page, just made, in the syntax of the type', async () => {
    const editor = await markdownEditor('# Title\n\nSome **bold** text');
    // No wait: the engine has not heard of the selection yet.
    select(editor, 'ld', 'text');
    expect(await editor.getSelectedValue()).toMatchObject({ value: '**ld** text', empty: false });
    select(editor, 'Title');
    expect((await editor.getSelectedValue()).value).toBe('Title');
    getSelection()?.collapseToEnd();
    expect(await editor.getSelectedValue()).toMatchObject({ value: '', empty: true });
  });

  it('gives it after the focus left the editor, and in a read-only editor', async () => {
    const editor = await markdownEditor('Some **bold** text');
    select(editor, 'bold');
    await nextFrame();
    await userEvent.click(document.getElementById('other') as HTMLElement);
    expect((await editor.getSelectedValue()).value).toBe('**bold**');
    editor.readonly = true;
    expect((await editor.getSelectedValue()).value).toBe('**bold**');
  });
});

describe('replaceSelection()', () => {
  it('replaces the selection as the user would: one kmInput, one undo step', async () => {
    const editor = await markdownEditor('one two three');
    select(editor, 'two');
    const events = record();
    expect(await editor.replaceSelection('**2**')).toBe(true);
    expect(events).toEqual(['kmInput:one **2** three']);
    // The caret is after it: typing goes on there.
    await userEvent.keyboard('!');
    expect(editor.value).toBe('one **2!** three');
    await editor.undo();
    await editor.undo();
    expect(editor.value).toBe('one two three');
    expect(getSelection()?.toString()).toBe('two');
  });

  it('replaces later the text that was read, wherever the user is, without taking the focus or scrolling', async () => {
    const lines = Array.from({ length: 80 }, (_, index) => `Line ${index} of the text`).join('\n\n');
    const editor = await markdownEditor(`The first words\n\n${lines}`);
    select(editor, 'first');
    const read = await editor.getSelectedValue();
    const caret = find(editor, 'Line 70');
    getSelection()?.collapse(caret[0], caret[1]);
    await userEvent.keyboard('X');
    const other = document.getElementById('other') as HTMLInputElement;
    await userEvent.click(other);
    await userEvent.keyboard('typing');
    const scroll = scrollY;
    expect(scroll).toBeGreaterThan(0);
    const events = record();

    expect(await editor.replaceSelection('*1st*', { selection: read })).toBe(true);
    await nextFrame();
    expect(editor.value.startsWith('The *1st* words\n\nLine 0')).toBe(true);
    // Without the focus, the change is committed at once.
    expect(events.map(event => event.split(':')[0])).toEqual(['kmInput', 'kmChange']);
    expect(document.activeElement).toBe(other);
    expect(scrollY).toBe(scroll);
    await userEvent.keyboard('!');
    expect(other.value).toBe('typing!');
    // The caret of the user is where it was.
    await editor.setFocus();
    await userEvent.keyboard('Y');
    expect(editor.value).toContain('XYLine 70');
  });

  it('selects what it put in, without taking the focus; in the focused editor, scrolls to it', async () => {
    const lines = Array.from({ length: 80 }, (_, index) => `Line ${index} of the text`).join('\n\n');
    const editor = await markdownEditor(`The first words\n\n${lines}`);
    select(editor, 'first');
    const read = await editor.getSelectedValue();
    await userEvent.click(document.getElementById('accept') as HTMLElement);
    expect(await editor.replaceSelection('a **b**\n\nc', { selection: read, select: true })).toBe(true);
    const put = await editor.getSelectedValue();
    expect(put).toMatchObject({ value: 'a **b**\n\nc', empty: false });
    expect(document.activeElement).not.toBe(content(editor));

    const [line, start] = find(editor, 'Line 79');
    content(editor).focus({ preventScroll: true });
    getSelection()?.collapse(line, start);
    scrollTo(0, document.documentElement.scrollHeight);
    await nextFrame();
    expect(content(editor).getBoundingClientRect().top).toBeLessThan(-100);
    expect(await editor.replaceSelection('d', { selection: put, select: true })).toBe(true);
    await vi.waitFor(() => expect(content(editor).getBoundingClientRect().top).toBeGreaterThan(-20));
    expect(getSelection()?.toString()).toBe('d');
  });

  it('says that the text is no longer there, and changes nothing', async () => {
    const editor = await markdownEditor('one two two');
    select(editor, 'two');
    const read = await editor.getSelectedValue();
    await userEvent.keyboard('2');
    const events = record();
    expect(await editor.replaceSelection('x', { selection: read })).toBe(false);
    // A selection that was never read is not the current one.
    expect(await editor.replaceSelection('x', { selection: undefined })).toBe(false);
    expect(await editor.replaceSelection('x', { selection: {} as SelectedValue })).toBe(false);
    expect(editor.value).toBe('one 2 two');
    expect(events).toEqual([]);
  });

  it('works from code in a read-only and a disabled editor, as exec()', async () => {
    const editor = await markdownEditor('one two');
    select(editor, 'two');
    const read = await editor.getSelectedValue();
    editor.readonly = true;
    await nextFrame();
    expect(await editor.replaceSelection('2', { selection: read, select: true })).toBe(true);
    editor.disabled = true;
    await nextFrame();
    expect(await editor.replaceSelection('3')).toBe(true);
    expect(editor.value).toBe('one 3');
  });

  it('says it when content is not allowed, and keeps an unsafe link out', async () => {
    const editor = await markdownEditor('one two');
    select(editor, 'two');
    expect(await editor.replaceSelection('[x](javascript:alert(1)) <img src=x onerror=alert(1)>')).toBe(true);
    expect(content(editor).querySelector('a, img, script')).toBeNull();
    expect(content(editor).textContent).toContain('one x');
  });

  describe('and the source view', () => {
    it('reads and replaces the source, as it is', async () => {
      const editor = await markdownEditor('# Title\n\nSome **bold** text', 'mode="source"');
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(true));
      select(editor, '**bold');
      const read = await editor.getSelectedValue();
      expect(read.value).toBe('**bold');
      getSelection()?.collapse(content(editor), 0);
      const events = record();
      expect(await editor.replaceSelection('*x', { selection: read })).toBe(true);
      expect(events).toEqual(['kmInput:# Title\n\nSome *x** text']);
      await editor.undo();
      expect(editor.value).toBe('# Title\n\nSome **bold** text');
    });

    it('does not replace in one view what was read in the other; back in it, the text is there again', async () => {
      const editor = await markdownEditor('one two three');
      select(editor, 'two');
      const read = await editor.getSelectedValue();
      await editor.exec('toggle-source');
      expect(await editor.replaceSelection('2', { selection: read })).toBe(false);
      select(editor, 'three');
      const source = await editor.getSelectedValue();
      expect(editor.value).toBe('one two three');
      await editor.exec('toggle-source');
      expect(await editor.replaceSelection('3', { selection: source })).toBe(false);
      expect(await editor.replaceSelection('2', { selection: read })).toBe(true);
      expect(editor.value).toBe('one 2 three');
    });

    it('does not replace a text whose source was edited, nor one of another type', async () => {
      const editor = await markdownEditor('one two three');
      select(editor, 'two');
      const read = await editor.getSelectedValue();
      await editor.exec('toggle-source');
      await editor.setFocus({ at: 'end' });
      await userEvent.keyboard('!');
      await editor.exec('toggle-source');
      expect(await editor.replaceSelection('2', { selection: read })).toBe(false);
      select(editor, 'two');
      const again = await editor.getSelectedValue();
      await editor.convertTo('plain');
      expect(await editor.replaceSelection('2', { selection: again })).toBe(false);
      expect(editor.value).toBe('one two three!');
    });
  });
});

describe('setValue() with keepSelection', () => {
  it('keeps the caret at the same place of the text, in both views, and emits nothing', async () => {
    for (const mode of ['rich', 'source'] as const) {
      const editor = await markdownEditor('one two three', `mode="${mode}"`);
      await vi.waitFor(() => expect(editor.classList.contains('km-editor--source')).toBe(mode === 'source'));
      select(editor, 'two');
      await nextFrame();
      const events = record();
      await editor.setValue('**zero** one two three four', { keepSelection: true });
      expect(getSelection()?.toString()).toBe('two');
      expect(events).toEqual([]);
      expect(document.activeElement).toBe(content(editor));
      await userEvent.keyboard('2');
      expect(editor.value).toBe('**zero** one 2 three four');
    }
  });

  it('does not take the focus', async () => {
    const editor = await markdownEditor('one two three');
    select(editor, 'three');
    await nextFrame();
    const other = document.getElementById('other') as HTMLElement;
    await userEvent.click(other);
    await editor.setValue('zero one two three', { keepSelection: true });
    expect(document.activeElement).toBe(other);
    expect((await editor.getSelectedValue()).value).toBe('three');
  });
});

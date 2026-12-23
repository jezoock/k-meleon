import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mount, nextFrame } from '../../../test/helpers/browser';

// Printing from the editor in a browser (KM-21): the print-only container, the size of the pages and of `@page`, the cleanup,
// and the toolbar. `window.print` is replaced: no dialog opens.

type Editor = HTMLKmEditorElement;

/** A screenplay of two pages of script, with a title page. */
const SCRIPT = `Title: The Film\nAuthor: Someone\n\nINT. HOUSE #1#\n\n**June** waits.\n\n[[a note]]\n\n${'She waits.\n\n'.repeat(40)}JUNE\n${'Words and more words. '.repeat(20)}`;

const editorOf = async (type: string, value: string, markup = ''): Promise<Editor> => {
  await mount(`${markup}<km-editor id="script" type="${type}" label="Script"></km-editor>`);
  const editor = document.querySelector('km-editor') as Editor;
  await vi.waitFor(() => expect(editor.classList.contains(`km-editor--${type}`)).toBe(true));
  editor.value = value;
  await nextFrame();
  return editor;
};

const containers = () => Array.from(document.querySelectorAll<HTMLElement>('body > .km-print'));
const sheets = () => document.adoptedStyleSheets.length;
const printed = () => window.dispatchEvent(new Event('afterprint'));

/** The size in inches of a `@page` rule of the adopted stylesheets. */
const pageSize = () =>
  document.adoptedStyleSheets
    .flatMap(sheet => Array.from(sheet.cssRules))
    .filter(rule => rule instanceof CSSPageRule)
    .map(rule => (rule as CSSPageRule).style.getPropertyValue('size'));

const print = () => vi.spyOn(window, 'print').mockImplementation(() => {});

beforeAll(async () => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/dist/css/k-meleon.css';
  await new Promise((resolve, reject) => {
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
    document.head.appendChild(stylesheet);
  });
});

afterEach(() => {
  printed();
  vi.restoreAllMocks();
});

describe('printing a screenplay', () => {
  it.each([
    ['letter', 8.5 * 96, 11 * 96, 'letter'],
    ['a4', (210 / 25.4) * 96, (297 / 25.4) * 96, 'a4'],
  ] as const)('puts one section per page of %s, at its size, with its @page rule', async (paper, width, height, size) => {
    const editor = await editorOf('screenplay', SCRIPT);
    const spy = print();
    const before = { value: editor.value, document: await editor.getDocument(), html: editor.querySelector('.km-editor__content')!.innerHTML, sheets: sheets() };
    let inputs = 0;
    editor.addEventListener('kmInput', () => inputs++);
    expect(await editor.print({ paper })).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);

    const [container] = containers();
    expect(containers().length).toBe(1);
    expect(container.classList.contains(`km-print--${paper}`)).toBe(true);
    const pages = Array.from(container.children) as HTMLElement[];
    expect(pages.map(section => section.tagName)).toEqual(['SECTION', 'SECTION', 'SECTION']);
    for (const section of pages) {
      expect(section.offsetWidth).toBeCloseTo(width, -0.5);
      expect(section.offsetHeight).toBeCloseTo(height, -0.5);
      // Nothing goes past the page.
      expect(section.scrollHeight).toBeLessThanOrEqual(section.clientHeight + 1);
    }
    expect(pages[0].classList.contains('km-print__page--title')).toBe(true);
    expect(pages[2].querySelector('.km-print__header')?.textContent).toBe('2.');
    expect(container.textContent).not.toContain('a note');
    // Ten characters per inch, six lines per inch, from 1.5 in and 1 in.
    const line = pages[1].querySelector<HTMLElement>('.km-print__line')!;
    expect(line.offsetHeight).toBe(16);
    expect(line.offsetLeft).toBe(144);
    expect(line.offsetTop).toBe(96);
    expect(line.offsetWidth).toBeCloseTo(576, -1);
    const numbers = [line.querySelector('.km-print__start'), line.querySelector('.km-print__end')].map(span => span!.getBoundingClientRect());
    expect(numbers[0].right).toBeLessThan(line.getBoundingClientRect().left);
    expect(numbers[1].left).toBeGreaterThan(line.getBoundingClientRect().right);
    expect(pages[1].querySelector('.km-print__bold')?.textContent).toBe('June');
    expect(pageSize()).toEqual([size === 'a4' ? 'a4' : 'letter']);

    // Out of sight on screen, and no inline handler or style rule in the markup.
    expect(getComputedStyle(container).visibility).toBe('hidden');
    expect(container.getAttribute('aria-hidden')).toBe('true');
    expect(container.outerHTML).not.toMatch(/ on\w+=/);
    expect(container.querySelector('[style]')).toBeNull();

    printed();
    expect(containers()).toEqual([]);
    expect(sheets()).toBe(before.sheets);
    expect(editor.value).toBe(before.value);
    expect(await editor.getDocument()).toEqual(before.document);
    expect(editor.querySelector('.km-editor__content')!.innerHTML).toBe(before.html);
    expect(inputs).toBe(0);
  });

  it('keeps one job: a new print replaces the last, and removing the editor ends it', async () => {
    const editor = await editorOf('screenplay', 'INT. A');
    print();
    const before = sheets();
    await editor.print();
    await editor.print({ paper: 'a4' });
    expect(containers().length).toBe(1);
    expect(sheets()).toBe(before + 1);
    editor.remove();
    await nextFrame();
    expect(containers()).toEqual([]);
    expect(sheets()).toBe(before);
  });

  it.each([
    ['a press', () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))],
    ['a key', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }))],
  ])('takes the pages out at %s after print() returned, where afterprint does not fire', async (_name, act) => {
    const editor = await editorOf('screenplay', 'INT. A');
    print();
    const before = sheets();
    await editor.print();
    expect(containers().length).toBe(1);
    act();
    expect(containers()).toEqual([]);
    expect(sheets()).toBe(before);
  });

  it('has one job in the page for two editors', async () => {
    await mount('<km-editor id="a" type="screenplay" label="A" value="INT. A"></km-editor><km-editor id="b" type="screenplay" label="B" value="INT. B"></km-editor>');
    const [first, second] = Array.from(document.querySelectorAll('km-editor'));
    await vi.waitFor(() => expect(second.classList.contains('km-editor--screenplay')).toBe(true));
    print();
    const before = sheets();
    await first.print();
    await second.print();
    expect(containers().map(container => container.textContent)).toEqual(['INT. B']);
    expect(sheets()).toBe(before + 1);
  });

  it('prints nothing for an editor removed while its pages are made', async () => {
    const editor = await editorOf('screenplay', 'INT. A');
    const spy = print();
    const result = editor.print();
    editor.remove();
    expect(await result).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(containers()).toEqual([]);
  });

  it('gives the pages to a host, with the labels of the application, and prints what the source view holds', async () => {
    const editor = await editorOf('screenplay', `BOB\n${'Words.\n'.repeat(80)}`);
    editor.labels = { more: '(À SUIVRE)', continued: '(SUITE)' };
    const preview = await editor.printLayout();
    expect(preview?.paper).toBe('letter');
    expect(preview?.pages.length).toBe(2);
    expect(preview?.fragment.querySelectorAll('section.km-print__page').length).toBe(2);
    expect(preview?.fragment.textContent).toContain('(À SUIVRE)');
    expect(preview?.fragment.textContent).toContain('BOB (SUITE)');
    expect(preview?.css).toContain('@page { size: letter; margin: 0; }');
    expect(containers()).toEqual([]);

    await editor.exec('toggle-source');
    await nextFrame();
    await editor.setFocus({ at: 'start' });
    await userEvent.keyboard('INT. NEW{Enter}{Enter}');
    expect((await editor.printLayout())?.pages[0].lines[0].runs[0].text).toBe('INT. NEW');
  });

  it('prints the French labels of the package', async () => {
    const editor = await editorOf('screenplay', `BOB\n${'Words.\n'.repeat(80)}`);
    // A variable, so that the type check does not look for the file of the build.
    const table = '/dist/labels/fr.js';
    editor.labels = ((await import(/* @vite-ignore */ table)) as { default: Record<string, string> }).default;
    const text = (await editor.printLayout())?.fragment.textContent;
    expect(text).toContain('(À SUIVRE)');
    expect(text).toContain('BOB (SUITE)');
  });

  it('treats the text as text', async () => {
    const editor = await editorOf('screenplay', '<img src=x onerror=alert(1)>');
    const preview = await editor.printLayout();
    expect(preview?.fragment.querySelector('img')).toBeNull();
    expect(preview?.fragment.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('prints from the toolbar, on the chosen paper', async () => {
    const editor = await editorOf('screenplay', 'INT. A', '<km-toolbar for="script"></km-toolbar>');
    const spy = print();
    const button = await vi.waitFor(() => page.getByRole('button', { name: /Print/ }).element() as HTMLElement);
    await userEvent.click(button);
    // A locator, not its element: the menu is rendered a frame after the press, and the click waits for it.
    await userEvent.click(page.getByRole('menuitem', { name: 'A4' }));
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    expect(containers()[0].classList.contains('km-print--a4')).toBe(true);
    expect(editor.value).toBe('INT. A');
  });

  it.each(['readonly', 'mode="source"'])('keeps "Print…" available with %s, and not in a disabled editor', async attribute => {
    await mount(`<km-toolbar for="script"></km-toolbar><km-editor id="script" type="screenplay" label="Script" value="INT. A" ${attribute}></km-editor>`);
    const editor = document.querySelector('km-editor') as Editor;
    await vi.waitFor(() => expect(editor.classList.contains('km-editor--screenplay')).toBe(true));
    const spy = print();
    const menuButton = () => document.querySelector<HTMLElement>('km-toolbar [data-km-item="menu:print"]')!;
    const element = () => document.querySelector<HTMLElement>('km-toolbar [data-km-item="menu:element"]')!;
    await vi.waitFor(() => expect(menuButton().getAttribute('aria-disabled')).toBeNull());
    expect(element().getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(menuButton());
    // A locator, not its element: the menu is rendered a frame after the press, and the click waits for it.
    await userEvent.click(page.getByRole('menuitem', { name: 'US Letter' }));
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    expect(containers()[0].textContent).toBe('INT. A');
    expect(editor.value).toBe('INT. A');
    expect(await editor.canExec('print-a4')).toBe(true);
    printed();

    editor.disabled = true;
    await vi.waitFor(() => expect(menuButton().getAttribute('aria-disabled')).toBe('true'));
    await userEvent.click(menuButton(), { force: true });
    expect(document.querySelector('.km-toolbar__menu')).toBeNull();
  });

  it('cannot print a type without a printer', async () => {
    const editor = await editorOf('markdown', '# A');
    const spy = print();
    expect(await editor.print()).toBe(false);
    expect(await editor.printLayout()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(containers()).toEqual([]);
  });
});

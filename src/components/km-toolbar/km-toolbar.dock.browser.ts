import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, nextFrame } from '../../../test/helpers/browser';

// `dock="keyboard"` (KM-17): on a touch screen, while the editor has the focus, the toolbar is fixed to the bottom of the visual
// viewport. A keyboard cannot be shown here: `window.visualViewport` and `matchMedia('(pointer: coarse)')` are replaced.

type Editor = HTMLKmEditorElement;
type Toolbar = HTMLKmToolbarElement;

const restores: (() => void)[] = [];
afterEach(() => {
  restores.splice(0).forEach(restore => restore());
});

/** A touch screen (or not): `(pointer: coarse)` matches, the other queries are the browser's. */
const stubPointer = (coarse: boolean) => {
  const original = window.matchMedia;
  window.matchMedia = (query: string) =>
    (query.includes('pointer: coarse') ? Object.assign(new EventTarget(), { matches: coarse, media: query }) : original.call(window, query)) as MediaQueryList;
  restores.push(() => (window.matchMedia = original));
};

/** A visual viewport that tests move: what a keyboard that appears or a page that is panned does. */
const stubVisualViewport = (initial: { width: number; height: number; offsetTop?: number; offsetLeft?: number } | undefined) => {
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const target =
    initial &&
    (Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, scale: 1 }, initial) as EventTarget & {
      width: number;
      height: number;
      offsetTop: number;
      offsetLeft: number;
    });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: target });
  restores.push(() => (original ? Object.defineProperty(window, 'visualViewport', original) : Reflect.deleteProperty(window, 'visualViewport')));
  return target as NonNullable<typeof target>;
};

const content = (editor: Element) => editor.querySelector<HTMLElement>('.km-editor__content') as HTMLElement;

const create = async (attributes = 'dock="keyboard"') => {
  const root = await mount<HTMLDivElement>(
    `<div style="padding: 24px 0"><p>Before</p><km-toolbar for="ed" ${attributes}></km-toolbar><km-editor id="ed" type="markdown" value="Hello"></km-editor><p>After</p></div>`,
  );
  const toolbar = root.querySelector('km-toolbar') as Toolbar;
  const editor = root.querySelector('km-editor') as Editor;
  await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
  await vi.waitFor(() => expect(editor.classList.contains('km-editor--markdown')).toBe(true));
  await nextFrame();
  return { root, toolbar, editor };
};

const spacers = (root: Element) => root.querySelectorAll('.km-toolbar__spacer');
const bottomOf = (element: Element) => element.getBoundingClientRect().bottom;

describe('km-toolbar dock="keyboard"', () => {
  it('is fixed to the bottom of the visual viewport while the editor has the focus, without moving the page', async () => {
    stubPointer(true);
    const visual = stubVisualViewport({ width: 390, height: 420 });
    const { root, toolbar, editor } = await create();
    const flow = {
      toolbar: toolbar.getBoundingClientRect().height,
      editorTop: editor.getBoundingClientRect().top,
      after: root.querySelector('p:last-child')?.getBoundingClientRect().top,
    };
    expect(getComputedStyle(toolbar).position).not.toBe('fixed');

    await editor.setFocus();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));
    expect(getComputedStyle(toolbar).position).toBe('fixed');
    await vi.waitFor(() => expect(Math.round(bottomOf(toolbar))).toBe(420));
    expect(toolbar.getBoundingClientRect().width).toBe(390);
    // Its room in the flow is kept: nothing below it moved.
    expect(spacers(root)).toHaveLength(1);
    expect((spacers(root)[0] as HTMLElement).getBoundingClientRect().height).toBeCloseTo(flow.toolbar, 0);
    expect(editor.getBoundingClientRect().top).toBeCloseTo(flow.editorTop, 0);
    expect(root.querySelector('p:last-child')?.getBoundingClientRect().top).toBeCloseTo(flow.after as number, 0);

    // The keyboard goes up and down: the toolbar follows the visual viewport.
    visual.height = 250;
    visual.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(Math.round(bottomOf(toolbar))).toBe(250));
    visual.offsetTop = 30;
    visual.offsetLeft = 12;
    visual.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(Math.round(bottomOf(toolbar))).toBe(280));
    expect(toolbar.getBoundingClientRect().left).toBe(12);

    // The focus leaves: back in the flow, with no jump.
    content(editor).blur();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(false));
    expect(getComputedStyle(toolbar).position).not.toBe('fixed');
    expect(toolbar.style.transform).toBe('');
    expect(spacers(root)).toHaveLength(0);
    expect(editor.getBoundingClientRect().top).toBeCloseTo(flow.editorTop, 0);
    expect(root.querySelector('p:last-child')?.getBoundingClientRect().top).toBeCloseTo(flow.after as number, 0);
  });

  it('stays docked while the focus is in the toolbar or in the prompt of the editor, and a click on a button keeps it', async () => {
    stubPointer(true);
    stubVisualViewport({ width: 390, height: 420 });
    const { toolbar, editor } = await create();
    await editor.setFocus();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));

    // Alt+F10: the focus goes to the toolbar.
    content(editor).dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', altKey: true, bubbles: true, cancelable: true }));
    await nextFrame();
    expect(toolbar.contains(document.activeElement)).toBe(true);
    await nextFrame();
    expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true);

    // The prompt of the link takes the focus, inside the editor.
    await editor.setFocus();
    await editor.exec('select-all');
    await editor.runCommand('link');
    await vi.waitFor(() => expect(editor.querySelector('[role="dialog"]')).not.toBeNull());
    await nextFrame();
    expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true);
  });

  it('is not docked without a touch screen, nor without the option', async () => {
    stubPointer(false);
    stubVisualViewport({ width: 390, height: 420 });
    const mouse = await create();
    await mouse.editor.setFocus();
    await nextFrame();
    expect(mouse.toolbar.classList.contains('km-toolbar--docked')).toBe(false);
    expect(spacers(mouse.root)).toHaveLength(0);

    stubPointer(true);
    const none = await create('');
    expect(none.toolbar.dock).toBe('none');
    await none.editor.setFocus();
    await nextFrame();
    expect(none.toolbar.classList.contains('km-toolbar--docked')).toBe(false);
  });

  it('follows the dock property: set while the editor has the focus, and unset', async () => {
    stubPointer(true);
    stubVisualViewport({ width: 390, height: 420 });
    const { toolbar, editor, root } = await create('');
    await editor.setFocus();
    toolbar.dock = 'keyboard';
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));
    await vi.waitFor(() => expect(toolbar.getAttribute('dock')).toBe('keyboard'));
    toolbar.dock = 'none';
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(false));
    expect(spacers(root)).toHaveLength(0);
  });

  it('works without window.visualViewport: it is fixed to the bottom of the window', async () => {
    stubPointer(true);
    stubVisualViewport(undefined);
    const { toolbar, editor, root } = await create();
    await editor.setFocus();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));
    await vi.waitFor(() => expect(Math.round(bottomOf(toolbar))).toBe(window.innerHeight));
    content(editor).blur();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(false));
    expect(spacers(root)).toHaveLength(0);
  });

  it('puts the toolbar back in the flow when it leaves the document', async () => {
    stubPointer(true);
    const visual = stubVisualViewport({ width: 390, height: 420 });
    const { toolbar, editor, root } = await create();
    await editor.setFocus();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));
    toolbar.remove();
    expect(spacers(root)).toHaveLength(0);
    // Nothing listens to the viewport any more.
    expect(() => visual.dispatchEvent(new Event('resize'))).not.toThrow();
  });

  it('stays docked, with its spacer, when its editor renders again', async () => {
    stubPointer(true);
    stubVisualViewport({ width: 390, height: 420 });
    const root = await mount<HTMLDivElement>('<div><km-editor toolbar type="markdown" value="Hello"></km-editor></div>');
    const editor = root.querySelector('km-editor') as Editor;
    const toolbar = root.querySelector('km-toolbar') as Toolbar;
    await vi.waitFor(() => expect(toolbar.querySelector('.km-toolbar__button')).not.toBeNull());
    toolbar.dock = 'keyboard';
    await editor.setFocus();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true));
    for (const change of ['placeholder', 'label', 'required'] as const) {
      if (change === 'required') editor.required = true;
      else editor[change] = 'changed';
      await nextFrame();
      await nextFrame();
    }
    expect(toolbar.classList.contains('km-toolbar--docked')).toBe(true);
    expect(getComputedStyle(toolbar).position).toBe('fixed');
    expect(spacers(root)).toHaveLength(1);
    content(editor).blur();
    await vi.waitFor(() => expect(toolbar.classList.contains('km-toolbar--docked')).toBe(false));
    expect(spacers(root)).toHaveLength(0);
  });
});

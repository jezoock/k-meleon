// The base blocks in a browser (KM-33), with no block type of the page: their rendering, the keys in lists, quotes and code,
// columns, the image and the upload of the host, `allowedBlocks`, and a phone viewport.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { choose, contentOf, focused, item, itemsOf, menuLabels, mountBuilder, p, rootList, select, settle, status, toolbarButton } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { clipboardEvent, nextFrame } from '../../../test/helpers/browser';
import type { BlockUpload, BlockUploadResult } from './upload';

beforeAll(async () => {
  await page.viewport(1280, 800);
});

const wrap = (name: string, content: string, attrs?: object) => `<!-- km:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ''} -->\n${content}\n<!-- /km:${name} -->`;
const list = (...items: string[]) => wrap('list', items.map(text => wrap('list-item', text)).join('\n'));
const column = (...content: string[]) => `<!-- km:column -->\n${content.map(part => `${part}\n`).join('')}<!-- /km:column -->`;
const columns = (...items: string[]) => wrap('columns', items.join('\n'));
const leaf = (name: string, attrs?: object) => `<!-- km:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ''} /-->`;

/** A 1×1 picture, served by the test as a safe relative URL would be: the address does not need to answer. */
const PICTURE = '/picture.png';

const childrenOf = (element: Element) => itemsOf(element.querySelector('ds-sortable'));
const typesOf = (builder: Builder) => itemsOf(rootList(builder)).map(element => element.dataset.type);
const bodyOf = (element: Element) => element.querySelector<HTMLElement>(':scope > .km-block-builder__body') as HTMLElement;
const editorOf = (element: Element) => bodyOf(element).querySelector(':scope > km-editor') as HTMLKmEditorElement;
const put = async (builder: Builder, element: Element, at: 'start' | 'end' = 'end') => {
  await editorOf(element).setFocus({ at });
  await settle(builder);
};
const keys = async (builder: Builder, text: string) => {
  await userEvent.keyboard(text);
  await settle(builder);
};
/** A key that moves the focus to another editor (Enter, Backspace): waits until it is there before anything is typed. */
const across = async (builder: Builder, key: string) => {
  const from = document.activeElement;
  await userEvent.keyboard(key);
  await expect.poll(() => document.activeElement !== from && !!document.activeElement?.classList.contains('km-editor__content')).toBe(true);
  await settle(builder);
};
const action = (element: Element, name: string) => element.querySelector<HTMLElement>(`[data-image-action="${name}"]`);
const press = async (builder: Builder, element: HTMLElement | null) => {
  if (!element) throw new Error('nothing to press');
  element.focus();
  await keys(builder, '{Enter}');
};
const undo = async (builder: Builder) => {
  await builder.undo();
  await settle(builder);
};

describe('the base blocks: rendering', () => {
  it('draws each block, in light DOM, with its attributes', async () => {
    const builder = await mountBuilder(
      [
        wrap('heading', 'Title', { level: 3 }),
        list('a', 'b'),
        wrap('list', wrap('list-item', 'c'), { ordered: true, start: 4 }),
        wrap('quote', p('Said'), { citation: 'Ada <b>' }),
        wrap('code', 'let a;', { language: 'js' }),
        leaf('separator'),
        leaf('image', { src: PICTURE, alt: 'A picture', caption: 'Seen <i>', width: 40, height: 30 }),
      ].join('\n'),
    );
    expect(typesOf(builder)).toEqual(['heading', 'list', 'list', 'quote', 'code', 'separator', 'image']);
    expect(item(builder, 0).classList.contains('--level-3')).toBe(true);
    expect(parseFloat(getComputedStyle(contentOf(item(builder, 0)) as HTMLElement).fontSize)).toBeGreaterThan(16);
    const marker = (element: Element) => getComputedStyle(bodyOf(element), '::before').content;
    expect(marker(childrenOf(item(builder, 1))[0])).toBe('"•"');
    expect(item(builder, 2).querySelector('.km-block-builder__items')?.classList.contains('--ordered')).toBe(true);
    expect(marker(childrenOf(item(builder, 2))[0])).toContain('counter(km-list-item)');
    expect(item(builder, 3).querySelector('.km-block-builder__citation cite')?.textContent).toBe('Ada <b>');
    expect(editorOf(item(builder, 4)).getAttribute('spellcheck')).toBe('false');
    expect((contentOf(item(builder, 4)) as HTMLElement).spellcheck).toBe(false);
    expect(bodyOf(item(builder, 5)).querySelector('hr')).not.toBeNull();
    const picture = bodyOf(item(builder, 6)).querySelector('img') as HTMLImageElement;
    expect([picture.getAttribute('src'), picture.alt, picture.getAttribute('width'), picture.draggable]).toEqual([PICTURE, 'A picture', '40', false]);
    expect(bodyOf(item(builder, 6)).querySelector('figcaption')?.textContent).toBe('Seen <i>');
    expect(builder.querySelector('b, i:not([class])')).toBeNull();
    // Without an upload of the host, an image takes a URL only.
    expect(builder.querySelector('.km-block-builder__file')).toBeNull();
    expect(action(item(builder, 6), 'upload')).toBeNull();
  });

  it('columns are side by side, and one under the other in a narrow builder', async () => {
    const builder = await mountBuilder(columns(column(p('A')), column(p('B'))));
    const boxes = () => childrenOf(item(builder, 0)).map(element => element.getBoundingClientRect());
    await expect.poll(() => boxes()[1].left > boxes()[0].right - 1).toBe(true);
    builder.style.width = '360px';
    await expect.poll(() => boxes()[1].top >= boxes()[0].bottom).toBe(true);
    builder.style.width = '';
    await expect.poll(() => boxes()[1].left > boxes()[0].right - 1).toBe(true);
  });
});

describe('the base blocks: transforming', () => {
  it('code turned into a paragraph is spell-checked again', async () => {
    const builder = await mountBuilder(wrap('code', 'x'));
    await select(builder, item(builder, 0));
    await press(builder, toolbarButton(builder, 'transform'));
    await choose(builder, 'Paragraph');
    expect(editorOf(item(builder, 0)).hasAttribute('spellcheck')).toBe(false);
  });
});

describe('the base blocks: inserting', () => {
  it('a list or a quote takes the focus in its first text', async () => {
    const builder = await mountBuilder('');
    const inserter = () => builder.querySelector<HTMLElement>(':scope > .km-block-builder__inserter .km-block-builder__insert');
    await press(builder, inserter());
    expect(menuLabels(builder)).toEqual(['Paragraph', 'Heading', 'List', 'Quote', 'Code', 'Image', 'Separator', 'Columns']);
    await choose(builder, 'List');
    await expect.poll(focused).toBe(contentOf(childrenOf(item(builder, 0))[0]));
    await keys(builder, 'one');
    expect(builder.value).toBe(list('one'));
  });

  it('allowedBlocks bounds "+", "/" and "Transform to…"', async () => {
    const builder = await mountBuilder(`${p('A')}\n${leaf('separator')}`, 'allowed-blocks="paragraph list"');
    await press(builder, builder.querySelector<HTMLElement>(':scope > .km-block-builder__inserter .km-block-builder__insert'));
    expect(menuLabels(builder)).toEqual(['Paragraph', 'List']);
    await keys(builder, '{Escape}');
    await select(builder, item(builder, 0));
    expect(toolbarButton(builder, 'transform')?.getAttribute('aria-disabled')).toBe('true');
    await put(builder, item(builder, 0));
    await across(builder, '{Enter}');
    await keys(builder, '/');
    expect(Array.from(builder.querySelectorAll('[role="option"]')).map(option => option.textContent)).toEqual(['Paragraph', 'List']);
    // What the value has stays, and the property can be set from code.
    expect(typesOf(builder)).toContain('separator');
    await keys(builder, '{Escape}');
    builder.allowedBlocks = ['heading'];
    await nextFrame();
    await press(builder, builder.querySelector<HTMLElement>(':scope > .km-block-builder__inserter .km-block-builder__insert'));
    expect(menuLabels(builder)).toEqual(['Heading']);
  });
});

describe('the base blocks: Enter and Backspace', () => {
  it('Enter in a list makes the next item; on the empty last item it leaves the list; one history', async () => {
    const builder = await mountBuilder(list('a'));
    await put(builder, childrenOf(item(builder, 0))[0]);
    await across(builder, '{Enter}');
    await keys(builder, 'b');
    expect(builder.value).toBe(list('a', 'b'));
    await across(builder, '{Enter}');
    expect(childrenOf(item(builder, 0))).toHaveLength(3);
    await across(builder, '{Enter}');
    await keys(builder, 'after');
    expect(builder.value).toBe(`${list('a', 'b')}\n${p('after')}`);
    await keys(builder, '{Control>}z{/Control}{Control>}z{/Control}');
    expect(childrenOf(item(builder, 0))).toHaveLength(3);
  });

  it('Backspace in the only item, empty, turns the list into a paragraph', async () => {
    const builder = await mountBuilder(list(''));
    await put(builder, childrenOf(item(builder, 0))[0]);
    await across(builder, '{Backspace}');
    await keys(builder, 'x');
    expect(builder.value).toBe(p('x'));
  });

  it('Backspace joins an item to the one before it', async () => {
    const builder = await mountBuilder(list('a', 'b'));
    await put(builder, childrenOf(item(builder, 0))[1], 'start');
    await keys(builder, '{Backspace}');
    expect(builder.value).toBe(list('ab'));
  });

  it('after a heading, a paragraph; on the empty last paragraph of a quote, out of it', async () => {
    const builder = await mountBuilder(`${wrap('heading', 'T')}\n${wrap('quote', p('q'))}`);
    await put(builder, item(builder, 0));
    await keys(builder, '{Enter}');
    expect(typesOf(builder)).toEqual(['heading', 'paragraph', 'quote']);
    await put(builder, childrenOf(item(builder, 2))[0]);
    await across(builder, '{Enter}');
    await across(builder, '{Enter}');
    await keys(builder, 'out');
    expect(typesOf(builder)).toEqual(['heading', 'paragraph', 'quote', 'paragraph']);
    expect(childrenOf(item(builder, 2))).toHaveLength(1);
    expect(builder.value.endsWith(p('out'))).toBe(true);
  });

  it('in code, Enter is content, and "/" is text', async () => {
    const builder = await mountBuilder(wrap('code', ''));
    await put(builder, item(builder, 0));
    await keys(builder, '/');
    expect(builder.querySelector('[role="listbox"]')).toBeNull();
    await keys(builder, '{Enter}{Enter}x');
    expect(typesOf(builder)).toEqual(['code']);
    expect(builder.value).toBe(wrap('code', '/\n\nx'));
  });
});

describe('the base blocks: columns', () => {
  const countField = (builder: Builder) => builder.querySelector<HTMLSelectElement>('[data-setting="@columns"]') as HTMLSelectElement;
  const openSettings = async (builder: Builder) => {
    await select(builder, item(builder, 0));
    await press(builder, toolbarButton(builder, 'settings'));
  };
  const value = columns(column(p('a')), column(p('b')), column(p('c')));

  it('their number is a setting, by the keyboard: no block is lost, one change for each', async () => {
    const builder = await mountBuilder(value);
    await openSettings(builder);
    const field = countField(builder);
    expect(focused()).toBe(field);
    expect(Array.from(field.options).map(option => option.textContent)).toEqual(['2', '3', '4']);
    await userEvent.selectOptions(field, '0');
    await settle(builder);
    expect(builder.value).toBe(columns(column(p('a')), column(p('b'), p('c'))));
    expect(status(builder)).toBe('Columns: 2 columns.');
    await userEvent.selectOptions(countField(builder), '4');
    await settle(builder);
    expect(childrenOf(item(builder, 0))).toHaveLength(4);
    await undo(builder);
    await undo(builder);
    expect(builder.value).toBe(value);
  });

  it('a column deleted leaves its blocks in the column beside it', async () => {
    const builder = await mountBuilder(value);
    await select(builder, childrenOf(item(builder, 0))[1]);
    await press(builder, toolbarButton(builder, 'delete'));
    expect(builder.value).toBe(columns(column(p('a'), p('b')), column(p('c'))));
    await undo(builder);
    expect(builder.value).toBe(value);
  });
});

describe('the image', () => {
  it('without a source: the button opens the settings on its address; an unsafe one is refused', async () => {
    const builder = await mountBuilder(leaf('image'));
    expect(bodyOf(item(builder, 0)).textContent).toContain('No image yet.');
    await press(builder, action(item(builder, 0), 'source'));
    const field = builder.querySelector<HTMLInputElement>('[data-setting="src"]') as HTMLInputElement;
    expect(focused()).toBe(field);
    await userEvent.fill(field, 'javascript:alert(1)');
    await keys(builder, '{Enter}');
    expect(builder.querySelector('.km-block-builder__field-error')?.textContent).toContain('This URL is not allowed');
    expect(builder.querySelector('img')).toBeNull();
    await userEvent.fill(field, PICTURE);
    await keys(builder, '{Enter}');
    expect(builder.querySelector('img')?.getAttribute('src')).toBe(PICTURE);
    expect(builder.value).toBe(leaf('image', { src: PICTURE }));
  });
});

/** An upload the test answers. */
const host = () => {
  const calls: { file: File; signal: AbortSignal; resolve: (result: BlockUploadResult) => void; reject: (error: unknown) => void }[] = [];
  const upload: BlockUpload = (file, { signal }) => new Promise((resolve, reject) => calls.push({ file, signal, resolve, reject }));
  return { calls, upload };
};

const file = (name = 'a.png', type = 'image/png') => new File(['x'], name, { type });
const transfer = (...files: File[]) => {
  const data = new DataTransfer();
  for (const each of files) data.items.add(each);
  return data;
};

/** Picks a file in the field of the builder, as the dialog of the system does (which a test cannot open). */
const pick = async (builder: Builder, element: Element, picked: File) => {
  const input = builder.querySelector<HTMLInputElement>(':scope > .km-block-builder__file') as HTMLInputElement;
  const click = input.click.bind(input);
  input.click = () => {};
  await press(builder, action(element, 'upload'));
  input.click = click;
  input.files = transfer(picked).files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(builder);
};

const uploading = async (value = leaf('image')) => {
  const builder = await mountBuilder(value);
  const served = host();
  builder.upload = served.upload;
  await nextFrame();
  return { builder, ...served };
};

const statusOf = (builder: Builder) => builder.querySelector('.km-block-builder__upload')?.textContent;

describe('the upload of the host', () => {
  const changes: string[] = [];
  const listen = (event: Event) => changes.push(event.type);
  afterEach(() => {
    changes.length = 0;
    document.body.removeEventListener('change', listen);
  });

  it('shows that it is pending, then keeps the URL: one change of the history', async () => {
    const { builder, calls } = await uploading();
    document.body.addEventListener('change', listen);
    await pick(builder, item(builder, 0), file());
    expect(statusOf(builder)).toBe('Uploading a.png…');
    expect(calls[0].file.name).toBe('a.png');
    expect(builder.value).toBe(leaf('image'));
    // The events of the file field are not those of the builder.
    expect(changes).toEqual([]);
    calls[0].resolve({ url: PICTURE, alt: 'A', width: 4, height: 3 });
    await settle(builder);
    expect(builder.value).toBe(leaf('image', { src: PICTURE, alt: 'A', width: 4, height: 3 }));
    expect(statusOf(builder)).toBeUndefined();
    expect(status(builder)).toBe('a.png uploaded.');
    await undo(builder);
    expect(builder.value).toBe(leaf('image'));
  });

  it('that fails says so; tried again, or dismissed', async () => {
    const { builder, calls } = await uploading();
    await pick(builder, item(builder, 0), file());
    calls[0].reject(new Error('offline'));
    await settle(builder);
    expect(statusOf(builder)).toBe('The upload of a.png failed.');
    await press(builder, action(item(builder, 0), 'retry'));
    expect(statusOf(builder)).toBe('Uploading a.png…');
    // The button is gone: the focus is on the one in its place.
    expect(focused()).toBe(action(item(builder, 0), 'cancel'));
    calls[1].reject(new Error('offline'));
    await settle(builder);
    await press(builder, action(item(builder, 0), 'dismiss'));
    expect(statusOf(builder)).toBeUndefined();
    expect(builder.value).toBe(leaf('image'));
    expect(builder.canUndo).toBe(false);
  });

  it('is cancelled by its button: the signal is aborted, and a late answer is not kept', async () => {
    const { builder, calls } = await uploading();
    await pick(builder, item(builder, 0), file());
    await press(builder, action(item(builder, 0), 'cancel'));
    expect(calls[0].signal.aborted).toBe(true);
    expect(status(builder)).toBe('Upload cancelled.');
    expect(focused()).toBe(action(item(builder, 0), 'source'));
    calls[0].resolve(PICTURE);
    await settle(builder);
    expect(builder.value).toBe(leaf('image'));
  });

  it('keeps no URL the check refuses, and says so', async () => {
    const { builder, calls } = await uploading();
    for (const url of ['blob:https://example.com/1', 'data:image/png;base64,AAAA', 'javascript:alert(1)']) {
      await pick(builder, item(builder, 0), file());
      calls.at(-1)?.resolve(url);
      await settle(builder);
      expect(statusOf(builder)).toBe('The address the upload of a.png gave is not allowed.');
      expect(builder.value).toBe(leaf('image'));
      await press(builder, action(item(builder, 0), 'dismiss'));
    }
    expect(builder.canUndo).toBe(false);
    expect(builder.innerHTML).not.toContain('blob:');
  });

  it('takes dropped and pasted files into new image blocks; undo aborts what is pending, and redo does not start it again', async () => {
    const { builder, calls } = await uploading(p('A'));
    await settle(builder);
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer(file('b.png'), file('c.png'), file('d.txt', 'text/plain')) });
    contentOf(item(builder, 0))?.dispatchEvent(drop);
    await settle(builder);
    expect(drop.defaultPrevented).toBe(true);
    expect(typesOf(builder)).toEqual(['paragraph', 'image', 'image']);
    expect(calls.map(call => call.file.name)).toEqual(['b.png', 'c.png']);
    await undo(builder);
    expect(typesOf(builder)).toEqual(['paragraph']);
    expect(calls.map(call => call.signal.aborted)).toEqual([true, true]);
    calls[0].resolve(PICTURE);
    await builder.redo();
    await settle(builder);
    expect(typesOf(builder)).toEqual(['paragraph', 'image', 'image']);
    expect(statusOf(builder)).toBeUndefined();
    expect(builder.value).not.toContain(PICTURE);
    // Pasted onto an image without a source: into it.
    const paste = clipboardEvent('paste', transfer(file('e.png')));
    item(builder, 1).dispatchEvent(paste);
    await settle(builder);
    expect(paste.defaultPrevented).toBe(true);
    expect(typesOf(builder)).toEqual(['paragraph', 'image', 'image']);
    expect(calls[2].file.name).toBe('e.png');
  });

  it('is aborted when the builder is locked or its value replaced', async () => {
    const { builder, calls } = await uploading();
    await pick(builder, item(builder, 0), file());
    builder.readonly = true;
    await settle(builder);
    expect(calls[0].signal.aborted).toBe(true);
    expect(action(item(builder, 0), 'upload')).toBeNull();
    builder.readonly = false;
    await settle(builder);
    await pick(builder, item(builder, 0), file());
    builder.value = p('Other');
    await settle(builder);
    expect(calls[1].signal.aborted).toBe(true);
  });
});

describe('the base blocks on a phone', () => {
  afterEach(async () => {
    await page.viewport(1280, 800);
  });

  it('targets of 44 pixels, columns one under the other, nothing to scroll sideways', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query: string) =>
      (query.includes('pointer: coarse') ? Object.assign(new EventTarget(), { matches: true, media: query }) : original.call(window, query)) as MediaQueryList;
    try {
      await page.viewport(390, 844);
      const builder = await mountBuilder(
        [columns(column(p('A')), column(list('one')), column(leaf('image'))), wrap('code', 'x'.repeat(200)), leaf('image', { src: PICTURE, width: 2000, height: 100 })].join('\n'),
      );
      builder.upload = host().upload;
      await settle(builder);
      const boxes = childrenOf(item(builder, 0)).map(element => element.getBoundingClientRect());
      expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom);
      const buttons = Array.from(builder.querySelectorAll<HTMLElement>('.km-block-builder__action'));
      expect(buttons.map(button => button.dataset.imageAction)).toEqual(['source', 'upload']);
      for (const button of buttons) {
        const { width, height } = button.getBoundingClientRect();
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.5);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    } finally {
      window.matchMedia = original;
    }
  });
});

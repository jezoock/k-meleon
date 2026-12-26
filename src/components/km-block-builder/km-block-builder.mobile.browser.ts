import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { nextFrame } from '../../../test/helpers/browser';
import { contentOf, focused, item, itemsOf, menuEntries, mountBuilder, p, registerFixtureBlockTypes, rootList, settle, texts } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';

// <km-block-builder> on a phone: a narrow viewport and a coarse pointer. A keyboard cannot be shown here:
// `window.visualViewport` and `matchMedia('(pointer: coarse)')` are replaced, as for the dock of <km-toolbar>.

const restores: (() => void)[] = [];
afterEach(() => {
  restores.splice(0).forEach(restore => restore());
});

beforeAll(async () => {
  registerFixtureBlockTypes();
  await page.viewport(390, 844);
});
afterAll(async () => {
  await page.viewport(1280, 800);
});

const stubPointer = () => {
  const original = window.matchMedia;
  window.matchMedia = (query: string) =>
    (query.includes('pointer: coarse') ? Object.assign(new EventTarget(), { matches: true, media: query }) : original.call(window, query)) as MediaQueryList;
  restores.push(() => (window.matchMedia = original));
};

/** A visual viewport that the test makes smaller, as an on-screen keyboard does. */
const stubVisualViewport = () => {
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const visual = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, scale: 1, width: 390, height: 844 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual });
  restores.push(() => (original ? Object.defineProperty(window, 'visualViewport', original) : Reflect.deleteProperty(window, 'visualViewport')));
  return visual;
};

const open = async (value: string) => {
  stubPointer();
  const visual = stubVisualViewport();
  const builder = await mountBuilder(value);
  return { builder, visual };
};

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const put = async (builder: Builder, element: Element, at: 'start' | 'end') => {
  await editorOf(element).setFocus({ at });
  await settle(builder);
};
const tap = async (builder: Builder, element: Element | null) => {
  await userEvent.click(element as HTMLElement);
  await settle(builder);
};
const bar = (builder: Builder) => builder.querySelector<HTMLElement>(':scope > .km-block-builder__bar') as HTMLElement;
const markdown = (text: string) => `<!-- km:paragraph {"textType":"markdown"} -->\n${text}\n<!-- /km:paragraph -->`;
const noSidewaysScroll = () => expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
const small = (elements: ArrayLike<Element>) =>
  Array.from(elements)
    .map(element => {
      const { width, height } = element.getBoundingClientRect();
      return { name: element.getAttribute('aria-label') ?? element.textContent, width, height };
    })
    .filter(({ width, height }) => width > 0 && (width < 43.9 || height < 43.9));

describe('km-block-builder on a phone', () => {
  it('a tap at the centre of a block goes into its text: no "+" is over it', async () => {
    const { builder } = await open([p('The first block has a full line of text'), p('The second block has a full line of text'), p('Third')].join('\n'));
    for (const index of [1, 0, 2, 1]) {
      const content = contentOf(item(builder, index)) as HTMLElement;
      const box = content.getBoundingClientRect();
      for (const y of [box.top + 2, box.top + box.height / 2]) {
        expect(content.contains(document.elementFromPoint(box.left + box.width / 2, y))).toBe(true);
      }
      await tap(builder, content);
      expect(focused()).toBe(content);
    }
    // "Add a block before" is in the toolbar of the block, in the dock.
    expect(getComputedStyle(item(builder, 1).querySelector('.km-block-builder__insert-before') as HTMLElement).display).toBe('none');
    expect(bar(builder).querySelector('[aria-label="Add a block before"]')).not.toBeNull();
  });

  it('docks its tools at the bottom of the visual viewport while the focus is in it', async () => {
    const { builder, visual } = await open(`${markdown('One')}\n${p('Two')}`);
    expect(builder.classList.contains('--touch')).toBe(true);
    expect(getComputedStyle(bar(builder)).display).toBe('none');
    await put(builder, item(builder, 0), 'end');
    await expect.poll(() => bar(builder).classList.contains('--docked')).toBe(true);
    expect(getComputedStyle(bar(builder)).position).toBe('fixed');
    expect(Math.round(bar(builder).getBoundingClientRect().bottom)).toBe(844);
    // The tools of the block are there with the history and the formatting toolbar, not on the block.
    expect(bar(builder).querySelector('.km-block-builder__toolbar')).not.toBeNull();
    expect(item(builder, 0).querySelector('.km-block-builder__toolbar')).toBeNull();
    await expect.poll(() => bar(builder).querySelector('km-toolbar [data-command="bold"]')).not.toBeNull();
    // A keyboard: the tools go up with the visual viewport, and the builder has room for them below it.
    visual.height = 500;
    visual.dispatchEvent(new Event('resize'));
    await nextFrame();
    expect(Math.round(bar(builder).getBoundingClientRect().bottom)).toBe(500);
    expect(parseFloat(builder.style.paddingBlockEnd)).toBeCloseTo(bar(builder).offsetHeight, 0);
    noSidewaysScroll();
    const outside = document.createElement('button');
    builder.after(outside);
    outside.focus();
    await settle(builder);
    expect(bar(builder).classList.contains('--docked')).toBe(false);
    expect(builder.style.paddingBlockEnd).toBe('');
  });

  it('has targets of 44 pixels, and no sideways scroll, with long words and columns', async () => {
    const { builder } = await open(
      `${markdown('A'.repeat(120))}\n<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n${p('Right')}\n<!-- /km:column -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- /km:columns -->`,
    );
    await put(builder, item(builder, 0), 'end');
    await expect.poll(() => bar(builder).querySelector('km-toolbar [data-command="bold"]')).not.toBeNull();
    await nextFrame();
    expect(small(builder.querySelectorAll('.km-block-builder__bar button'))).toEqual([]);
    expect(small(builder.querySelectorAll('.km-block-builder__handle, .km-block-builder__inserter button'))).toEqual([]);
    noSidewaysScroll();
  });

  it('keeps the caret and the focus when a docked button is tapped; its menu opens above the tools', async () => {
    const { builder } = await open(`${p('One')}\n${p('Two')}`);
    await put(builder, item(builder, 0), 'end');
    await tap(builder, bar(builder).querySelector('[data-action="moveDown"]'));
    expect(texts(builder)).toEqual(['Two', 'One']);
    await tap(builder, bar(builder).querySelector('[data-action="insertAfter"]'));
    const menu = builder.querySelector<HTMLElement>('.km-block-builder__menu') as HTMLElement;
    expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar(builder).getBoundingClientRect().top + 1);
    expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(small(menuEntries(builder))).toEqual([]);
    await userEvent.click(menuEntries(builder)[0]);
    await settle(builder);
    expect(itemsOf(rootList(builder)).length).toBe(3);
    expect(focused()).toBe(contentOf(item(builder, 2)));
    await tap(builder, bar(builder).querySelector('[data-history="undo"]'));
    expect(texts(builder)).toEqual(['Two', 'One']);
  });

  it('"+" at the end of the list, and "/", by touch', async () => {
    const { builder } = await open(p('One'));
    await tap(builder, builder.querySelector(':scope > .km-block-builder__inserter button'));
    await userEvent.click(menuEntries(builder)[0]);
    await settle(builder);
    await userEvent.keyboard('/');
    await settle(builder);
    const options = Array.from(builder.querySelectorAll<HTMLElement>('.km-block-builder__slash [role="option"]'));
    expect(small(options)).toEqual([]);
    const listBox = builder.querySelector('.km-block-builder__slash')!.getBoundingClientRect();
    const top = bar(builder).getBoundingClientRect().top;
    expect(listBox.bottom <= top + 1 || listBox.top >= top).toBe(true);
    await userEvent.click(options.find(option => option.textContent === 'Heading') as HTMLElement);
    await settle(builder);
    expect(item(builder, 1).dataset.type).toBe('heading');
    expect(focused()).toBe(contentOf(item(builder, 1)));
  });

  it('shows the settings of a block in a sheet at the bottom of the screen', async () => {
    const { builder, visual } = await open(`<!-- km:image {"src":"/a.png"} /-->\n${p('Two')}`);
    item(builder, 0).focus();
    await settle(builder);
    await tap(builder, bar(builder).querySelector('[data-action="settings"]'));
    const sheet = builder.querySelector<HTMLElement>('.km-block-builder__settings') as HTMLElement;
    expect(sheet.classList.contains('km-block-builder__settings--sheet')).toBe(true);
    await expect.poll(() => Math.round(sheet.getBoundingClientRect().bottom)).toBe(Math.round(bar(builder).getBoundingClientRect().top));
    expect(Math.round(sheet.getBoundingClientRect().width)).toBe(390);
    expect(small(sheet.querySelectorAll('button, input, select'))).toEqual([]);
    // A keyboard: the sheet stays on what is visible, above the docked tools.
    visual.height = 500;
    visual.dispatchEvent(new Event('resize'));
    await nextFrame();
    expect(Math.round(sheet.getBoundingClientRect().bottom)).toBe(Math.round(bar(builder).getBoundingClientRect().top));
    await userEvent.fill(sheet.querySelector('[data-setting="alt"]') as HTMLInputElement, 'A cat');
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(builder.value).toContain('"alt":"A cat"');
    noSidewaysScroll();
    await userEvent.keyboard('{Escape}');
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__settings')).toBeNull();
  });

  it('splits a block on Enter of an on-screen keyboard, which sends no key; the new one is in sight', async () => {
    const { builder } = await open(p('OneTwo'));
    await put(builder, item(builder, 0), 'start');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    await settle(builder);
    const event = new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true });
    contentOf(item(builder, 0))?.dispatchEvent(event);
    await settle(builder);
    expect(event.defaultPrevented).toBe(true);
    expect(texts(builder)).toEqual(['One', 'Two']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(item(builder, 1).getBoundingClientRect().bottom).toBeLessThanOrEqual(844);
    noSidewaysScroll();
  });
});

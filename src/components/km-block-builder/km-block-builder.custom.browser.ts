// Block types of the page registered with `registerBlockType()` (docs/adr/0010-custom-block-types.md): the callout of
// examples/blocks/ in the builder, and a type that comes after the builder. The example imports `k-meleon/blocks`, here a
// copy of the model apart from the one of the built components, as the bundle of an application is.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { callout, calloutLabelsFr } from '../../../examples/blocks/callout';
// @ts-expect-error -- the text of the stylesheet, which Vite gives; TypeScript has no type for it.
import calloutCss from '../../../examples/blocks/callout.css?inline';
import { choose, contentOf, item, itemsOf, menuLabels, mountBuilder, p, rootList, select, settle, toolbarButton } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { registerBlockType, renderBlocksToHtml } from '../../core/blocks';

beforeAll(() => {
  registerBlockType(callout);
  const style = document.createElement('style');
  style.textContent = calloutCss;
  document.head.append(style);
});

const block = (name: string, content: string, attrs = '') => `<!-- km:${name}${attrs && ` ${attrs}`} -->\n${content}\n<!-- /km:${name} -->`;
const boxed = (text: string, attrs = '') => block('acme/callout', p(text), attrs);

const body = (element: Element) => element.querySelector<HTMLElement>(':scope > .km-block-builder__body') as HTMLElement;
const preview = (element: Element) => body(element).querySelector<HTMLElement>(':scope > .km-block-builder__custom > .km-block-builder__preview');
const labelOf = (element: Element) => body(element).querySelector(':scope > .km-block-builder__custom > .km-block-builder__label')?.textContent ?? null;
const inner = (element: Element) => itemsOf(body(element).querySelector('ds-sortable'));
const tone = (element: Element) => Array.from(element.classList).filter(name => name.startsWith('acme-callout'));
const field = <T extends HTMLElement = HTMLInputElement>(builder: Builder, name: string) => builder.querySelector(`.km-block-builder__settings [data-setting="${name}"]`) as T;
const click = async (builder: Builder, element: Element | null | undefined) => {
  await userEvent.click(element as HTMLElement);
  await settle(builder);
};
const undo = async (builder: Builder, method: 'undo' | 'redo' = 'undo') => {
  await builder[method]();
  await settle(builder);
};
const setTitleAndTone = async (builder: Builder, index: number) => {
  await select(builder, item(builder, index));
  await click(builder, toolbarButton(builder, 'settings'));
  const select_ = field<HTMLSelectElement>(builder, 'tone');
  await userEvent.selectOptions(select_, '2');
  await settle(builder);
  await userEvent.fill(field(builder, 'title'), 'Hot <b>');
  await userEvent.keyboard('{Enter}');
  await settle(builder);
};

describe('the callout in the builder', () => {
  it('at the top of the page, loses its empty first paragraph to Backspace and keeps the others, its title and tone', async () => {
    const value = block('acme/callout', `${p('')}\n${p('Two')}`, '{"tone":"2","title":"Hot"}');
    const builder = await mountBuilder(value);
    await (inner(item(builder, 0))[0].querySelector('km-editor') as HTMLKmEditorElement).setFocus({ at: 'start' });
    await settle(builder);
    await userEvent.keyboard('{Backspace}');
    await settle(builder);
    expect(inner(item(builder, 0))).toHaveLength(1);
    expect(document.activeElement).toBe(contentOf(inner(item(builder, 0))[0]));
    expect(builder.value).toContain('"title":"Hot"');
    await userEvent.keyboard('|');
    await settle(builder);
    expect(builder.value).toContain('|Two');
    await undo(builder);
    await undo(builder);
    expect(builder.value).toBe(value);
    expect(document.activeElement).toBe(contentOf(inner(item(builder, 0))[0]));
  });

  it('is inserted with "+", with its tone, its label and a paragraph', async () => {
    const builder = await mountBuilder(p('a'));
    await click(builder, builder.querySelector(':scope > .km-block-builder__inserter > .km-block-builder__insert'));
    expect(menuLabels(builder)).toContain('Callout');
    await choose(builder, 'Callout');
    expect(tone(item(builder, 1))).toEqual(['acme-callout', 'acme-callout--info']);
    expect(labelOf(item(builder, 1))).toBe('Callout');
    expect(preview(item(builder, 1))).toBeNull();
    expect(inner(item(builder, 1)).map(element => element.dataset.type)).toEqual(['paragraph']);
    expect(builder.value).toContain('<!-- km:acme/callout -->');
  });

  it('is chosen with "/" in an empty paragraph', async () => {
    const builder = await mountBuilder(p(''));
    await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus();
    await userEvent.keyboard('/');
    await settle(builder);
    await userEvent.keyboard('Call{Enter}');
    await settle(builder);
    expect(itemsOf(rootList(builder)).map(element => element.dataset.type)).toEqual(['acme/callout']);
  });

  it('takes what is typed once inserted, and Enter twice leaves it', async () => {
    const builder = await mountBuilder(p(''));
    const press = async (keys: string) => {
      await userEvent.keyboard(keys);
      await settle(builder);
    };
    await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus();
    await press('/');
    await press('Call{Enter}');
    await press('hello');
    expect(builder.value).toBe(boxed('hello'));
    await press('{Enter}');
    await press('{Enter}');
    await press('after');
    expect(builder.value).toBe(`${boxed('hello')}\n${p('after')}`);
  });

  it('takes the focus in its paragraph from "+" too, and keeps its only block on Enter', async () => {
    const builder = await mountBuilder(p('a'));
    await click(builder, builder.querySelector(':scope > .km-block-builder__inserter > .km-block-builder__insert'));
    await choose(builder, 'Callout');
    expect(document.activeElement).toBe(contentOf(inner(item(builder, 1))[0]));
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    // One empty block: another one, not the callout replaced (its title and tone would go).
    expect(inner(item(builder, 1))).toHaveLength(2);
    expect(itemsOf(rootList(builder))).toHaveLength(2);
  });

  it('takes its tone and its title from the settings, one change each, undone and redone', async () => {
    const value = boxed('Take care.');
    const builder = await mountBuilder(value);
    const editor = item(builder, 0).querySelector('km-editor');
    await setTitleAndTone(builder, 0);
    expect(tone(item(builder, 0))).toEqual(['acme-callout', 'acme-callout--danger']);
    expect(preview(item(builder, 0))?.textContent).toBe('Hot <b>');
    expect(preview(item(builder, 0))?.querySelector('b')).toBeNull();
    expect(preview(item(builder, 0))?.querySelector('.acme-callout__title')).not.toBeNull();
    expect(labelOf(item(builder, 0))).toBeNull();
    expect(item(builder, 0).querySelector('km-editor')).toBe(editor);
    expect(builder.value).toContain('{"tone":"danger","title":"Hot \\u003cb\\u003e"}');
    expect((await renderBlocksToHtml(builder.value)).html).toContain('<aside class="acme-callout acme-callout--danger"><p class="acme-callout__title">Hot &lt;b&gt;</p>');
    expect(getComputedStyle(body(item(builder, 0))).borderInlineStartColor).toBe('rgb(185, 28, 28)');

    await undo(builder);
    expect(preview(item(builder, 0))).toBeNull();
    expect(tone(item(builder, 0))).toEqual(['acme-callout', 'acme-callout--danger']);
    await undo(builder);
    expect(builder.value).toBe(value);
    expect(tone(item(builder, 0))).toEqual(['acme-callout', 'acme-callout--info']);
    await undo(builder, 'redo');
    await undo(builder, 'redo');
    expect(preview(item(builder, 0))?.textContent).toBe('Hot <b>');
    // The editor of its paragraph was never drawn anew.
    expect(item(builder, 0).querySelector('km-editor')).toBe(editor);
  });

  it('has its French texts', async () => {
    const builder = await mountBuilder(boxed('a'));
    builder.labels = calloutLabelsFr;
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'settings'));
    const labels = Array.from(builder.querySelectorAll('.km-block-builder__settings label'), label => label.textContent);
    expect(labels).toEqual(['Ton', 'Titre']);
    expect(labelOf(item(builder, 0))).toBe('Encadré');
  });

  it('works on a phone: no sideways scroll, its title shown, its tone set in the sheet', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query: string) =>
      (query.includes('pointer: coarse') ? Object.assign(new EventTarget(), { matches: true, media: query }) : original.call(window, query)) as MediaQueryList;
    await page.viewport(390, 844);
    try {
      const builder = await mountBuilder(boxed('A text long enough to take more than one line on the screen of a phone, and then some.'));
      await setTitleAndTone(builder, 0);
      expect(builder.querySelector('.km-block-builder__settings--sheet')).not.toBeNull();
      expect(preview(item(builder, 0))?.textContent).toBe('Hot <b>');
      expect(tone(item(builder, 0))).toEqual(['acme-callout', 'acme-callout--danger']);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
      expect(contentOf(inner(item(builder, 0))[0])?.getBoundingClientRect().width).toBeGreaterThan(200);
    } finally {
      window.matchMedia = original;
      await page.viewport(1280, 800);
    }
  });
});

describe('a type registered after the builder', () => {
  const late = (name: string) => block(`acme/${name}`, p('inside'));
  const define = (name: string) =>
    registerBlockType({
      name: `acme/${name}`,
      label: name,
      container: { types: ['paragraph'] },
      render: { classes: () => ['acme-late', '--selected', 'km-block-builder__block', 'two words'] },
    });

  it('reads its blocks again in a builder not changed yet, value and other blocks as they were', async () => {
    const value = `${p('before')}\n\n${late('late')}`;
    const builder = await mountBuilder(value);
    const input = vi.fn();
    builder.addEventListener('kmInput', input);
    const editor = item(builder, 0).querySelector('km-editor');
    await (editor as HTMLKmEditorElement).setFocus();
    await settle(builder);
    const focus = document.activeElement;
    expect(item(builder, 1).querySelector('.km-block-builder__opaque')).not.toBeNull();

    define('late');
    await settle(builder);
    expect(item(builder, 1).querySelector('.km-block-builder__opaque')).toBeNull();
    expect(inner(item(builder, 1)).map(element => element.textContent)).toEqual(['inside']);
    // The classes of the type, but none of those the builder reads.
    const names = Array.from(item(builder, 1).classList);
    expect(names).toContain('acme-late');
    expect(names.filter(name => name === '--selected' || name.includes(' '))).toEqual([]);
    expect(item(builder, 0).querySelector('km-editor')).toBe(editor);
    expect(document.activeElement).toBe(focus);
    expect(builder.value).toBe(value);
    expect(input).not.toHaveBeenCalled();
  });

  it('refreshes the "+" menu that is open', async () => {
    const builder = await mountBuilder(p('a'));
    await click(builder, builder.querySelector(':scope > .km-block-builder__inserter > .km-block-builder__insert'));
    expect(menuLabels(builder)).not.toContain('open');
    define('open');
    await settle(builder);
    expect(menuLabels(builder)).toContain('open');
  });

  it('refreshes the "/" menu that is open', async () => {
    const builder = await mountBuilder(p(''));
    await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus();
    await userEvent.keyboard('/');
    await settle(builder);
    define('slashed');
    await settle(builder);
    expect(Array.from(builder.querySelectorAll('.km-block-builder__slash [role="option"]'), option => option.textContent)).toContain('slashed');
  });

  it('reads them when registered between a value and its place in the page', async () => {
    const builder = await mountBuilder(late('moved'));
    builder.remove();
    define('moved');
    document.body.append(builder);
    await settle(builder);
    expect(item(builder, 0).querySelector('.km-block-builder__opaque')).toBeNull();
    expect(builder.value).toBe(late('moved'));
  });

  it('after a change, is offered in the menus, and its blocks wait for another value', async () => {
    const value = `${p('before')}\n${late('later')}`;
    const builder = await mountBuilder(value);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'duplicate'));
    define('later');
    await settle(builder);
    expect(item(builder, 2).querySelector('.km-block-builder__opaque')).not.toBeNull();
    await click(builder, builder.querySelector(':scope > .km-block-builder__inserter > .km-block-builder__insert'));
    expect(menuLabels(builder)).toContain('later');
    await userEvent.keyboard('{Escape}');
    builder.value = value;
    await settle(builder);
    expect(item(builder, 1).querySelector('.km-block-builder__opaque')).toBeNull();
  });
});

describe('the preview of a leaf', () => {
  it('is drawn from data: no markup, no link, nothing that runs; the label when it fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registerBlockType({
      name: 'acme/card',
      label: 'Card',
      attrs: { title: { type: 'string', default: 'T' } },
      render: {
        classes: () => ['one two', 'km-prompt', '--docked'],
        preview: ({ attrs }) => [
          { tag: 'script', children: ['window.__pwned = 1'] },
          { tag: 'a', attrs: { href: '/away', class: 'card km-block-builder__menu km-prompt km-toolbar --docked' }, children: [String(attrs.title)] },
          { tag: 'img', attrs: { src: 'javascript:alert(1)' } },
          { tag: 'div', attrs: { onclick: 'window.__pwned = 1', style: 'color: red' }, children: ['<img src=x onerror="window.__pwned = 1">'] },
        ],
      },
    });
    registerBlockType({ name: 'acme/word', label: 'Word', render: { classes: () => 'one two' as unknown as string[] } });
    registerBlockType({
      name: 'acme/broken',
      label: 'Broken',
      render: {
        preview: () => {
          throw new Error('no');
        },
        classes: () => {
          throw new Error('no');
        },
      },
    });
    const builder = await mountBuilder('<!-- km:acme/card /-->\n<!-- km:acme/broken /-->\n<!-- km:acme/word /-->');
    const card = body(item(builder, 0));
    expect(card.querySelector('script, a, img, [onclick], [style]')).toBeNull();
    expect(card.querySelector('span.card')?.textContent).toBe('T');
    expect(card.querySelector('span.card')?.className).toBe('card');
    const names = (index: number) => Array.from(item(builder, index).classList);
    expect(names(0)).toEqual(expect.arrayContaining(['one', 'two']));
    expect(names(0).filter(name => name === 'km-prompt' || name === '--docked')).toEqual([]);
    // A string is not a list: no class of its letters.
    expect(names(2).filter(name => name.length === 1)).toEqual([]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('acme/word'))).toHaveLength(1);
    expect(card.textContent).toContain('<img src=x onerror=');
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
    expect(body(item(builder, 1)).textContent).toBe('Broken');
    expect(warn.mock.calls.filter(([message]) => String(message).includes('acme/broken'))).toHaveLength(1);
    warn.mockRestore();
  });
});

import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { userEvent } from 'vitest/browser';
import { emulateMedia, hasChromiumInput, nextFrame } from '../../../test/helpers/browser';
import { contentOf, focused, item, itemsOf, mountBuilder, p, registerFixtureBlockTypes, rootList, settle, status, texts } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { fr } from '../../labels/fr';

// Enter and Backspace across the blocks of <km-block-builder>, and its "/" menu.

beforeAll(registerFixtureBlockTypes);

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const typed = async (builder: Builder, keys: string) => {
  await userEvent.keyboard(keys);
  await settle(builder);
};
const put = async (builder: Builder, element: Element, at: 'start' | 'end') => {
  await editorOf(element).setFocus({ at });
  await settle(builder);
};
const values = (builder: Builder) => itemsOf(rootList(builder)).map(element => editorOf(element)?.value ?? element.dataset.type);
const focusedBlock = (builder: Builder) => itemsOf(rootList(builder)).findIndex(element => element.contains(focused()));
const text = (value: string, textType: string) => `<!-- km:paragraph {"textType":"${textType}"} -->\n${value}\n<!-- /km:paragraph -->`;

/** The color a system color (`CanvasText`, `HighlightText`) is in the page now. */
const systemColor = (name: string) => {
  const probe = Object.assign(document.createElement('span'), { textContent: 'x' });
  probe.style.color = name;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
};

describe('km-block-builder: Enter', () => {
  it.each(['plain', 'markdown', 'html'])('at the end of a %s block, makes a paragraph of that type after it and goes there', async textType => {
    const value = { plain: 'One', markdown: 'One', html: '<p>One</p>' }[textType] as string;
    const builder = await mountBuilder(`${text(value, textType)}\n${p('Next')}`);
    await put(builder, item(builder, 0), 'end');
    await typed(builder, '{Enter}');
    expect(itemsOf(rootList(builder)).length).toBe(3);
    expect(focusedBlock(builder)).toBe(1);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(editorOf(item(builder, 1)).type).toBe(textType);
    expect(editorOf(item(builder, 0)).value).toBe(value);
    expect(status(builder)).toBe('Paragraph added.');
    await typed(builder, 'more');
    expect(texts(builder)).toEqual(['One', 'more', 'Next']);
    // One change of the history each: the typing, then the Enter.
    await typed(builder, '{Control>}z{/Control}');
    await typed(builder, '{Control>}z{/Control}');
    expect(texts(builder)).toEqual(['One', 'Next']);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await typed(builder, '!');
    expect(texts(builder)[0]).toBe('One!');
  });

  it('stays the type’s: in a list of Markdown, and Shift-Enter', async () => {
    const builder = await mountBuilder(`${p('One')}\n${text('- item', 'markdown')}`);
    await put(builder, item(builder, 0), 'end');
    await typed(builder, '{Shift>}{Enter}{/Shift}Two');
    expect(itemsOf(rootList(builder)).length).toBe(2);
    expect(values(builder)[0]).toBe('One\nTwo');
    await put(builder, item(builder, 1), 'end');
    await typed(builder, '{Enter}two');
    expect(values(builder)[1]).toBe('- item\n- two');
  });
});

describe('km-block-builder: Backspace', () => {
  it('in an empty block, deletes it and goes to the end of the one before', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('')}\n${p('Three')}`);
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Backspace}');
    expect(texts(builder)).toEqual(['One', 'Three']);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    expect(status(builder)).toBe('Paragraph deleted.');
    await typed(builder, '!');
    expect(texts(builder)[0]).toBe('One!');
    await typed(builder, '{Control>}z{/Control}');
    await typed(builder, '{Control>}z{/Control}');
    expect(texts(builder)).toEqual(['One', '', 'Three']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
  });

  it('at the start of a block, joins it to the one before, of the same text type, with the caret where they meet', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Two')}`);
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Backspace}');
    expect(values(builder)).toEqual(['OneTwo']);
    expect(status(builder)).toBe('Paragraph: Two joined to the block before it.');
    await typed(builder, '-');
    expect(values(builder)).toEqual(['One-Two']);
    await typed(builder, '{Control>}z{/Control}');
    await typed(builder, '{Control>}z{/Control}');
    expect(values(builder)).toEqual(['One', 'Two']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await typed(builder, '>');
    expect(values(builder)).toEqual(['One', '>Two']);
    await typed(builder, '{Control>}z{/Control}');
    await typed(builder, '{Control>}{Shift>}z{/Shift}{/Control}');
    expect(values(builder)).toEqual(['One', '>Two']);
  });

  it('only moves the focus when the two cannot join', async () => {
    const builder = await mountBuilder(`${text('<p>One</p>', 'html')}\n${p('Two')}\n<!-- km:separator /-->\n${p('Four')}`);
    const before = builder.value;
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(before);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await put(builder, item(builder, 3), 'start');
    await typed(builder, '{Backspace}');
    expect(builder.value).toBe(before);
    expect(focused()).toBe(item(builder, 2));
  });

  it('stays the editor’s inside the text, on a selection, and in the first block', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Two')}`);
    await put(builder, item(builder, 0), 'start');
    await typed(builder, '{Backspace}');
    expect(values(builder)).toEqual(['One', 'Two']);
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Shift>}{ArrowRight}{/Shift}{Backspace}');
    expect(values(builder)).toEqual(['One', 'wo']);
    await typed(builder, '{End}{Backspace}');
    expect(values(builder)).toEqual(['One', 'w']);
  });

  it('nothing across blocks while readonly', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('')}`, 'readonly');
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Backspace}{Enter}');
    expect(itemsOf(rootList(builder)).length).toBe(2);
  });
});

// The "/" menu is ds-suggestions: its listbox is the list inside it, which tells the number of options in its own live region.
const menu = (builder: Builder) => builder.querySelector<HTMLElement>('.km-block-builder__slash [role="listbox"]');
const menuStatus = (builder: Builder) => builder.querySelector('.km-block-builder__slash .ds-suggestions__status')?.textContent ?? '';
const options = (builder: Builder) => Array.from(menu(builder)?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
const active = (builder: Builder) => options(builder).find(option => option.getAttribute('aria-selected') === 'true')?.textContent;

/** A builder with an empty block that has the focus. */
const empty = async (textType = 'plain') => {
  const builder = await mountBuilder(`${p('One')}\n${text('', textType)}`);
  await put(builder, item(builder, 1), 'end');
  return builder;
};

describe('km-block-builder: the "/" menu', () => {
  it('opens when "/" is typed in an empty block, as the listbox of the editor', async () => {
    const builder = await empty();
    await typed(builder, '/');
    const content = contentOf(item(builder, 1)) as HTMLElement;
    expect(options(builder).map(option => option.textContent)).toEqual(['Paragraph', 'Heading', 'Separator', 'Columns', 'Image', 'List', 'Quote', 'Code']);
    expect(menu(builder)?.getAttribute('role')).toBe('listbox');
    expect(menu(builder)?.getAttribute('aria-label')).toBe('Blocks to add');
    expect(content.getAttribute('role')).toBe('combobox');
    expect(content.getAttribute('aria-expanded')).toBe('true');
    expect(content.getAttribute('aria-controls')).toBe(menu(builder)?.id);
    expect(content.getAttribute('aria-activedescendant')).toBe(options(builder)[0].id);
    await expect.poll(() => menuStatus(builder)).toBe('8 blocks to add.');
    expect(focused()).toBe(content);
    await typed(builder, '{ArrowDown}{ArrowDown}');
    expect(active(builder)).toBe('Separator');
    expect(content.getAttribute('aria-activedescendant')).toBe(options(builder)[2].id);
    await typed(builder, '{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(active(builder)).toBe('Code');
  });

  it('filters by what is typed, and Enter puts the block chosen in the place of the empty one', async () => {
    const builder = await empty();
    await typed(builder, '/hea');
    expect(options(builder).map(option => option.textContent)).toEqual(['Heading']);
    await typed(builder, '{Enter}');
    expect(menu(builder)).toBeNull();
    expect(itemsOf(rootList(builder)).map(element => element.dataset.type)).toEqual(['paragraph', 'heading']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(contentOf(item(builder, 1))?.getAttribute('role')).toBe('textbox');
    expect(contentOf(item(builder, 1))?.hasAttribute('aria-expanded')).toBe(false);
    expect(status(builder)).toBe('Heading added.');
    await typed(builder, 'Title');
    expect(texts(builder)).toEqual(['One', 'Title']);
    await typed(builder, '{Control>}z{/Control}');
    await typed(builder, '{Control>}z{/Control}');
    expect(itemsOf(rootList(builder)).map(element => element.dataset.type)).toEqual(['paragraph', 'paragraph']);
    expect(texts(builder)).toEqual(['One', '/hea']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
  });

  it.runIf(hasChromiumInput)('in forced colors, the letters that match the filter are in the color of their option, active or not (Chromium)', async () => {
    await emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    onTestFinished(() => emulateMedia({ forcedColors: null, colorScheme: null }));
    // The styles of k-meleon alone: without the theme of dot-stash, which the tests load.
    const dotStash = document.querySelector<HTMLLinkElement>('link[href*="dot-stash"]');
    if (dotStash) dotStash.disabled = true;
    onTestFinished(() => {
      if (dotStash) dotStash.disabled = false;
    });
    const builder = await empty();
    await typed(builder, '/par');
    await expect.poll(() => options(builder).map(option => option.textContent)).toEqual(['Paragraph', 'Separator']);
    for (const option of options(builder)) {
      const mark = option.querySelector('.ds-suggestions__mark') as HTMLElement;
      // CanvasText (white in a dark theme) on Canvas, HighlightText on Highlight in the active option.
      expect(getComputedStyle(mark).color).toBe(systemColor(option.classList.contains('--active') ? 'HighlightText' : 'CanvasText'));
    }
  });

  it('Tab and a click choose too; a block without text takes the focus itself', async () => {
    const builder = await empty();
    await typed(builder, '/sep{Tab}');
    expect(item(builder, 1).dataset.type).toBe('separator');
    expect(focused()).toBe(item(builder, 1));
    const other = await empty();
    await typed(other, '/');
    await userEvent.click(options(other)[1]);
    await settle(other);
    expect(item(other, 1).dataset.type).toBe('heading');
    expect(focused()).toBe(contentOf(item(other, 1)));
  });

  it('Escape and a filter that matches nothing leave the text as text', async () => {
    const builder = await empty();
    await typed(builder, '/');
    await typed(builder, '{Escape}');
    expect(menu(builder)).toBeNull();
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await typed(builder, 'hea');
    expect(menu(builder)).toBeNull();
    expect(texts(builder)[1]).toBe('/hea');
    const other = await empty();
    await typed(other, '/xyz');
    expect(menu(other)).toBeNull();
    expect(contentOf(item(other, 1))?.getAttribute('role')).toBe('textbox');
    // Enter is then the block's again: a new paragraph after it.
    await typed(other, '{Enter}');
    expect(values(other)).toEqual(['One', '/xyz', '']);
    // A filter that matches again shows the menu again.
    const third = await empty();
    await typed(third, '/x');
    await typed(third, '{Backspace}');
    expect(options(third).length).toBe(8);
  });

  it('not in a text that has something before the "/", nor when "/" is what is left of another text', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('/x')}`);
    await put(builder, item(builder, 0), 'end');
    await typed(builder, '/');
    expect(menu(builder)).toBeNull();
    await put(builder, item(builder, 1), 'end');
    await typed(builder, '{Backspace}');
    expect(menu(builder)).toBeNull();
  });

  it('closes when the focus leaves the editor', async () => {
    const builder = await empty();
    await typed(builder, '/');
    await put(builder, item(builder, 0), 'end');
    expect(menu(builder)).toBeNull();
    expect(contentOf(item(builder, 1))?.getAttribute('role')).toBe('textbox');
  });

  it('has its texts in French', async () => {
    const builder = await empty();
    // The label of a block type of the page is the host's to translate.
    builder.labels = { ...fr, separator: 'Séparateur' };
    await settle(builder);
    await put(builder, item(builder, 1), 'end');
    await typed(builder, '/sép');
    await nextFrame();
    expect(options(builder).map(option => option.textContent)).toEqual(['Séparateur']);
    expect(menu(builder)?.getAttribute('aria-label')).toBe('Blocs à ajouter');
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { accessibleNode, hasAccessibilityTree, nextFrame } from '../../../test/helpers/browser';
import {
  choose,
  contentOf,
  focused,
  item,
  itemsOf,
  mountBuilder,
  p,
  registerFixtureBlockTypes,
  rootList,
  select,
  settle,
  status,
  texts,
  toolbarButton,
} from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { fr } from '../../labels/fr';

// The tools of <km-block-builder> besides its history: the settings panel of the selected block, the one formatting toolbar,
// and "+" before a block.

beforeAll(registerFixtureBlockTypes);

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const click = async (builder: Builder, element: Element | null) => {
  await userEvent.click(element as HTMLElement);
  await settle(builder);
};
const typed = async (builder: Builder, keys: string) => {
  await userEvent.keyboard(keys);
  await settle(builder);
};
const panel = (builder: Builder) => builder.querySelector<HTMLElement>(':scope > .km-block-builder__settings');
const field = <T extends HTMLElement = HTMLInputElement>(builder: Builder, name: string) => panel(builder)?.querySelector(`[data-setting="${name}"]`) as T;
const labelOf = (control: HTMLElement) => control.closest('.km-block-builder__field')?.querySelector('label')?.textContent;
const openSettings = async (builder: Builder, index: number) => {
  await select(builder, item(builder, index));
  await click(builder, toolbarButton(builder, 'settings'));
};
const image = (attrs = '') => `<!-- km:image ${attrs}/-->`;

describe('km-block-builder: the settings of a block', () => {
  it('opens beside the blocks from the toolbar, with a field per attribute; Escape goes back to the button', async () => {
    const builder = await mountBuilder(`${image('{"src":"/a.png"} ')}\n${p('After')}`);
    await openSettings(builder, 0);
    const dialog = panel(builder) as HTMLElement;
    expect([dialog.getAttribute('role'), dialog.getAttribute('aria-label')]).toEqual(['dialog', 'Settings of Image']);
    expect(toolbarButton(builder, 'settings')?.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.classList.contains('km-block-builder__settings--side')).toBe(true);
    // Beside the blocks, not over them.
    expect(dialog.getBoundingClientRect().left).toBeGreaterThanOrEqual(item(builder, 0).getBoundingClientRect().right);
    expect([labelOf(field(builder, 'src')), field(builder, 'src').value, field(builder, 'src').inputMode]).toEqual(['Image address', '/a.png', 'url']);
    expect(labelOf(field(builder, 'alt'))).toBe('Alternative text');
    expect(focused()).toBe(field(builder, 'src'));
    await typed(builder, '{Escape}');
    expect(panel(builder)).toBeNull();
    expect(focused()).toBe(toolbarButton(builder, 'settings'));
    await click(builder, toolbarButton(builder, 'settings'));
    await click(builder, panel(builder)!.querySelector('.km-block-builder__settings-close'));
    expect(panel(builder)).toBeNull();
    expect(focused()).toBe(toolbarButton(builder, 'settings'));
  });

  it('a committed field is one change of the history, not each key', async () => {
    const builder = await mountBuilder(image('{"src":"/a.png"} '));
    await openSettings(builder, 0);
    const alt = field(builder, 'alt');
    alt.focus();
    const inputs: string[] = [];
    builder.addEventListener('kmInput', event => event.target === builder && inputs.push(builder.value));
    await typed(builder, 'A cat');
    expect(inputs).toEqual([]);
    await typed(builder, '{Enter}');
    expect(inputs.length).toBe(1);
    expect(builder.value).toContain('"alt":"A cat"');
    expect(focused()).toBe(field(builder, 'alt'));
    await click(builder, builder.querySelector('[data-history="undo"]'));
    expect(builder.value).toBe(image('{"src":"/a.png"} '));
    expect(field(builder, 'alt').value).toBe('');
    await click(builder, builder.querySelector('[data-history="redo"]'));
    expect(field(builder, 'alt').value).toBe('A cat');
  });

  it('Mod-z in a field is the field’s own', async () => {
    const builder = await mountBuilder(`${p('One')}\n${image('{"src":"/a.png"} ')}`);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveDown'));
    await openSettings(builder, 0);
    field(builder, 'alt').focus();
    await typed(builder, 'abc{Control>}z{/Control}');
    expect(itemsOf(rootList(builder))[0].dataset.type).toBe('image');
  });

  it('refuses an unsafe URL, and shows why', async () => {
    const builder = await mountBuilder(image('{"src":"/a.png"} '));
    await openSettings(builder, 0);
    const src = field(builder, 'src');
    await userEvent.fill(src, 'javascript:alert(1)');
    await typed(builder, '{Tab}');
    expect(builder.value).toBe(image('{"src":"/a.png"} '));
    expect(field(builder, 'src').getAttribute('aria-invalid')).toBe('true');
    const error = panel(builder)!.querySelector('.km-block-builder__field-error') as HTMLElement;
    expect(error.textContent).toBe('This URL is not allowed: use http, https, mailto, tel, or a relative address.');
    expect(field(builder, 'src').getAttribute('aria-describedby')).toBe(error.id);
    // Told once, by the live region of the builder: not by an alert too.
    expect(status(builder)).toBe(error.textContent);
    expect(builder.querySelector('[role="alert"]')).toBeNull();
    if (hasAccessibilityTree) expect((await accessibleNode(`#${field(builder, 'src').id}`))?.properties.invalid).toBe('true');
    await userEvent.fill(field(builder, 'src'), 'https://example.com/b.png');
    await typed(builder, '{Tab}');
    expect(builder.value).toContain('https://example.com/b.png');
    expect(panel(builder)!.querySelector('.km-block-builder__field-error')).toBeNull();
  });

  it('a choice of an enumeration; the text of labels and values is never markup', async () => {
    const builder = await mountBuilder(`<!-- km:heading {"level":3} -->\n<img src=x onerror=alert(1)>\n<!-- /km:heading -->`);
    builder.labels = { level: '<b>Level</b>' };
    await settle(builder);
    await openSettings(builder, 0);
    const level = field<HTMLSelectElement>(builder, 'level');
    expect(labelOf(level)).toBe('<b>Level</b>');
    expect(Array.from(level.options).map(option => option.textContent)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(panel(builder)!.querySelector('b, img')).toBeNull();
    await userEvent.selectOptions(level, '4');
    await settle(builder);
    expect(builder.value).toContain('"level":4');
  });

  it('follows the selected block; a block without settings has an unavailable button', async () => {
    const builder = await mountBuilder(`${image('{"src":"/a.png"} ')}\n<!-- km:separator /-->`);
    await openSettings(builder, 0);
    await select(builder, item(builder, 1));
    expect(toolbarButton(builder, 'settings')?.getAttribute('aria-disabled')).toBeNull();
    expect(panel(builder)?.textContent).toContain('This block has no settings.');
    await click(builder, toolbarButton(builder, 'settings'));
    expect(panel(builder)).toBeNull();
    expect(toolbarButton(builder, 'settings')?.getAttribute('aria-disabled')).toBe('true');
    // Playwright does not click what aria-disabled says is unavailable: the button is told to click itself.
    toolbarButton(builder, 'settings')!.click();
    await settle(builder);
    expect(panel(builder)).toBeNull();
  });

  it('changes the text type of a text block, as one change', async () => {
    const builder = await mountBuilder(p('A *star*'));
    await openSettings(builder, 0);
    const type = field<HTMLSelectElement>(builder, 'textType');
    expect(labelOf(type)).toBe('Text type');
    expect(Array.from(type.options).map(option => option.value)).toEqual(['plain', 'markdown', 'html']);
    await userEvent.selectOptions(type, 'html');
    await expect.poll(() => builder.value).toContain('"textType":"html"');
    await settle(builder);
    expect(builder.value).toContain('<p>A *star*</p>');
    expect(editorOf(item(builder, 0)).type).toBe('html');
    expect(focused()).toBe(field(builder, 'textType'));
    await click(builder, builder.querySelector('[data-history="undo"]'));
    await expect.poll(() => editorOf(item(builder, 0)).type).toBe('plain');
    expect(builder.value).toBe(p('A *star*'));
    await expect.poll(() => editorOf(item(builder, 0)).value).toBe('A *star*');
    await click(builder, builder.querySelector('[data-history="redo"]'));
    await expect.poll(() => editorOf(item(builder, 0)).value).toBe('<p>A *star*</p>');
  });

  it('a change of text type that loses content asks first; refused, nothing changes', async () => {
    const builder = await mountBuilder(`<!-- km:paragraph {"textType":"markdown"} -->\n# Title\n<!-- /km:paragraph -->`);
    const value = builder.value;
    let prompts = 0;
    builder.addEventListener('kmPrompt', event => {
      prompts++;
      event.preventDefault();
      (event as CustomEvent).detail.cancel();
    });
    await openSettings(builder, 0);
    await userEvent.selectOptions(field<HTMLSelectElement>(builder, 'textType'), 'plain');
    await expect.poll(() => prompts).toBe(1);
    await settle(builder);
    expect(builder.value).toBe(value);
    expect(field<HTMLSelectElement>(builder, 'textType').value).toBe('markdown');
  });

  it('nothing while readonly; in French', async () => {
    const builder = await mountBuilder(image('{"src":"/a.png"} '));
    await openSettings(builder, 0);
    builder.labels = { ...fr, image: 'Image', alt: 'Texte de remplacement' };
    await settle(builder);
    expect(panel(builder)?.getAttribute('aria-label')).toBe('Réglages de Image');
    expect(labelOf(field(builder, 'alt'))).toBe('Texte de remplacement');
    expect(toolbarButton(builder, 'settings')?.getAttribute('aria-label')).toBe('Réglages du bloc');
    builder.setAttribute('readonly', '');
    await settle(builder);
    expect(panel(builder)).toBeNull();
  });
});

describe('km-block-builder: the formatting toolbar', () => {
  const formats = (builder: Builder) => Array.from(builder.querySelectorAll<HTMLKmToolbarElement>('km-toolbar'));
  const bold = (builder: Builder) => builder.querySelector<HTMLElement>('km-toolbar [data-command="bold"]');

  it('one for all the blocks, connected to the editor of the selected one, without undo and redo of its own', async () => {
    const builder = await mountBuilder(`<!-- km:paragraph {"textType":"markdown"} -->\none\n<!-- /km:paragraph -->\n${p('two')}\n<!-- km:separator /-->`);
    expect(formats(builder).length).toBe(1);
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await settle(builder);
    await expect.poll(() => bold(builder)).not.toBeNull();
    expect(formats(builder)[0].editor).toBe(editorOf(item(builder, 0)));
    expect(builder.querySelector('km-toolbar [data-command="undo"], km-toolbar [data-command="redo"]')).toBeNull();
    await userEvent.keyboard('{Shift>}{Home}{/Shift}');
    await nextFrame();
    await click(builder, bold(builder));
    expect(editorOf(item(builder, 0)).value).toBe('**one**');
    expect(focused()).toBe(contentOf(item(builder, 0)));
    // The command is a change of the history of the builder.
    await typed(builder, '{Control>}z{/Control}');
    expect(editorOf(item(builder, 0)).value).toBe('one');
    // A plain text block has no command but undo and redo: the toolbar is not shown. Neither for a block without text.
    await editorOf(item(builder, 1)).setFocus({ at: 'end' });
    await settle(builder);
    await expect.poll(() => formats(builder)[0].hasAttribute('hidden')).toBe(true);
    await select(builder, item(builder, 2));
    expect(formats(builder)[0].editor).toBeUndefined();
  });

  it('Alt+F10 goes to the toolbar of the block, again to the formatting one; Escape back to the editor', async () => {
    const builder = await mountBuilder(`<!-- km:paragraph {"textType":"markdown"} -->\none\n<!-- /km:paragraph -->`);
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await settle(builder);
    await expect.poll(() => bold(builder)).not.toBeNull();
    await typed(builder, '{Alt>}{F10}{/Alt}');
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    await typed(builder, '{Alt>}{F10}{/Alt}');
    expect(focused()?.closest('km-toolbar')).toBe(formats(builder)[0]);
    await typed(builder, '{Alt>}{F10}{/Alt}');
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    await typed(builder, '{Alt>}{F10}{/Alt}');
    await typed(builder, '{Escape}');
    expect(focused()).toBe(contentOf(item(builder, 0)));
  });

  it('is not there while readonly or disabled', async () => {
    const builder = await mountBuilder(`<!-- km:paragraph {"textType":"markdown"} -->\none\n<!-- /km:paragraph -->`, 'readonly');
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await settle(builder);
    expect(formats(builder)).toEqual([]);
  });
});

describe('km-block-builder: "+" before a block', () => {
  it('by the keyboard, from the toolbar of the block', async () => {
    const builder = await mountBuilder(p('One'));
    await select(builder, item(builder, 0));
    await typed(builder, '{Alt>}{F10}{/Alt}');
    const button = toolbarButton(builder, 'insertBefore') as HTMLElement;
    expect(button.getAttribute('aria-label')).toBe('Add a block before');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    button.focus();
    await typed(builder, '{Enter}');
    await choose(builder, 'Paragraph');
    await typed(builder, 'Zero');
    expect(texts(builder)).toEqual(['Zero', 'One']);
    expect(status(builder)).toBe('Paragraph added.');
  });
});

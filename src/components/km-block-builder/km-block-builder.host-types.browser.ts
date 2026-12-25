// Types of a page under the names of base blocks (KM-33), registered before the builder: each gets the builder's defaults, and
// nothing of the base block of its name, which would misread its attributes and content. A file of its own: its page keeps
// these types in its registry.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { contentOf, item, itemsOf, mountBuilder, p, rootList, select, settle, status, toolbarButton } from '../../../test/helpers/block-builder';
import { nextFrame } from '../../../test/helpers/browser';
import { defineBlockType, getBlockTypeRegistry, renderBlocksToHtml } from '../../core/blocks';

beforeAll(() => {
  const registry = getBlockTypeRegistry();
  for (const type of [
    { name: 'image', label: 'Media', attrs: { url: { type: 'string', format: 'url', default: '' } } },
    { name: 'columns', label: 'Table', container: { types: ['column'] } },
    { name: 'column', label: 'Cell', parents: ['columns'], text: { defaultType: 'plain' } },
    { name: 'code', label: 'Embed', text: { defaultType: 'markdown' } },
    { name: 'heading', label: 'Banner', text: { defaultType: 'plain' } },
  ] as const)
    registry.register(defineBlockType(type));
});

const wrap = (name: string, content: string) => `<!-- km:${name} -->\n${content}\n<!-- /km:${name} -->`;
const VALUE = ['<!-- km:image {"url":"/hero.png"} /-->', wrap('columns', `${wrap('column', 'a')}\n${wrap('column', 'b')}`), wrap('code', '**b**'), wrap('heading', 'T')].join('\n');

describe('a type of the page under the name of a base one', () => {
  it('is drawn as any type of the page, and keeps its attributes', async () => {
    const builder = await mountBuilder(VALUE);
    const body = (index: number) => item(builder, index).querySelector(':scope > .km-block-builder__body') as HTMLElement;
    expect(body(0).textContent).toBe('Media');
    const table = itemsOf(item(builder, 1).querySelector('ds-sortable'));
    expect(item(builder, 1).querySelector('.km-block-builder__list--horizontal')).toBeNull();
    expect(table.map(cell => cell.getAttribute('aria-label'))).toEqual(['Cell: a', 'Cell: b']);
    expect(item(builder, 2).querySelector('km-editor')?.hasAttribute('spellcheck')).toBe(false);
    expect(item(builder, 2).classList.contains('--code')).toBe(false);
    expect(builder.value).toBe(VALUE);
  });

  it('a block of it is deleted as any other: no column keeps its content for another', async () => {
    const builder = await mountBuilder(VALUE);
    await select(builder, itemsOf(item(builder, 1).querySelector('ds-sortable'))[0]);
    expect(toolbarButton(builder, 'delete')?.getAttribute('aria-disabled')).toBeNull();
    await userEvent.click(toolbarButton(builder, 'delete') as HTMLElement);
    await settle(builder);
    expect(builder.value).toContain(wrap('columns', wrap('column', 'b')));
    await select(builder, item(builder, 1));
    // No number of columns to set: it is not the base `columns`.
    expect(toolbarButton(builder, 'settings')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('takes no file: the upload is not called, and the user is told', async () => {
    const builder = await mountBuilder('<!-- km:image /-->');
    const upload = vi.fn(async () => '/a.png');
    builder.upload = upload;
    await nextFrame();
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
    item(builder, 0).dispatchEvent(drop);
    await settle(builder);
    expect(drop.defaultPrevented).toBe(true);
    expect(upload).not.toHaveBeenCalled();
    expect(status(builder)).toBe('Images cannot be added here.');
    expect(itemsOf(rootList(builder))).toHaveLength(1);
  });

  it('is written to static HTML as any type of the page', async () => {
    const { html, losses } = await renderBlocksToHtml(VALUE);
    expect(html).toContain('<div class="km-block-heading">');
    expect(html).not.toContain('km-columns');
    expect(losses).toContainEqual({ kind: 'block', name: 'image', count: 1 });
  });

  it('a heading of the page: "/" offers it by its label; Enter splits it, Shift-Enter is its editor’s line', async () => {
    const builder = await mountBuilder(p(''));
    await (item(builder, 0).querySelector('km-editor') as HTMLKmEditorElement).setFocus();
    await userEvent.keyboard('/');
    await settle(builder);
    await userEvent.keyboard('Banner{Enter}');
    await settle(builder);
    await expect.poll(() => document.activeElement === contentOf(item(builder, 0))).toBe(true);
    await userEvent.keyboard('xy{ArrowLeft}{Shift>}{Enter}{/Shift}');
    await settle(builder);
    expect(builder.value).toBe(wrap('heading', 'x\ny'));
    await userEvent.keyboard('z{ArrowLeft}{Enter}');
    await settle(builder);
    // The line end beside the split goes with it.
    expect(builder.value).toBe(`${wrap('heading', 'x')}\n${wrap('heading', 'zy')}`);
  });
});

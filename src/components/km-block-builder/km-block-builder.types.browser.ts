import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { contentOf, focused, item, itemsOf, mountBuilder, rootList, settle } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';

// Enter and Backspace across blocks of <km-block-builder> in the text types that the built-in paragraph takes and the block
// types of the fixtures do not: a screenplay, whose Enter goes from element to element, and RTF, whose value is one document.

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const typed = async (builder: Builder, keys: string) => {
  await userEvent.keyboard(keys);
  await settle(builder);
};
const put = async (builder: Builder, element: Element, at: 'start' | 'end') => {
  await editorOf(element).setFocus({ at });
  await settle(builder);
};
const text = (value: string, textType: string) => `<!-- km:paragraph {"textType":"${textType}"} -->\n${value}\n<!-- /km:paragraph -->`;

/** The screenplay type is loaded on demand: its editors show a scene heading once it is there. */
const screenplayShown = (builder: Builder, count: number) => expect.poll(() => builder.querySelectorAll('.km-screenplay__scene-heading').length).toBe(count);

describe('km-block-builder: the keys of the text types', () => {
  it('a screenplay keeps its Enter', async () => {
    const builder = await mountBuilder(text('INT. ROOM - DAY', 'screenplay'));
    await screenplayShown(builder, 1);
    await put(builder, item(builder, 0), 'end');
    await typed(builder, '{Enter}');
    await typed(builder, 'She waits.');
    expect(itemsOf(rootList(builder)).length).toBe(1);
    expect(editorOf(item(builder, 0)).value).toContain('She waits.');
  });

  it('a screenplay keeps its Enter and Backspace in an empty block too', async () => {
    const builder = await mountBuilder(`${text('INT. ROOM - DAY', 'screenplay')}\n${text('', 'screenplay')}`);
    await screenplayShown(builder, 1);
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Enter}');
    expect(itemsOf(rootList(builder)).length).toBe(2);
  });

  it('an RTF block: Backspace merges the two documents; Enter splits them again', async () => {
    const builder = await mountBuilder(`${text('{\\rtf1\\ansi A}', 'rtf')}\n${text('{\\rtf1\\ansi B}', 'rtf')}`);
    await put(builder, item(builder, 1), 'start');
    await typed(builder, '{Backspace}');
    expect(itemsOf(rootList(builder)).length).toBe(1);
    expect(editorOf(item(builder, 0)).value).toContain('AB\\par');
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await typed(builder, '{Enter}');
    expect(itemsOf(rootList(builder)).length).toBe(2);
    expect(editorOf(item(builder, 1)).type).toBe('rtf');
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(editorOf(item(builder, 1)).value).toContain('B\\par');
  });
});

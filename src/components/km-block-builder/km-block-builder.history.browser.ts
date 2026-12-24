import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { clipboardEvent, mount, nextFrame } from '../../../test/helpers/browser';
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

// The history of <km-block-builder>: undo and redo of every change, typing runs included, by the keys, the buttons above the
// blocks and the methods; where the focus goes; and what the editors show afterwards.

beforeAll(registerFixtureBlockTypes);

const THREE = [p('One'), p('Two'), p('Three')].join('\n');
const COLUMNS = `<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- /km:columns -->`;

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const undo = async (builder: Builder) => {
  await userEvent.keyboard('{Control>}z{/Control}');
  await settle(builder);
};
const redo = async (builder: Builder) => {
  await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await settle(builder);
};
const click = async (builder: Builder, element: Element | null) => {
  await userEvent.click(element as HTMLElement);
  await settle(builder);
};
const history = (builder: Builder, direction: 'undo' | 'redo') => builder.querySelector<HTMLElement>(`[data-history="${direction}"]`) as HTMLElement;
const type = async (builder: Builder, element: Element, text: string, at: 'start' | 'end' = 'end') => {
  await editorOf(element).setFocus({ at });
  await nextFrame();
  await userEvent.keyboard(text);
  await settle(builder);
};
/** What the block that has the focus, or holds it, shows. */
const focusedText = () => focused()?.closest('.km-block-builder__block')?.querySelector('.km-editor__content')?.textContent;

describe('km-block-builder: undo and redo', () => {
  it('takes back typing, moves and typing again in the order they were made, and makes them again', async () => {
    const builder = await mountBuilder(THREE);
    const inputs: string[] = [];
    builder.addEventListener('kmInput', event => event.target === builder && inputs.push(builder.value));
    await type(builder, item(builder, 0), '!');
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveDown'));
    await type(builder, item(builder, 0), '?');
    expect(texts(builder)).toEqual(['Two?', 'One!', 'Three']);
    await undo(builder);
    expect(texts(builder)).toEqual(['Two', 'One!', 'Three']);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    expect(status(builder)).toBe('Undone: Paragraph: Two.');
    await undo(builder);
    expect(texts(builder)).toEqual(['One!', 'Two', 'Three']);
    expect(focused()).toBe(item(builder, 0));
    await undo(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(builder.value).toBe(THREE);
    // The caret is where it was before the typing.
    await userEvent.keyboard('*');
    await settle(builder);
    expect(texts(builder)[0]).toBe('One*');
    await undo(builder);
    expect(builder.value).toBe(THREE);
    await redo(builder);
    expect(texts(builder)).toEqual(['One*', 'Two', 'Three']);
    expect(status(builder)).toBe('Redone: Paragraph: One*.');
    await userEvent.keyboard('+');
    await settle(builder);
    expect(texts(builder)[0]).toBe('One*+');
    expect(inputs.at(-1)).toContain('One*+');
  });

  it('interleaved: type, move, type, undo, undo, redo, type', async () => {
    const builder = await mountBuilder(THREE);
    await type(builder, item(builder, 2), 'a');
    await select(builder, item(builder, 2));
    await click(builder, toolbarButton(builder, 'moveUp'));
    await type(builder, item(builder, 1), 'b');
    expect(texts(builder)).toEqual(['One', 'Threeab', 'Two']);
    await undo(builder);
    await undo(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Threea']);
    await redo(builder);
    expect(texts(builder)).toEqual(['One', 'Threea', 'Two']);
    await type(builder, item(builder, 0), 'c');
    // What was undone and not redone is gone.
    await redo(builder);
    expect(texts(builder)).toEqual(['Onec', 'Threea', 'Two']);
    for (let step = 0; step < 4; step++) await undo(builder);
    expect(builder.value).toBe(THREE);
    for (let step = 0; step < 4; step++) await redo(builder);
    expect(texts(builder)).toEqual(['Onec', 'Threea', 'Two']);
  });

  it('a deleted block, and one moved into a column, come back with their text; their new editors go on in the history', async () => {
    const builder = await mountBuilder(`${p('One')}\n${COLUMNS}`);
    await type(builder, item(builder, 0), ' more');
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    expect(itemsOf(rootList(builder)).length).toBe(1);
    await undo(builder);
    expect(texts(builder)[0]).toBe('One more');
    expect(focused()).toBe(item(builder, 0));
    await undo(builder);
    expect(texts(builder)[0]).toBe('One');
    await redo(builder);
    expect(texts(builder)[0]).toBe('One more');
    // Into the second column: its editor is made anew there.
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveTo'));
    await choose(builder, 'Column 2 of Columns 1');
    expect(builder.value).toContain(`<!-- km:column -->\n${p('One more')}\n<!-- /km:column -->\n<!-- /km:columns -->`);
    await undo(builder);
    expect(texts(builder)[0]).toBe('One more');
    await undo(builder);
    expect(builder.value).toBe(`${p('One')}\n${COLUMNS}`);
    expect(contentOf(item(builder, 0))?.textContent).toBe('One');
    await redo(builder);
    await redo(builder);
    expect(builder.value).toContain(`<!-- km:column -->\n${p('One more')}\n<!-- /km:column -->\n<!-- /km:columns -->`);
  });

  it('keeps the markup of each text as it was written', async () => {
    const value = `<!-- km:paragraph {"textType":"markdown"} -->\nSome __bold__\n<!-- /km:paragraph -->`;
    const builder = await mountBuilder(value);
    await type(builder, item(builder, 0), '!');
    await undo(builder);
    expect(builder.value).toBe(value);
    expect(editorOf(item(builder, 0)).value).toBe('Some __bold__');
  });

  it('a pause, or the caret moved, starts another change of typing', async () => {
    const builder = await mountBuilder(p(''));
    await type(builder, item(builder, 0), 'abc');
    await userEvent.keyboard('{ArrowLeft}x');
    await settle(builder);
    await new Promise(resolve => setTimeout(resolve, 600));
    await userEvent.keyboard('y');
    await settle(builder);
    expect(texts(builder)).toEqual(['abxyc']);
    await undo(builder);
    expect(texts(builder)).toEqual(['abxc']);
    await userEvent.keyboard('-');
    await settle(builder);
    // The caret was back where it was.
    expect(texts(builder)).toEqual(['abx-c']);
    await undo(builder);
    await undo(builder);
    expect(texts(builder)).toEqual(['abc']);
    await undo(builder);
    expect(texts(builder)).toEqual(['']);
  });

  it('has its buttons above the blocks: unavailable with nothing to do; a pointer takes the focus to the block', async () => {
    const builder = await mountBuilder(THREE);
    const toolbar = history(builder, 'undo').parentElement as HTMLElement;
    expect([toolbar.getAttribute('role'), toolbar.getAttribute('aria-label')]).toEqual(['toolbar', 'History']);
    expect([history(builder, 'undo'), history(builder, 'redo')].map(button => button.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    expect([builder.canUndo, builder.canRedo]).toEqual([false, false]);
    const changes: unknown[] = [];
    builder.addEventListener('kmHistoryChange', event => changes.push((event as CustomEvent).detail));
    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'duplicate'));
    expect(history(builder, 'undo').hasAttribute('aria-disabled')).toBe(false);
    expect([builder.canUndo, builder.canRedo]).toEqual([true, false]);
    await click(builder, history(builder, 'undo'));
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(focused()).toBe(item(builder, 1));
    await click(builder, history(builder, 'redo'));
    expect(texts(builder)).toEqual(['One', 'Two', 'Two', 'Three']);
    expect(focused()).toBe(item(builder, 2));
    expect(changes).toEqual([
      { canUndo: true, canRedo: false },
      { canUndo: false, canRedo: true },
      { canUndo: true, canRedo: false },
    ]);
  });

  it('a button used with the keyboard keeps the focus; the arrows go between the two', async () => {
    const builder = await mountBuilder(THREE);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    history(builder, 'undo').focus();
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(focused()).toBe(history(builder, 'undo'));
    await userEvent.keyboard('{ArrowRight}');
    await settle(builder);
    expect(focused()).toBe(history(builder, 'redo'));
    expect(history(builder, 'redo').tabIndex).toBe(0);
    await userEvent.keyboard(' ');
    await settle(builder);
    expect(texts(builder)).toEqual(['Two', 'Three']);
    expect(focused()).toBe(history(builder, 'redo'));
    // The keys of the history work from a button too, which keeps the focus.
    await userEvent.keyboard('{Control>}z{/Control}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(focused()).toBe(history(builder, 'redo'));
  });

  it('by code: undo() and redo() say whether they did, and take no focus from the page', async () => {
    const builder = await mountBuilder(THREE);
    expect(await builder.undo()).toBe(false);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    const outside = document.createElement('button');
    builder.after(outside);
    outside.focus();
    await settle(builder);
    const changes: string[] = [];
    builder.addEventListener('kmChange', () => changes.push(builder.value));
    expect(await builder.undo()).toBe(true);
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(focused()).toBe(outside);
    expect(changes).toEqual([THREE]);
    expect(await builder.redo()).toBe(true);
    expect(await builder.redo()).toBe(false);
  });

  it('a value set by code starts a new history', async () => {
    const builder = await mountBuilder(THREE);
    await type(builder, item(builder, 0), '!');
    builder.value = builder.value.replace('Two', 'Zwei');
    await settle(builder);
    expect([builder.canUndo, history(builder, 'undo').getAttribute('aria-disabled')]).toEqual([false, 'true']);
    // The editor kept is not undone either: its history is the builder's.
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await undo(builder);
    expect(texts(builder)).toEqual(['One!', 'Zwei', 'Three']);
  });

  it('nothing while readonly or disabled, but by code', async () => {
    const builder = await mountBuilder(THREE);
    await type(builder, item(builder, 0), '!');
    builder.setAttribute('readonly', '');
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__bar')).toBeNull();
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await undo(builder);
    expect(texts(builder)[0]).toBe('One!');
    expect(await builder.undo()).toBe(true);
    await settle(builder);
    expect(texts(builder)[0]).toBe('One');
  });

  it('has its texts in French', async () => {
    const builder = await mountBuilder(THREE);
    builder.labels = fr;
    await settle(builder);
    expect([history(builder, 'undo'), history(builder, 'redo')].map(button => button.getAttribute('aria-label'))).toEqual(['Annuler', 'Rétablir']);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    await click(builder, history(builder, 'undo'));
    expect(status(builder).replace(/\s/g, ' ')).toBe('Annulé : Paragraphe : One.');
    expect(focusedText()).toBe('One');
  });
});

describe('km-block-builder: one history, whatever makes the change', () => {
  const markdown = (text: string) => `<!-- km:paragraph {"textType":"markdown"} -->\n${text}\n<!-- /km:paragraph -->`;
  const clipboard = (builder: Builder, name: 'cut' | 'paste', text = '') => {
    const clipboardData = new DataTransfer();
    if (text) clipboardData.setData('text/plain', text);
    contentOf(item(builder, 0))?.dispatchEvent(clipboardEvent(name, clipboardData));
  };
  const value = (builder: Builder) => editorOf(item(builder, 0)).value;

  it('a paste is a step of its own: what is typed after it does not join it', async () => {
    const builder = await mountBuilder(p('x'));
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await nextFrame();
    clipboard(builder, 'paste', ' PASTED');
    await userEvent.keyboard('typed');
    await settle(builder);
    expect(value(builder)).toBe('x PASTEDtyped');
    await undo(builder);
    expect(value(builder)).toBe('x PASTED');
    await undo(builder);
    expect(value(builder)).toBe('x');
  });

  it('so is a cut', async () => {
    const builder = await mountBuilder(p('abc'));
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await nextFrame();
    await userEvent.keyboard('{Control>}a{/Control}');
    clipboard(builder, 'cut');
    await userEvent.keyboard('new');
    await settle(builder);
    expect(value(builder)).toBe('new');
    await undo(builder);
    expect(value(builder)).toBe('');
    await undo(builder);
    expect(value(builder)).toBe('abc');
  });

  it('so is a command of the formatting toolbar', async () => {
    const builder = await mountBuilder(markdown('abc'));
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    const list = () => builder.querySelector<HTMLElement>(':scope > .km-block-builder__bar km-toolbar [data-command="bullet-list"]');
    await expect.poll(list).not.toBeNull();
    await click(builder, list());
    await userEvent.keyboard('def');
    await settle(builder);
    expect(value(builder)).toBe('- abcdef');
    await undo(builder);
    expect(value(builder)).toBe('- abc');
    await undo(builder);
    expect(value(builder)).toBe('abc');
  });

  it('on a layout without Latin letters, Ctrl and the key of Z take back the last change, not the last one of the editor', async () => {
    const builder = await mountBuilder(`${p('one')}\n${p('two')}`);
    await type(builder, item(builder, 0), 'A');
    await type(builder, item(builder, 1), 'B');
    await type(builder, item(builder, 0), 'C');
    await editorOf(item(builder, 1)).setFocus({ at: 'end' });
    await nextFrame();
    // Russian: the key of Z writes "я".
    const press = async () => {
      focused()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'я', code: 'KeyZ', keyCode: 90, ctrlKey: true, bubbles: true, cancelable: true }));
      await settle(builder);
    };
    await press();
    expect(texts(builder)).toEqual(['oneA', 'twoB']);
    await press();
    expect(texts(builder)).toEqual(['oneA', 'two']);
    await redo(builder);
    expect(texts(builder)).toEqual(['oneA', 'twoB']);
  });

  it('the editors of a host that keeps the history have none of their own: no exec(), no keys, no undo of the browser', async () => {
    const builder = await mountBuilder(p('one'));
    await type(builder, item(builder, 0), '!');
    expect(await editorOf(item(builder, 0)).exec('undo')).toBe(false);
    expect(value(builder)).toBe('one!');

    // The same editor out of a builder, so that nothing takes its keys before it.
    const editor = await mount<HTMLKmEditorElement>('<km-editor data-km-history="host"></km-editor>');
    await editor.setFocus();
    await userEvent.keyboard('typed');
    await userEvent.keyboard('{Control>}z{/Control}');
    const content = editor.querySelector('.km-editor__content') as HTMLElement;
    const native = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true });
    content.dispatchEvent(native);
    await nextFrame();
    expect(native.defaultPrevented).toBe(true);
    expect(editor.value).toBe('typed');
  });
});

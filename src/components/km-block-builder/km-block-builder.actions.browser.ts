import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { PromptDetail } from '../../core';
import { mouse, nextFrame } from '../../../test/helpers/browser';
import {
  choose,
  contentOf,
  focused,
  item,
  itemsOf,
  menuLabels,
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
import { setBlockRenderer } from './renderers';

beforeAll(registerFixtureBlockTypes);

const THREE = `${p('One')}\n${p('Two')}\n${p('Three')}`;
const COLUMNS = `<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n<!-- km:separator /-->\n<!-- /km:column -->\n<!-- /km:columns -->`;
const OPAQUE = '<!-- km:acme/x -->\n<img src=x onerror="window.__opaque = 1">\n<!-- /km:acme/x -->';

const editorOf = (element: HTMLElement) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const keysOf = (list: Element | null) => itemsOf(list).map(element => element.dataset.key);
const typesOf = (list: Element | null) => itemsOf(list).map(element => element.dataset.type);
const click = async (builder: Builder, element: HTMLElement | null) => {
  if (!element) throw new Error('nothing to click');
  await userEvent.click(element);
  await settle(builder);
};
/** The point of an element at a share of its width and of its height. */
const point = (element: Element, shareX = 0.5, shareY = 0.5) => {
  const box = element.getBoundingClientRect();
  return [box.left + box.width * shareX, box.top + box.height * shareY] as const;
};
const inputsOf = (builder: Builder) => {
  const values: string[] = [];
  builder.addEventListener('kmInput', event => {
    if (event.target === builder) values.push((event as CustomEvent<{ value: string }>).detail.value);
  });
  return values;
};

const describeNode = (node: unknown) => (node instanceof Element ? `${node.localName}.${String(node.className).split(' ')[0]}` : String(node));

const watch = () => {
  const log: string[] = [];
  const start = performance.now();
  const push = (text: string) => log.push(`${Math.round(performance.now() - start)} ${text}`);
  const names = ['pointermove', 'mousemove', 'pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture', 'gotpointercapture', 'focusin', 'focusout', 'orderChange', 'selectstart', 'dragstart', 'scroll'];
  const listener = (event: Event) => push(`${event.type} ${describeNode(event.target)} ${(event as PointerEvent).clientX ?? ''},${(event as PointerEvent).clientY ?? ''}`);
  for (const name of names) window.addEventListener(name, listener, true);
  const observer = new MutationObserver(records => {
    for (const record of records)
      for (const node of record.removedNodes) if (node instanceof Element && !/ds-sortable__(status|instructions)/.test(String(node.className))) push(`removed ${describeNode(node)} from ${describeNode(record.target)}`);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    log,
    push,
    stop: () => {
      for (const name of names) window.removeEventListener(name, listener, true);
      observer.disconnect();
    },
  };
};

describe('km-block-builder: the keyboard', () => {
  it('Tab reaches the first block; Up, Down, Home and End go from block to block, nested ones included, in reading order', async () => {
    const builder = await mountBuilder(`${p('Top')}\n${COLUMNS}\n<!-- km:separator /-->`);
    const before = document.createElement('button');
    before.textContent = 'before';
    builder.before(before);
    before.focus();
    await userEvent.tab();
    // The history of the builder comes first, above the blocks: one stop.
    expect(focused()?.getAttribute('aria-label')).toBe('Undo');
    await userEvent.tab();
    await settle(builder);
    expect(focused()).toBe(item(builder, 0));
    const order: (string | undefined)[] = [];
    for (let step = 0; step < 6; step++) {
      await userEvent.keyboard('{ArrowDown}');
      await settle(builder);
      order.push((focused() as HTMLElement).dataset.type);
    }
    expect(order).toEqual(['columns', 'column', 'paragraph', 'column', 'separator', 'separator']);
    await userEvent.keyboard('{Home}');
    expect(focused()).toBe(item(builder, 0));
    await userEvent.keyboard('{End}');
    await settle(builder);
    expect(focused()).toBe(item(builder, 2));
    await userEvent.keyboard('{ArrowUp}');
    expect((focused() as HTMLElement).dataset.type).toBe('separator');
    expect((focused() as HTMLElement).closest('.km-block-builder__block--container, .--container')).not.toBeNull();
  });

  it('Tab goes from a block into its editor; Escape goes back to the block', async () => {
    const builder = await mountBuilder(THREE);
    await select(builder, item(builder, 0));
    await userEvent.tab();
    // The stop of the toolbar (its first button, disabled but reached, as in a toolbar), then the editor.
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    await userEvent.tab();
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('{Escape}');
    await settle(builder);
    expect(focused()).toBe(item(builder, 0));
  });

  it('Down at the last line of an editor goes to the start of the next one; Up at its first line, to the end of the previous one', async () => {
    const builder = await mountBuilder(`<!-- km:paragraph -->\nA\nB\n<!-- /km:paragraph -->\n${p('Next')}`);
    await editorOf(item(builder, 0)).setFocus({ at: 'start' });
    await nextFrame();
    // Inside the text, the arrows move the caret.
    await userEvent.keyboard('{ArrowDown}');
    await settle(builder);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('{ArrowDown}');
    await settle(builder);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await userEvent.keyboard('x');
    expect(texts(builder)[1]).toBe('xNext');
    await userEvent.keyboard('{ArrowUp}');
    await settle(builder);
    expect(focused()).toBe(contentOf(item(builder, 0)));
    await userEvent.keyboard('y');
    expect(editorOf(item(builder, 0)).value).toBe('A\nBy');
  });

  it('Down at the end of the last editor stays there; to a block without an editor, the block takes the focus', async () => {
    const builder = await mountBuilder(`${p('A')}\n<!-- km:separator /-->`);
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await nextFrame();
    await userEvent.keyboard('{ArrowDown}');
    await settle(builder);
    expect(focused()).toBe(item(builder, 1));
  });

  it('Alt+F10 goes to the toolbar of the block; the arrows go along it, Escape back to the block', async () => {
    const builder = await mountBuilder(THREE);
    await editorOf(item(builder, 1)).setFocus({ at: 'end' });
    await settle(builder);
    await userEvent.keyboard('{Alt>}{F10}{/Alt}');
    await settle(builder);
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    const toolbar = builder.querySelector('.km-block-builder__toolbar') as HTMLElement;
    expect([toolbar.getAttribute('role'), toolbar.getAttribute('aria-label')]).toEqual(['toolbar', 'Block tools']);
    await userEvent.keyboard('{ArrowRight}');
    expect(focused()).toBe(toolbarButton(builder, 'moveDown'));
    await userEvent.keyboard('{End}');
    expect(focused()).toBe(toolbarButton(builder, 'settings'));
    await userEvent.keyboard('{ArrowRight}');
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    // One stop of the toolbar is in the Tab order: the last one used (once drawn).
    await settle(builder);
    expect(Array.from(toolbar.querySelectorAll('button')).filter(button => button.tabIndex === 0)).toEqual([toolbarButton(builder, 'moveUp')]);
    await userEvent.keyboard('{Escape}');
    await settle(builder);
    expect(focused()).toBe(item(builder, 1));
  });

  it('Space, the arrows and Space move a block (ds-sortable): the tree follows, kmInput once, the focus stays on the block', async () => {
    const builder = await mountBuilder(THREE);
    const inputs = inputsOf(builder);
    const editors = itemsOf(rootList(builder)).map(editorOf);
    await select(builder, item(builder, 0));
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard(' ');
    await settle(builder);
    expect(texts(builder)).toEqual(['Two', 'Three', 'One']);
    expect(builder.value).toBe(`${p('Two')}\n${p('Three')}\n${p('One')}`);
    expect(inputs).toEqual([builder.value]);
    expect(focused()).toBe(item(builder, 2));
    // The editors are the same elements, moved.
    expect(itemsOf(rootList(builder)).map(editorOf)).toEqual([editors[1], editors[2], editors[0]]);
  });
});

describe('km-block-builder: a block picked up with the keyboard', () => {
  /** Focuses the first block, picks it up and moves it down one place. */
  const pickUp = async (builder: Builder) => {
    await select(builder, item(builder, 0));
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    expect(texts(builder)).toEqual(['Two', 'One', 'Three']);
  };
  const eventsOf = (builder: Builder) => {
    const events: string[] = [];
    for (const type of ['kmFocus', 'kmBlur', 'kmChange']) builder.addEventListener(type, event => event.target === builder && events.push(type));
    return events;
  };

  it('a click outside drops it where it is; the focus stays where the click put it, the session ends once', async () => {
    const builder = await mountBuilder(THREE);
    const input = document.createElement('input');
    builder.after(input);
    await pickUp(builder);
    const events = eventsOf(builder);
    await userEvent.click(input);
    await settle(builder);
    await nextFrame();
    expect(builder.value).toBe(`${p('Two')}\n${p('One')}\n${p('Three')}`);
    expect(focused()).toBe(input);
    await userEvent.keyboard('zz');
    expect(input.value).toBe('zz');
    expect(events).toEqual(['kmChange', 'kmBlur']);
  });

  it('Tab drops it where it is, and goes on to the toolbar of the block', async () => {
    const builder = await mountBuilder(THREE);
    await pickUp(builder);
    const events = eventsOf(builder);
    await userEvent.tab();
    await settle(builder);
    expect(builder.value).toBe(`${p('Two')}\n${p('One')}\n${p('Three')}`);
    expect(item(builder, 1).classList.contains('--grabbed')).toBe(false);
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    expect(item(builder, 1).contains(focused())).toBe(true);
    expect(events).toEqual([]);
  });

  it('Alt+F10 drops it where it is, and goes to its toolbar', async () => {
    const builder = await mountBuilder(THREE);
    await pickUp(builder);
    const events = eventsOf(builder);
    await userEvent.keyboard('{Alt>}{F10}{/Alt}');
    await settle(builder);
    expect(builder.value).toBe(`${p('Two')}\n${p('One')}\n${p('Three')}`);
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    expect(item(builder, 1).contains(focused())).toBe(true);
    expect(events).toEqual([]);
  });

  it('locking the builder puts it back: the page and the tree agree', async () => {
    const builder = await mountBuilder(THREE);
    await pickUp(builder);
    builder.readonly = true;
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(item(builder, 0).classList.contains('--grabbed')).toBe(false);
    await userEvent.keyboard('{ArrowDown}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(builder.value).toBe(THREE);
  });

  it('in a row (a horizontal list), Up and Down do not take the focus off it', async () => {
    setBlockRenderer('columns', { orientation: 'horizontal' });
    try {
      const value = `<!-- km:columns -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- /km:columns -->`;
      const builder = await mountBuilder(value);
      const [first, second] = itemsOf(item(builder, 0).querySelector('ds-sortable'));
      await select(builder, first);
      await userEvent.keyboard(' ');
      await userEvent.keyboard('{ArrowDown}');
      expect(focused()).toBe(first);
      expect(first.classList.contains('--grabbed')).toBe(true);
      await userEvent.keyboard('{ArrowRight}');
      await userEvent.keyboard(' ');
      await settle(builder);
      expect(itemsOf(item(builder, 0).querySelector('ds-sortable'))).toEqual([second, first]);
      expect(focused()).toBe(first);
    } finally {
      setBlockRenderer('columns', undefined);
    }
  });
});

describe('km-block-builder: drag and drop', () => {
  it('by its handle, a block goes where it is dropped: the page, what Stencil drew and the tree agree', async () => {
    const builder = await mountBuilder(THREE);
    builder.style.width = '400px';
    const inputs = inputsOf(builder);
    const [one, two, three] = itemsOf(rootList(builder));
    const editors = [one, two, three].map(editorOf);
    const handle = one.querySelector('.km-block-builder__handle') as HTMLElement;
    await mouse.move(...point(handle));
    await mouse.down();
    await mouse.move(...point(three, 0.5, 0.8));
    await nextFrame();
    await mouse.up();
    await settle(builder);
    expect(texts(builder)).toEqual(['Two', 'Three', 'One']);
    expect(builder.value).toBe(`${p('Two')}\n${p('Three')}\n${p('One')}`);
    expect(inputs).toEqual([builder.value]);
    expect(keysOf(rootList(builder))).toEqual([two, three, one].map(element => element.dataset.key));
    expect(itemsOf(rootList(builder)).map(editorOf)).toEqual([editors[1], editors[2], editors[0]]);
    // What Stencil drew is the page: later changes go to the right places.
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveDown'));
    expect(texts(builder)).toEqual(['Three', 'Two', 'One']);
    await click(builder, toolbarButton(builder, 'delete'));
    expect(texts(builder)).toEqual(['Three', 'One']);
    expect(builder.value).toBe(`${p('Three')}\n${p('One')}`);
    expect(keysOf(rootList(builder))).toEqual([three, one].map(element => element.dataset.key));
    // The parts of the list (its instructions and its live region) stay its last children.
    expect(
      Array.from(rootList(builder)?.children ?? [])
        .slice(-2)
        .map(child => child.className),
    ).toEqual(['ds-sortable__instructions', 'ds-sortable__status']);
  });

  it('in a nested list, the blocks of that list only; the rest of the tree does not move', async () => {
    const value = `<!-- km:columns -->\n<!-- km:column -->\n${p('A')}\n${p('B')}\n<!-- /km:column -->\n<!-- km:column -->\n${p('C')}\n<!-- /km:column -->\n<!-- /km:columns -->`;
    const builder = await mountBuilder(value);
    builder.style.width = '600px';
    const column = itemsOf(item(builder, 0).querySelector('ds-sortable'))[0];
    const list = column.querySelector('ds-sortable') as HTMLElement;
    const [a, b] = itemsOf(list);
    const spy = watch();
    const insert = list.insertBefore.bind(list);
    list.insertBefore = <T extends Node>(node: T, ref: Node | null): T => {
      const where = () => itemsOf(list).map(e => `${e.dataset.label}@${Math.round(e.getBoundingClientRect().top)}+${Math.round(e.getBoundingClientRect().height)}`).join(' ');
      spy.push(`insertBefore ${(node as unknown as HTMLElement).dataset?.label} before ${(ref as HTMLElement | null)?.dataset?.label ?? (ref as HTMLElement | null)?.className} | ${where()} | under ${describeNode(document.elementFromPoint(320, 210.9))} scroll ${window.scrollY} bar ${builder.querySelector('.km-block-builder__bar')?.getBoundingClientRect().height} ${(new Error().stack ?? '').split('\n').slice(1, 8).map(l => l.replace(/https?:\/\/[^ ]*\//, '').replace(/\?v=\w+/, '')).join(' < ')}`);
      return insert(node, ref) as T;
    };
    const tops = () => `tops ${itemsOf(list).map(e => Math.round(e.getBoundingClientRect().top)).join('/')} scroll ${window.scrollY}`;
    const handle = point(a.querySelector('.km-block-builder__handle') as HTMLElement);
    spy.push(`handle ${handle.join(',')} ${describeNode(document.elementFromPoint(...handle))} ${tops()} loading ${builder.querySelectorAll('.--loading').length}`);
    await mouse.move(...handle);
    spy.push(`moved ${describeNode(document.elementFromPoint(...handle))} ${tops()}`);
    await mouse.down();
    const to = point(b, 0.5, 0.85);
    spy.push(`to ${to.join(',')} ${describeNode(document.elementFromPoint(...to))} ${tops()}`);
    await mouse.move(...to);
    await nextFrame();
    spy.push(`over ${describeNode(document.elementFromPoint(...to))} ${tops()}`);
    await mouse.up();
    await settle(builder);
    spy.stop();
    if (builder.value === value) console.log('DRAGDEBUG nested\n' + spy.log.join('\nDRAGDEBUG '));
    expect(builder.value).toBe(value.replace(`${p('A')}\n${p('B')}`, `${p('B')}\n${p('A')}`));
    expect(itemsOf(list).map(element => editorOf(element).value)).toEqual(['B', 'A']);
  });

  it('not from the text of an editor: it keeps its selection', async () => {
    const builder = await mountBuilder(THREE);
    const content = contentOf(item(builder, 0)) as HTMLElement;
    await mouse.move(...point(content, 0.05));
    await mouse.down();
    await mouse.move(...point(item(builder, 2), 0.5, 0.8));
    await mouse.up();
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
  });
});

describe('km-block-builder: the toolbar', () => {
  it('shows on the selected block only, with its actions named', async () => {
    const builder = await mountBuilder(THREE);
    expect(builder.querySelectorAll('.km-block-builder__toolbar').length).toBe(0);
    await select(builder, item(builder, 1));
    const toolbars = builder.querySelectorAll('.km-block-builder__toolbar');
    expect(toolbars.length).toBe(1);
    expect(item(builder, 1).contains(toolbars[0])).toBe(true);
    expect(Array.from(toolbars[0].querySelectorAll('button')).map(button => button.getAttribute('aria-label'))).toEqual([
      'Move up',
      'Move down',
      'Move to…',
      'Transform to…',
      'Duplicate',
      'Delete',
      'Add a block before',
      'Add a block after',
      'Block settings',
    ]);
    expect(item(builder, 1).classList.contains('--selected')).toBe(true);
  });

  it('Move up and Move down: the focus stays on the button, and goes to the other one at an end; each move told', async () => {
    const builder = await mountBuilder(THREE);
    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'moveDown'));
    expect(texts(builder)).toEqual(['One', 'Three', 'Two']);
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    expect(item(builder, 2).contains(focused())).toBe(true);
    expect(status(builder)).toBe('Paragraph: Two moved down, position 3 of 3.');
    expect(builder.querySelector('.km-block-builder__status')?.getAttribute('aria-live')).toBe('polite');
    (focused() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(focused()).toBe(toolbarButton(builder, 'moveUp'));
    expect(toolbarButton(builder, 'moveUp')?.getAttribute('aria-disabled')).toBeNull();
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(texts(builder)).toEqual(['Two', 'One', 'Three']);
    expect(toolbarButton(builder, 'moveUp')?.getAttribute('aria-disabled')).toBe('true');
    expect(focused()).toBe(toolbarButton(builder, 'moveDown'));
  });

  it('Duplicate: a copy after the block, with another id, which takes the focus', async () => {
    const builder = await mountBuilder(`${p('One')}\n${COLUMNS}`);
    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'duplicate'));
    expect(typesOf(rootList(builder))).toEqual(['paragraph', 'columns', 'columns']);
    expect(item(builder, 2).dataset.key).not.toBe(item(builder, 1).dataset.key);
    expect(focused()).toBe(item(builder, 2));
    expect(status(builder)).toBe('Columns duplicated.');
    expect(builder.value).toBe(`${p('One')}\n${COLUMNS}\n${COLUMNS}`);
  });

  it('Delete: the focus goes to the next block, else the previous one, else the parent, else the "+"', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Two')}`);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    expect(texts(builder)).toEqual(['Two']);
    expect(focused()).toBe(item(builder, 0));
    expect(status(builder)).toBe('Paragraph: One deleted.');
    await click(builder, toolbarButton(builder, 'delete'));
    expect(itemsOf(rootList(builder))).toEqual([]);
    expect(focused()).toBe(builder.querySelector(':scope > .km-block-builder__inserter .km-block-builder__insert'));
    expect(builder.value).toBe('');

    builder.value = `${p('a')}\n<!-- km:separator /-->`;
    await settle(builder);
    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'delete'));
    expect(focused()).toBe(item(builder, 0));
  });

  it('a block in a container that cannot lose it: Delete is refused, nothing changes, the focus stays', async () => {
    const builder = await mountBuilder(COLUMNS);
    const column = itemsOf(item(builder, 0).querySelector('ds-sortable'))[0];
    await select(builder, column);
    await click(builder, toolbarButton(builder, 'delete'));
    expect(builder.value).toBe(COLUMNS);
    expect(focused()).toBe(toolbarButton(builder, 'delete'));
  });
});

describe('km-block-builder: Move to…', () => {
  it('lists the containers the block may go to, by their names, and moves it there, at the end', async () => {
    const value = `${p('Top')}\n<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- /km:columns -->`;
    const builder = await mountBuilder(value);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveTo'));
    expect(toolbarButton(builder, 'moveTo')?.getAttribute('aria-expanded')).toBe('true');
    expect(builder.querySelector('.km-block-builder__menu')?.getAttribute('role')).toBe('menu');
    expect(menuLabels(builder)).toEqual(['Column 1 of Columns 1', 'Column 2 of Columns 1']);
    expect(focused()?.textContent).toBe('Column 1 of Columns 1');
    await userEvent.keyboard('{ArrowDown}');
    expect(focused()?.textContent).toBe('Column 2 of Columns 1');
    await userEvent.keyboard('{Enter}');
    await settle(builder);
    expect(builder.value).toBe(
      `<!-- km:columns -->\n<!-- km:column -->\n${p('Left')}\n<!-- /km:column -->\n<!-- km:column -->\n${p('Top')}\n<!-- /km:column -->\n<!-- /km:columns -->`,
    );
    const moved = itemsOf(itemsOf(item(builder, 0).querySelector('ds-sortable'))[1].querySelector('ds-sortable'))[0];
    expect(focused()).toBe(moved);
    expect(status(builder)).toBe('Paragraph: Top moved to Column 2 of Columns 1.');

    await click(builder, toolbarButton(builder, 'moveTo'));
    expect(menuLabels(builder)).toEqual(['Top level', 'Column 1 of Columns 1']);
    await choose(builder, 'Top level');
    expect(typesOf(rootList(builder))).toEqual(['columns', 'paragraph']);
    expect(focused()).toBe(item(builder, 1));
  });

  it('Escape closes the menu and gives the focus back to its button; a block with nowhere to go has the button disabled', async () => {
    const builder = await mountBuilder(p('Alone'));
    await select(builder, item(builder, 0));
    expect(toolbarButton(builder, 'moveTo')?.getAttribute('aria-disabled')).toBe('true');
    builder.value = `${p('a')}\n${COLUMNS}`;
    await settle(builder);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'moveTo'));
    await userEvent.keyboard('{Escape}');
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__menu')).toBeNull();
    expect(focused()).toBe(toolbarButton(builder, 'moveTo'));
  });
});

describe('km-block-builder: inserting', () => {
  it('the "+" at the end lists the types that fit there; the new text block gets the focus in its editor', async () => {
    const builder = await mountBuilder(p('One'));
    const inputs = inputsOf(builder);
    await click(builder, builder.querySelector(':scope > .km-block-builder__inserter .km-block-builder__insert'));
    expect(menuLabels(builder)).toEqual(['Paragraph', 'Heading', 'Separator', 'Columns', 'Image']);
    await choose(builder, 'Heading');
    await settle(builder);
    expect(typesOf(rootList(builder))).toEqual(['paragraph', 'heading']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    expect(status(builder)).toBe('Heading added.');
    await userEvent.keyboard('Title');
    expect(builder.value).toBe(`${p('One')}\n<!-- km:heading -->\nTitle\n<!-- /km:heading -->`);
    expect(inputs.length).toBe(6);
  });

  it('a container comes with what it needs, and its own "+" lists what fits in it', async () => {
    const builder = await mountBuilder('');
    await click(builder, builder.querySelector('.km-block-builder__insert'));
    await choose(builder, 'Columns');
    expect(builder.value).toBe('<!-- km:columns -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- km:column -->\n<!-- /km:column -->\n<!-- /km:columns -->');
    expect(focused()).toBe(item(builder, 0));
    const columnsInserter = item(builder, 0).querySelector(
      ':scope > .km-block-builder__body > .km-block-builder__children > .km-block-builder__inserter > .km-block-builder__insert',
    ) as HTMLElement;
    expect(columnsInserter.getAttribute('aria-label')).toBe('Add a block to Columns 1');
    await click(builder, columnsInserter);
    expect(menuLabels(builder)).toEqual(['Column']);
    await choose(builder, 'Column');
    const column = itemsOf(item(builder, 0).querySelector('ds-sortable'))[0];
    await click(builder, column.querySelector('.km-block-builder__insert') as HTMLElement);
    expect(menuLabels(builder)).toEqual(['Paragraph', 'Heading', 'Separator', 'Image']);
  });

  it('"+" before a block, and "Add a block after" in the toolbar', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Two')}`);
    await select(builder, item(builder, 1));
    const before = item(builder, 1).querySelector('.km-block-builder__insert-before button') as HTMLElement;
    expect(before.getAttribute('aria-label')).toBe('Add a block before Paragraph: Two');
    await click(builder, before);
    await choose(builder, 'Separator');
    expect(typesOf(rootList(builder))).toEqual(['paragraph', 'separator', 'paragraph']);
    expect(focused()).toBe(item(builder, 1));
    await click(builder, toolbarButton(builder, 'insertAfter'));
    await choose(builder, 'Paragraph');
    expect(typesOf(rootList(builder))).toEqual(['paragraph', 'separator', 'paragraph', 'paragraph']);
    expect(focused()).toBe(contentOf(item(builder, 2)));
  });

  it('a full container: its "+" is disabled', async () => {
    const value = `<!-- km:columns -->${'\n<!-- km:column -->\n<!-- /km:column -->'.repeat(4)}\n<!-- /km:columns -->`;
    const builder = await mountBuilder(value);
    const inserter = item(builder, 0).querySelector(
      ':scope > .km-block-builder__body > .km-block-builder__children > .km-block-builder__inserter > .km-block-builder__insert',
    ) as HTMLElement;
    expect(inserter.getAttribute('aria-disabled')).toBe('true');
    // Playwright does not click what is aria-disabled: a click of the page.
    inserter.click();
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__menu')).toBeNull();
  });
});

describe('km-block-builder: transform', () => {
  it('lists the types of the same kind; a transform without loss is done at once, the block keeps its id and focus', async () => {
    const builder = await mountBuilder(`${p('Text')}\n<!-- km:separator /-->`);
    const key = item(builder, 0).dataset.key;
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'transform'));
    expect(menuLabels(builder)).toEqual(['Heading']);
    await choose(builder, 'Heading');
    expect(builder.value).toBe(`<!-- km:heading -->\nText\n<!-- /km:heading -->\n<!-- km:separator /-->`);
    expect(item(builder, 0).dataset.key).toBe(key);
    expect(focused()).toBe(item(builder, 0));
    expect(status(builder)).toBe('Paragraph: Text transformed to Heading.');
    expect(editorOf(item(builder, 0)).value).toBe('Text');

    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'transform'));
    expect(menuLabels(builder)).toEqual(['Image']);
  });

  it('a transform that loses content asks first, as km-editor asks for a conversion; Cancel keeps the block', async () => {
    const html = '<!-- km:paragraph {"textType":"html"} -->\n<p>Hi</p>\n<!-- /km:paragraph -->';
    const builder = await mountBuilder(html);
    const prompts: PromptDetail[] = [];
    builder.addEventListener('kmPrompt', event => prompts.push((event as CustomEvent<PromptDetail>).detail));
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'transform'));
    await choose(builder, 'Heading');
    expect(prompts.map(prompt => [prompt.command, prompt.conversion?.report.from, prompt.conversion?.report.to])).toEqual([['transform', 'paragraph', 'heading']]);
    expect(prompts[0].conversion?.losses.map(loss => loss.name)).toEqual(['paragraph.textType']);
    const dialog = builder.querySelector('.km-block-builder__confirm') as HTMLElement;
    expect([dialog.getAttribute('role'), dialog.getAttribute('aria-label')]).toEqual(['dialog', 'Transform to Heading']);
    expect(dialog.querySelector('.km-prompt__message')?.textContent).toBe('Transforming to Heading loses content:');
    expect(focused()).toBe(dialog.querySelector('.km-prompt__button--cancel'));
    await userEvent.keyboard('{Escape}');
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__confirm')).toBeNull();
    expect(builder.value).toBe(html);
    expect(focused()).toBe(item(builder, 0));

    await click(builder, toolbarButton(builder, 'transform'));
    await choose(builder, 'Heading');
    await click(builder, builder.querySelector('.km-prompt__button--apply'));
    expect(typesOf(rootList(builder))).toEqual(['heading']);
    expect(focused()).toBe(item(builder, 0));
  });

  it('a host that cancels kmPrompt answers through its detail', async () => {
    const builder = await mountBuilder('<!-- km:paragraph {"textType":"html"} -->\n<p>Hi</p>\n<!-- /km:paragraph -->');
    builder.addEventListener('kmPrompt', event => {
      event.preventDefault();
      queueMicrotask(() => (event as CustomEvent<PromptDetail>).detail.apply({}));
    });
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'transform'));
    await choose(builder, 'Heading');
    await settle(builder);
    expect(builder.querySelector('.km-block-builder__confirm')).toBeNull();
    expect(typesOf(rootList(builder))).toEqual(['heading']);
  });
});

describe('km-block-builder: a confirmation that is not answered', () => {
  const HTML = '<!-- km:paragraph {"textType":"html"} -->\n<p>Hi</p>\n<!-- /km:paragraph -->';
  const ask = async (builder: Builder) => {
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'transform'));
    await choose(builder, 'Heading');
  };

  it('the host’s: locking the builder dismisses it; its answer then changes nothing', async () => {
    const builder = await mountBuilder(HTML);
    let pending: PromptDetail | undefined;
    builder.addEventListener('kmPrompt', event => {
      event.preventDefault();
      pending = (event as CustomEvent<PromptDetail>).detail;
    });
    await ask(builder);
    builder.readonly = true;
    await settle(builder);
    pending?.apply({});
    await settle(builder);
    expect(builder.value).toBe(HTML);
    builder.readonly = false;
    builder.disabled = true;
    await settle(builder);
    expect(builder.value).toBe(HTML);
  });

  it('the builder’s: locking, a press elsewhere or the focus leaving the builder dismisses it, the focus left where it went', async () => {
    const builder = await mountBuilder(HTML);
    const outside = document.createElement('input');
    // Away from the dialog, which opens next to the block.
    outside.style.cssText = 'position: fixed; right: 0; bottom: 0';
    builder.after(outside);
    const dialog = () => builder.querySelector('.km-block-builder__confirm');

    await ask(builder);
    expect(dialog()).not.toBeNull();
    builder.readonly = true;
    await settle(builder);
    expect(dialog()).toBeNull();
    builder.readonly = false;
    await settle(builder);

    await ask(builder);
    await userEvent.click(outside);
    await settle(builder);
    expect([dialog(), focused()]).toEqual([null, outside]);

    await ask(builder);
    outside.focus();
    await settle(builder);
    await nextFrame();
    expect([dialog(), focused()]).toEqual([null, outside]);
    expect(builder.value).toBe(HTML);
  });

  it('its form is its own: confirming it does not submit a form around the builder', async () => {
    const form = document.createElement('form');
    const submits: Event[] = [];
    form.addEventListener('submit', event => {
      event.preventDefault();
      submits.push(event);
    });
    document.body.append(form);
    const builder = document.createElement('km-block-builder') as Builder;
    form.append(builder);
    builder.value = HTML;
    await settle(builder);
    await ask(builder);
    await click(builder, builder.querySelector('.km-prompt__button--apply'));
    expect(typesOf(rootList(builder))).toEqual(['heading']);
    expect(submits).toEqual([]);
  });
});

describe('km-block-builder: unknown blocks', () => {
  it('are moved, duplicated and deleted, not transformed; their source goes with them', async () => {
    const builder = await mountBuilder(`${p('a')}\n${OPAQUE}`);
    await select(builder, item(builder, 1));
    expect(toolbarButton(builder, 'transform')).toBeNull();
    await click(builder, toolbarButton(builder, 'moveUp'));
    expect(builder.value).toBe(`${OPAQUE}\n${p('a')}`);
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'duplicate'));
    expect(builder.value).toBe(`${OPAQUE}\n${OPAQUE}\n${p('a')}`);
    expect(builder.querySelectorAll('img').length).toBe(0);
    await click(builder, toolbarButton(builder, 'delete'));
    expect(builder.value).toBe(`${OPAQUE}\n${p('a')}`);
    expect((window as { __opaque?: number }).__opaque).toBeUndefined();
  });
});

describe('km-block-builder: the editors are kept', () => {
  it('an editor survives an operation on another block and a reorder, with its content and its history', async () => {
    const builder = await mountBuilder(THREE);
    const third = editorOf(item(builder, 2));
    const content = contentOf(item(builder, 2));
    await third.setFocus({ at: 'end' });
    await nextFrame();
    await userEvent.keyboard('!');
    await select(builder, item(builder, 0));
    await click(builder, toolbarButton(builder, 'delete'));
    await select(builder, item(builder, 1));
    await click(builder, toolbarButton(builder, 'moveUp'));
    expect(texts(builder)).toEqual(['Three!', 'Two']);
    expect(editorOf(item(builder, 0))).toBe(third);
    expect(contentOf(item(builder, 0))).toBe(content);
    // The history is the builder's: undo takes back the move, then the removal, then the "!", in that order.
    await third.setFocus({ at: 'end' });
    await nextFrame();
    await userEvent.keyboard('{Control>}z{/Control}');
    await settle(builder);
    expect(texts(builder)).toEqual(['Two', 'Three!']);
    await userEvent.keyboard('{Control>}z{/Control}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three!']);
    await userEvent.keyboard('{Control>}z{/Control}');
    await settle(builder);
    expect(texts(builder)).toEqual(['One', 'Two', 'Three']);
    expect(editorOf(item(builder, 2))).toBe(third);
    expect(third.value).toBe('Three');
    expect(builder.value).toBe(THREE);
  });

  it('typing does not draw the builder again', async () => {
    const builder = await mountBuilder(THREE);
    const list = rootList(builder);
    const items = itemsOf(list);
    await editorOf(items[1]).setFocus({ at: 'end' });
    await nextFrame();
    await userEvent.keyboard('abc');
    await settle(builder);
    expect(itemsOf(rootList(builder))).toEqual(items);
    expect(items[1].getAttribute('aria-label')).toBe('Paragraph: Twoabc');
  });
});

describe('km-block-builder: focus events', () => {
  it('kmFocus when the focus enters, kmBlur and kmChange (when the value changed) when it leaves; none from its editors', async () => {
    const builder = await mountBuilder(THREE);
    const events: string[] = [];
    for (const type of ['kmFocus', 'kmBlur', 'kmChange']) builder.parentElement?.addEventListener(type, event => events.push(`${type}:${(event.target as Element).localName}`));
    const after = document.createElement('button');
    builder.after(after);
    await editorOf(item(builder, 0)).setFocus({ at: 'end' });
    await settle(builder);
    await editorOf(item(builder, 1)).setFocus({ at: 'end' });
    await userEvent.keyboard('x');
    after.focus();
    await settle(builder);
    await nextFrame();
    expect(events).toEqual(['kmFocus:km-block-builder', 'kmChange:km-block-builder', 'kmBlur:km-block-builder']);
  });
});

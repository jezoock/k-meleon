import { beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { clipboardEvent, compose, hasChromiumInput, nextFrame } from '../../../test/helpers/browser';
import { contentOf, focused, item, itemsOf, mountBuilder, p, rootList, settle } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';
import { registerBlockType } from '../../core/blocks';

// <km-block-builder>: the keys typed between Enter and the editor of the new block taking the focus. They go to the new block,
// whatever the time the builder takes to draw it: no delay between the keys, frames that come late, a busy main thread.

beforeAll(() => {
  registerBlockType({ name: 'acme/aside', label: 'Aside', container: { types: ['paragraph'], min: 1 } });
});

/** A loaded runner of WebKit gives animation frames seconds late: what is waited for is given that time. */
const SLOW = { timeout: 10_000 };

const block = (name: string, content: string) => `<!-- km:${name} -->\n${content}\n<!-- /km:${name} -->`;
const list = (...items: string[]) => block('list', items.map(text => block('list-item', text)).join('\n'));

const editorOf = (element: Element) => element.querySelector(':scope > .km-block-builder__body > km-editor') as HTMLKmEditorElement;
const inner = (element: Element) => itemsOf(element.querySelector(':scope > .km-block-builder__body ds-sortable'));
const blocks = (builder: Builder) => itemsOf(rootList(builder));
const textsOf = (elements: HTMLElement[]) => elements.map(element => editorOf(element)?.value ?? element.dataset.type);
const values = (builder: Builder) => textsOf(blocks(builder));
const put = async (builder: Builder, element: Element, offset: number | 'end' = 0) => {
  await editorOf(element).setFocus({ at: offset === 'end' ? 'end' : 'start' });
  await settle(builder);
  if (offset !== 'end' && offset) await userEvent.keyboard('{ArrowRight}'.repeat(offset));
  await settle(builder);
};
const undo = async (builder: Builder) => {
  await userEvent.keyboard('{Control>}z{/Control}');
  await settle(builder);
};
const redo = async (builder: Builder) => {
  await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await settle(builder);
};

/**
 * The frames of the page come `ms` late: the builder draws long after the keys that follow Enter. What it gives back puts the
 * frames back, and waits for those still late, which the next test would else wait behind.
 */
const lateFrames = (ms = 300) => {
  const frame = window.requestAnimationFrame.bind(window);
  const spy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(run => window.setTimeout(() => frame(run), ms));
  return async () => {
    spy.mockRestore();
    await new Promise(resolve => setTimeout(resolve, ms));
    await nextFrame();
  };
};

/** The main thread stays busy for `ms` right after each Enter, as a heavy page would keep it. */
const busyAfterEnter = (ms = 300) => {
  const controller = new AbortController();
  const busy = () => {
    const end = performance.now() + ms;
    while (performance.now() < end);
  };
  document.addEventListener('keydown', event => event.key === 'Enter' && setTimeout(busy), { capture: true, signal: controller.signal });
  return () => controller.abort();
};

/** The focus is in the editor of the element, and it is drawn. */
const settled = async (builder: Builder, element: () => Element | undefined) => {
  await expect.poll(() => !!element() && focused() === contentOf(element() as Element), SLOW).toBe(true);
  await settle(builder);
};

const conditions: [string, () => () => unknown][] = [
  ['with no delay between the keys', () => () => {}],
  ['with frames that come late', () => lateFrames()],
  ['with the main thread busy after Enter', () => busyAfterEnter()],
];

describe.each(conditions)('keys typed right after Enter, %s', (_name, slow) => {
  const during = async (run: () => Promise<void>) => {
    const stop = slow();
    try {
      await run();
    } finally {
      await stop();
    }
  };

  it('go to the new block, at the end of a block', async () => {
    const builder = await mountBuilder(p(''));
    await put(builder, item(builder, 0));
    await during(async () => {
      await userEvent.keyboard('One{Enter}Two{Enter}Three');
      await settled(builder, () => item(builder, 2));
      await expect.poll(() => values(builder), SLOW).toEqual(['One', 'Two', 'Three']);
    });
    // Each Enter is one step of the history, apart from the text typed (a run, or more where a pause split it).
    const undoUntil = async (expected: string[]) => {
      for (let steps = 0; steps < 6 && JSON.stringify(values(builder)) !== JSON.stringify(expected); steps++) await undo(builder);
      expect(values(builder)).toEqual(expected);
    };
    await undoUntil(['One', 'Two', '']);
    await undo(builder);
    expect(values(builder)).toEqual(['One', 'Two']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await undoUntil(['One']);
    for (let steps = 0; steps < 10 && values(builder).join() !== 'One,Two,Three'; steps++) await redo(builder);
    expect(values(builder)).toEqual(['One', 'Two', 'Three']);
    // The caret is where the text ends.
    await userEvent.keyboard('|');
    await settle(builder);
    expect(values(builder)).toEqual(['One', 'Two', 'Three|']);
  });

  it('go to the second part of a block split in two, and the next block keeps its text', async () => {
    const builder = await mountBuilder(`${p('AB')}\n${p('Next')}`);
    await put(builder, item(builder, 0), 1);
    await during(async () => {
      await userEvent.keyboard('{Enter}xy{Enter}z');
      await settled(builder, () => item(builder, 2));
      await expect.poll(() => values(builder), SLOW).toEqual(['A', 'xy', 'zB', 'Next']);
    });
    await userEvent.keyboard('|');
    await settle(builder);
    expect(values(builder)).toEqual(['A', 'xy', 'z|B', 'Next']);
  });

  it('go to the new item of a list, and out of the list from its empty last item', async () => {
    const builder = await mountBuilder(list(''));
    await put(builder, inner(item(builder, 0))[0]);
    await during(async () => {
      await userEvent.keyboard('One{Enter}Two{Enter}{Enter}After');
      await settled(builder, () => item(builder, 1));
      await expect.poll(() => textsOf(inner(item(builder, 0))), SLOW).toEqual(['One', 'Two']);
      await expect.poll(() => editorOf(item(builder, 1)).value, SLOW).toBe('After');
    });
    expect(blocks(builder)).toHaveLength(2);
    await userEvent.keyboard('|');
    await settle(builder);
    expect(editorOf(item(builder, 1)).value).toBe('After|');
  });

  it('go out of a list that was all one empty item', async () => {
    const builder = await mountBuilder(`${p('Before')}\n${list('')}`);
    await put(builder, inner(item(builder, 1))[0]);
    await during(async () => {
      await userEvent.keyboard('{Enter}After');
      await settled(builder, () => item(builder, 1));
      await expect.poll(() => values(builder), SLOW).toEqual(['Before', 'After']);
    });
    await undo(builder);
    await undo(builder);
    expect(values(builder)).toEqual(['Before', 'list']);
    expect(focused()).toBe(contentOf(inner(item(builder, 1))[0]));
  });

  it('go to the new block inside a container', async () => {
    const builder = await mountBuilder(block('acme/aside', p('')));
    await put(builder, inner(item(builder, 0))[0]);
    await during(async () => {
      await userEvent.keyboard('One{Enter}Two{Enter}Three');
      await settled(builder, () => inner(item(builder, 0))[2]);
      await expect.poll(() => textsOf(inner(item(builder, 0))), SLOW).toEqual(['One', 'Two', 'Three']);
    });
  });

  it('include Backspace: it takes back what was typed, then the new block', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    await during(async () => {
      await userEvent.keyboard('{Enter}ab{Backspace}{Backspace}{Backspace}!');
      await settled(builder, () => item(builder, 0));
      await expect.poll(() => values(builder), SLOW).toEqual(['One!']);
    });
  });

  it('include Backspace right after a split: the block is whole again, and takes what follows', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    await during(async () => {
      await userEvent.keyboard('{Enter}{Backspace}-');
      await settled(builder, () => item(builder, 0));
      await expect.poll(() => values(builder), SLOW).toEqual(['One-Two']);
    });
  });

  it('include Enter at the start of the new block: an empty block goes before, the caret stays', async () => {
    const builder = await mountBuilder(p('OneTwo'));
    await put(builder, item(builder, 0), 3);
    await during(async () => {
      await userEvent.keyboard('{Enter}{Enter}x');
      await settled(builder, () => item(builder, 2));
      await expect.poll(() => values(builder), SLOW).toEqual(['One', '', 'xTwo']);
    });
  });

  it('keep their trailing space in Markdown', async () => {
    const markdown = '<!-- km:paragraph {"textType":"markdown"} -->\nOne\n<!-- /km:paragraph -->';
    const builder = await mountBuilder(markdown);
    await put(builder, item(builder, 0), 'end');
    await during(async () => {
      await userEvent.keyboard('{Enter}two ');
      await settled(builder, () => item(builder, 1));
    });
    await userEvent.keyboard('more');
    await settle(builder);
    expect(values(builder)).toEqual(['One', 'two more']);
  });
});

describe('keys typed right after Enter chooses in the "/" menu', () => {
  it('open the menu of the new block, when "/" is one of them', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}/');
    await onTime();
    await settled(builder, () => item(builder, 1));
    await userEvent.keyboard('Head');
    await settle(builder);
    await userEvent.keyboard('{Enter}Title');
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', 'Title']);
    expect(item(builder, 1).dataset.type).toBe('heading');
  });

  it.each(['Heading', 'List', 'Quote'])('go to the new %s', async label => {
    const builder = await mountBuilder(p(''));
    await put(builder, item(builder, 0));
    await userEvent.keyboard('/');
    await settle(builder);
    await userEvent.keyboard(label);
    await settle(builder);
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}Title');
    await onTime();
    await settle(builder);
    await expect.poll(() => contentOf(item(builder, 0))?.textContent ?? contentOf(inner(item(builder, 0))[0])?.textContent, SLOW).toBe('Title');
    expect(blocks(builder)).toHaveLength(1);
  });
});

describe('keys typed right after Backspace', () => {
  const cases: [string, string, (builder: Builder) => Element, string[]][] = [
    ['removes an empty block', `${p('One')}\n${p('')}`, builder => item(builder, 1), ['One!']],
    ['joins two blocks', `${p('One')}\n${p('Two')}`, builder => item(builder, 1), ['One!Two']],
    ['turns a list into a paragraph', `${p('One')}\n${list('')}`, builder => inner(item(builder, 1))[0], ['One', '!']],
  ];

  it.each(cases)('go where the caret goes when it %s, before the builder draws', async (_name, value, from, expected) => {
    const builder = await mountBuilder(value);
    await put(builder, from(builder));
    const onTime = lateFrames();
    await userEvent.keyboard('{Backspace}!');
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(expected);
  });
});

describe('keys typed before the new block is drawn', () => {
  it('leave the block Enter was pressed in as it was when the focus goes elsewhere', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Next')}`);
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}Two');
    // Before the builder draws.
    await editorOf(item(builder, 1)).setFocus({ at: 'start' });
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', 'Two', 'Next']);
    expect(editorOf(item(builder, 0)).textContent).toContain('One');
    expect(contentOf(item(builder, 0))?.textContent).toBe('One');
  });

  it('are kept by an undo that comes before it', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}Two{Control>}z{/Control}');
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', '']);
    expect(contentOf(item(builder, 0))?.textContent).toBe('One');
    await redo(builder);
    expect(values(builder)).toEqual(['One', 'Two']);
  });

  it('go out of a quote from its empty last paragraph', async () => {
    const builder = await mountBuilder(block('quote', p('A')));
    await put(builder, inner(item(builder, 0))[0], 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}{Enter}B');
    await onTime();
    await settled(builder, () => item(builder, 1));
    await expect.poll(() => values(builder), SLOW).toEqual(['quote', 'B']);
    expect(textsOf(inner(item(builder, 0)))).toEqual(['A']);
  });

  const boldButton = (builder: Builder) => builder.querySelector<HTMLElement>(':scope > .km-block-builder__bar > km-toolbar [data-command="bold"]') as HTMLElement;
  const markdown = `<!-- km:paragraph {"textType":"markdown"} -->\nHelloWorld\n<!-- /km:paragraph -->`;

  // Before a key, the button acts on the editor that still shows the old text: only where the keys go is checked there.
  it.each([
    ['before any key', '', /^(z|\*\*z\*\*)World$/],
    ['after a key, which it then writes on in', 'x', /^x\*\*z\*\*World$/],
  ])('go to the new block when a button of the format toolbar is pressed %s', async (_name, first, expected) => {
    const builder = await mountBuilder(markdown);
    await put(builder, item(builder, 0), 5);
    await expect.poll(() => boldButton(builder), SLOW).not.toBeNull();
    const onTime = lateFrames(1500);
    await userEvent.keyboard(`{Enter}${first}`);
    await userEvent.click(boldButton(builder));
    await onTime();
    await settled(builder, () => item(builder, 1));
    await userEvent.keyboard('z');
    await settle(builder);
    await expect.poll(() => values(builder)[1], SLOW).toMatch(expected);
    expect(values(builder)[0]).toBe('Hello');
  });

  it.each([
    ['late', () => lateFrames()],
    ['on time', () => () => {}],
  ])('reach the toolbar of the new block with Alt+F10, the frames %s', async (_name, frames) => {
    const builder = await mountBuilder(p('HelloWorld'));
    await put(builder, item(builder, 0), 5);
    const stop = frames();
    await userEvent.keyboard('{Enter}{Alt>}{F10}{/Alt}');
    await stop();
    await settle(builder);
    await expect.poll(() => document.activeElement?.getAttribute('data-action'), SLOW).toBe('moveUp');
    expect(item(builder, 1).contains(document.activeElement)).toBe(true);
  });

  it('keep the block that leaves its list out of reach, but for the text that has the focus', async () => {
    const builder = await mountBuilder(list('One', ''));
    await put(builder, inner(item(builder, 0))[1]);
    const seen: string[][] = [];
    const observer = new MutationObserver(() => {
      const leaving = builder.querySelector<HTMLElement>('.km-block-builder__block.--leaving');
      const content = leaving?.querySelector('.km-editor__content');
      if (!leaving || !content) return;
      const visibility = (element: Element) => getComputedStyle(element).visibility;
      seen.push([visibility(leaving), visibility(content), String(content === focused())]);
    });
    observer.observe(builder, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    try {
      await userEvent.keyboard('{Enter}After');
      await settled(builder, () => item(builder, 1));
    } finally {
      observer.disconnect();
    }
    expect(seen[0]).toEqual(['hidden', 'visible', 'true']);
    await expect.poll(() => editorOf(item(builder, 1)).value, SLOW).toBe('After');
  });

  it('leave the focus where the user clicks before the new block is drawn', async () => {
    const builder = await mountBuilder(`${p('One')}\n${p('Next')}`);
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}Two');
    await userEvent.click(contentOf(item(builder, 1)) as HTMLElement);
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', 'Two', 'Next']);
    expect(focused()).toBe(contentOf(item(builder, 2)));
    expect(contentOf(item(builder, 0))?.textContent).toBe('One');
  });

  it('paste into the new block', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}');
    const data = new DataTransfer();
    data.setData('text/plain', 'pasted');
    (focused() as HTMLElement).dispatchEvent(clipboardEvent('paste', data));
    await settled(builder, () => item(builder, 1));
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', 'pasted']);
  });

  it.runIf(hasChromiumInput)('take text that comes without a key (dictation, a suggestion of a phone keyboard)', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}');
    await compose([], 'said');
    await settled(builder, () => item(builder, 1));
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', 'said']);
  });

  it.runIf(hasChromiumInput)('compose with an input method, which the new block keeps whole', async () => {
    const builder = await mountBuilder(p('One'));
    await put(builder, item(builder, 0), 'end');
    const onTime = lateFrames();
    await userEvent.keyboard('{Enter}');
    await compose(['n', 'ni'], '你');
    await settled(builder, () => item(builder, 1));
    await onTime();
    await settle(builder);
    await expect.poll(() => values(builder), SLOW).toEqual(['One', '你']);
    expect(focused()).toBe(contentOf(item(builder, 1)));
    await nextFrame();
    expect(contentOf(item(builder, 0))?.textContent).toBe('One');
  });
});

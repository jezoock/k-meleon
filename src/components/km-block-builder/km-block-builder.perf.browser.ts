import { describe, expect, it } from 'vitest';
import { mount, nextFrame } from '../../../test/helpers/browser';
import { itemsOf, p, rootList } from '../../../test/helpers/block-builder';
import type { Builder } from '../../../test/helpers/block-builder';

// The time to open a page of text blocks: the builder drawn (its first frame), then every editor loaded and drawn; then a
// move (drawn again), a step of typing (the tree only), and undoing and redoing a move and a run of typing. Logged, for the readme ("Performance"); checked for linear growth,
// and against bounds that a slow machine passes.

const page = (count: number) => Array.from({ length: count }, (_, index) => p(`Paragraph ${index + 1}, with a few words of text in it.`)).join('\n');

const open = async (count: number) => {
  const value = page(count);
  const builder = await mount<Builder>('<km-block-builder></km-block-builder>');
  const start = performance.now();
  builder.value = value;
  await nextFrame();
  const drawn = performance.now() - start;
  const editors = Array.from(builder.querySelectorAll<HTMLKmEditorElement>('km-editor'));
  await Promise.all(editors.map(editor => editor.componentOnReady()));
  await nextFrame();
  const ready = performance.now() - start;
  expect(itemsOf(rootList(builder)).length).toBe(count);
  expect(builder.querySelectorAll('.km-editor__content').length).toBe(count);
  // A change: the first block moved down (its toolbar), drawn again.
  const first = itemsOf(rootList(builder))[0];
  first.focus();
  await nextFrame();
  const button = builder.querySelector<HTMLElement>('.km-block-builder__toolbar [data-action="moveDown"]') as HTMLElement;
  const moveStart = performance.now();
  button.click();
  await nextFrame();
  const moved = performance.now() - moveStart;
  expect(itemsOf(rootList(builder))[1]).toBe(first);
  // Typing: one step of the text of a block (the tree changes, nothing is drawn again).
  const editor = first.querySelector('km-editor') as HTMLKmEditorElement;
  const typeStart = performance.now();
  editor.dispatchEvent(new CustomEvent('kmInput', { bubbles: true, detail: { value: 'Changed' } }));
  const typed = performance.now() - typeStart;
  expect(builder.value.includes('Changed')).toBe(true);
  // The history: the typing undone (one editor restored), then the move undone and redone (drawn again).
  const step = async (action: () => Promise<boolean>) => {
    const from = performance.now();
    expect(await action()).toBe(true);
    await nextFrame();
    return performance.now() - from;
  };
  const undoTyping = await step(() => builder.undo());
  const undoMove = await step(() => builder.undo());
  expect(itemsOf(rootList(builder))[0]).toBe(first);
  const redoMove = await step(() => builder.redo());
  expect(itemsOf(rootList(builder))[1]).toBe(first);
  return { drawn, ready, moved, typed, undoTyping, undoMove, redoMove };
};

describe('km-block-builder: opening a page', () => {
  it('of 200 and 1,000 text blocks', async () => {
    // A first page, so that the code is loaded and compiled.
    await open(20);
    const results: Record<number, Awaited<ReturnType<typeof open>>> = {};
    for (const count of [200, 1000]) results[count] = await open(count);
    console.log(
      Object.entries(results)
        .map(
          ([count, { drawn, ready, moved, typed, undoTyping, undoMove, redoMove }]) =>
            `${count} text blocks: drawn in ${Math.round(drawn)} ms, every editor ready in ${Math.round(ready)} ms; a move drawn in ${Math.round(moved)} ms, a step of typing ${typed.toFixed(1)} ms; ` +
            `undo of typing ${Math.round(undoTyping)} ms, undo of a move ${Math.round(undoMove)} ms, redo ${Math.round(redoMove)} ms`,
        )
        .join('\n'),
    );
    // Five times the blocks take about five times as long (linear; quadratic work would take 25 times), whatever the speed of
    // the machine: the two pages are timed in the same run. A floor keeps a fast small page from making noise of the ratio.
    expect(results[1000].ready / Math.max(results[200].ready, 100)).toBeLessThan(12);
    // Bounds of about ten times what Chromium takes on a development machine, for the cost of a block itself.
    expect(results[200].ready).toBeLessThan(4_000);
    expect(results[1000].ready).toBeLessThan(15_000);
    expect(results[1000].moved).toBeLessThan(1_000);
    expect(results[1000].typed).toBeLessThan(50);
    for (const time of [results[1000].undoTyping, results[1000].undoMove, results[1000].redoMove]) expect(time).toBeLessThan(1_000);
  }, 120_000);
});

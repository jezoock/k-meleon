import { beforeAll, expect, it } from 'vitest';
import { mouse, nextFrame } from '../../../test/helpers/browser';
import { item, itemsOf, mountBuilder, p, registerFixtureBlockTypes, rootList, settle, texts } from '../../../test/helpers/block-builder';

beforeAll(registerFixtureBlockTypes);

const point = (element: Element, shareX = 0.5, shareY = 0.5) => {
  const box = element.getBoundingClientRect();
  return [box.left + box.width * shareX, box.top + box.height * shareY] as const;
};
const describeNode = (node: unknown) => (node instanceof Element ? `${node.localName}.${String(node.className).split(' ')[0]}` : String(node));

const watch = () => {
  const log: string[] = [];
  const start = performance.now();
  const push = (text: string) => log.push(`${Math.round(performance.now() - start)} ${text}`);
  const names = ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture', 'gotpointercapture', 'focusin', 'focusout', 'orderChange', 'selectstart', 'dragstart', 'scroll'];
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

it.each(Array.from({ length: 40 }, (_, index) => index))('top level %i', async () => {
  const builder = await mountBuilder(`${p('One')}\n${p('Two')}\n${p('Three')}`);
  const spy = watch();
  const [first, , third] = itemsOf(rootList(builder));
  await mouse.move(...point(first.querySelector('.km-block-builder__handle') as HTMLElement));
  await mouse.down();
  const to = point(third, 0.5, 0.85);
  spy.push(`to ${to.join(',')} ${describeNode(document.elementFromPoint(...to))} tops ${itemsOf(rootList(builder)).map(e => Math.round(e.getBoundingClientRect().top)).join('/')}`);
  await mouse.move(...to);
  await nextFrame();
  spy.push(`over ${describeNode(document.elementFromPoint(...to))} tops ${itemsOf(rootList(builder)).map(e => Math.round(e.getBoundingClientRect().top)).join('/')} scroll ${window.scrollY}`);
  await mouse.up();
  await settle(builder);
  spy.stop();
  if (texts(builder).join() !== 'Two,Three,One') console.log('DRAGDEBUG top\n' + spy.log.join('\nDRAGDEBUG '));
  expect(texts(builder)).toEqual(['Two', 'Three', 'One']);
});

it.each(Array.from({ length: 60 }, (_, index) => index))('nested %i', async () => {
  const value = `<!-- km:columns -->\n<!-- km:column -->\n${p('A')}\n${p('B')}\n<!-- /km:column -->\n<!-- km:column -->\n${p('C')}\n<!-- /km:column -->\n<!-- /km:columns -->`;
  const builder = await mountBuilder(value);
  builder.style.width = '600px';
  const column = itemsOf(item(builder, 0).querySelector('ds-sortable'))[0];
  const list = column.querySelector('ds-sortable') as HTMLElement;
  const [a, b] = itemsOf(list);
  const spy = watch();
  await mouse.move(...point(a.querySelector('.km-block-builder__handle') as HTMLElement));
  await mouse.down();
  const to = point(b, 0.5, 0.85);
  spy.push(`to ${to.join(',')} ${describeNode(document.elementFromPoint(...to))} tops ${itemsOf(list).map(e => Math.round(e.getBoundingClientRect().top)).join('/')}`);
  await mouse.move(...to);
  await nextFrame();
  spy.push(`over ${describeNode(document.elementFromPoint(...to))} tops ${itemsOf(list).map(e => Math.round(e.getBoundingClientRect().top)).join('/')} scroll ${window.scrollY}`);
  await mouse.up();
  await settle(builder);
  spy.stop();
  if (builder.value === value) console.log('DRAGDEBUG nested\n' + spy.log.join('\nDRAGDEBUG '));
  expect(builder.value).not.toBe(value);
});

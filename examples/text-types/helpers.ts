// What the tests of the example text types share: an editor without a view, to run their commands.

import { expect } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import type { KmDocument, KmElementNode, TextType } from '../../src/core';
import { EditorEngine } from '../../src/engine/editor';

/** The canonical form of a value: read, then written. */
export const rewrite = (type: TextType, source: string): string => writeValue(type, readValue(type, source));

/** The blocks of a value, as read. */
export const blocksOf = (type: TextType, source: string): KmDocument['content'] => readValue(type, source).content;

/** The URLs of the links of a value, in order. */
export const linksOf = (type: TextType, source: string): string[] => {
  const found: string[] = [];
  const walk = (node: KmElementNode) => {
    for (const child of node.content ?? []) {
      for (const mark of (child as { marks?: { type: string; attrs?: { href?: string } }[] }).marks ?? []) if (mark.type === 'link') found.push(String(mark.attrs?.href));
      walk(child as KmElementNode);
    }
  };
  walk(readValue(type, source) as unknown as KmElementNode);
  return found;
};

/** An editor of a value whose whole content is selected. */
export const selected = (type: TextType, value: string): EditorEngine => {
  const engine = new EditorEngine({ textType: type, value });
  expect(engine.exec('select-all')).toBe(true);
  return engine;
};

/** The commands of the buttons of the toolbar of a type, groups included. */
export const toolbarCommands = (type: TextType): string[] =>
  (type.toolbar ?? []).flatMap(item => (item === 'separator' ? [] : 'items' in item ? item.items.map(button => button.command) : [item.command]));

// The helpers of the browser tests of <km-block-builder>: the block types of the fixtures registered in the registry of the
// page, and what the tests read of a builder.

import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { getBlockTypeRegistry } from '../../src/core/blocks';
import { blockTypes } from '../fixtures/block-types';
import { mount, nextFrame } from './browser';

/**
 * Registers the block types of the fixtures (paragraph, heading, separator, columns, column, image), in that order, in the
 * registry of the page, which the builders share (their paragraph is then the fixture's, not the built-in one). Each test file
 * has a page of its own.
 */
export const registerFixtureBlockTypes = () => {
  const registry = getBlockTypeRegistry();
  for (const type of blockTypes) if (!registry.has(type.name)) registry.register(type);
};

export type Builder = HTMLKmBlockBuilderElement;

/** A text block of the string format. */
export const p = (text: string, type = 'paragraph') => `<!-- km:${type} -->\n${text}\n<!-- /km:${type} -->`;

/** Mounts a builder with a value (set as a property: no attribute to escape) and waits for its editors. */
export const mountBuilder = async (value: string, attributes = ''): Promise<Builder> => {
  const builder = await mount<Builder>(`<km-block-builder ${attributes}></km-block-builder>`);
  builder.value = value;
  await settle(builder);
  return builder;
};

/**
 * Waits for the builder to draw, and for its editors to be loaded, with their text types: a type loaded on demand replaces the
 * editable element of its editor when it comes, and the caret with it.
 */
export const settle = async (builder: Builder) => {
  await nextFrame();
  await Promise.all(Array.from(builder.querySelectorAll<HTMLKmEditorElement>('km-editor')).map(editor => editor.componentOnReady()));
  await expect.poll(() => builder.querySelector('km-editor.--loading')).toBeNull();
  // One thing of a hand-over (stand-in.ts) is waited for: a block that Enter, Backspace or the "/" menu took away is drawn,
  // out of sight, until the editor of the new block has taken over. Where no block is taken away (a split), the hand-over is
  // not waited for: a test that reads the focus or the editor of the new block polls for it.
  await expect.poll(() => builder.querySelector('.km-block-builder__block.--leaving'), { timeout: 10_000 }).toBeNull();
  await nextFrame();
};

/** The elements of the blocks of a list (the top level by default), in the order of the page. */
export const itemsOf = (list: Element | null): HTMLElement[] =>
  Array.from(list?.children ?? []).filter((child): child is HTMLElement => child.classList.contains('km-block-builder__block'));

/** The top-level list of a builder. */
export const rootList = (builder: Builder) => builder.querySelector<HTMLElement>(':scope > .km-block-builder__list');

/** The element of the block of an index at the top level. */
export const item = (builder: Builder, index: number) => itemsOf(rootList(builder))[index];

/** The texts of the top-level text blocks, as their editors show them. */
export const texts = (builder: Builder) => itemsOf(rootList(builder)).map(element => element.querySelector('.km-editor__content')?.textContent ?? null);

/** The editable element of the editor of a block. */
export const contentOf = (element: Element) => element.querySelector<HTMLElement>(':scope > .km-block-builder__body > km-editor .km-editor__content');

/** A button of the toolbar of the selected block. */
export const toolbarButton = (builder: Builder, action: string) => builder.querySelector<HTMLElement>(`.km-block-builder__toolbar [data-action="${action}"]`);

/** The entries of the menu that is open. */
export const menuEntries = (builder: Builder) => Array.from(builder.querySelectorAll<HTMLElement>('.km-block-builder__menu [role="menuitem"]'));

/** The texts of the entries of the menu that is open. */
export const menuLabels = (builder: Builder) => menuEntries(builder).map(entry => entry.textContent);

/** Clicks an entry of the open menu by its text, and waits for the builder. */
export const choose = async (builder: Builder, label: string) => {
  const entry = menuEntries(builder).find(candidate => candidate.textContent === label);
  if (!entry) throw new Error(`no entry "${label}" in the menu: ${menuLabels(builder).join(', ')}`);
  await userEvent.click(entry);
  await settle(builder);
};

/** Focuses a block (its element), as Tab would, and waits for its toolbar. */
export const select = async (builder: Builder, element: HTMLElement) => {
  element.focus();
  await settle(builder);
};

/** What the live region of a builder tells. */
export const status = (builder: Builder) => builder.querySelector(':scope > .km-block-builder__status')?.textContent?.replace(/\u00a0$/, '') ?? '';

/** The element that has the focus. */
export const focused = () => document.activeElement;

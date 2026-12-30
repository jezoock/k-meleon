// `characterNames()`: a trigger that suggests, on the character lines of a screenplay, the characters the script has already,
// and those the application adds (a cast list). It inserts a name as text: Fountain has no entity. The screenplay type knows
// nothing of it, so an application without autocompletion bundles none of this.
//
// The names are read from the document of the editor (`connect()` of its provider), which is built for each read: not at each
// keystroke. They are collected when a cue is first asked about, and kept while the edits stay in that cue; any other change
// (another block, a paste, undo, a new value) drops them. The cue being written is left out of what it is suggested.
//
// In a block builder, the names are those of every screenplay block of the page: the builder gives its text blocks of the text
// type of the editor (src/core/internal.ts), from its model. What is read of a block is kept under its object, which a change
// replaces, for every editor of the trigger: a change of the page costs the reading of the blocks it changed.
//
// Names are compared without case nor accents, and without what a cue adds to a name: extensions in parentheses (`(V.O.)`,
// `(CONT'D)`), the `^` of dual dialogue, the `@` that forces a cue. The most frequent first, then the first to speak: the list
// does not reorder as the scene goes on.

import { fold } from '../core/fold';
import { CHANGED_TEXTBLOCK, PAGE_BLOCKS_EVENT } from '../core/internal';
import type { PageBlocks, PageBlocksDetail } from '../core/internal';
import type { AutocompleteTrigger, CharacterNamesOptions, DataProvider, KmDocument, KmNode, ProviderContext } from '../core';
import { staticSource } from './static-source';

/** The most characters a script is read for, and the longest name one has. */
const MAX_NAMES = 1000;
const MAX_NAME_LENGTH = 100;
/** How far after the caret the end of a cue is looked for. */
const CUE_TAIL = 200;
/** A letter or a digit at the start of a text: the caret is inside a name. */
const INSIDE_NAME = /^[\p{L}\p{N}]/u;
/** The marks of what is in a line but is no part of it: inline notes and omitted text. */
const ASIDES = new Set(['inlineNote', 'inlineBoneyard']);

/** The name a cue gives: its first line without extensions, the `^` of dual dialogue, the `@` of a forced cue. */
export const characterName = (cue: string): string => {
  let name = '';
  let depth = 0;
  for (const char of cue) {
    if (char === '\n') break;
    if (char === '(') depth++;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (!depth) name += char;
  }
  name = name.replace(/\s+/g, ' ').trim();
  if (name.endsWith('^')) name = name.slice(0, -1).trimEnd();
  return name.startsWith('@') ? name.slice(1).trim() : name;
};

/** The text of a block, asides left out; a line break ends a line. */
const textOf = (block: KmNode): string => {
  let text = '';
  for (const node of (block as { content?: readonly KmNode[] }).content ?? []) {
    if (node.type !== 'text') text += '\n';
    else if (!(node as { marks?: readonly { type: string }[] }).marks?.some(mark => ASIDES.has(mark.type))) text += (node as { text: string }).text;
  }
  return text;
};

/** A character of the script: its name as first written, and how many cues it has. */
export interface Character {
  name: string;
  count: number;
}

/** The characters of the blocks of a type (`character`) in a document, by folded name, in the order they first speak. */
export const charactersOf = (document: KmDocument, type = 'character'): Map<string, Character> => {
  const found = new Map<string, Character>();
  const pending: KmNode[] = [...(document.content ?? [])].reverse();
  while (pending.length) {
    const node = pending.pop() as KmNode;
    if (node.type !== type) {
      const { content } = node as { content?: readonly KmNode[] };
      for (let i = (content?.length ?? 0) - 1; i >= 0; i--) pending.push((content as KmNode[])[i]);
      continue;
    }
    const name = characterName(textOf(node));
    if (!name || name.length > MAX_NAME_LENGTH) continue;
    const key = fold(name);
    const character = found.get(key);
    if (character) character.count++;
    else if (found.size < MAX_NAMES) found.set(key, { name, count: 1 });
  }
  return found;
};

/**
 * The characters of several scripts, in their order: the counts added, each name as first met. A character without a cue (the
 * one being written) brings neither its name nor its place.
 */
export const mergeCharacters = (scripts: Iterable<ReadonlyMap<string, Character>>): Map<string, Character> => {
  const all = new Map<string, Character>();
  for (const script of scripts)
    for (const [key, { name, count }] of script) {
      if (count <= 0) continue;
      const character = all.get(key);
      if (character) character.count += count;
      else if (all.size < MAX_NAMES) all.set(key, { name, count });
    }
  return all;
};

/** The page around an editor, in a block builder; `undefined` outside one. */
const pageOf = (context: ProviderContext): PageBlocks | undefined => {
  const detail: PageBlocksDetail = { textType: context.textType };
  context.host.dispatchEvent(new CustomEvent(PAGE_BLOCKS_EVENT, { bubbles: true, detail }));
  return detail.page;
};

/** Whether the other blocks of the page are those read before, at the same places. */
const samePage = (before: PageBlocks | undefined, page: PageBlocks | undefined): boolean =>
  before === page ||
  (!!before && !!page && before.own === page.own && before.blocks.length === page.blocks.length && page.blocks.every((block, i) => i === page.own || block === before.blocks[i]));

/** The characters of the blocks of the pages read, by the object of a block. */
type PageCache = WeakMap<object, ReadonlyMap<string, Character>>;

/** The characters of the page: those of the script of the editor at its place among those of the other blocks. */
const charactersOfPage = (page: PageBlocks, own: ReadonlyMap<string, Character>, type: string, cache: PageCache): Map<string, Character> =>
  mergeCharacters(
    page.blocks.map((block, index) => {
      if (index === page.own) return own;
      let characters = cache.get(block);
      if (!characters) cache.set(block, (characters = charactersOf(page.read(index), type)));
      return characters;
    }),
  );

/**
 * The provider of a list of characters, for a query typed on a character line. Nothing is suggested once the name is written
 * in full, or past it (an extension, `(V.O.)`): Enter then leads on to the dialogue, as without a list.
 */
const providerOf = (characters: Iterable<Character>, cast: readonly string[]): DataProvider => {
  const all = new Map<string, Character>();
  for (const { name, count } of characters) if (count > 0) all.set(fold(name), { name, count });
  for (const given of cast) {
    const name = characterName(given).toUpperCase();
    if (name && name.length <= MAX_NAME_LENGTH && !all.has(fold(name))) all.set(fold(name), { name, count: 0 });
  }
  // A stable sort: among equals, the order of the script, then of the cast.
  const names = Array.from(all.values()).sort((a, b) => b.count - a.count);
  const written = new Set(names.map(({ name }) => name.normalize('NFC').toLowerCase()));
  const source = staticSource(names.map(({ name }) => name));
  return {
    search(query, options) {
      const typed = characterName(query);
      if (/[()^]/.test(query) || written.has(typed.normalize('NFC').toLowerCase())) return [];
      return source.search(typed, options);
    },
  };
};

/**
 * The provider of one editor: the names of its script, collected for the cue being written, and, in a block builder, those of
 * the other screenplay blocks, listed again when one of them changed.
 */
const connected = (context: ProviderContext, cast: readonly string[], pages: PageCache): DataProvider => {
  let cue: { start: number; block: string; characters: Map<string, Character> } | undefined;
  let listed: { cue: object; page: PageBlocks | undefined; source: DataProvider } | undefined;
  /** Where the textblock of the caret starts. */
  const blockStart = () => context.selection.head - context.textBefore().length;
  context.onUpdate(update => {
    const { docChanged, origin, input } = update;
    if (!docChanged || !cue) return;
    // Typing that changes nothing out of the cue the names were read for changes none of the others. What a change touched
    // says it, not where the caret is: a replacement may remove later cues and leave the caret in this one.
    const typing = origin === 'user' && (input === undefined || input === 'composition');
    if (!typing || (update as { [CHANGED_TEXTBLOCK]?: number })[CHANGED_TEXTBLOCK] !== cue.start) cue = undefined;
  });
  return {
    search(query, options) {
      const { head, block } = context.selection;
      const tail = context.textBetween(head, head + CUE_TAIL).split('\n')[0];
      // In the middle of a name, a choice would leave its end after it.
      if (INSIDE_NAME.test(tail)) return [];
      const start = blockStart();
      if (cue?.start !== start || cue.block !== block.type) {
        const characters = charactersOf(context.getDocument(), block.type);
        // The cue being written is not suggested to itself.
        const self = characters.get(fold(characterName(context.textBefore() + tail)));
        if (self) self.count--;
        cue = { start, block: block.type, characters };
      }
      const page = pageOf(context);
      if (listed?.cue !== cue || !samePage(listed.page, page)) {
        const characters = page ? charactersOfPage(page, cue.characters, block.type, pages) : cue.characters;
        listed = { cue, page, source: providerOf(characters.values(), cast) };
      }
      return listed.source.search(query, options);
    },
  };
};

/**
 * A trigger on the character lines of a screenplay (`block: 'character'`) that suggests the characters of the script (in a
 * block builder, of every screenplay block of the page), and `names`, and inserts the choice as text: `createAutocomplete({ triggers: [characterNames()] })`. The list opens after the
 * first letter of a cue.
 * @experimental
 */
export const characterNames = (options: CharacterNamesOptions = {}): AutocompleteTrigger => {
  const cast = options?.names ?? [];
  if (!Array.isArray(cast) || cast.some(name => typeof name !== 'string')) throw new TypeError('characterNames(): options.names must be a list of names');
  const names = [...cast];
  const alone = providerOf([], names);
  // Read once for the editors of every block of a builder.
  const pages: PageCache = new WeakMap();
  return {
    block: 'character',
    insert: 'text',
    provider: {
      search: (query, searching) => alone.search(query, searching),
      connect: context => connected(context, names, pages),
    },
  };
};

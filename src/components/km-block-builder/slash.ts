// The "/" menu, without the DOM: what the text of a block says, the block types it offers, and those its filter keeps.

import type { BlockModel, BlockTree } from '../../core/blocks';
import { createFrom } from './across';
import { indexTree } from './structure';
import type { Offered } from './structure';

/** The longest filter typed after "/": past it, the text is text. */
export const MAX_SLASH_QUERY = 40;

/** The filter of the "/" menu in a text that is one line starting with "/"; `undefined` for another text. */
export const slashQuery = (line: string | undefined): string | undefined => (line?.startsWith('/') && line.length <= MAX_SLASH_QUERY + 1 ? line.slice(1) : undefined);

/** A block type the menu offers: it takes the place of the block (`replace`), or goes after it. */
export interface SlashType {
  type: string;
  replace: boolean;
}

/**
 * The block types that may take the place of a text block, or else go after it, in the order of the registry. A block that
 * only goes in some containers (a list item) does not offer its own type: it would change nothing.
 */
export const slashTypes = (model: BlockModel, tree: BlockTree, id: string, offered: Offered = () => true): SlashType[] => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text') return [];
  const { textType } = place.block;
  const parent = place.parent?.id ?? null;
  return model.registry.names().flatMap((type): SlashType[] => {
    if (!offered(type) || (type === place.block.type && model.registry.get(type)?.parents)) return [];
    const block = createFrom(model, type, textType);
    if (!block) return [];
    if (model.apply(tree, { op: 'replace', id, block }).ok) return [{ type, replace: true }];
    return model.apply(tree, { op: 'insert', parent, index: place.index + 1, block }).ok ? [{ type, replace: false }] : [];
  });
};

/** A text as the filter compares it: small letters, without accents. */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The entries whose label or name holds the query, those where a word starts with it first. */
export const filterSlash = <T extends { type: string; label: string }>(entries: readonly T[], query: string): T[] => {
  const wanted = fold(query);
  if (!wanted) return entries.slice();
  const rank = (entry: T): number => {
    const texts = [fold(entry.label), fold(entry.type)];
    if (texts.some(text => text.startsWith(wanted) || text.split(/[\s/-]+/).some(word => word.startsWith(wanted)))) return 0;
    return texts.some(text => text.includes(wanted)) ? 1 : 2;
  };
  return entries
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .filter(candidate => candidate.rank < 2)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(candidate => candidate.entry);
};

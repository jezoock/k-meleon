// `staticSource()`: a provider over a list in memory (people, tags, the names of a screenplay). It is synchronous, so the
// plugin asks it at each keystroke, neither debounced nor cached. Case and accents are folded once, when the source is made,
// and a search is one pass over the folded texts: 10,000 items answer in a few milliseconds.
//
// Ranking: the labels that start with the query, then those with a word that does, then the items whose keywords have such a
// word, then, with `anywhere`, those that hold the query inside a word; within a rank, the order of the list. A description is
// not searched (a team name would bring the whole team): put in `keywords` what else should find an item. No highlight is
// given: the plugin marks the label where it holds the query, a start of word first, as the ranking reads it.

import { fold } from '../core/fold';
import type { DataProvider, StaticSourceOptions, StaticSuggestion, Suggestion } from '../core';

/** A letter or a digit at the end of a text: what follows it does not start a word. */
const IN_WORD = /[\p{L}\p{N}]$/u;

/** How well a folded text holds a folded query: at its start (0), at the start of a word (1), inside one (2), not at all. */
const rankIn = (text: string, query: string): number => {
  let at = text.indexOf(query);
  if (at <= 0) return at === 0 ? 0 : NONE;
  // Two code units back: a letter beyond the basic plane takes two.
  while (at >= 0) {
    if (!IN_WORD.test(text.slice(Math.max(0, at - 2), at))) return 1;
    at = text.indexOf(query, at + 1);
  }
  return 2;
};

const NONE = 3;

/** An item, with its texts folded. */
interface Entry {
  suggestion: Suggestion;
  label: string;
  keywords: readonly string[];
}

const entryOf = (item: unknown): Entry | undefined => {
  // A string is its own id and label.
  const suggestion = typeof item === 'string' ? { id: item, label: item } : (item as StaticSuggestion | null | undefined);
  if (!suggestion || typeof suggestion !== 'object' || typeof suggestion.label !== 'string' || !suggestion.label) return undefined;
  const { keywords } = suggestion as StaticSuggestion;
  return {
    suggestion,
    label: fold(suggestion.label),
    keywords: Array.isArray(keywords) ? keywords.filter(keyword => typeof keyword === 'string').map(fold) : [],
  };
};

/**
 * A `DataProvider` over a list: suggestions, or strings (their own `id` and `label`). The list is read now, once: for a list
 * that changes, make another source (or write a provider). The first item of an `id` is kept. An empty query gives the first
 * items.
 * @experimental
 */
export const staticSource = (items: readonly (StaticSuggestion | string)[], options: StaticSourceOptions = {}): DataProvider => {
  if (!Array.isArray(items)) throw new TypeError('staticSource(): items must be a list');
  const anywhere = !!options?.anywhere;
  const entries: Entry[] = [];
  const seen = new Set<unknown>();
  for (const item of items) {
    const entry = entryOf(item);
    if (!entry || seen.has(entry.suggestion.id)) continue;
    seen.add(entry.suggestion.id);
    entries.push(entry);
  }
  return {
    search(query, { limit }) {
      const wanted = fold(query);
      if (!wanted) return entries.slice(0, limit).map(entry => entry.suggestion);
      // One bucket per rank, none longer than what is shown.
      const ranks: Suggestion[][] = [[], [], [], []];
      for (const { suggestion, label, keywords } of entries) {
        const inLabel = rankIn(label, wanted);
        let rank = inLabel < 2 ? inLabel : NONE + 1;
        if (rank > 1) {
          let inKeyword = NONE;
          for (const keyword of keywords) inKeyword = Math.min(inKeyword, rankIn(keyword, wanted));
          if (inKeyword < 2) rank = 2;
          else if (anywhere && Math.min(inLabel, inKeyword) === 2) rank = 3;
        }
        if (rank > 3 || ranks[rank].length >= limit) continue;
        ranks[rank].push(suggestion);
        // Nothing can come before them any more.
        if (ranks[0].length >= limit) break;
      }
      return ranks.flat().slice(0, limit);
    },
  };
};

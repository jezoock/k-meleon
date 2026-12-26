// The texts of the list of suggestions: label keys of the editor, so that `labels` of `<km-editor>` (an object or its JSON, as
// `k-meleon/labels/fr` gives it) translates them with the rest; these are the English ones. Read when a list opens, so that a
// change of `labels` shows at the next one. The count has two forms, as ds-suggestions takes them (`{ one, other }`).

import type { EditorLabels } from '../core';

/** The English texts of the autocompletion. */
export const AUTOCOMPLETE_LABELS = {
  autocompleteList: 'Suggestions',
  autocompleteLoading: 'Loading…',
  autocompleteEmpty: 'No suggestions',
  autocompleteCountOne: '{count} suggestion',
  autocompleteCount: '{count} suggestions',
} as const;

export type AutocompleteLabelKey = keyof typeof AUTOCOMPLETE_LABELS;

/** The texts of an editor (`<km-editor>.labels`) for the keys of the autocompletion, over the English ones. */
export const autocompleteLabels = (host: HTMLElement): Record<AutocompleteLabelKey, string> => {
  let given: unknown = (host as HTMLElement & { labels?: EditorLabels | string }).labels;
  if (typeof given === 'string') {
    try {
      given = JSON.parse(given);
    } catch {
      given = undefined;
    }
  }
  const texts: Record<AutocompleteLabelKey, string> = { ...AUTOCOMPLETE_LABELS };
  if (given && typeof given === 'object') {
    for (const key of Object.keys(AUTOCOMPLETE_LABELS) as AutocompleteLabelKey[]) {
      const text = (given as Record<string, unknown>)[key];
      if (typeof text === 'string' && text.trim()) texts[key] = text;
    }
  }
  return texts;
};

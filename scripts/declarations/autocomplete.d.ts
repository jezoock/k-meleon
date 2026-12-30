// The declarations of `k-meleon/autocomplete`, written by hand: scripts/build-autocomplete.mjs copies them (but this header) to
// dist/autocomplete/index.d.ts. They name the types of the core as `k-meleon`, so that a provider written against those fits,
// and leave out what the entry point does not promise. src/autocomplete/declarations.spec.ts checks that each export of
// src/autocomplete/index.ts has the type declared here (`npm run typecheck`, ADR 0012): a signature changed in the code and
// not here would be an API that the report of the public API does not show.

import type { AutocompleteTrigger, CharacterNamesOptions, CreateAutocomplete, DataProvider, JsonSourceOptions, StaticSourceOptions, StaticSuggestion } from 'k-meleon';

export type {
  AutocompleteInsert,
  AutocompleteMatch,
  AutocompleteOptions,
  AutocompleteTrigger,
  CharacterNamesOptions,
  DataProvider,
  JsonSourceOptions,
  ProviderContext,
  SearchOptions,
  StaticSourceOptions,
  StaticSuggestion,
  Suggestion,
} from 'k-meleon';

/**
 * Creates the autocompletion plugin, for `<km-editor>.plugins` or `TextType.plugins`: a list of suggestions while a trigger is
 * typed (`@lé`), and an entity (or text) in its place once one is chosen. Throws a `TypeError` for options it cannot run.
 * @experimental
 */
export declare const createAutocomplete: CreateAutocomplete;

/**
 * A provider over a list in memory: suggestions, or strings. Matching ignores case and accents: the start of a label first,
 * then the start of a word, then `keywords`.
 * @experimental
 */
export declare const staticSource: (items: readonly (StaticSuggestion | string)[], options?: StaticSourceOptions) => DataProvider;

/**
 * A provider over a JSON endpoint, or over a JSON file fetched once and filtered in the page (`filter`). Throws a
 * `TypeError` for options it cannot run.
 * @experimental
 */
export declare const jsonSource: (options: JsonSourceOptions) => DataProvider;

/**
 * A trigger for the character lines of a screenplay: the characters of the script (in a block builder, of every screenplay block
 * of the page) and `names`, inserted as text.
 * @experimental
 */
export declare const characterNames: (options?: CharacterNamesOptions) => AutocompleteTrigger;

/** The English texts of the list, by label key of the editor (`labels` of `<km-editor>` translates them). */
export declare const AUTOCOMPLETE_LABELS: {
  readonly autocompleteList: string;
  readonly autocompleteLoading: string;
  readonly autocompleteEmpty: string;
  readonly autocompleteCountOne: string;
  readonly autocompleteCount: string;
};

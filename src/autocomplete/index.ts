// The entry point `k-meleon/autocomplete` (experimental in 0.5.0): `createAutocomplete()`, an editor plugin, and its ready-made
// sources (`staticSource()`, `jsonSource()`, `characterNames()` for a screenplay), apart from the main entry so that an
// application without autocompletion loads none of it. Its types are those of the core (`k-meleon`), so that a provider
// written against them fits. docs/guides/autocomplete.md, docs/adr/0011-autocomplete.md.

export { createAutocomplete } from './plugin';
export { staticSource } from './static-source';
export { jsonSource } from './json-source';
export { characterNames } from './characters';
export { AUTOCOMPLETE_LABELS } from './labels';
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
} from '../core';

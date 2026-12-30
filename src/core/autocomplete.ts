// Autocompletion on linked data (V4, docs/adr/0011-autocomplete.md): the shapes of `createAutocomplete()` of
// `k-meleon/autocomplete`, an `EditorPlugin`. A trigger says what opens the list of suggestions in the text and where its query
// is; a provider gives the suggestions of a query; choosing one inserts a linked entity (src/core/entity.ts) or text. Types only:
// the code is in src/autocomplete/, an entry point of its own, so that an application without autocompletion does not load it.
// Experimental in 0.5.0.

import type { KmNode, Position } from './document';
import type { EditorPlugin, PluginContext } from './plugin';
import type { IconName } from './text-type';

/**
 * A suggestion of a provider. Data the editor does not trust: one whose `id` or `label` cannot make an entity (empty, too long,
 * a label of several lines) is left out, and every text is shown as text.
 * @experimental
 */
export interface Suggestion {
  /** The id of the record (`42`): kept in the inserted entity. 1 to 256 characters (`MAX_ENTITY_ID_LENGTH`). */
  id: string;
  /** The text shown in the list, and the label of the inserted entity (the trigger before it, for a prefix). One line, 1 to 256 characters. */
  label: string;
  /** A second line of text in the list (a team, an email address). */
  description?: string;
  /** The URL of an image before the texts (an avatar): `http:`, `https:`, `blob:`, `data:image/…` or relative; another is ignored. */
  image?: string;
  /** An icon of dot-stash before the texts, without `image`. */
  icon?: IconName;
  /** Shown, but never active nor chosen. */
  disabled?: boolean;
  /** The parts of `label` to mark, as `[start, end]` pairs of `slice()`; default: where the label holds the query (accents aside). */
  highlight?: readonly (readonly [number, number])[];
  /**
   * Data of the host application, given back when the suggestion is chosen (`onChoose`). The plugin neither reads, copies nor
   * serializes it: it is whatever the host put there, for the host to narrow.
   */
  data?: unknown;
}

/**
 * What a provider is told with a query.
 * @experimental
 */
export interface SearchOptions {
  /** Aborted when the query changes or the list closes: a request still running is of no use any more. */
  signal: AbortSignal;
  /** The most suggestions shown (`AutocompleteTrigger.limit`): more are left out. */
  limit: number;
}

/**
 * The editor, for a provider that reads it (`DataProvider.connect()`): the reads of a `PluginContext`, and its updates. What
 * edits, decorates, takes keys or shows something is left out, as it would act in the name of the autocompletion: that is a
 * plugin of its own, next to it. An allow-list, so that a member added to `PluginContext` is not given to providers until it is
 * chosen for them. The editor implements it: it may gain members in a minor release, so that a host implements it in its tests
 * only.
 * @experimental
 */
export type ProviderContext = Pick<
  PluginContext,
  'host' | 'textType' | 'mode' | 'readOnly' | 'selection' | 'getDocument' | 'textBefore' | 'textBetween' | 'is' | 'canExec' | 'canApply' | 'coordsAt' | 'onUpdate'
>;

/**
 * Where suggestions come from: a list (synchronous, answered at once) or a server (a promise, asked once the user pauses).
 * An error, a rejection or something that is not a list empties the list, and is reported on the console; the editor goes on.
 * @experimental
 */
export interface DataProvider {
  search(query: string, options: SearchOptions): readonly Suggestion[] | PromiseLike<readonly Suggestion[]>;
  /**
   * For a provider that reads the editor it suggests in (the character names of a screenplay). Called at each setup of the
   * plugin, once per editor, before any search; what it returns is searched in that editor instead of this provider, so that
   * what it keeps is of one editor, also where several editors share one plugin. Its listeners (`context.onUpdate()`) are
   * called before the plugin asks it, and are removed with the plugin.
   */
  connect?(context: ProviderContext): DataProvider;
}

/**
 * An item of `staticSource()` of `k-meleon/autocomplete`: a suggestion, and the other words it is found by.
 * @experimental
 */
export interface StaticSuggestion extends Suggestion {
  /** Searched as the label is (a nickname, an email address), after the labels that match; never shown. */
  keywords?: readonly string[];
}

/**
 * The options of `staticSource()`.
 * @experimental
 */
export interface StaticSourceOptions {
  /** Also match inside words, after the matches at the start of a label or of a word (for languages written without spaces). Default `false`. */
  anywhere?: boolean;
}

/**
 * The options of `jsonSource()` of `k-meleon/autocomplete`: suggestions from a JSON endpoint (docs/guides/autocomplete.md,
 * "Security").
 * @experimental
 */
export interface JsonSourceOptions {
  /**
   * Where the suggestions are: an `http:` or `https:` URL, absolute or relative to the page, or a URL of the page's own origin
   * whatever its scheme (`app:`, `capacitor:`, `tauri:`; a `file:` one only with `fetch`). In a string, `{query}` is replaced
   * by the query, percent-encoded (never in the scheme or the host), and `{limit}` by the most suggestions shown. A function
   * gets the query percent-encoded already: put it in the URL as it is. It returns `undefined` or `null` to send no request.
   */
  url: string | ((query: string, options: { limit: number }) => string | URL | null | undefined);
  /** Where the list is in the response: a path of property names (`'data.users'`), or a function. Default: the response is the list. */
  items?: string | ((data: unknown) => unknown);
  /** The suggestion of an item, or `null` to leave it out. Default: its `id`, `label`, `description` and `image`, nothing else. */
  map?: (item: unknown) => Suggestion | null | undefined;
  /**
   * Fetch the list once and filter it here, as `staticSource()` does, instead of asking the server for each query (a static
   * JSON file). The URL then has no `{query}` nor `{limit}`, and a function gets `''` and no limit
   * (`Number.MAX_SAFE_INTEGER`). The list is kept by the source; a failed load is tried again. Default `false`.
   */
  filter?: boolean | StaticSourceOptions;
  /** Headers of the request (an object, pairs or `Headers`), with `Accept: application/json` unless an `Accept` is given. */
  headers?: HeadersInit;
  /** Whether cookies go with the request. Default `'same-origin'`. */
  credentials?: 'omit' | 'same-origin' | 'include';
  /** Replaces `fetch()` (a token to add, a `POST`, a test): it gets the URL checked, and the `init` of the request, with its `signal`. */
  fetch?: (url: string, init: RequestInit) => PromiseLike<Response>;
  /** The longest response read, in bytes (once decompressed). Default 1,000,000. */
  maxBytes?: number;
  /** The longest a request and its response may take, in milliseconds. Default 30,000. */
  timeout?: number;
}

/**
 * The options of `characterNames()` of `k-meleon/autocomplete`.
 * @experimental
 */
export interface CharacterNamesOptions {
  /** Characters to suggest besides those of the script (a cast list); put in capitals, after those the script has. */
  names?: readonly string[];
}

/**
 * A trigger in the text: where it starts, the query it gives, and the trigger it is of.
 * @experimental
 */
export interface AutocompleteMatch {
  trigger: AutocompleteTrigger;
  /** The text the provider is asked for. */
  query: string;
  /** Where the trigger starts: a choice replaces the text from here to `to`. */
  from: Position;
  /** The caret. */
  to: Position;
}

/**
 * What a choice inserts in place of the trigger and its query: an entity, its label as text, or what a function gives (a text,
 * or nodes of the document: an entity, text with marks), checked by the schema of the type as any edit.
 * @experimental
 */
export type AutocompleteInsert = 'entity' | 'text' | ((suggestion: Suggestion, match: AutocompleteMatch) => string | readonly KmNode[] | null | undefined);

/**
 * What opens the suggestions, and what choosing one inserts. A trigger is one of four kinds, by the field it has:
 *
 * - `trigger` alone, a prefix at the start of a word (`@`, `#`): the query is the text after it up to the caret;
 * - `trigger` and `close`, a pair (`[[` … `]]`): the query is the text after the opening, which the closing ends;
 * - `pattern`, a regular expression matched against the text before the caret, anchored at the caret: its group named `query`
 *   (or else its first group) is the query, and the whole match is replaced;
 * - `block`, a textblock type with no trigger text: the text of the textblock before the caret is the query.
 *
 * @experimental
 */
export interface AutocompleteTrigger {
  /** The text that opens the list (`@`, `#`, `[[`): 1 to 8 characters, no space. */
  trigger?: string;
  /** With `trigger`, the text that closes a pair (`]]`): a query that holds it is closed. A choice replaces a closing right after the caret too. */
  close?: string;
  /** A pattern of the host's syntax (`/:(\w+)$/` for emoji codes), matched against at most `maxLength` × 2 characters before the caret. */
  pattern?: RegExp;
  /** A textblock type (`character`, in the screenplay type): the whole text before the caret, in a textblock of this type, is the query. */
  block?: string;
  provider: DataProvider;
  /** `'entity'` (default): an `entity` atom of `kind`, as the type writes it (`[@Léa](km:user/42)`); `'text'`: the label as text; or a function. */
  insert?: AutocompleteInsert;
  /** The `kind` of the inserted entities (`user`, `tag`): a lowercase letter, then up to 31 lowercase letters, digits and `-`. Required for entities. */
  kind?: string;
  /**
   * Whether the label of an inserted entity, or the text inserted, starts with the trigger (`@Léa`), and, for a pair, ends with
   * its closing (`[[Projet]]`). Default: `true` for a prefix only.
   */
  keepTrigger?: boolean;
  /** Whether a space follows what a choice inserts, unless the text after it starts with a space or a punctuation mark. Default: `true`, but for `block`. */
  space?: boolean;
  /** The textblock types where it opens. Default: all but code (a code block, inline code), where it never opens. Not for `block`. */
  in?: readonly string[];
  /** The shortest query that opens the list. Default `0` (`@` alone shows it), `1` for `block`. */
  minLength?: number;
  /** The longest query, at most 200: a longer one closes the list. Default `50`. */
  maxLength?: number;
  /** Whether the query may hold spaces (`@Léa Dupont`): single spaces between words. Default: `false` for a prefix, `true` for the others. */
  spaces?: boolean;
  /** The most suggestions shown, 1 to 50. Default `8`. */
  limit?: number;
  /** The pause, in ms, before an asynchronous provider is asked again while the user types, at most 5,000. Default `150`; a synchronous provider answers at once. */
  debounce?: number;
  /**
   * The answers of an asynchronous provider kept, by query: `size` entries (at most 500; the least recently used goes first),
   * each `ttl` ms (1 to 86,400,000: 24 hours). Default `{ size: 50, ttl: 300000 }`; `false`: none.
   */
  cache?: false | { size?: number; ttl?: number };
  /** Whether Tab chooses too, as Enter. Default `true`. */
  tabChooses?: boolean;
  /** Whether a query without suggestions shows "No suggestions" (else the list closes). Default `false`. */
  showEmpty?: boolean;
  /** The accessible name of the list (`People`). Default: the `autocompleteList` label of the editor ("Suggestions"). */
  label?: string;
  /** Called once a suggestion is inserted (to notify the people mentioned, to read its `data`). */
  onChoose?(suggestion: Suggestion, match: AutocompleteMatch): void;
}

/**
 * The options of `createAutocomplete()`.
 * @experimental
 */
export interface AutocompleteOptions {
  /** The triggers, in order: where two match at the caret, the one that starts nearer to it wins, then the first. */
  triggers: readonly AutocompleteTrigger[];
  /** The name of the plugin (`autocomplete`): two autocompletions in one editor need two names. */
  name?: string;
}

/**
 * Creates the autocompletion plugin (`k-meleon/autocomplete`).
 * @experimental
 */
export type CreateAutocomplete = (options: AutocompleteOptions) => EditorPlugin;

// Autocompletion on linked data (V4): only the shapes that show it fits the plugin contract. KM-40 designs it; everything
// here is provisional.

import type { JsonValue } from './document';
import type { EditorPlugin } from './plugin';
import type { IconName } from './text-type';

/**
 * A suggestion of a data provider.
 * @experimental
 */
export interface Suggestion {
  /** The id of the record: kept in the inserted entity. */
  id: string;
  /** The text shown in the list, and the label of the inserted entity (without the trigger). */
  label: string;
  description?: string;
  icon?: IconName;
  /** Data of the host application, given back when the suggestion is chosen. */
  data?: JsonValue;
}

/**
 * Where suggestions come from: synchronous (a static list) or asynchronous (a server); `signal` aborts a search that a
 * newer query replaced.
 * @experimental
 */
export interface DataProvider {
  search(query: string, options: { signal: AbortSignal; limit: number }): readonly Suggestion[] | Promise<readonly Suggestion[]>;
}

/**
 * What opens the suggestions, and what choosing one inserts.
 * @experimental
 */
export interface AutocompleteTrigger {
  /** The text that opens the suggestions (`@`, `#`, `[[`), at the start of a word. */
  trigger: string;
  provider: DataProvider;
  /** `'entity'` (default): an `entity` atom of this `kind`, written by the type (`[@Léa](km:user/42)`); `'text'`: its label. */
  insert?: 'entity' | 'text';
  /** The `kind` of the inserted entities (`user`). */
  kind?: string;
  /** The textblocks where it applies. Default: all but raw ones. */
  in?: readonly string[];
}

/**
 * Creates the autocompletion plugin (KM-40).
 * @experimental
 */
export type CreateAutocomplete = (options: { triggers: readonly AutocompleteTrigger[] }) => EditorPlugin;

// What a provider answers, made into the options of ds-suggestions. The answer is data the editor does not trust: a suggestion
// that could not make an entity (an id or a label empty, too long, of several lines, a lone surrogate) is left out, so that a
// choice always inserts one (src/core/entity.ts); every other field is given to ds-suggestions as it is, which shows text as
// text and checks the URL of an image and the name of an icon itself. Without the ranges of the provider, a label marks where
// it holds the query, case and accents aside (src/core/fold.ts).

import { entityAttrProblem, normalizeEntity } from '../core/entity';
import { fold, foldedMatch } from '../core/fold';
import type { Suggestion } from '../core';

/** The most entries of an answer read: a provider that gives thousands costs no more than this. */
const MAX_READ = 1000;
/** The longest description shown: the list cuts it on one line anyway. */
const MAX_DESCRIPTION = 512;

/** An option of the list: what ds-suggestions shows, and the suggestion it stands for. */
export interface SuggestionOption {
  /** The key of the option, and the id of its element: unique in the page (`prefix`), stable for one suggestion. */
  id: string;
  label: string;
  description?: string;
  image?: string;
  icon?: string;
  disabled?: boolean;
  highlight?: readonly (readonly [number, number])[];
  /** The suggestion, checked: its `label` on one line. */
  suggestion: Suggestion;
}

/** A small, stable hash of a text (FNV-1a), for an id too long to be part of an element id. */
const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return (value >>> 0).toString(36);
};

/** The id of an element for a suggestion: what ds-suggestions takes (letters, digits, `_.:-`), the same for the same id. */
export const optionId = (prefix: string, id: string): string => {
  const safe = id.replace(/[^\w.:-]/g, char => `_${char.codePointAt(0)!.toString(36)}_`);
  return safe.length <= 48 ? `${prefix}-${safe}` : `${prefix}-h${hash(id)}`;
};

/**
 * The options of an answer: at most `limit` suggestions that make an entity (`prefix`, the trigger the label of the entity
 * starts with, counts in its length), the first of each id. `null` for an answer that is no list.
 */
export const toOptions = (answer: unknown, query: string, limit: number, idPrefix: string, labelPrefix = ''): SuggestionOption[] | null => {
  if (!Array.isArray(answer)) return null;
  const options: SuggestionOption[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < answer.length && i < MAX_READ && options.length < limit; i++) {
    const option = toOption(answer[i], query, idPrefix, labelPrefix);
    if (!option || seen.has(option.suggestion.id)) continue;
    seen.add(option.suggestion.id);
    options.push(option);
  }
  return options;
};

const toOption = (given: unknown, query: string, idPrefix: string, labelPrefix: string): SuggestionOption | undefined => {
  if (!given || typeof given !== 'object') return undefined;
  const raw = given as Partial<Record<keyof Suggestion, unknown>>;
  const id = typeof raw.id === 'number' && Number.isFinite(raw.id) ? String(raw.id) : raw.id;
  if (typeof id !== 'string' || typeof raw.label !== 'string' || entityAttrProblem('id', id)) return undefined;
  // A label wrapped on several lines is one line, as an entity reads it.
  const { label } = normalizeEntity({ label: raw.label });
  if (entityAttrProblem('label', label) || entityAttrProblem('label', labelPrefix + label)) return undefined;
  const suggestion: Suggestion = { ...(raw as Suggestion), id, label };
  const option: SuggestionOption = { id: optionId(idPrefix, id), label, suggestion };
  if (typeof raw.description === 'string' && raw.description) option.description = raw.description.slice(0, MAX_DESCRIPTION);
  if (typeof raw.image === 'string' && raw.image) option.image = raw.image;
  if (typeof raw.icon === 'string' && raw.icon) option.icon = raw.icon;
  if (raw.disabled === true) option.disabled = true;
  // The ranges of the provider are of its label: kept where the label is as given (ds-suggestions checks them).
  if (Array.isArray(raw.highlight) && label === raw.label) option.highlight = raw.highlight as SuggestionOption['highlight'];
  else {
    const found = foldedMatch(label, query);
    if (found) option.highlight = [found];
  }
  return option;
};

/**
 * The options of an answer that still hold a new query (case and accents aside), marked where they hold it: what the list
 * shows while the answer for that query is pending. All of them for an empty query.
 */
export const stillMatching = (options: readonly SuggestionOption[], query: string): SuggestionOption[] => {
  if (!fold(query)) return [...options];
  const kept: SuggestionOption[] = [];
  for (const option of options) {
    const found = foldedMatch(option.label, query);
    if (found) kept.push({ ...option, highlight: [found] });
  }
  return kept;
};

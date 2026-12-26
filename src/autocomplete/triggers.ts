// The triggers of an autocompletion: what the host gives (`AutocompleteTrigger`), checked once and completed with the defaults
// (`compileTrigger()`), and where one matches in the text before the caret (`matchTrigger()`). Matching reads the end of the
// textblock only, at most `window` characters (`PluginContext.textBefore(max)`), and each kind reads them once, backwards from
// the caret: the cost of a keystroke does not grow with the length of the paragraph (docs/adr/0011-autocomplete.md).

import { ENTITY_KIND } from '../core/entity';
import type { AutocompleteInsert, AutocompleteTrigger, DataProvider } from '../core';

/** The longest query of any trigger: a list follows what is being typed, not a paragraph. */
export const MAX_QUERY_LENGTH = 200;
/** The most suggestions a list shows. */
export const MAX_LIMIT = 50;
/** The longest text of a trigger or of the closing of a pair (`@`, `[[`, `]]`). */
const MAX_TRIGGER_LENGTH = 8;
/** The longest pause before an asynchronous provider is asked, in ms. */
const MAX_DEBOUNCE = 5000;
/** The most answers kept by query, per trigger. */
const MAX_CACHE_SIZE = 500;

/** An inline atom (an entity, an image, a line break) in the text before the caret: no query holds one. */
const ATOM = '\uFFFC';
const SPACE = /\s/;
/** What a word starts after: a character that is no letter, digit nor mark (or the start of the textblock). */
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
const KIND = new RegExp(`^${ENTITY_KIND}$`);

export type TriggerKind = 'prefix' | 'pair' | 'pattern' | 'block';

/** A trigger checked, with its defaults. */
export interface CompiledTrigger {
  /** The trigger as the host gave it: matches and `onChoose` give it back. */
  readonly source: AutocompleteTrigger;
  /** Its position among the triggers of the plugin, for ids and the cache. */
  readonly index: number;
  readonly kind: TriggerKind;
  readonly open: string;
  readonly close: string;
  readonly pattern: RegExp | undefined;
  readonly block: string | undefined;
  readonly provider: DataProvider;
  readonly insert: AutocompleteInsert;
  readonly entityKind: string | undefined;
  readonly keepTrigger: boolean;
  readonly space: boolean;
  readonly in: ReadonlySet<string> | undefined;
  readonly minLength: number;
  readonly maxLength: number;
  readonly spaces: boolean;
  readonly limit: number;
  readonly debounce: number;
  readonly cache: { size: number; ttl: number } | false;
  readonly tabChooses: boolean;
  readonly showEmpty: boolean;
  readonly label: string | undefined;
  /** How many characters before the caret a match reads. */
  readonly window: number;
}

/** A trigger as messages name it: `"@"`, `"[[" … "]]"`, `the pattern /…/`, `the textblocks "character"`. */
export const describeTrigger = (trigger: CompiledTrigger): string => {
  if (trigger.kind === 'pattern') return `the pattern ${String(trigger.pattern)}`;
  if (trigger.kind === 'block') return `the textblocks "${trigger.block}"`;
  return trigger.close ? `"${trigger.open}" … "${trigger.close}"` : `"${trigger.open}"`;
};

/** A trigger found before the caret: `start` is where it starts in the text read, `query` what the provider is asked. */
export interface TextMatch {
  start: number;
  query: string;
}

const fail = (index: number, problem: string): never => {
  throw new TypeError(`createAutocomplete(): triggers[${index}] ${problem}`);
};

const integer = (index: number, name: string, value: unknown, fallback: number, min: number, max: number): number => {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) fail(index, `.${name} must be an integer from ${min} to ${max}`);
  return value as number;
};

const triggerText = (index: number, name: string, value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > MAX_TRIGGER_LENGTH || SPACE.test(value) || value.includes(ATOM))
    fail(index, `.${name} must be 1 to ${MAX_TRIGGER_LENGTH} characters, without spaces`);
  return value as string;
};

/**
 * Checks a trigger and completes it with its defaults. A trigger the plugin cannot run (no provider, two kinds, an entity
 * without a kind, a bound out of range) throws a `TypeError` when the plugin is created, not later in an editor.
 */
export const compileTrigger = (given: AutocompleteTrigger, index: number): CompiledTrigger => {
  if (!given || typeof given !== 'object') fail(index, 'must be an object');
  const kinds = (['trigger', 'pattern', 'block'] as const).filter(name => given[name] !== undefined);
  if (kinds.length !== 1) fail(index, 'must have exactly one of "trigger", "pattern" and "block"');
  if (given.close !== undefined && given.trigger === undefined) fail(index, '.close goes with "trigger"');
  const kind: TriggerKind = given.pattern !== undefined ? 'pattern' : given.block !== undefined ? 'block' : given.close !== undefined ? 'pair' : 'prefix';

  const open = kind === 'prefix' || kind === 'pair' ? triggerText(index, 'trigger', given.trigger) : '';
  const close = kind === 'pair' ? triggerText(index, 'close', given.close) : '';
  let pattern: RegExp | undefined;
  if (kind === 'pattern') {
    if (!(given.pattern instanceof RegExp)) fail(index, '.pattern must be a RegExp');
    // A copy without `g` nor `y`, so that `exec()` keeps no `lastIndex` from one keystroke to the next.
    pattern = new RegExp(given.pattern!.source, given.pattern!.flags.replace(/[gy]/g, ''));
  }
  if (kind === 'block' && (typeof given.block !== 'string' || !given.block)) fail(index, '.block must be the name of a textblock type');

  if (!given.provider || typeof given.provider.search !== 'function') fail(index, '.provider must have a search() function');
  const insert = given.insert ?? 'entity';
  if (insert !== 'entity' && insert !== 'text' && typeof insert !== 'function') fail(index, '.insert must be "entity", "text" or a function');
  if (insert === 'entity' && (typeof given.kind !== 'string' || !KIND.test(given.kind)))
    fail(index, '.kind must be a lowercase letter, then up to 31 lowercase letters, digits and "-" (the kind of the entities it inserts)');
  if (given.in !== undefined && (!Array.isArray(given.in) || given.in.some(type => typeof type !== 'string'))) fail(index, '.in must be a list of textblock types');
  if (given.in !== undefined && kind === 'block') fail(index, '.in does not go with "block"');
  if (given.cache !== undefined && given.cache !== false && (typeof given.cache !== 'object' || given.cache === null)) fail(index, '.cache must be false or { size, ttl }');
  if (given.onChoose !== undefined && typeof given.onChoose !== 'function') fail(index, '.onChoose must be a function');
  if (given.label !== undefined && typeof given.label !== 'string') fail(index, '.label must be a string');

  const maxLength = integer(index, 'maxLength', given.maxLength, 50, 1, MAX_QUERY_LENGTH);
  const cache = given.cache === false ? false : given.cache;
  return {
    source: given,
    index,
    kind,
    open,
    close,
    pattern,
    block: kind === 'block' ? given.block : undefined,
    provider: given.provider,
    insert,
    entityKind: insert === 'entity' ? given.kind : undefined,
    keepTrigger: given.keepTrigger ?? kind === 'prefix',
    space: given.space ?? kind !== 'block',
    in: given.in ? new Set(given.in) : undefined,
    minLength: integer(index, 'minLength', given.minLength, kind === 'block' ? 1 : 0, 0, maxLength),
    maxLength,
    spaces: given.spaces ?? kind !== 'prefix',
    limit: integer(index, 'limit', given.limit, 8, 1, MAX_LIMIT),
    debounce: integer(index, 'debounce', given.debounce, 150, 0, MAX_DEBOUNCE),
    cache:
      cache === false
        ? false
        : {
            size: integer(index, 'cache.size', cache?.size, 50, 0, MAX_CACHE_SIZE),
            ttl: integer(index, 'cache.ttl', cache?.ttl, 300_000, 1, 24 * 3_600_000),
          },
    tabChooses: given.tabChooses ?? true,
    showEmpty: given.showEmpty ?? false,
    label: given.label,
    // The query, its trigger, and the character before the trigger (a word starts after it); a pattern may read as far again.
    window: kind === 'pattern' ? 2 * maxLength : kind === 'block' ? maxLength + 1 : maxLength + open.length + 1,
  };
};

/** Whether the code points of `text` are at least `min`, without counting more than `min` of them. */
const atLeast = (text: string, min: number): boolean => {
  if (text.length < min) return false;
  let count = 0;
  for (let i = 0; i < text.length && count < min; i++) {
    // A low surrogate ends the code point its high surrogate started.
    const code = text.charCodeAt(i);
    if (code < 0xdc00 || code > 0xdfff) count++;
  }
  return count >= min;
};

/**
 * A prefix or a pair: the opening nearest the caret whose query (what follows it) is one. Read backwards from the caret, the
 * query grows by one character per step, so what makes it invalid (an atom, a line, a space where none is allowed, two spaces,
 * the closing of the pair) is known for each opening at once: one pass, at most `maxLength` steps.
 */
const matchOpening = (trigger: CompiledTrigger, text: string): TextMatch | undefined => {
  const { open, close, spaces, maxLength, kind } = trigger;
  const end = text.length;
  // The query is `text.slice(at)`; `leadingSpace` when it starts with a space.
  let leadingSpace = false;
  for (let at = end; at >= open.length && end - at <= maxLength; at--) {
    const start = at - open.length;
    if (!leadingSpace && text.startsWith(open, start) && (kind === 'pair' || start === 0 || !WORD_CHAR.test(text[start - 1]))) {
      const query = text.slice(at);
      return atLeast(query, trigger.minLength) ? { start, query } : undefined;
    }
    // The query grows by the character before it. What makes it no query stays in every longer one: no opening further back
    // gives one.
    const char = text[at - 1];
    if (char === ATOM || char === '\n' || (close && text.startsWith(close, at - 1))) return undefined;
    const space = SPACE.test(char);
    // A space in a query that has none (`@Léa Dupont`), or two in a row.
    if (space && (!spaces || leadingSpace)) return undefined;
    leadingSpace = space;
  }
  return undefined;
};

/** Whether a query is one: no atom, no line, no leading space, no two spaces in a row (no space at all without `spaces`). */
const isQuery = (trigger: CompiledTrigger, query: string): boolean => {
  if (query.length > trigger.maxLength || query.includes(ATOM) || query.includes('\n') || SPACE.test(query[0] ?? '')) return false;
  if (!trigger.spaces) return !SPACE.test(query);
  return !/\s\s/.test(query);
};

/**
 * Where a trigger matches `text`, the end of the textblock before the caret (at most `trigger.window` characters of it, as
 * `textBefore()` gives them), for the textblock type `blockType`. `atBlockStart` says whether `text` is the whole textblock
 * before the caret (else a word may not start at its first character, and a `block` trigger has too long a query).
 */
export const matchTrigger = (trigger: CompiledTrigger, text: string, blockType: string, atBlockStart = true): TextMatch | undefined => {
  if (trigger.kind === 'block') {
    if (blockType !== trigger.block || !atBlockStart || !isQuery(trigger, text) || !atLeast(text, trigger.minLength)) return undefined;
    return { start: 0, query: text };
  }
  if (trigger.in && !trigger.in.has(blockType)) return undefined;
  if (trigger.kind === 'pattern') {
    const found = trigger.pattern!.exec(text);
    // A match at the start of what was read may go on before it: it is not taken.
    if (!found || found.index + found[0].length !== text.length || found[0].includes(ATOM) || (found.index === 0 && !atBlockStart)) return undefined;
    const query = found.groups?.query ?? found[1] ?? found[0];
    if (typeof query !== 'string' || !isQuery(trigger, query) || !atLeast(query, trigger.minLength)) return undefined;
    return { start: found.index, query };
  }
  const found = matchOpening(trigger, text);
  // At the start of what was read, the character before the opening was not read: a word may not start there.
  if (found && found.start === 0 && !atBlockStart && trigger.kind === 'prefix') return undefined;
  return found;
};

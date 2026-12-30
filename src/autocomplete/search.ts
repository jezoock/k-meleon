// Asking the providers, for the query being typed. A synchronous provider (a list in memory) answers at once, at each
// keystroke. An asynchronous one (a server) is asked at once when a list opens, then once the user pauses (`debounce`); the
// request it was given before is aborted (`signal`) and an answer that comes late, after a newer query, is dropped, whatever
// order the answers come in. Its answers are kept by query (`AnswerCache`). The list says it is loading only when an answer
// takes a while (`LOADING_DELAY`), so that a fast server does not make it flicker. A provider that throws, rejects or gives
// something that is no list empties the list: the editor goes on, and the console tells it once until the provider answers again.

import { AnswerCache } from './cache';
import { toOptions, type SuggestionOption } from './suggestions';
import type { CompiledTrigger } from './triggers';

/** How long an answer may take before the list says it is loading, in ms. */
export const LOADING_DELAY = 300;

/** Where a search is: the options of the query, once answered; `loading` while it waits, once `LOADING_DELAY` passed. */
export interface SearchState {
  trigger: CompiledTrigger;
  query: string;
  /** `undefined` until the provider answered this query; empty after a failure. */
  options: SuggestionOption[] | undefined;
  loading: boolean;
  /** The provider threw, rejected or gave no list. */
  failed: boolean;
}

/** What is known of the provider of a trigger, in one editor. */
interface ProviderState {
  /** Whether it answered at once the last time (`undefined`: not asked yet). */
  sync: boolean | undefined;
  cache: AnswerCache<SuggestionOption[]> | undefined;
}

/** The provider of a trigger failed, as `reported` keeps it. */
const failureKey = (trigger: CompiledTrigger): string => `failed-${trigger.index}`;

const isThenable = (value: unknown): value is PromiseLike<unknown> => !!value && typeof (value as PromiseLike<unknown>).then === 'function';

export class Search {
  private readonly providers = new Map<CompiledTrigger, ProviderState>();
  /** The search that may still change the list: every newer one replaces it. */
  private token = 0;
  private controller: AbortController | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private loadingTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * @param idPrefix makes the ids of the options of each trigger unique in the page.
   * @param listener hears every state of the current search.
   * @param reported what was told on the console: shared by the editors of one plugin, so that the blocks of a builder do
   * not each tell the same failure.
   */
  constructor(
    private readonly idPrefix: string,
    private readonly listener: (state: SearchState) => void,
    private readonly reported: Set<string> = new Set(),
  ) {}

  /**
   * Searches `query` with the provider of `trigger`; `opening` when the list was not open for this trigger (asked at once).
   * The previous search, if any, is cancelled.
   */
  run(trigger: CompiledTrigger, query: string, opening: boolean): void {
    this.cancel();
    const token = ++this.token;
    const provider = this.providerOf(trigger);
    const cached = provider.cache?.get(query);
    if (cached) {
      this.listener({ trigger, query, options: cached, loading: false, failed: false });
      return;
    }
    this.loadingTimer = setTimeout(() => {
      if (token === this.token) this.listener({ trigger, query, options: undefined, loading: true, failed: false });
    }, LOADING_DELAY);
    if (opening || provider.sync !== false || trigger.debounce === 0) this.ask(token, trigger, query);
    else this.debounceTimer = setTimeout(() => this.ask(token, trigger, query), trigger.debounce);
  }

  /** Cancels the current search: its request is aborted, its answer will be dropped. */
  cancel(): void {
    this.token++;
    clearTimeout(this.debounceTimer);
    clearTimeout(this.loadingTimer);
    this.debounceTimer = this.loadingTimer = undefined;
    this.controller?.abort();
    this.controller = undefined;
  }

  private providerOf(trigger: CompiledTrigger): ProviderState {
    let state = this.providers.get(trigger);
    if (!state) {
      state = { sync: undefined, cache: trigger.cache ? new AnswerCache(trigger.cache.size, trigger.cache.ttl) : undefined };
      this.providers.set(trigger, state);
    }
    return state;
  }

  private ask(token: number, trigger: CompiledTrigger, query: string): void {
    if (token !== this.token) return;
    this.debounceTimer = undefined;
    const provider = this.providerOf(trigger);
    const controller = (this.controller = new AbortController());
    let answer: unknown;
    let thenable: boolean;
    try {
      answer = trigger.provider.search(query, { signal: controller.signal, limit: trigger.limit });
      // Inside the `try`: a `then` getter that throws is a failure of the provider.
      thenable = isThenable(answer);
    } catch (error) {
      this.fail(token, trigger, query, error);
      return;
    }
    if (!thenable) {
      provider.sync = true;
      this.answer(token, trigger, query, answer, false);
      return;
    }
    provider.sync = false;
    Promise.resolve(answer).then(
      value => {
        if (token === this.token) this.answer(token, trigger, query, value, true);
      },
      error => {
        // A request aborted rejects (an `AbortError`): it was cancelled, not failed.
        if (token === this.token && !controller.signal.aborted) this.fail(token, trigger, query, error);
      },
    );
  }

  private answer(token: number, trigger: CompiledTrigger, query: string, answer: unknown, keep: boolean): void {
    // The label of an entity may start with the trigger (and end with the closing of a pair): it counts in its length.
    const extra = trigger.insert === 'entity' && trigger.keepTrigger ? trigger.open + trigger.close : '';
    const options = toOptions(answer, query, trigger.limit, `${this.idPrefix}-${trigger.index}`, extra);
    if (!options) {
      this.fail(token, trigger, query, new TypeError('search() gave no list of suggestions'));
      return;
    }
    const provider = this.providerOf(trigger);
    this.reported.delete(failureKey(trigger));
    if (keep) provider.cache?.set(query, options);
    this.settle();
    this.listener({ trigger, query, options, loading: false, failed: false });
  }

  private fail(token: number, trigger: CompiledTrigger, query: string, error: unknown): void {
    if (token !== this.token) return;
    if (!this.reported.has(failureKey(trigger))) {
      this.reported.add(failureKey(trigger));
      const name = trigger.kind === 'block' ? `block "${trigger.block}"` : trigger.kind === 'pattern' ? `pattern ${trigger.pattern}` : `"${trigger.open}"`;
      console.error(`k-meleon: the provider of the autocompletion for ${name} failed; the list is empty.`, error);
    }
    this.settle();
    this.listener({ trigger, query, options: [], loading: false, failed: true });
  }

  /** The search answered: no loading to tell any more, no request to abort. */
  private settle(): void {
    clearTimeout(this.loadingTimer);
    this.loadingTimer = undefined;
    this.controller = undefined;
  }
}

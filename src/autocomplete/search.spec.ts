import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutocompleteTrigger, SearchOptions, Suggestion } from '../core';
import { LOADING_DELAY, Search, type SearchState } from './search';
import { compileTrigger } from './triggers';

// The searches of the autocompletion (src/autocomplete/search.ts), with fake timers: a synchronous provider answers at once, an
// asynchronous one after a pause (debounce), its request aborted by a newer query, a late answer dropped, the answers kept, the
// loading told after a delay, a failure told once.

const suggestions = (query: string): Suggestion[] => [{ id: query || 'all', label: `Result ${query}` }];

/** A provider whose answers the test gives. */
const deferred = () => {
  const calls: { query: string; options: SearchOptions; resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = [];
  const search = vi.fn(
    (query: string, options: SearchOptions) =>
      new Promise<readonly Suggestion[]>((resolve, reject) => {
        calls.push({ query, options, resolve: value => resolve(value as Suggestion[]), reject });
      }),
  );
  return { provider: { search }, calls };
};

const setUp = (trigger: Partial<AutocompleteTrigger>) => {
  const compiled = compileTrigger({ trigger: '@', kind: 'user', provider: { search: suggestions }, ...trigger } as AutocompleteTrigger, 0);
  const states: SearchState[] = [];
  const search = new Search('test', state => states.push(state));
  const last = () => states[states.length - 1];
  const labels = () => last()?.options?.map(option => option.label);
  return { compiled, states, search, last, labels };
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Search', () => {
  it('a synchronous provider answers at once, at each query, and is not kept', () => {
    const search = vi.fn(suggestions);
    const { compiled, search: searcher, labels, states } = setUp({ provider: { search } });
    searcher.run(compiled, 'l', true);
    expect(labels()).toEqual(['Result l']);
    searcher.run(compiled, 'lé', false);
    expect(labels()).toEqual(['Result lé']);
    searcher.run(compiled, 'l', false);
    expect(search).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(LOADING_DELAY * 2);
    expect(states.some(state => state.loading)).toBe(false);
  });

  it('asks an asynchronous provider at once when it opens, then after a pause; aborts the request of an older query', async () => {
    const { provider, calls } = deferred();
    const { compiled, search, labels } = setUp({ provider, debounce: 150 });
    search.run(compiled, '', true);
    expect(calls.map(call => call.query)).toEqual(['']);
    calls[0].resolve(suggestions(''));
    await vi.advanceTimersByTimeAsync(0);
    expect(labels()).toEqual(['Result']);
    search.run(compiled, 'l', false);
    search.run(compiled, 'lé', false);
    vi.advanceTimersByTime(149);
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(calls.map(call => call.query)).toEqual(['', 'lé']);
    expect(calls[1].options.limit).toBe(8);
    search.run(compiled, 'léa', false);
    expect(calls[1].options.signal.aborted).toBe(true);
    vi.advanceTimersByTime(150);
    expect(calls.map(call => call.query)).toEqual(['', 'lé', 'léa']);
    expect(calls[2].options.signal.aborted).toBe(false);
  });

  it('drops an answer that comes after a newer query, whatever the order', async () => {
    const { provider, calls } = deferred();
    const { compiled, search, labels, states } = setUp({ provider, debounce: 0 });
    search.run(compiled, 'l', true);
    search.run(compiled, 'lé', false);
    calls[1].resolve(suggestions('lé'));
    await vi.advanceTimersByTimeAsync(0);
    expect(labels()).toEqual(['Result lé']);
    const count = states.length;
    calls[0].resolve(suggestions('l'));
    await vi.advanceTimersByTimeAsync(0);
    expect(states).toHaveLength(count);
    // Cancelled: nothing more, not even a rejection of the request aborted.
    search.run(compiled, 'x', false);
    search.cancel();
    calls[2].reject(new DOMException('Aborted', 'AbortError'));
    await vi.advanceTimersByTimeAsync(LOADING_DELAY * 2);
    expect(states).toHaveLength(count);
  });

  it('says it is loading once the answer takes LOADING_DELAY', async () => {
    const { provider, calls } = deferred();
    const { compiled, search, last } = setUp({ provider });
    search.run(compiled, 'l', true);
    vi.advanceTimersByTime(LOADING_DELAY - 1);
    expect(last()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(last()).toMatchObject({ query: 'l', loading: true, options: undefined });
    calls[0].resolve(suggestions('l'));
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject({ query: 'l', loading: false });
  });

  it('keeps the answers by query (LRU, with a lifetime), per trigger', async () => {
    const { provider, calls } = deferred();
    const { compiled, search, labels } = setUp({ provider, debounce: 0, cache: { size: 1, ttl: 1000 } });
    search.run(compiled, 'a', true);
    calls[0].resolve(suggestions('a'));
    await vi.advanceTimersByTimeAsync(0);
    search.run(compiled, 'b', false);
    search.run(compiled, 'a', false);
    expect(labels()).toEqual(['Result a']);
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    search.run(compiled, 'a', false);
    expect(calls).toHaveLength(3);
    // Another trigger has its own.
    const other = compileTrigger({ trigger: '#', kind: 'tag', provider }, 1);
    search.run(other, 'a', true);
    expect(calls).toHaveLength(4);
  });

  it('empties the list when the provider throws, rejects or gives no list, and tells it once until it answers again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let mode = 'throw';
    const provider = {
      search: (query: string) => {
        if (mode === 'throw') throw new Error('down');
        if (mode === 'reject') return Promise.reject(new Error('down'));
        if (mode === 'object') return { not: 'a list' } as unknown as Suggestion[];
        return suggestions(query);
      },
    };
    const { compiled, search, last } = setUp({ provider, debounce: 0 });
    search.run(compiled, 'a', true);
    expect(last()).toMatchObject({ options: [], failed: true });
    mode = 'reject';
    search.run(compiled, 'b', false);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject({ query: 'b', options: [], failed: true });
    mode = 'object';
    search.run(compiled, 'c', false);
    expect(last()).toMatchObject({ query: 'c', options: [], failed: true });
    expect(error).toHaveBeenCalledTimes(1);
    mode = 'ok';
    search.run(compiled, 'd', false);
    expect(last()).toMatchObject({ query: 'd', failed: false });
    mode = 'throw';
    search.run(compiled, 'e', false);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('fails as a throw when the answer of the provider has a then getter that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = Object.defineProperty({}, 'then', {
      get: () => {
        throw new Error('down');
      },
    }) as readonly Suggestion[];
    const { compiled, search, last } = setUp({ provider: { search: () => answer }, debounce: 0 });
    expect(() => search.run(compiled, 'a', true)).not.toThrow();
    expect(last()).toMatchObject({ query: 'a', options: [], failed: true });
    expect(error).toHaveBeenCalledOnce();
  });
});

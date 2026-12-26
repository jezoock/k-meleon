import { describe, expect, it } from 'vitest';
import { AnswerCache } from './cache';

// The cache of the answers of a provider (src/autocomplete/cache.ts): least recently used, with a lifetime.

describe('AnswerCache', () => {
  it('keeps `size` answers: the least recently used goes first', () => {
    const cache = new AnswerCache<number>(2, 1000, () => 0);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.count).toBe(2);
    // Set again: used again.
    cache.set('a', 10);
    cache.set('d', 4);
    expect(cache.get('a')).toBe(10);
    expect(cache.get('c')).toBeUndefined();
  });

  it('forgets an answer older than `ttl`', () => {
    let now = 0;
    const cache = new AnswerCache<number>(10, 100, () => now);
    cache.set('a', 1);
    now = 99;
    expect(cache.get('a')).toBe(1);
    now = 100;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.count).toBe(0);
  });

  it('keeps nothing with a size of 0', () => {
    const cache = new AnswerCache<number>(0, 100);
    cache.set('a', 1);
    expect(cache.get('a')).toBeUndefined();
  });
});

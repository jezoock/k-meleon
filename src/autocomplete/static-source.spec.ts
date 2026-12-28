import { describe, expect, it, vi } from 'vitest';
import { expectLinearTime } from '../../test/helpers/timing';
import type { DataProvider, StaticSuggestion, Suggestion } from '../core';
import { staticSource } from './static-source';

// `staticSource()`: the ranking of a list, its folding of case and accents, its bounds and its cost.

const PEOPLE: StaticSuggestion[] = [
  { id: '1', label: 'Anne Leroy' },
  { id: '2', label: 'Léa Martin', description: 'Design', keywords: ['lm@example.org'] },
  { id: '3', label: 'Jean-Luc Léger' },
  { id: '4', label: 'Paul Roux', keywords: ['Léonard'] },
  { id: '5', label: 'Coralee Diaz' },
  { id: '6', label: 'Léon Durand', description: 'Sales' },
];

const ask = (source: DataProvider, query: string, limit = 8) => source.search(query, { signal: new AbortController().signal, limit }) as Suggestion[];
const labels = (source: DataProvider, query: string, limit = 8) => ask(source, query, limit).map(item => item.label);

describe('staticSource', () => {
  it('ranks the start of a label, then the start of a word, then the keywords, in the order of the list within a rank', () => {
    const source = staticSource(PEOPLE);
    expect(labels(source, 'le')).toEqual(['Léa Martin', 'Léon Durand', 'Anne Leroy', 'Jean-Luc Léger', 'Paul Roux']);
  });

  it('matches inside a word only with `anywhere`, after every other match', () => {
    expect(labels(staticSource(PEOPLE), 'ral')).toEqual([]);
    expect(labels(staticSource(PEOPLE, { anywhere: true }), 'ral')).toEqual(['Coralee Diaz']);
    expect(labels(staticSource(PEOPLE, { anywhere: true }), 'le')).toEqual(['Léa Martin', 'Léon Durand', 'Anne Leroy', 'Jean-Luc Léger', 'Paul Roux', 'Coralee Diaz']);
  });

  it('ignores case and accents, of the query and of the list', () => {
    const source = staticSource(PEOPLE);
    expect(labels(source, 'LÉON')).toEqual(['Léon Durand', 'Paul Roux']);
    expect(labels(source, 'leg')).toEqual(['Jean-Luc Léger']);
    // A decomposed accent.
    expect(labels(source, 'Le\u0301a')).toEqual(['Léa Martin']);
  });

  it('starts a word after a space or a punctuation mark, and not inside one', () => {
    const source = staticSource(['Jean-Luc', "O'Brien", 'hello.world', '𝐀bc', 'x𝐀bc']);
    expect(labels(source, 'luc')).toEqual(['Jean-Luc']);
    expect(labels(source, 'brien')).toEqual(["O'Brien"]);
    expect(labels(source, 'world')).toEqual(['hello.world']);
    // A letter beyond the basic plane is a letter: what follows it starts no word.
    expect(labels(source, 'bc')).toEqual([]);
  });

  it('does not search descriptions, and gives the items as they are, without highlight', () => {
    const source = staticSource(PEOPLE);
    expect(labels(source, 'design')).toEqual([]);
    expect(ask(source, 'léa')[0]).toBe(PEOPLE[1]);
    expect(labels(source, 'lm@')).toEqual(['Léa Martin']);
  });

  it('takes strings, their own id and label', () => {
    expect(ask(staticSource(['design', 'launch']), 'lau')).toEqual([{ id: 'launch', label: 'launch' }]);
  });

  it('keeps the first item of an id, and leaves out what has no label', () => {
    const items = [{ id: '1', label: 'one' }, { id: '1', label: 'other' }, { id: '2' }, null, 7, '', 'three'] as unknown as StaticSuggestion[];
    expect(labels(staticSource(items), '')).toEqual(['one', 'three']);
  });

  it('gives the first items for an empty query, and never more than the limit', () => {
    const source = staticSource(PEOPLE, { anywhere: true });
    expect(labels(source, '', 2)).toEqual(['Anne Leroy', 'Léa Martin']);
    expect(labels(source, 'le', 3)).toEqual(['Léa Martin', 'Léon Durand', 'Anne Leroy']);
    expect(labels(source, 'le', 1)).toEqual(['Léa Martin']);
  });

  it('reads the list once, when it is made', () => {
    const items: StaticSuggestion[] = [{ id: '1', label: 'Anne' }];
    const source = staticSource(items);
    items.push({ id: '2', label: 'Annie' });
    expect(labels(source, 'ann')).toEqual(['Anne']);
  });

  it('refuses what is not a list', () => {
    expect(() => staticSource('people' as unknown as string[])).toThrow(TypeError);
  });

  it('answers on 10,000 items within a frame, folding nothing again', () => {
    const items = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), label: `Persönne Númber ${i}`, keywords: [`p${i}@example.org`] }));
    const made = performance.now();
    const source = staticSource(items, { anywhere: true });
    const folded = performance.now() - made;
    ask(source, 'warm up');
    // The slowest search: nothing matches, every item and keyword is read.
    const times = ['zzz', 'mber 99', 'numb', 'zzz', 'zzz'].map(query => {
      const start = performance.now();
      ask(source, query);
      return performance.now() - start;
    });
    const normalize = vi.spyOn(String.prototype, 'normalize');
    ask(source, 'numb');
    // The query only.
    expect(normalize).toHaveBeenCalledTimes(1);
    console.log(`staticSource, 10,000 items: made in ${folded.toFixed(0)} ms, a search in ${Math.min(...times).toFixed(1)} to ${Math.max(...times).toFixed(1)} ms`);
    // Far above a frame: a guard against a search that does other work, on a slow machine too.
    expect(Math.min(...times)).toBeLessThan(100);
  });

  it('takes linear time in the size of the list', () => {
    expectLinearTime(
      size => staticSource(Array.from({ length: size }, (_, i) => `name ${i}`)),
      source => {
        for (let i = 0; i < 50; i++) ask(source, 'zzz');
      },
      40_000,
      'staticSource',
    );
  });
});

import { describe, expect, it } from 'vitest';
import { MAX_ENTITY_LABEL_LENGTH } from '../core';
import { foldedMatch } from '../core/fold';
import { expectLinearTime } from '../../test/helpers/timing';
import { optionId, stillMatching, toOptions } from './suggestions';

// The answers of a provider made into options (src/autocomplete/suggestions.ts): what cannot make an entity is left out, the
// rest given to ds-suggestions as it is, the query marked accents aside.

describe('toOptions', () => {
  it('keeps the suggestions that make an entity, at most `limit`, the first of each id', () => {
    const answer = [
      { id: '1', label: 'Léa' },
      { id: '', label: 'No id' },
      { id: '2', label: '' },
      { id: '3', label: 'x'.repeat(MAX_ENTITY_LABEL_LENGTH + 1) },
      { id: '4', label: 'Wrapped\n  label' },
      { id: '1', label: 'Same id' },
      { id: 5, label: 'Number id' },
      { id: '6', label: 'Lone \uD800 surrogate' },
      { id: { not: 'a string' }, label: 'Object id' },
      'text',
      null,
      { id: '7', label: 'Seventh' },
      { id: '8', label: 'Eighth' },
    ];
    expect(toOptions(answer, '', 4, 'p')?.map(option => [option.suggestion.id, option.label])).toEqual([
      ['1', 'Léa'],
      ['4', 'Wrapped label'],
      ['5', 'Number id'],
      ['7', 'Seventh'],
    ]);
  });

  it('counts the trigger kept in the label of the entity', () => {
    const label = 'x'.repeat(MAX_ENTITY_LABEL_LENGTH);
    expect(toOptions([{ id: '1', label }], '', 8, 'p')).toHaveLength(1);
    expect(toOptions([{ id: '1', label }], '', 8, 'p', '@')).toHaveLength(0);
  });

  it('gives no list for an answer that is not one', () => {
    expect(toOptions({ length: 1 }, '', 8, 'p')).toBeNull();
    expect(toOptions(undefined, '', 8, 'p')).toBeNull();
  });

  it('passes the other fields as they are, for ds-suggestions to check, and keeps the suggestion', () => {
    const suggestion = { id: '1', label: 'Léa', description: 'Design', image: 'javascript:alert(1)', icon: 'user', disabled: true, data: { team: 3 } };
    const [option] = toOptions([suggestion], '', 8, 'p') ?? [];
    expect(option).toMatchObject({ id: 'p-1', label: 'Léa', description: 'Design', image: 'javascript:alert(1)', icon: 'user', disabled: true });
    expect(option.suggestion).toEqual(suggestion);
  });

  it('marks the query, accents and case aside, unless the provider gives its ranges', () => {
    expect(toOptions([{ id: '1', label: 'Hélène Lefèvre' }], 'le', 8, 'p')?.[0].highlight).toEqual([[7, 9]]);
    expect(toOptions([{ id: '1', label: 'Hélène', highlight: [[0, 1]] }], 'le', 8, 'p')?.[0].highlight).toEqual([[0, 1]]);
    expect(toOptions([{ id: '1', label: 'Hélène' }], '', 8, 'p')?.[0].highlight).toBeUndefined();
    expect(toOptions([{ id: '1', label: 'Hélène' }], 'zz', 8, 'p')?.[0].highlight).toBeUndefined();
  });

  it('reads a bounded part of a long answer', () => {
    const answer = (size: number) => Array.from({ length: size }, (_, index) => ({ id: '', label: `${index}` }));
    expectLinearTime(answer, list => toOptions(list, 'a', 8, 'p'), 400_000, 'toOptions');
  });
});

describe('optionId', () => {
  it('makes an element id of any id, the same for the same id, different for different ones', () => {
    expect(optionId('p-0', 'abc-1.2:3_4')).toBe('p-0-abc-1.2:3_4');
    expect(optionId('p-0', 'a b')).toMatch(/^p-0-[\w.:-]+$/);
    expect(optionId('p-0', 'a b')).not.toBe(optionId('p-0', 'a/b'));
    expect(optionId('p-0', 'x'.repeat(300))).toMatch(/^p-0-h[0-9a-z]+$/);
    expect(optionId('p-0', 'x'.repeat(300)).length).toBeLessThanOrEqual(100);
  });
});

describe('foldedMatch', () => {
  it('finds the query in a label, case and accents aside, at the start of a word first', () => {
    expect(foldedMatch('Léa Martin', 'le')).toEqual([0, 2]);
    expect(foldedMatch('Paul Lefèvre', 'lef')).toEqual([5, 8]);
    expect(foldedMatch('Hélène', 'ele')).toEqual([1, 4]);
    // A decomposed accent goes with its letter.
    expect(foldedMatch('Le\u0301a', 'le')).toEqual([0, 3]);
    expect(foldedMatch('abc', 'x')).toBeUndefined();
  });

  it('is linear in the length of the label', () => {
    expectLinearTime(
      size => 'é'.repeat(size),
      label => foldedMatch(label, 'ex'),
      200_000,
      'foldedMatch',
    );
  });
});

describe('stillMatching', () => {
  it('keeps the options whose label holds a new query, accents and case aside, marked there; all for an empty query', () => {
    const options = toOptions(
      [
        { id: '1', label: 'Léa Martin' },
        { id: '2', label: 'Paul Roux' },
      ],
      'l',
      8,
      'p',
    ) as NonNullable<ReturnType<typeof toOptions>>;
    expect(stillMatching(options, 'LÉ').map(option => [option.label, option.highlight])).toEqual([['Léa Martin', [[0, 2]]]]);
    expect(stillMatching(options, 'zzz')).toEqual([]);
    expect(stillMatching(options, '')).toEqual(options);
  });
});

import { describe, expect, it } from 'vitest';
import type { AutocompleteTrigger } from '../core';
import { expectLinearTime } from '../../test/helpers/timing';
import { compileTrigger, describeTrigger, matchTrigger, MAX_QUERY_LENGTH } from './triggers';

// The triggers of the autocompletion (src/autocomplete/triggers.ts): their checks and defaults, and where each kind matches the
// text before the caret, in linear time.

const provider = { search: () => [] };
const compile = (trigger: Partial<AutocompleteTrigger>) => compileTrigger({ provider, kind: 'user', ...trigger } as AutocompleteTrigger, 0);
const match = (trigger: Partial<AutocompleteTrigger>, text: string, block = 'paragraph', atStart = true) => matchTrigger(compile(trigger), text, block, atStart);

describe('compileTrigger', () => {
  it('gives each kind its defaults', () => {
    expect(compile({ trigger: '@' })).toMatchObject({
      kind: 'prefix',
      keepTrigger: true,
      spaces: false,
      space: true,
      minLength: 0,
      maxLength: 50,
      limit: 8,
      debounce: 150,
      tabChooses: true,
      showEmpty: false,
    });
    expect(compile({ trigger: '[[', close: ']]' })).toMatchObject({ kind: 'pair', keepTrigger: false, spaces: true, space: true });
    expect(compile({ pattern: /:(\w+)$/g })).toMatchObject({ kind: 'pattern', keepTrigger: false, spaces: true });
    expect(compile({ block: 'character', insert: 'text' })).toMatchObject({ kind: 'block', spaces: true, space: false, minLength: 1 });
    expect(compile({ trigger: '@' }).cache).toEqual({ size: 50, ttl: 300_000 });
    expect(compile({ trigger: '@', cache: false }).cache).toBe(false);
  });

  it('copies a pattern without `g` nor `y`, so that no lastIndex stays from a keystroke to the next', () => {
    const pattern = compile({ pattern: /:(\w+)$/gy }).pattern!;
    expect(pattern.flags).toBe('');
    expect(pattern.exec('a :b')?.[1]).toBe('b');
    expect(pattern.exec('a :b')?.[1]).toBe('b');
  });

  it('throws a TypeError for a trigger it cannot run', () => {
    const bad: Partial<AutocompleteTrigger>[] = [
      {},
      { trigger: '@', block: 'x' },
      { close: ']]', pattern: /a/ },
      { trigger: '' },
      { trigger: 'a b' },
      { trigger: '123456789' },
      { trigger: '@', kind: 'User' },
      { trigger: '@', kind: undefined },
      { trigger: '@', insert: 'html' as 'text' },
      { trigger: '@', provider: {} as never },
      { pattern: 'x' as unknown as RegExp },
      { block: '' },
      { block: 'character', in: ['paragraph'] },
      { trigger: '@', maxLength: 0 },
      { trigger: '@', maxLength: MAX_QUERY_LENGTH + 1 },
      { trigger: '@', minLength: 60 },
      { trigger: '@', limit: 51 },
      { trigger: '@', limit: 1.5 },
      { trigger: '@', debounce: -1 },
      { trigger: '@', cache: { size: -1 } },
      { trigger: '@', cache: { ttl: 0 } },
      { trigger: '@', in: 'paragraph' as unknown as string[] },
    ];
    for (const trigger of bad) expect(() => compile(trigger), JSON.stringify(trigger)).toThrow(TypeError);
    // Text needs no kind.
    expect(() => compile({ trigger: '#', insert: 'text', kind: undefined })).not.toThrow();
  });
});

describe('matchTrigger: a prefix', () => {
  it('matches at the start of a word: the query is what follows, up to the caret', () => {
    expect(match({ trigger: '@' }, 'Hi @lé')).toEqual({ start: 3, query: 'lé' });
    expect(match({ trigger: '@' }, '@')).toEqual({ start: 0, query: '' });
    expect(match({ trigger: '@' }, '(@lé')).toEqual({ start: 1, query: 'lé' });
    expect(match({ trigger: '@' }, 'mail@lé')).toBeUndefined();
    expect(match({ trigger: '@' }, 'é@lé')).toBeUndefined();
    expect(match({ trigger: '@' }, 'Hi lé')).toBeUndefined();
    expect(match({ trigger: '#' }, 'a #b #c')).toEqual({ start: 5, query: 'c' });
  });

  it('takes no space without `spaces`, single spaces with it', () => {
    expect(match({ trigger: '@' }, '@léa d')).toBeUndefined();
    expect(match({ trigger: '@' }, '@ léa')).toBeUndefined();
    expect(match({ trigger: '@', spaces: true }, '@léa d')).toEqual({ start: 0, query: 'léa d' });
    expect(match({ trigger: '@', spaces: true }, '@léa ')).toEqual({ start: 0, query: 'léa ' });
    expect(match({ trigger: '@', spaces: true }, '@léa  d')).toBeUndefined();
    expect(match({ trigger: '@', spaces: true }, '@ léa')).toBeUndefined();
  });

  it('never takes an atom (an entity, a line break) in the query', () => {
    expect(match({ trigger: '@' }, '@lé\uFFFCa')).toBeUndefined();
    expect(match({ trigger: '@' }, '\uFFFC@lé')).toEqual({ start: 1, query: 'lé' });
  });

  it('keeps the bounds of the query: minLength, maxLength', () => {
    expect(match({ trigger: '@', minLength: 2 }, '@l')).toBeUndefined();
    expect(match({ trigger: '@', minLength: 2 }, '@lé')).toEqual({ start: 0, query: 'lé' });
    // A code point counts once.
    expect(match({ trigger: '@', minLength: 2 }, '@😄')).toBeUndefined();
    expect(match({ trigger: '@', maxLength: 3 }, '@abc')).toEqual({ start: 0, query: 'abc' });
    expect(match({ trigger: '@', maxLength: 3 }, '@abcd')).toBeUndefined();
  });

  it('does not take a trigger at the start of what was read when the textblock goes on before it', () => {
    expect(match({ trigger: '@' }, '@lé', 'paragraph', false)).toBeUndefined();
    expect(match({ trigger: '@' }, ' @lé', 'paragraph', false)).toEqual({ start: 1, query: 'lé' });
  });

  it('opens in the textblock types of `in` only', () => {
    expect(match({ trigger: '@', in: ['paragraph'] }, '@a', 'heading')).toBeUndefined();
    expect(match({ trigger: '@', in: ['paragraph'] }, '@a', 'paragraph')).toEqual({ start: 0, query: 'a' });
  });
});

describe('matchTrigger: a pair', () => {
  const pair = { trigger: '[[', close: ']]' };

  it('matches the opening nearest the caret, anywhere, with spaces in the query', () => {
    expect(match(pair, 'see [[Projet b')).toEqual({ start: 4, query: 'Projet b' });
    expect(match(pair, 'x[[a')).toEqual({ start: 1, query: 'a' });
    expect(match(pair, '[[a [[b')).toEqual({ start: 4, query: 'b' });
  });

  it('is closed by its closing', () => {
    expect(match(pair, '[[a]] b')).toBeUndefined();
    expect(match(pair, '[[a]]')).toBeUndefined();
    expect(match(pair, '[[a]')).toEqual({ start: 0, query: 'a]' });
  });
});

describe('matchTrigger: a pattern', () => {
  it('matches the text before the caret, up to it: its group named `query`, else its first group, is the query', () => {
    expect(match({ pattern: /(?:^|\s):(\w+)$/ }, 'a :smi')).toEqual({ start: 1, query: 'smi' });
    expect(match({ pattern: new RegExp('(?<!\\S):(?<query>\\w+)$') }, 'a :smi')).toEqual({ start: 2, query: 'smi' });
    expect(match({ pattern: /:\w+$/ }, ':smi')).toEqual({ start: 0, query: ':smi' });
    // Not up to the caret: no match.
    expect(match({ pattern: /:(\w+)/ }, ':smi ')).toBeUndefined();
    expect(match({ pattern: /:(\w+)$/, minLength: 4 }, ':smi')).toBeUndefined();
    expect(match({ pattern: /:(.+)$/ }, ':a\uFFFCb')).toBeUndefined();
    expect(match({ pattern: /:(\w+)$/ }, ':smi', 'paragraph', false)).toBeUndefined();
  });
});

describe('matchTrigger: a block', () => {
  it('takes the whole text of its textblock type before the caret', () => {
    const block = { block: 'character', insert: 'text' as const };
    expect(match(block, 'JO', 'character')).toEqual({ start: 0, query: 'JO' });
    expect(match(block, 'JEAN PAUL', 'character')).toEqual({ start: 0, query: 'JEAN PAUL' });
    expect(match(block, 'JO', 'action')).toBeUndefined();
    expect(match(block, '', 'character')).toBeUndefined();
    expect(match(block, ' JO', 'character')).toBeUndefined();
    // The textblock goes on before what was read: too long.
    expect(match(block, 'JO', 'character', false)).toBeUndefined();
  });
});

describe('matchTrigger: time', () => {
  it('reads at most the query and its trigger, whatever the length of the text', () => {
    const trigger = compile({ trigger: '@', spaces: true, maxLength: MAX_QUERY_LENGTH });
    const pair = compile({ trigger: '[[', close: ']]', maxLength: MAX_QUERY_LENGTH });
    const pattern = compile({ pattern: /(?:^|\s)@(\w+)$/, maxLength: MAX_QUERY_LENGTH });
    // Texts that make a naive matcher read back to the start at each step: spaces, openings, letters without a trigger.
    const inputs = [(size: number) => 'a '.repeat(size), (size: number) => '[['.repeat(size), (size: number) => 'a'.repeat(size)];
    for (const input of inputs) {
      expectLinearTime(input, text => matchTrigger(trigger, text, 'paragraph'), 200_000, 'prefix');
      expectLinearTime(input, text => matchTrigger(pair, text, 'paragraph'), 200_000, 'pair');
      expectLinearTime(
        size => input(size).slice(-pattern.window),
        text => matchTrigger(pattern, text, 'paragraph', false),
        200_000,
        'pattern',
      );
    }
  });
});

describe('describeTrigger', () => {
  it('names a trigger as messages do', () => {
    const provider = { search: () => [] };
    expect(describeTrigger(compileTrigger({ trigger: '@', kind: 'user', provider }, 0))).toBe('"@"');
    expect(describeTrigger(compileTrigger({ trigger: '[[', close: ']]', kind: 'page', provider }, 0))).toBe('"[[" … "]]"');
    expect(describeTrigger(compileTrigger({ pattern: /:(\w+)$/, insert: 'text', provider }, 0))).toBe('the pattern /:(\\w+)$/');
    expect(describeTrigger(compileTrigger({ block: 'character', insert: 'text', provider }, 0))).toBe('the textblocks "character"');
  });
});

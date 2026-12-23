// Round trips and limits found by the review of KM-11: what is written reads back as what was written, or as the document with
// the marks the syntax cannot express left out.

import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';

const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: unknown[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });
const link = (href: string, title: string | null = null) => ({ type: 'link', attrs: { href, title } });
const doc = (...content: unknown[]) => ({ type: 'doc', content }) as never;
const list = (start: unknown, ...items: unknown[]) => ({
  type: 'orderedList',
  attrs: { start, tight: true },
  content: items.map(item => ({ type: 'listItem', attrs: { checked: null }, content: [item] })),
});

const write = (value: unknown) => writeValue(markdown, value as never);
const read = (source: string) => readValue(markdown, source);
const roundTrips = (value: unknown) => expect(read(write(value))).toEqual(value);

describe('the start of an ordered list', () => {
  it.each([
    [99999999999, '999999999. a'],
    [1e10, '999999999. a'],
    [-1, '0. a'],
    [1.5, '1. a'],
    [Number.NaN, '1. a'],
    ['x', '1. a'],
    [0, '0. a'],
    [7, '7. a'],
  ])('is written as an integer from 0 to 999999999: %j', (start, expected) => {
    expect(write(doc(list(start, p(t('a')))))).toBe(expected);
  });

  it('is read as a number of nine digits at most', () => {
    expect(read('999999999. a')).toEqual(doc(list(999999999, p(t('a')))));
    expect(read('9999999999. a')).toEqual(doc(p(t('9999999999. a'))));
  });
});

describe('what is written reads back', () => {
  it('a link whose text starts with a bracket', () => {
    expect(write(doc(p(t('[x]', link('/u')))))).toBe('[\\[x\\]](/u)');
    roundTrips(doc(p(t('[x]', link('/u')))));
    roundTrips(doc(p(t('[x', link('/u')), t(' y'))));
    roundTrips(doc(p(t('a ', link('/u')), t('[b', link('/v')))));
  });

  it('a character reference in a URL or a title stays text', () => {
    roundTrips(doc(p(t('a', link('/u?x=&amp;y')))));
    roundTrips(doc(p(t('a', link('/u', 'q&copy;z')))));
    roundTrips(doc(p(t('a', link('/u?x=&y&z;=1')))));
    expect(write(doc(p(t('a', link('/u', 'q&copy;z')))))).toBe('[a](/u "q\\&copy;z")');
  });

  // The info string of a fence is the language of the block, which is one token (KM-12): it ends up in a class.
  it('the language of a code block, cut to its first token', () => {
    const code = (language: string | null) => doc({ type: 'codeBlock', attrs: { language }, content: [t('x')] });
    for (const [source, language] of [
      ['```js title="a b" {1,3}\nx\n```', 'js'],
      ['```q km-evil\nx\n```', 'q'],
      ['```c++\nx\n```', 'c++'],
      ['```a&amp;b\nx\n```', 'a'],
      ['~~~ {.haskell}\nx\n~~~', '.haskell'],
      ['``` {}\nx\n```', null],
    ] as const) {
      expect(read(source), source).toEqual(code(language));
      roundTrips(read(source));
    }
    expect(write(code('x card modal-overlay'))).toBe('```x\nx\n```');
  });

  it('a horizontal rule that starts a list item', () => {
    const rule = { type: 'horizontalRule' };
    const item = (...content: unknown[]) => ({ type: 'listItem', attrs: { checked: null }, content });
    expect(write(doc({ type: 'bulletList', attrs: { tight: true }, content: [item(rule)] }))).toBe('- ***');
    roundTrips(doc({ type: 'bulletList', attrs: { tight: true }, content: [item(rule)] }));
    roundTrips(doc({ type: 'bulletList', attrs: { tight: true }, content: [item(rule, p(t('x')))] }));
    roundTrips(doc({ type: 'bulletList', attrs: { tight: true }, content: [item(p(t('a'))), item(rule)] }));
    roundTrips(doc(list(1, rule)));
    // The other marker of a list that follows one: `* ***` would be a thematic break too.
    roundTrips(doc({ type: 'bulletList', attrs: { tight: true }, content: [item(p(t('a')))] }, { type: 'bulletList', attrs: { tight: true }, content: [item(rule)] }));
  });

  it('a rule between paragraphs is still `---`', () => {
    expect(write(doc(p(t('a')), { type: 'horizontalRule' }, p(t('b'))))).toBe('a\n\n---\n\nb');
  });
});

describe('autolinks', () => {
  it.each(['<https://example.com>', '<HTTP://example.com/a?b>', '<mailto:a@b.example>', '<tel:+123>'])('a safe scheme is a link: %s', source => {
    const value = read(source) as unknown as { content: { content: { marks?: unknown[] }[] }[] };
    expect(value.content[0].content[0].marks).toHaveLength(1);
  });

  it.each(['<irc://x>', '<javascript:x>', '<data:text/html,x>', '<a+b+c:d>', '<localhost:5001/foo>'])('another scheme stays text, brackets included: %s', source => {
    expect(read(source)).toEqual(doc(p(t(source))));
    roundTrips(doc(p(t(source))));
  });
});

describe('what Markdown cannot express', () => {
  it('a link inside a link: the inner one wins where they overlap, as in CommonMark, and the outer one is written around its own text', () => {
    // A text holds one link per mark type, so the outer link is lost on the words of the inner one (documented).
    const value = read('[foo [bar](/u1)](/u2)');
    expect(value).toEqual(doc(p(t('foo ', link('/u2')), t('bar', link('/u1')))));
    expect(write(value)).toBe('[foo ](/u2)[bar](/u1)');
  });
});

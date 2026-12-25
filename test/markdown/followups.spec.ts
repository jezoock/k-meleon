// Round trips and limits found by the review of KM-11: what is written reads back as what was written, or as the document with
// the marks the syntax cannot express left out.

import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
import { expectLinearTime } from '../helpers/timing';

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

  it('a character reference in a URL, a title or an info string stays text', () => {
    roundTrips(doc(p(t('a', link('/u?x=&amp;y')))));
    roundTrips(doc(p(t('a', link('/u', 'q&copy;z')))));
    roundTrips(doc(p(t('a', link('/u?x=&y&z;=1')))));
    roundTrips(doc({ type: 'codeBlock', attrs: { language: 'a', info: 'a&amp;b' }, content: [t('x')] }));
    roundTrips(doc({ type: 'codeBlock', attrs: { language: 'js', info: 'a&amp;b' }, content: [t('x')] }));
    expect(write(doc(p(t('a', link('/u', 'q&copy;z')))))).toBe('[a](/u "q\\&copy;z")');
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

describe('lists nested with tabs', () => {
  it.each([
    ['- a\n\t- b\n\t\t- c\n- d', '- a\n  - b\n    - c\n- d'],
    ['1. a\n\t- b', '1. a\n   - b'],
    ['- [ ] a\n\t- [x] b', '- [ ] a\n  - [x] b'],
    ['- a\n\n\tb', '- a\n\n  b'],
  ])('are read as lists, and written with spaces: %j', (source, written) => {
    expect(write(read(source))).toBe(written);
    expect(read(written)).toEqual(read(source));
  });

  it('keep the tabs of the code of an item indented with spaces; under a tab, they are spaces', () => {
    expect(write(read('- a\n\n  ```\n  \tb\n  ```'))).toBe('- a\n\n  ```\n  \tb\n  ```');
    expect(write(read('- a\n\n\t```\n\t\tb\tc\n\t```'))).toBe('- a\n\n  ```\n      b\tc\n  ```');
  });

  it('are read in linear time', () => {
    expectLinearTime(size => '- a\n' + '\t- b\n\t\t- c\n'.repeat(size), read, 20_000, 'read');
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

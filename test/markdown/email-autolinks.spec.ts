import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { isSafeUrl } from '../../src/core/url';
import type { KmDocument, KmNode } from '../../src/core';
import { markdown } from '../../src/types/markdown';
import { expectLinearTime } from '../helpers/timing';

// Email autolinks of the Markdown type (KM-26): `<name@example.com>` is a link to `mailto:` and the address.

const read = (source: string) => readValue(markdown, source);
const write = (document: KmDocument) => writeValue(markdown, document);
const paragraph = (...content: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'paragraph', content }] });
const link = (text: string, href: string, title: string | null = null, ...marks: string[]): KmNode => ({
  type: 'text',
  text,
  marks: [...marks.map(type => ({ type })), { type: 'link', attrs: { href, title } }],
});

describe('email autolinks', () => {
  it.each(['foo@bar.example.com', 'foo+special@Bar.baz-bar0.com', 'a_b*c`d~e@x.com', "!#$%&'*+/=?^_`{|}~-.@x", 'a@b'])(
    'reads <%s> as a link to mailto:, and writes it back',
    address => {
      const source = `<${address}>`;
      expect(read(source)).toEqual(paragraph(link(address, `mailto:${address}`)));
      expect(isSafeUrl(`mailto:${address}`)).toBe(true);
      expect(write(read(source))).toBe(source);
    },
  );

  it.each([
    'a@b.com',
    '<a@-b.com>',
    '<a@b-.com>',
    '<a@b..com>',
    '<a@b_c.com>',
    `<a@${'b'.repeat(64)}.com>`,
    '<a b@c.com>',
    '< a@b.com>',
    '<a@b.com >',
    '<a@@b.com>',
    '<@b.com>',
    '<a@>',
    '<foo\\+@bar.example.com>',
    '<a&amp;@b.com>',
  ])('reads %j as text', source => {
    const document = read(source);
    expect(JSON.stringify(document)).not.toContain('"link"');
    expect(read(write(document))).toEqual(document);
  });

  it('writes a link that is its own address as an autolink, with its other marks around it', () => {
    expect(write(paragraph(link('a@b.com', 'mailto:a@b.com', null, 'bold')))).toBe('**<a@b.com>**');
    expect(write(read('see [a@b.com](mailto:a@b.com).'))).toBe('see <a@b.com>.');
  });

  it.each([
    ['another address', paragraph(link('a@b.com', 'mailto:c@d.com')), '[a@b.com](mailto:c@d.com)'],
    ['another text', paragraph(link('write to us', 'mailto:a@b.com')), '[write to us](mailto:a@b.com)'],
    ['a title', paragraph(link('a@b.com', 'mailto:a@b.com', 'Me')), '[a@b.com](mailto:a@b.com "Me")'],
    ['a mark on a part of it', paragraph(link('a@', 'mailto:a@b.com'), link('b.com', 'mailto:a@b.com', null, 'bold')), '[a@**b.com**](mailto:a@b.com)'],
    ['not an address', paragraph(link('a b@c.com', 'mailto:a b@c.com')), '[a b@c.com](<mailto:a b@c.com>)'],
    ['no mailto:', paragraph(link('a@b.com', 'a@b.com')), '[a@b.com](a@b.com)'],
  ])('writes a link with %s as an inline link', (_label, document, expected) => {
    expect(write(document)).toBe(expected);
    expect(read(expected)).toEqual(document);
  });

  it('keeps text that looks like an autolink as text', () => {
    const document = paragraph({ type: 'text', text: '<a@b.com>' });
    expect(read(write(document))).toEqual(document);
  });
});

it.each([
  ['unclosed addresses', (n: number) => '<a@b'.repeat(n / 4)],
  ['unclosed addresses closed once', (n: number) => `${'<a@b.'.repeat(n / 5)}>`],
  ['at signs', (n: number) => `<${'a@'.repeat(n / 2)}>`],
  ['labels', (n: number) => `<a@${'b.'.repeat(n / 2)}->`],
  ['hyphens', (n: number) => `<a@b${'-'.repeat(n)}>`],
  ['many autolinks', (n: number) => '<a@b.com> '.repeat(n / 10)],
  ['brackets and at signs', (n: number) => '<@'.repeat(n / 4) + '@>'.repeat(n / 4)],
])(
  'reads and writes %s in linear time',
  (label, input) => {
    expectLinearTime(input, read, 40_000, `read ${label}`);
    expectLinearTime((size: number) => read(input(size)), write, 40_000, `write ${label}`);
  },
  60_000,
);

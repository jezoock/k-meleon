// The bounds of template values (KM-38): a value spans at most `TEMPLATE_WINDOW` characters of the source, a URL
// (`format: 'url'`) at most `MAX_URL_LENGTH` once read. Long links of the BBCode fixture, of a BBCode with titles, images and
// escaped URLs, and reading that stays linear. The Markdown cases: test/markdown/long-links.spec.ts.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode, SyntaxDefinition, TextType } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { TEMPLATE_WINDOW } from '../../src/core/syntax/templates';
import { MAX_URL_LENGTH } from '../../src/core/url';
import { EditorEngine } from '../../src/engine/editor';
import { bbcode } from '../fixtures/text-types';
import { expectLinearTime } from '../helpers/timing';

const url = { type: 'string', format: 'url' } as const;
const optional = { type: 'string', default: null } as const;

/**
 * The BBCode fixture with a title on links (`[url=… title="…"]`), images (`[img=…]alt[/img]`, with a title too) and URLs
 * escaped as RTF escapes them (`\uN?` above ASCII, `\]` and `\\`): a URL's source is up to ten times as long as the URL.
 */
const wide = {
  ...bbcode,
  name: 'bbcode-wide',
  schema: {
    ...bbcode.schema,
    marks: { ...bbcode.schema.marks, link: { attrs: { href: url, title: optional }, inclusive: false } },
    atoms: { image: { attrs: { src: url, alt: optional, title: optional }, text: '{alt}' } },
    blocks: { ...bbcode.schema.blocks, paragraph: { content: '(text | image)*' } },
  },
  syntax: {
    ...bbcode.syntax,
    marks: [
      ...bbcode.syntax.marks.filter(rule => rule.mark !== 'link'),
      {
        kind: 'template',
        mark: 'link',
        open: '[url={href} title="{title}"]',
        close: '[/url]',
        alternatives: [{ open: '[url={href}]', close: '[/url]' }],
        patterns: { href: '(?:[^\\]\\s\\\\]|\\\\.)+', title: '(?:[^"\\\\]|\\\\.)+' },
      },
    ],
    atoms: [
      {
        kind: 'template',
        atom: 'image',
        template: '[img={src} title="{title}"]{alt}[/img]',
        alternatives: ['[img={src}]{alt}[/img]'],
        patterns: { src: '(?:[^\\]\\s\\\\]|\\\\.)+', title: '(?:[^"\\\\]|\\\\.)+' },
      },
    ],
    escapes: { attribute: { prefix: { char: '\\', chars: '\\]"' }, unicode: { above: 127, template: '\\u{code}?', units: 'utf16', signed: true } } },
  } satisfies SyntaxDefinition,
} as TextType;

const doc = (...content: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'paragraph', content }] });
const text = (value: string, ...marks: string[]): KmNode => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) });
const link = (value: string, href: string, ...marks: string[]): KmNode => ({
  type: 'text',
  text: value,
  marks: [...marks.map(type => ({ type })), { type: 'link', attrs: { href } }],
});

/** A URL of a length, in code units, made of a prefix and `fill` repeated. */
const longUrl = (length: number, fill = 'a') => {
  const start = 'https://e.invalid/?q=';
  return (start + fill.repeat(Math.ceil(length / fill.length))).slice(0, length);
};

/** The URLs of the links and images of a document, each once. */
const urls = (node: KmDocument | KmNode): string[] => [...new Set(allUrls(node))];
const allUrls = (node: KmDocument | KmNode): string[] => [
  ...((node as KmNode).marks ?? []).flatMap(mark => (mark.type === 'link' ? [String(mark.attrs?.href)] : [])),
  ...(node.type === 'image' ? [String((node as { attrs?: { src?: string } }).attrs?.src)] : []),
  ...((node as { content?: KmNode[] }).content ?? []).flatMap(allUrls),
];

/** The value of an editor of a type that holds a document, once set, and once edited (all of it made bold). */
const throughEngine = (type: TextType, document: KmDocument) => {
  const editor = new EditorEngine({ textType: type, value: '' });
  editor.setDocument(document);
  const set = editor.getValue();
  const fromValue = new EditorEngine({ textType: type, value: set });
  fromValue.exec('select-all');
  fromValue.exec('bold');
  return { set, edited: fromValue.getValue() };
};

describe('long links of the BBCode fixture', () => {
  const read = (source: string) => readValue(bbcode, source);
  const write = (document: KmDocument) => writeValue(bbcode, document);

  it.each([
    ['of 4,000 characters', longUrl(4000)],
    ['of 4,100 characters', longUrl(4100)],
    ['of 8,192 characters, the limit', longUrl(MAX_URL_LENGTH)],
    ['of 650 Cyrillic characters', longUrl(650, 'я')],
  ])('are read, written and kept in the editor, %s', (_name, href) => {
    const source = `[url=${href}]text[/url]`;
    expect(read(source)).toEqual(doc(link('text', href)));
    expect(write(doc(link('text', href)))).toBe(source);
    const { set, edited } = throughEngine(bbcode, doc(link('text', href)));
    expect(set).toBe(source);
    expect(edited).toBe(`[b][url=${href}]text[/url][/b]`);
  });

  it('are kept inside emphasis', () => {
    const href = longUrl(MAX_URL_LENGTH);
    const source = `[b]a [i][url=${href}]b[/url][/i] c[/b]`;
    const document = doc(text('a ', 'bold'), link('b', href, 'bold', 'italic'), text(' c', 'bold'));
    expect(read(source)).toEqual(document);
    expect(write(document)).toBe(source);
    expect(throughEngine(bbcode, document).set).toBe(source);
  });

  it('of 8,193 characters are read as text, and written as their text', () => {
    const href = longUrl(MAX_URL_LENGTH + 1);
    expect(read(`[url=${href}]text[/url]`)).toEqual(doc(text(`[url=${href}]text[/url]`)));
    expect(write(doc(link('text', href)))).toBe('text');
    expect(throughEngine(bbcode, doc(text('a '), link('text', href, 'italic'))).set).toBe('a [i]text[/i]');
  });

  it('read an opening that does not close, followed by 10,000 characters, as text', () => {
    const source = `[url=${'x'.repeat(10_000)} and [url=c]d[/url]`;
    expect(read(source)).toEqual(doc(text(`[url=${'x'.repeat(10_000)} and `), link('d', 'c')));
    expect(read(write(read(source)))).toEqual(read(source));
  });
});

describe('long links and images of a syntax with titles and escapes', () => {
  const read = (source: string) => readValue(wide, source);
  const write = (document: KmDocument) => writeValue(wide, document);
  const titled = (value: string, href: string, title: string | null = null): KmNode => ({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href, title } }] });
  const image = (src: string, title: string | null = null): KmNode => ({ type: 'image', attrs: { src, alt: 'alt', title } });
  /** How the syntax writes a URL: `\uN?` above ASCII (signed UTF-16), a backslash before `]`, `"` and `\`. */
  const escaped = (href: string) =>
    [...href]
      .map(char =>
        char.charCodeAt(0) > 127
          ? [...char].map((_, i) => `\\u${((code: number) => (code > 0x7fff ? code - 0x10000 : code))(char.charCodeAt(i))}?`).join('')
          : /[\]"\\]/.test(char)
            ? `\\${char}`
            : char,
      )
      .join('');

  it.each([
    ['a link of 8,192 characters with a title', titled('text', longUrl(MAX_URL_LENGTH), 'A title'), `[url=${longUrl(MAX_URL_LENGTH)} title="A title"]text[/url]`],
    ['a link of 8,192 escaped characters', titled('text', longUrl(MAX_URL_LENGTH, 'é]"\\')), `[url=${escaped(longUrl(MAX_URL_LENGTH, 'é]"\\'))}]text[/url]`],
    ['a link of 650 Cyrillic characters', titled('text', longUrl(650, 'я')), `[url=${escaped(longUrl(650, 'я'))}]text[/url]`],
    ['an image of 8,192 characters', image(longUrl(MAX_URL_LENGTH)), `[img=${longUrl(MAX_URL_LENGTH)}]alt[/img]`],
    [
      'an image of 8,192 escaped characters, with a title',
      image(longUrl(MAX_URL_LENGTH, 'ж'), 'A title'),
      `[img=${escaped(longUrl(MAX_URL_LENGTH, 'ж'))} title="A title"]alt[/img]`,
    ],
  ])('reads, writes and keeps in the editor %s', (_name, node, source) => {
    expect(read(source)).toEqual(doc(node));
    expect(write(doc(node))).toBe(source);
    const { set, edited } = throughEngine(wide, doc(node));
    expect(set).toBe(source);
    expect(urls(read(edited))).toEqual(urls(doc(node)));
  });

  it('reads and writes a URL of 8,193 characters, escaped or not, as no link', () => {
    for (const href of [longUrl(MAX_URL_LENGTH + 1), longUrl(MAX_URL_LENGTH + 1, 'é')]) {
      expect(urls(read(`[url=${escaped(href)}]text[/url]`))).toEqual([]);
      expect(urls(read(`[img=${escaped(href)}]alt[/img]`))).toEqual([]);
      expect(write(doc(titled('text', href, 'A title')))).toBe('text');
      expect(write(doc(image(href)))).toBe('alt');
    }
  });

  it('writes a link whose title is too long to read back without its title, and an image whose alt text is too long as its text', () => {
    const href = longUrl(100);
    expect(write(doc(titled('text', href, 't'.repeat(TEMPLATE_WINDOW + 1))))).toBe(`[url=${href}]text[/url]`);
    expect(write(doc(titled('text', href, 't'.repeat(TEMPLATE_WINDOW))))).toBe(`[url=${href} title="${'t'.repeat(TEMPLATE_WINDOW)}"]text[/url]`);
    expect(write(doc({ type: 'image', attrs: { src: href, alt: 'a'.repeat(TEMPLATE_WINDOW + 1), title: null } }))).toBe('a'.repeat(TEMPLATE_WINDOW + 1));
  });
});

describe('reading template values stays linear', () => {
  const SIZE = 200_000;
  const rep = (piece: string, size: number) => piece.repeat(Math.ceil(size / piece.length)).slice(0, size);
  const linear = (type: TextType, input: (size: number) => string) => {
    expectLinearTime(input, source => readValue(type, source), SIZE, 'read');
    const documents = new Map<number, KmDocument>();
    const document = (size: number) => documents.get(size) ?? (documents.set(size, readValue(type, input(size))).get(size) as KmDocument);
    expectLinearTime(document, value => writeValue(type, value), SIZE, 'write');
  };

  it.each([
    ['links of 8,192 characters', (size: number) => rep(`[url=${longUrl(MAX_URL_LENGTH)}]a[/url] `, size)],
    ['links of 8,193 characters', (size: number) => rep(`[url=${longUrl(MAX_URL_LENGTH + 1)}]a[/url] `, size)],
    ['openings that do not close', (size: number) => rep(`[url=${'x'.repeat(10_000)} `, size)],
    ['openings closed just past the limit', (size: number) => rep(`[url=${'x'.repeat(MAX_URL_LENGTH)}]`, size)],
    ['many openings, one closing', (size: number) => rep(`${'[url='.repeat(2000)}${'x'.repeat(8000)}]`, size)],
  ])('in the BBCode fixture: %s', (_name, input) => linear(bbcode, input), 20_000);

  it.each([
    ['escaped links of 8,193 characters', (size: number) => rep(`[url=${'\\u233?'.repeat(MAX_URL_LENGTH + 1)}]a[/url] `, size)],
    ['escaped openings closed just past the limit', (size: number) => rep(`[url=${'\\u233?'.repeat(2 * MAX_URL_LENGTH)}]a[/url] `, size)],
    // A URL that runs over the openings after it, which each run over the rest: their titles start at one place, found once.
    ['images whose URLs run over each other', (size: number) => rep(`${'[img='.repeat(1000)}b]${'c'.repeat(3000)}[/im `, size)],
    ['images whose URLs share a title', (size: number) => rep(`${'[img='.repeat(1000)}b title="${'c'.repeat(8000)}" x `, size)],
  ])('with titles and escapes: %s', (_name, input) => linear(wide, input), 20_000);
});

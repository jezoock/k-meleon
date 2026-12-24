// The bounds of template values (KM-38): a value spans at most `TEMPLATE_WINDOW` characters of the source, a URL
// (`format: 'url'`) at most `MAX_URL_LENGTH` once read. Long links of the BBCode fixture, of a BBCode with titles, images and
// escaped URLs, and reading that stays linear. The Markdown cases: test/markdown/long-links.spec.ts.

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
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

/** A BBCode of one link rule, `[url={href}]`, of a pattern or none, with the escapes of `wide` or none. */
const oneLink = (name: string, pattern: string | undefined, escaped: boolean): TextType =>
  ({
    ...bbcode,
    name,
    syntax: {
      ...bbcode.syntax,
      marks: [{ kind: 'template', mark: 'link', open: '[url={href}]', close: '[/url]', ...(pattern ? { patterns: { href: pattern } } : {}) }],
      escapes: escaped ? wide.syntax?.escapes : {},
    },
  }) as TextType;
/** A URL pattern that runs over the openings after it (`[url=` is part of a URL), with `\uN?` escapes. */
const overOpenings = oneLink('bbcode-over-openings', '(?:[^\\]\\s\\\\]|\\\\.)+', true);
/** No pattern: a URL up to the first `]` that is not escaped. */
const lazyEscaped = oneLink('bbcode-lazy-escaped', undefined, true);
const lazyPlain = oneLink('bbcode-lazy-plain', undefined, false);
/** A URL pattern without escapes: a URL's bound is 8,192 characters. */
const plainPattern = oneLink('bbcode-plain-pattern', '[^\\]\\s]+', false);
/** Two values, the URL second: what is found of it is kept by where it starts, for one read. */
const twoValues = {
  ...bbcode,
  name: 'bbcode-two-values',
  schema: { ...bbcode.schema, marks: { ...bbcode.schema.marks, link: { attrs: { href: url, x: optional } } } },
  syntax: {
    ...bbcode.syntax,
    marks: [{ kind: 'template', mark: 'link', open: '[a={x} h={href} end]', close: '[/a]', patterns: { x: '[a-z]*', href: '(?:[^\\]\\\\]|\\\\.)+' } }],
    escapes: { attribute: { prefix: { char: '\\', chars: '\\]' } } },
  },
} as TextType;
/** An atom whose template ends with a URL of a pattern, and one whose URL is the rest of the template, without a pattern. */
const embeds = (name: string, patterns?: Record<string, string>) =>
  ({
    ...bbcode,
    name,
    schema: {
      ...bbcode.schema,
      atoms: { embed: { attrs: { src: url }, text: '{src}' } },
      blocks: { ...bbcode.schema.blocks, paragraph: { content: '(text | embed)*' } },
    },
    syntax: { ...bbcode.syntax, atoms: [{ kind: 'template', atom: 'embed', template: '!embed {src}', ...(patterns ? { patterns } : {}) }] },
  }) as TextType;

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

describe('values are read whole or not at all', () => {
  it.each([
    ['a pattern', embeds('embed-pattern', { src: '\\S+' })],
    ['no pattern', embeds('embed-rest')],
  ])('a URL at the end of a template, of %s, of more than 8,192 characters is text, not a shorter URL', (_name, type) => {
    const content = (source: string) => (readValue(type, source).content?.[0] as { content?: KmNode[] } | undefined)?.content;
    for (const length of [MAX_URL_LENGTH + 1, 9000, 20_000]) {
      const source = `!embed ${longUrl(length)}`;
      expect(content(source)).toEqual([{ type: 'text', text: source }]);
    }
    expect(content(`!embed ${longUrl(MAX_URL_LENGTH)} after`)).toEqual([
      { type: 'embed', attrs: { src: longUrl(MAX_URL_LENGTH) } },
      { type: 'text', text: ' after' },
    ]);
  });

  it('a value that is no URL, of more than 4,096 characters, at the end of a template is text', () => {
    const type = {
      ...bbcode,
      name: 'bbcode-tag',
      schema: {
        ...bbcode.schema,
        atoms: { tag: { attrs: { name: { type: 'string' } }, text: '#{name}' } },
        blocks: { ...bbcode.schema.blocks, paragraph: { content: '(text | tag)*' } },
      },
      syntax: { ...bbcode.syntax, atoms: [{ kind: 'template', atom: 'tag', template: '#{name}', patterns: { name: '\\w+' } }] },
    } as TextType;
    const content = (source: string) => (readValue(type, source).content?.[0] as { content?: KmNode[] } | undefined)?.content;
    expect(content(`#${'a'.repeat(TEMPLATE_WINDOW)}`)).toEqual([{ type: 'tag', attrs: { name: 'a'.repeat(TEMPLATE_WINDOW) } }]);
    expect(content(`#${'a'.repeat(TEMPLATE_WINDOW + 1)}`)).toEqual([{ type: 'text', text: `#${'a'.repeat(TEMPLATE_WINDOW + 1)}` }]);
  });

  it('reads every long link of a document of long links', () => {
    const hrefs = Array.from({ length: 12 }, (_, i) => longUrl(MAX_URL_LENGTH - i, i % 2 ? 'é]"\\' : 'a'));
    const document = doc(...hrefs.flatMap((href, i) => [text(`${i} `), { type: 'text', text: 'text', marks: [{ type: 'link', attrs: { href, title: null } }] } as KmNode]));
    const source = writeValue(wide, document);
    expect(urls(readValue(wide, source))).toEqual(hrefs);
    expect(urls(readValue(bbcode, writeValue(bbcode, doc(...hrefs.slice(0, 12).flatMap((href, i) => (i % 2 ? [] : [text(`${i} `), link('text', href)]))))))).toEqual(
      hrefs.filter((_, i) => i % 2 === 0),
    );
  });

  it('reads short links after openings that spent what long URLs may take, and long ones as text', () => {
    // 8,000 openings run over 41,000 characters each: the budget of long URLs is spent; the ordinary bounds stay.
    const openings = `${'[url='.repeat(8000)}${'x'.repeat(41_000)} ] `;
    const source = `${openings}[url=https://e.invalid/]short[/url] [url=${longUrl(5000)}]long[/url]`;
    const content = (readValue(overOpenings, source).content?.[0] as { content?: KmNode[] } | undefined)?.content ?? [];
    expect(urls({ type: 'paragraph', content } as KmNode)).toEqual(['https://e.invalid/']);
    // Without them, the long one is a link.
    expect(urls(readValue(overOpenings, `[url=${longUrl(5000)}]long[/url]`))).toEqual([longUrl(5000)]);
  });

  it('keeps nothing of a read once it ends', () => {
    // Each of the 500 URLs of an opening runs over the next ones, and is found where it starts: kept for that read only.
    const unit = '[a= h=' + '\\\\'.repeat(4);
    const source = (unit.repeat(500) + ' end] ').repeat(20);
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    gc();
    const before = process.memoryUsage().heapUsed;
    readValue(twoValues, source);
    gc();
    const retained = process.memoryUsage().heapUsed - before;
    // The source is about 100,000 characters: what a read keeps of it, a few bytes a character, is dropped.
    expect(retained, `${(retained / 1e6).toFixed(1)} MB retained`).toBeLessThan(10e6);
  });
});

describe('reading template values stays linear', () => {
  const SIZE = 200_000;
  const rep = (piece: string, size: number) => piece.repeat(Math.ceil(size / piece.length)).slice(0, size);
  /** Far above what these inputs take, far below the seconds that long URLs took when they were not bounded together. */
  const CEILING = 1500;
  const linear = (type: TextType, input: (size: number) => string) => {
    expectLinearTime(input, source => readValue(type, source), SIZE, 'read', CEILING);
    const documents = new Map<number, KmDocument>();
    const document = (size: number) => documents.get(size) ?? (documents.set(size, readValue(type, input(size))).get(size) as KmDocument);
    expectLinearTime(document, value => writeValue(type, value), SIZE, 'write', CEILING);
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

  // Openings whose URL runs far, and then fails: each would run over the URLs after it, up to 81,920 characters.
  it.each([
    ['URLs over the openings after them, then a space', overOpenings, (size: number) => rep(`${'[url='.repeat(8000)}${'x'.repeat(41_000)} ] `, size)],
    ['the same over escapes', overOpenings, (size: number) => rep(`${'[url='.repeat(8000)}${'\\\\'.repeat(20_500)} ] `, size)],
    ['no pattern, escapes: openings before a far ]', lazyEscaped, (size: number) => rep(`${'[url='.repeat(2000)}${'x'.repeat(60_000)}] `, size)],
    ['no pattern, no escapes: openings before a far ]', lazyPlain, (size: number) => rep(`${'[url='.repeat(2000)}${'x'.repeat(5000)}] `, size)],
    ['a pattern, no escapes: openings, then a space', plainPattern, (size: number) => rep(`${'[url='.repeat(800)}${'x'.repeat(4000)} ] `, size)],
    ['a URL after a value, over the openings after it', twoValues, (size: number) => rep(`${'[a= h=\\\\\\\\'.repeat(500)} end] `, size)],
  ])('long URLs that fail: %s', (_name, type, input) => linear(type, input), 30_000);
});

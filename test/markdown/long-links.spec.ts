// Long links and images of the Markdown type (KM-38): a URL of up to `MAX_URL_LENGTH` (8,192) characters, measured on the URL
// and not on how it is written, is read and written; a longer one is no link, and its text is kept. Reading stays linear.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { MAX_URL_LENGTH } from '../../src/core/url';
import { EditorEngine } from '../../src/engine/editor';
import { markdown } from '../../src/types/markdown';
import { expectLinearTime } from '../helpers/timing';

const read = (source: string) => readValue(markdown, source);
const write = (document: KmDocument) => writeValue(markdown, document);
const doc = (...content: KmNode[]): KmDocument => ({ type: 'doc', content: [{ type: 'paragraph', content }] });
const text = (value: string, ...marks: string[]): KmNode => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) });
const link = (value: string, href: string, title: string | null = null, ...marks: string[]): KmNode => ({
  type: 'text',
  text: value,
  marks: [...marks.map(type => ({ type })), { type: 'link', attrs: { href, title } }],
});
const image = (src: string, alt: string | null = 'alt', title: string | null = null): KmNode => ({ type: 'image', attrs: { src, alt, title } });

/** A URL of a length, in code units, made of a prefix and `fill` repeated. */
const url = (length: number, fill = 'a') => {
  const start = 'https://e.invalid/?q=';
  return (start + fill.repeat(Math.ceil(length / fill.length))).slice(0, length);
};

/** The URLs of the links and images of a document, in order (a URL once for adjacent texts of one link). */
const urls = (node: KmDocument | KmNode): string[] => [...new Set(allUrls(node))];
const allUrls = (node: KmDocument | KmNode): string[] => [
  ...((node as KmNode).marks ?? []).flatMap(mark => (mark.type === 'link' ? [String(mark.attrs?.href)] : [])),
  ...(node.type === 'image' ? [String((node as { attrs?: { src?: string } }).attrs?.src)] : []),
  ...((node as { content?: KmNode[] }).content ?? []).flatMap(allUrls),
];

/** The value of an editor that holds a document, after it is set and after an edit (all of it made bold). */
const throughEngine = (document: KmDocument) => {
  const editor = new EditorEngine({ textType: markdown, value: '' });
  editor.setDocument(document);
  const set = editor.getValue();
  const fromValue = new EditorEngine({ textType: markdown, value: set });
  fromValue.exec('select-all');
  fromValue.exec('bold');
  return { set, edited: fromValue.getValue() };
};

describe('long links and images', () => {
  const kept: [string, KmNode, string][] = [
    ['a link of 4,000 characters', link('text', url(4000)), `[text](${url(4000)})`],
    ['a link of 4,100 characters', link('text', url(4100)), `[text](${url(4100)})`],
    ['a link of 8,192 characters, the limit', link('text', url(8192)), `[text](${url(8192)})`],
    ['a link of 650 Cyrillic characters', link('text', url(650, 'я')), `[text](${url(650, 'я')})`],
    // Every character after the prefix is escaped or needs angle brackets: the source is about twice as long as the URL.
    ['a link of 8,192 characters full of escapes', link('text', url(8192, '<>[]"\\ ')), `[text](<${url(8192, '<>[]"\\ ').replace(/[<>[\]"\\]/g, '\\$&')}>)`],
    ['a link of 8,192 characters with a title', link('text', url(8192), 'A title'), `[text](${url(8192)} "A title")`],
    ['an image of 8,192 characters', image(url(8192)), `![alt](${url(8192)})`],
    ['an image of 8,192 characters with a title', image(url(8192), 'alt', 'A title'), `![alt](${url(8192)} "A title")`],
  ];

  it.each(kept)('reads and writes %s', (_name, node, source) => {
    expect(read(source)).toEqual(doc(node));
    expect(write(doc(node))).toBe(source);
  });

  it.each(kept)('keeps %s in the editor: set as a document, then edited', (_name, node, source) => {
    const { set, edited } = throughEngine(doc(node));
    expect(set).toBe(source);
    expect(urls(read(edited))).toEqual(urls(doc(node)));
    expect(edited).toContain(source.slice(source.indexOf('](')));
  });

  it('keeps a long link inside emphasis, and emphasis inside a long link', () => {
    const href = url(8192);
    for (const [node, source] of [
      [[text('a '), link('b', href, null, 'italic'), text(' c')], `a *[b](${href})* c`],
      [[link('a ', href), link('b', href, null, 'bold'), link(' c', href)], `[a **b** c](${href})`],
      [[text('a ', 'bold'), link('b', href, null, 'bold', 'italic'), text(' c', 'bold')], `**a *[b](${href})* c**`],
    ] as [KmNode[], string][]) {
      expect(read(source)).toEqual(doc(...node));
      expect(write(doc(...node))).toBe(source);
      expect(throughEngine(doc(...node)).set).toBe(source);
      expect(urls(read(throughEngine(doc(...node)).edited))).toEqual(urls(doc(...node)));
    }
  });

  it('makes a long link with the link command', () => {
    const href = url(8192);
    const editor = new EditorEngine({ textType: markdown, value: 'text' });
    editor.exec('select-all');
    expect(editor.exec('link', { href })).toBe(true);
    expect(editor.getValue()).toBe(`[text](${href})`);
  });

  it('reads a link of 8,193 characters as text, and writes such a link as its text', () => {
    const href = url(MAX_URL_LENGTH + 1);
    expect(read(`[text](${href})`)).toEqual(doc(text(`[text](${href})`)));
    expect(read(`![alt](${href})`)).toEqual(doc(text(`![alt](${href})`)));
    expect(read(`[text](${href} "A title")`)).toEqual(doc(text(`[text](${href} "A title")`)));
    expect(read(`*[text](${href})*`)).toEqual(doc(text(`[text](${href})`, 'italic')));
    // Escaped, a URL of 8,193 characters is past the limit too, though its source fits in what a URL of 8,192 can take.
    const escaped = url(MAX_URL_LENGTH + 1, '[]');
    expect(urls(read(`[text](<${escaped.replace(/[[\]]/g, '\\$&')}>)`))).toEqual([]);
    expect(write(doc(link('text', href)))).toBe('text');
    expect(write(doc(link('text', href, 'A title')))).toBe('text');
    expect(write(doc(image(href)))).toBe('alt');
    expect(write(doc(text('a '), link('b', href, null, 'italic'), text(' c')))).toBe('a *b* c');
    expect(throughEngine(doc(link('text', href))).set).toBe('text');
  });

  it('reads an autolink of up to 8,192 characters', () => {
    expect(urls(read(`<${url(8192)}>`))).toEqual([url(8192)]);
    expect(read(`<${url(8193)}>`)).toEqual(doc(text(`<${url(8193)}>`)));
    const address = `${'a'.repeat(8192 - 'mailto:@e.invalid'.length)}@e.invalid`;
    expect(read(`<${address}>`)).toEqual(doc(link(address, `mailto:${address}`)));
    expect(write(read(`<${address}>`))).toBe(`<${address}>`);
    expect(read(`<a${address}>`)).toEqual(doc(text(`<a${address}>`)));
  });

  it('reads an opening that does not close, followed by 10,000 characters, as text', () => {
    const source = `[a](${'x'.repeat(10_000)} and [b](c)`;
    expect(read(source)).toEqual(doc(text(`[a](${'x'.repeat(10_000)} and `), link('b', 'c')));
    expect(read(write(read(source)))).toEqual(read(source));
    const closed = `[a](${'x'.repeat(10_000)})`;
    expect(read(closed)).toEqual(doc(text(closed)));
    expect(read(write(read(closed)))).toEqual(read(closed));
  });
});

describe('reading long links stays linear', () => {
  const SIZE = 200_000;
  const rep = (piece: string, size: number) => piece.repeat(Math.ceil(size / piece.length)).slice(0, size);
  const shapes: [string, (size: number) => string][] = [
    ['links of 8,192 characters', size => rep(`[a](${url(8192)}) `, size)],
    ['links of 8,193 characters', size => rep(`[a](${url(8193)}) `, size)],
    ['openings that do not close', size => rep(`[a](${'x'.repeat(10_000)} `, size)],
    ['openings closed just past the limit', size => rep(`[a](${'x'.repeat(2 * MAX_URL_LENGTH)})`, size)],
    ['openings closed just past the limit, escaped', size => rep(`[a](<${'\\['.repeat(MAX_URL_LENGTH)}>)`, size)],
    // Many openings that share one destination, which does not end as a link ends: it is read once, not once an opening.
    ['images that share a destination', size => rep(`${'!['.repeat(1000)}](${'b'.repeat(8000)} x) `, size)],
    ['images that share a destination and a title', size => rep(`${'!['.repeat(1000)}](b "${'c'.repeat(8000)}" x) `, size)],
    ['links that share an angle destination', size => rep(`${'['.repeat(1000)}a](<${'c'.repeat(8000)} x `, size)],
    ['long links inside emphasis', size => rep(`*[a](${url(8192)})* `, size)],
  ];

  it('finds the destination that openings share once, not once for each', () => {
    // Without that, each of the 1,000 images would run the pattern of the destination over 8,000 characters: hundreds of
    // times as long as plain text. Timed against plain text of the same size, taken in turn: a busy machine slows both alike.
    const shared = rep(`${'!['.repeat(1000)}](${'b'.repeat(8000)} x) `, SIZE);
    const plain = rep('hello world ', SIZE);
    let sharedTime = Infinity;
    let plainTime = Infinity;
    for (let i = 0; i < 3; i++) {
      let start = performance.now();
      read(shared);
      sharedTime = Math.min(sharedTime, performance.now() - start);
      start = performance.now();
      read(plain);
      plainTime = Math.min(plainTime, performance.now() - start);
    }
    expect(sharedTime / Math.max(plainTime, 5), `${sharedTime.toFixed(0)} ms, against ${plainTime.toFixed(0)} ms for plain text`).toBeLessThan(25);
  }, 30_000);

  it.each(shapes)(
    '%s',
    (_name, input) => {
      expectLinearTime(input, source => read(source), SIZE, 'read');
      const documents = new Map<number, KmDocument>();
      const document = (size: number) => documents.get(size) ?? (documents.set(size, read(input(size))).get(size) as KmDocument);
      expectLinearTime(document, value => write(value), SIZE, 'write');
    },
    20_000,
  );
});

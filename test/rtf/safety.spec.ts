// The RTF type against hostile input (KM-13): attacks and random hostile RTF never throw, never bring what is hidden into the
// document or the value, write nothing but what the allow-list of the check has, and read back as themselves. Reading and
// writing are linear in the size of the source and do not recurse, and what is written is not much longer than what was read.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { rtf } from '../../src/types/rtf';
import { EditorEngine } from '../../src/engine/editor';
import { readRtf } from '../../src/types/rtf/reader';
import { expectLinearTime } from '../helpers/timing';
import { RTF_ATTACKS, SECRET, rtfFuzzCases, rtfViolations } from '../helpers/rtf-safety';

const read = (value: string) => readValue(rtf, value);
const write = (document: KmDocument) => writeValue(rtf, document);
const normalize = (value: string) => write(read(value));
const body = (value: string) => value.slice(value.indexOf('\\pard'), -1);

/** The text of a document, its blocks one per line. */
const textOf = (node: KmDocument | KmNode): string => {
  if (node.type === 'text') return (node as { text: string }).text;
  if (node.type === 'hardBreak') return '\n';
  const content = ((node as { content?: KmNode[] }).content ?? []).map(textOf);
  return node.type === 'paragraph' || node.type === 'heading' ? content.join('') : content.join('\n');
};

describe('the check of what was written', () => {
  it('accepts what the type writes', () => {
    expect(rtfViolations(normalize('{\\rtf1 a{\\b b}{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt c}}\\par}'))).toEqual([]);
  });

  it.each([
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\pict 00}}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\*\\evil a}}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\object a}}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n\\v a}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\field{\\*\\fldinst{HYPERLINK "javascript:a"}}{\\fldrslt{a}}}}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\field{\\*\\fldinst{INCLUDEPICTURE "a"}}{\\fldrslt{a}}}}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n}a}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{a}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\né}',
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n\\~}',
  ])('refuses %j', value => expect(rtfViolations(value)).not.toEqual([]));
});

describe('the RTF type against attacks', () => {
  it('reads nothing hidden of each attack, keeps its text, writes nothing but what the check allows, and reads it back as itself', () => {
    for (const { rtf: source, keeps = [], drops = [] } of RTF_ATTACKS) {
      const document = read(source);
      const text = textOf(document);
      const written = write(document);
      for (const kept of keeps) expect(text, JSON.stringify(source)).toContain(kept);
      for (const dropped of drops) {
        expect(text, JSON.stringify(source)).not.toContain(dropped);
        expect(written, JSON.stringify(source)).not.toContain(dropped);
      }
      expect(rtfViolations(written), JSON.stringify(source)).toEqual([]);
      expect(read(written), JSON.stringify(source)).toEqual(document);
      expect(write(read(written)), JSON.stringify(source)).toBe(written);
    }
  });

  it('keeps a link to a safe URL only, and never shows a field instruction', () => {
    const links = (document: KmDocument) => JSON.stringify(document).match(/"href":"[^"]*"/g) ?? [];
    expect(links(read('{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "https://e.invalid/a?b"}{\\fldrslt ok}}}'))).toEqual(['"href":"https://e.invalid/a?b"']);
    expect(links(read('{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "mailto:a@e.invalid"}{\\fldrslt ok}}}'))).toEqual(['"href":"mailto:a@e.invalid"']);
    expect(links(read('{\\rtf1 {\\field{\\*\\fldinst HYPERLINK \\\\l "part"}{\\fldrslt ok}}}'))).toEqual(['"href":"#part"']);
    for (const { rtf: source } of RTF_ATTACKS) for (const href of links(read(source))) expect(href, source).not.toMatch(/script|data:|file:|alert/i);
  });
});

describe('the RTF type against random hostile RTF', () => {
  it('never throws, reads nothing hidden, writes what the check allows, and reads what it wrote as itself', () => {
    for (const source of rtfFuzzCases(13, 4000)) {
      const document = read(source);
      // A value that is not RTF is plain text: all of it is text.
      const isRtf = source.startsWith('{\\rtf');
      if (isRtf) expect(textOf(document), JSON.stringify(source)).not.toContain(SECRET);
      const written = write(document);
      if (isRtf) expect(written, JSON.stringify(source)).not.toContain(SECRET);
      expect(rtfViolations(written), JSON.stringify(source)).toEqual([]);
      const again = read(written);
      expect(again, JSON.stringify(source)).toEqual(document);
      expect(write(again), JSON.stringify(source)).toBe(written);
    }
  }, 60_000);

  it('never throws on random characters, nor on any prefix of a document', () => {
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    const alphabet = '{}\\*\'0123456789abfuclsbinpardx -;"\n\u00e9\u0000';
    for (let count = 0; count < 2000; count++) {
      const source = `{\\rtf1 ${Array.from({ length: next() % 60 }, () => alphabet[next() % alphabet.length]).join('')}`;
      expect(() => normalize(source), JSON.stringify(source)).not.toThrow();
    }
    const whole = normalize('{\\rtf1 a{\\b b}\\par{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt c}}\\ls1{\\listtext 1.\\tab}d\\par}');
    for (let end = 0; end <= whole.length; end++) expect(() => normalize(whole.slice(0, end))).not.toThrow();
  });
});

describe('the RTF reader on large and deep input', () => {
  it('reads 100,000 nested groups without overflowing the stack', () => {
    for (const source of [`{\\rtf1 ${'{'.repeat(100_000)}deep${'}'.repeat(100_000)}}`, `{\\rtf1 ${'{\\b '.repeat(100_000)}deep`, `{\\rtf1 ${'{\\*\\x '.repeat(100_000)}deep`]) {
      expect(() => readRtf(source)).not.toThrow();
    }
    expect(textOf(readRtf(`{\\rtf1 ${'{'.repeat(100_000)}deep${'}'.repeat(100_000)}}`))).toBe('deep');
    expect(textOf(readRtf(`{\\rtf1 ${'{\\b '.repeat(100_000)}deep`))).toBe('deep');
    expect(textOf(readRtf(`{\\rtf1 ok${'{\\*\\x '.repeat(100_000)}deep`))).toBe('ok');
  });

  it.each([
    ['paragraphs', (size: number) => `{\\rtf1\\ansi ${"Some {\\b bold} and {\\i italic} text, caf\\'e9 \\u8364? 5.\\par ".repeat(size)}}`],
    ['groups', (size: number) => `{\\rtf1 ${'{'.repeat(size)}a${'}'.repeat(size)}}`],
    ['unclosed groups', (size: number) => `{\\rtf1 ${'{\\b a'.repeat(size)}`],
    ['skipped destinations', (size: number) => `{\\rtf1 ${'{\\*\\x {\\pict 0123{\\bin4 }}}}}}a'.repeat(size)}}`],
    ['unclosed destinations', (size: number) => `{\\rtf1 ${'{\\pict 00'.repeat(size)}}`],
    ['Unicode with fallbacks', (size: number) => `{\\rtf1\\uc2 ${"\\u-10179\\'3f\\'3f\\u-8704\\'3f\\'3f".repeat(size)}}`],
    ['bytes', (size: number) => `{\\rtf1\\ansicpg932 ${"\\'82\\'a0\\'83A".repeat(size)}}`],
    ['fields', (size: number) => `{\\rtf1 ${'{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt link}}'.repeat(size)}}`],
    ['lists', (size: number) => `{\\rtf1 ${'\\pard\\ls1\\ilvl0{\\listtext 1.\\tab}a\\par\\pard\\ls1\\ilvl3 b\\par'.repeat(size)}}`],
    ['binary data', (size: number) => `{\\rtf1 ${'\\bin3 {}{a'.repeat(size)}}`],
    ['long control words', (size: number) => `{\\rtf1 ${'\\abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz99999999999999999999 '.repeat(size)}}`],
    ['stars', (size: number) => `{\\rtf1 ${'{\\*'.repeat(size)}}`],
    // What was quadratic: text appended past a bound, a field instruction read again at each result, a URL in the key of each run.
    ['a long style name and its paragraphs', (size: number) => `{\\rtf1{\\stylesheet{\\s1 ${','.repeat(size * 4)};}}\\s1 ${'a\\par '.repeat(size)}}`],
    ['a long marker', (size: number) => `{\\rtf1 {\\listtext ${'1'.repeat(size * 4)}}a\\par}`],
    ['a long field instruction and its results', (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(size * 4)}"}${'\\fldrslt '.repeat(size)}x}}`],
    ['the results of a field with a long link', (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}${'{\\fldrslt x}y'.repeat(size)}}}`],
    ['the runs of a long link', (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'\\~'.repeat(size * 4)}}}}`],
    ['a long URL and the runs of its link', (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(size * 4)}"}{\\fldrslt ${'\\~'.repeat(size * 4)}}}}`],
    ['the runs of a long link in a heading', (size: number) => `{\\rtf1\\outlinelevel0 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'\\b x\\b0 x'.repeat(size)}}}}`],
    ['a long link over paragraphs', (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'a\\par '.repeat(size)}}}}`],
    [
      'links in a long link',
      (size: number) => `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'a{\\field{\\*\\fldinst HYPERLINK "#x"}{\\fldrslt b}}'.repeat(size)}}}}`,
    ],
  ])('reads and writes %s in linear time', (_name, input) => {
    expectLinearTime(input, source => write(read(source)), 20_000, _name);
  });
});

/** A URL of `length` characters. */
const URL = (length: number) => `https://e.invalid/${'a'.repeat(Math.max(0, length - 18))}`;

/** RTF that would amplify, were a link repeated in what is written: a long URL, and what splits its text or its paragraphs. */
const AMPLIFIERS = [
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'a\\par '.repeat(3000)}}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'\\b a\\b0 a\\line '.repeat(3000)}}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}${'{\\fldrslt a}b'.repeat(3000)}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}${'\\fldrslt a\\par '.repeat(3000)}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'a{\\field{\\*\\fldinst HYPERLINK "javascript:x"}{\\fldrslt b}}'.repeat(500)}}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8000)}"}{\\fldrslt ${'a{\\field{\\*\\fldinst PAGEREF x}{\\fldrslt 1}}{\\v x}'.repeat(500)}}}}`,
  `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(20000)}"}{\\fldrslt ${'a\\par '.repeat(3000)}}}}`,
  `{\\rtf1\\outlinelevel0 ${'a\\par '.repeat(3000)}}`,
  `{\\rtf1 ${'\\par'.repeat(3000)}}`,
  `{\\rtf1 ${'{\\listtext 1.}a\\par b\\par '.repeat(1000)}}`,
  `{\\rtf1{\\*\\listtable{\\list{\\listlevel\\levelnfc0}\\listid1}}{\\*\\listoverridetable{\\listoverride\\listid1\\ls1}{\\listoverride\\listid1\\ls2}} ${'\\pard\\ls1 a\\par\\pard\\ls2 a\\par '.repeat(1000)}}`,
  `{\\rtf1 ${'\\ls1\\ilvl0 a\\par\\ilvl1 a\\par\\ilvl2 a\\par\\ilvl3 a\\par\\ilvl4 a\\par\\ilvl5 a\\par\\ilvl6 a\\par\\ilvl7 a\\par\\ilvl8 a\\par\\pard x\\par '.repeat(300)}}`,
  `{\\rtf1 ${'😀𝒳中'.repeat(3000)}}`,
  `{\\rtf1 ${'\\line'.repeat(3000)}}`,
];

/** What a written value may hold beside what it was read from: the header and the list tables. */
const OVERHEAD = 6_000;
/**
 * How many times longer than its source a value may be written, past the overhead: a list of one item in a source of 16
 * characters (`\pard\ls2 a\par`) is its marker, its paragraph properties and an entry of the list override table.
 */
const FACTOR = 12;

describe('what the RTF type writes, against what it read', () => {
  it('is not longer than a small factor of the source, for hostile shapes, attacks and random hostile RTF', () => {
    let worst = 0;
    for (const source of [...AMPLIFIERS, ...RTF_ATTACKS.map(vector => vector.rtf), ...rtfFuzzCases(17, 3000)]) {
      const written = normalize(source);
      worst = Math.max(worst, (written.length - OVERHEAD) / source.length);
      expect(written.length, source.slice(0, 200)).toBeLessThanOrEqual(FACTOR * source.length + OVERHEAD);
    }
    expect(worst).toBeLessThan(FACTOR);
  });

  it('puts the link of a field on the paragraph where its result starts, and on one run of text', () => {
    const href = URL(8000);
    const linked = (source: string) => (normalize(source).match(/HYPERLINK/g) ?? []).length;
    const document = read(`{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${href}"}{\\fldrslt a\\par b\\par c}}}`);
    expect(document.content.map(block => JSON.stringify(block).includes(href))).toEqual([true, false, false]);
    expect(textOf(document)).toBe('a\nb\nc');
    expect(linked(AMPLIFIERS[0])).toBe(1);
    expect(linked(AMPLIFIERS[2])).toBe(1);
    expect(linked(AMPLIFIERS[3])).toBe(1);
    expect(linked(AMPLIFIERS[4])).toBe(1);
    expect(linked(AMPLIFIERS[5])).toBe(1);
  });

  it('never throws on a document, however hostile, and writes it within the allow-list', () => {
    const p = (text: string, href?: string) => ({
      type: 'paragraph',
      content: [{ type: 'text', text, ...(href === undefined ? {} : { marks: [{ type: 'link', attrs: { href } }] }) }],
    });
    let deep: unknown = p('deep');
    for (let level = 0; level < 5000; level++) deep = { type: 'bulletList', content: [{ type: 'listItem', content: [p('y'), deep] }] };
    let deepOrdered: unknown = p('deep');
    for (let level = 0; level < 5000; level++) deepOrdered = { type: 'orderedList', attrs: { start: level }, content: [{ type: 'listItem', content: [deepOrdered] }] };
    const documents = [
      [p('a\u0000b\nc\rd\r\ne\u007ff\u0085g\u2028h\ud800i\t')],
      [p('x', `https://e.invalid/a\nb\u0000c\td"}{\\pict}\u00e9\u{1f600}`), p('y', 'javascript:alert(1)'), p('z', ''), p('w', URL(9000))],
      [
        { type: 'heading', attrs: { level: 2.5 }, content: [{ type: 'text', text: 'h' }] },
        { type: 'heading', attrs: { level: 'x' } },
        { type: 'heading', attrs: { level: 99 } },
      ],
      [
        { type: 'orderedList', attrs: { start: Number.NaN }, content: [{ type: 'listItem', content: [p('a')] }] },
        { type: 'orderedList', attrs: { start: 1e12 }, content: [{ type: 'listItem' }] },
      ],
      [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [p('a')] }] }] }] }],
      [
        { type: 'unknown', content: [{ type: 'other', content: [p('nested')] }] },
        { type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'image' }, { type: 'text' }] },
      ],
      [deep],
      [deepOrdered],
    ] as unknown as KmNode[][];
    for (const content of documents) {
      const document = { type: 'doc', content } as KmDocument;
      let written = '';
      expect(() => (written = write(document))).not.toThrow();
      expect(rtfViolations(written)).toEqual([]);
      expect(read(write(read(written)))).toEqual(read(written));
    }
    expect(textOf(read(write({ type: 'doc', content: documents[0] } as KmDocument)))).toBe('ab\nc\nd\nefg\nh\ufffdi\t');
    expect(write({ type: 'doc', content: documents[2] } as KmDocument)).toContain('\\pard\\plain\\s2\\outlinelevel1\\sb240\\sa120\\keepn\\b\\fs32 h\\par');
  }, 30_000);
});

describe('long links', () => {
  const linkOf = (document: KmDocument) => (JSON.stringify(document).match(/"href":"((?:[^"\\]|\\.)*)"/) ?? [])[1];
  const doc1 = (href: string) =>
    ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href } }] }] }] }) as KmDocument;

  it.each([
    ['of 4,100 ASCII characters', `https://e.invalid/${'a'.repeat(4100)}`],
    ['of 650 Cyrillic characters', `https://e.invalid/${'я'.repeat(650)}`],
    ['of 8,192 characters, the bound', URL(8192)],
    ['with what RTF escapes', `https://e.invalid/${'{}\\é😀'.repeat(1000)}`.slice(0, 8000)],
  ])('are written and read back, %s', (_name, href) => {
    const written = write(doc1(href));
    expect(rtfViolations(written)).toEqual([]);
    expect(JSON.parse(`"${linkOf(read(written))}"`)).toBe(href);
  });

  it('are read whole when the source wraps them over lines', () => {
    const href = `https://e.invalid/?q=${'a'.repeat(5000)}`;
    const wrapped = (href.match(/.{1,200}/g) as string[]).join('\r\n');
    expect(JSON.parse(`"${linkOf(read(`{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${wrapped}"}{\\fldrslt x}}}`))}"`)).toBe(href);
  });

  it('past the bound are no links, and keep their text; a link cut by the bound of an instruction is no link either', () => {
    expect(read(`{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${URL(8193)}"}{\\fldrslt text}}}`)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'text' }] }],
    });
    expect(read(`{\\rtf1 {\\field{\\*\\fldinst HYPERLINK https://e.invalid/ \\\\o "${'t'.repeat(20000)}"}{\\fldrslt text}}}`)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'text' }] }],
    });
    expect(body(write(doc1(URL(8193))))).toBe('\\pard\\plain x\\par\n');
  });

  it('survive an edit of a value that has one', () => {
    const href = `https://e.invalid/?sig=${'a'.repeat(4200)}`;
    const editor = new EditorEngine({ textType: rtf, value: `{\\rtf1 {\\field{\\*\\fldinst HYPERLINK "${href}"}{\\fldrslt signed}}\\par}` });
    editor.exec('select-all');
    editor.exec('bold');
    expect(body(editor.getValue())).toBe(`\\pard\\plain {\\field{\\*\\fldinst{HYPERLINK "${href}"}}{\\fldrslt{{\\b signed}}}}\\par\n`);
  });
});

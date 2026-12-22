// Differential test of the Markdown type against commonmark.js, the reference implementation of CommonMark. Each case is read
// by both, the two structures are normalized (see normalize.ts) and compared. The cases where k-meleon deliberately reads a
// document differently are listed in differences.ts, each with a reason and the structure k-meleon produces instead.
//
// commonmark is a devDependency used here only: it is never imported from src/ and never ends up in a bundle.

import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
import { cases } from './cases';
import { differences } from './differences';
import { fromCommonMark, fromDocument } from './normalize';
import type { Block } from './normalize';

const read = (source: string) => readValue(markdown, source);

/** GFM strikethrough is not part of CommonMark (commonmark.js has no such node), so the expectations are written by hand. */
const text = (value: string, ...marks: string[]): Block => ({ block: 'paragraph', runs: [{ text: value, marks }] });
const strikeCases: { name: string; source: string; expected: Block[] }[] = [
  { name: 'a strikethrough', source: '~~gone~~', expected: [text('gone', 'strike')] },
  {
    name: 'in a sentence',
    source: 'a ~~b~~ c',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: 'a ', marks: [] },
          { text: 'b', marks: ['strike'] },
          { text: ' c', marks: [] },
        ],
      },
    ],
  },
  {
    name: 'with emphasis inside',
    source: '~~a *b*~~',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: 'a ', marks: ['strike'] },
          { text: 'b', marks: ['italic', 'strike'] },
        ],
      },
    ],
  },
  {
    name: 'inside strong',
    source: '**a ~~b~~**',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: 'a ', marks: ['bold'] },
          { text: 'b', marks: ['bold', 'strike'] },
        ],
      },
    ],
  },
  { name: 'unclosed', source: '~~a', expected: [text('~~a')] },
  { name: 'a lone tilde pair', source: '~~ ~~', expected: [text('~~ ~~')] },
  { name: 'escaped', source: '\\~~a~~', expected: [text('~~a~~')] },
  { name: 'in a code span', source: '`~~a~~`', expected: [text('~~a~~', 'code')] },
  { name: 'in a heading', source: '# ~~a~~', expected: [{ block: 'heading', level: 1, runs: [{ text: 'a', marks: ['strike'] }] }] },
  { name: 'in a list item', source: '- ~~a~~', expected: [{ block: 'bulletList', items: [[text('a', 'strike')]] }] },
];

describe('Markdown type against commonmark.js', () => {
  it('has at least 80 cases from the spec sections in scope', () => {
    expect(cases.length + strikeCases.length).toBeGreaterThanOrEqual(80);
  });

  it('has a distinct key for every case', () => {
    const keys = cases.map(c => `${c.section} / ${c.name}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  describe.each([...new Set(cases.map(c => c.section))])('%s', section => {
    for (const c of cases.filter(candidate => candidate.section === section)) {
      const key = `${c.section} / ${c.name}`;
      const difference = differences[key];
      if (difference) {
        it(`${c.name} (deliberate difference)`, () => {
          const kmeleon = fromDocument(read(c.source));
          expect(kmeleon).toEqual(difference.expected);
          expect(kmeleon).not.toEqual(fromCommonMark(c.source));
        });
      } else {
        it(c.name, () => {
          expect(fromDocument(read(c.source))).toEqual(fromCommonMark(c.source));
        });
      }
    }
  });

  it('lists no difference that is not a case', () => {
    const keys = new Set(cases.map(c => `${c.section} / ${c.name}`));
    for (const key of Object.keys(differences)) expect(keys.has(key), key).toBe(true);
  });

  it('gives a reason for every difference', () => {
    for (const [key, difference] of Object.entries(differences)) expect(difference.reason.length, key).toBeGreaterThan(20);
  });

  describe('GFM strikethrough', () => {
    for (const c of strikeCases) {
      it(c.name, () => {
        expect(fromDocument(read(c.source))).toEqual(c.expected);
      });
    }
  });

  /**
   * The cases whose document is not written back exactly, with why: what is written reads as an equivalent document, and
   * writing that again changes nothing.
   */
  const normalized: Record<string, string> = {
    'Entities / a newline': 'A line end character in text is written as a space: Markdown has no way to write it but a reference.',
    'Entities / a tab': 'A tab at the start of a line is indentation: it is not written.',
    'Setext headings / multi-line content': 'A heading of several lines (setext) is written as one ATX line: its line breaks become spaces.',
    'Setext headings / before a list': 'A heading of several lines (setext) is written as one ATX line: its line breaks become spaces.',
    'Setext headings / a lazy line in a quote is not underlined': 'A heading of several lines (setext) is written as one ATX line: its line breaks become spaces.',
    'Emphasis / emphasis and code': 'Whitespace at the edge of emphasis is written outside its delimiters (`*a *` does not read as emphasis).',
    'Emphasis / underscores and code': 'Whitespace at the edge of emphasis is written outside its delimiters (`_a _` does not read as emphasis).',
    'Links / emphasis in the text': 'Whitespace at the edge of emphasis is written outside its delimiters.',
  };

  describe('round trip', () => {
    const all = [
      ...cases.map(c => ({ name: `${c.section} / ${c.name}`, source: c.source })),
      ...strikeCases.map(c => ({ name: `GFM strikethrough / ${c.name}`, source: c.source })),
    ];
    for (const c of all) {
      if (normalized[c.name]) {
        it(`writes then reads an equivalent document: ${c.name} (${normalized[c.name]})`, () => {
          const once = writeValue(markdown, read(c.source));
          expect(writeValue(markdown, read(once))).toBe(once);
        });
        continue;
      }
      it(`writes then reads the same document: ${c.name}`, () => {
        const document = read(c.source);
        const written = writeValue(markdown, document);
        expect(read(written), JSON.stringify(written)).toEqual(document);
      });
    }

    it('writes a stable value (writing what was read back gives the same text)', () => {
      for (const c of all) {
        const once = writeValue(markdown, read(c.source));
        expect(writeValue(markdown, read(once)), c.name).toBe(once);
      }
    });
  });
});

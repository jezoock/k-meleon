// The RTF type against hostile input (KM-13): attacks and random hostile RTF never throw, never bring what is hidden into the
// document or the value, write nothing but what the allow-list of the check has, and read back as themselves. Reading is linear
// in the size of the source and does not recurse.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { rtf } from '../../src/types/rtf';
import { readRtf } from '../../src/types/rtf/reader';
import { expectLinearTime } from '../helpers/timing';
import { RTF_ATTACKS, SECRET, rtfFuzzCases, rtfViolations } from '../helpers/rtf-safety';

const read = (value: string) => readValue(rtf, value);
const write = (document: KmDocument) => writeValue(rtf, document);
const normalize = (value: string) => write(read(value));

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
  ])('reads and writes %s in linear time', (_name, input) => {
    expectLinearTime(input, source => write(read(source)), 20_000, _name);
  });
});

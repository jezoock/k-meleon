import { describe, expect, it } from 'vitest';
import { expectLinearTime } from '../../../test/helpers/timing';
import type { KmDocument, KmElementNode, KmNode, KmTextNode, TextType } from '../../core';
import { readValue, writeValue } from '../../core/format';
import { textTypeIssues } from '../../core/validate';
import type { ScreenplayElement } from './fountain';
import { screenplay } from './index';

const type: TextType = screenplay;
const read = (source: string): KmDocument => readValue(type, source);
const write = (document: KmDocument): string => writeValue(type, document);

/** `element: text`, a line break as `⏎`, marks around their text as `[bi:text]`. */
const show = (document: KmDocument): string[] =>
  (document.content as KmElementNode[]).map(node => {
    const content = ((node.content ?? []) as KmNode[])
      .map(child => {
        if (child.type === 'hardBreak') return '⏎';
        const { text, marks } = child as KmTextNode;
        return marks?.length ? `[${marks.map(mark => mark.type[0]).join('')}:${text}]` : text;
      })
      .join('');
    return `${node.type}: ${content}`;
  });

/** A document from `[element, text]`; `\n` in the text is a line break. */
const doc = (...blocks: [ScreenplayElement, string | KmNode[]][]): KmDocument => ({
  type: 'doc',
  content: blocks.map(([element, text]) => {
    const content =
      typeof text === 'string'
        ? text.split('\n').flatMap((line, index): KmNode[] => {
            const node: KmNode[] = line ? [{ type: 'text', text: line }] : [];
            return index ? [{ type: 'hardBreak' }, ...node] : node;
          })
        : text;
    return content.length ? { type: element, content } : { type: element };
  }),
});

const SCENE = `INT. COFFEE SHOP - DAY

The espresso machine **hisses**. JUNE, 30s, waits.

JUNE (V.O.)
(to herself)
Not *again*.

MARCUS
You're _late_.
I ordered for you.

CUT TO:

EXT. STREET - NIGHT`;

describe('validation', () => {
  it('the type has no problem', () => {
    expect(textTypeIssues(screenplay)).toEqual([]);
  });
});

describe('reading', () => {
  it('reads every element of a scene, and writes the same text back', () => {
    expect(show(read(SCENE))).toEqual([
      'sceneHeading: INT. COFFEE SHOP - DAY',
      'action: The espresso machine [b:hisses]. JUNE, 30s, waits.',
      'character: JUNE (V.O.)',
      'parenthetical: (to herself)',
      'dialogue: Not [i:again].',
      'character: MARCUS',
      "dialogue: You're [u:late].⏎I ordered for you.",
      'transition: CUT TO:',
      'sceneHeading: EXT. STREET - NIGHT',
    ]);
    expect(write(read(SCENE))).toBe(SCENE);
  });

  it.each(['INT. HOUSE', 'ext. house', 'EST. CITY', 'INT./EXT. CAR', 'INT/EXT CAR', 'I/E. CAR', 'Int house'])('%s is a scene heading', line => {
    expect(show(read(line))).toEqual([`sceneHeading: ${line}`]);
    expect(write(read(line))).toBe(line);
  });

  it.each(['INTERIOR', 'EXTRA! EXTRA!', 'ESTATE SALE', '...and then', 'INT', '.. no'])('%s is not one', line => {
    expect(show(read(line))).toEqual([`action: ${line}`]);
    expect(write(read(line))).toBe(line);
  });

  it('reads the forcing marks, and drops them', () => {
    expect(show(read('.THE OCEAN\n\n@McCLANE\nYippie.\n\n> Fade out.\n\n!INT. not a heading'))).toEqual([
      'sceneHeading: THE OCEAN',
      'character: McCLANE',
      'dialogue: Yippie.',
      'transition: Fade out.',
      'action: INT. not a heading',
    ]);
  });

  it('a character needs a blank line before and text after, in capitals', () => {
    expect(show(read('BOOM'))).toEqual(['action: BOOM']);
    expect(show(read('BOOM\n\nHe falls.'))).toEqual(['action: BOOM', 'action: He falls.']);
    expect(show(read('He waits.\nBOOM\nSilence.'))).toEqual(['action: He waits.⏎BOOM⏎Silence.']);
    expect(show(read('Mum\nHi.'))).toEqual(['action: Mum⏎Hi.']);
    expect(show(read('23\nHi.'))).toEqual(['action: 23⏎Hi.']);
    expect(show(read('R2D2 (on the radio) (CONT’D)\nBeep.'))).toEqual(['character: R2D2 (on the radio) (CONT’D)', 'dialogue: Beep.']);
    expect(show(read('ÉLODIE\nOui.'))).toEqual(['character: ÉLODIE', 'dialogue: Oui.']);
  });

  it('a transition is in capitals, ends in TO: and stands alone', () => {
    expect(show(read('SMASH CUT TO:'))).toEqual(['transition: SMASH CUT TO:']);
    expect(show(read('Cut to:'))).toEqual(['action: Cut to:']);
    // Text after it: a character cue, as the specification has it.
    expect(show(read('CUT TO:\nHi.'))).toEqual(['character: CUT TO:', 'dialogue: Hi.']);
  });

  it('dialogue goes on to the blank line; a line of two spaces does not end it', () => {
    expect(show(read('BOB\nOne.\n  \nTwo.\n(beat)\nThree.'))).toEqual(['character: BOB', 'dialogue: One.⏎⏎Two.', 'parenthetical: (beat)', 'dialogue: Three.']);
    expect(show(read('BOB\n    Indented.'))).toEqual(['character: BOB', 'dialogue: Indented.']);
  });

  it('keeps the leading spaces of action, and reads CRLF', () => {
    expect(show(read('\tTabbed\r\n    and spaced\r\n\r\nNext.'))).toEqual(['action: \tTabbed⏎    and spaced', 'action: Next.']);
  });

  it('reads an empty value as one empty action block', () => {
    expect(show(read(''))).toEqual(['action: ']);
    expect(write(read('\n \n\n'))).toBe('');
  });
});

describe('emphasis', () => {
  it.each(['*italic*', '**bold**', '***both***', '_under_', '**_bold under_**', 'a \\*star\\*', 'snake_case_name', '2 * 3 * 4'])('%s is read and written back', line => {
    expect(write(read(line))).toBe(line);
  });

  it('reads the marks of each line on its own', () => {
    expect(show(read('BOB\n*one\ntwo*'))).toEqual(['character: BOB', 'dialogue: *one⏎two*']);
    expect(show(read('***both***'))).toEqual(['action: [bi:both]']);
  });

  it('escapes what would read as emphasis', () => {
    const document = doc(['action', '*not italic*']);
    expect(write(document)).toBe('\\*not italic\\*');
    expect(read(write(document))).toEqual(document);
  });
});

describe('what is out of scope is kept as it is (KM-21)', () => {
  it.each([
    'Title: *My* Film\nCredit: written by\nAuthor: Me\nDraft date: 1/1/2026',
    '[[a note]]',
    'He leaves. [[check *this*]]',
    '/* A CUT SCENE\n\nINT. NOWHERE\n\nBOB\nHi.\n*/',
    '# Act one',
    '## Sequence',
    '= He meets her.',
    '===',
    '~Lyrics of a song',
    '> THE END <',
    'BOB\nHello.\n\nALICE ^\nHello.',
    'INT. HOUSE #1A#',
  ])('%j', source => {
    expect(write(read(source))).toBe(source);
    expect(read(write(read(source)))).toEqual(read(source));
  });

  it('reads a boneyard as one action block, its text untouched, blank lines and all', () => {
    expect(show(read('/* *a*\n\nBOB\nHi.\n*/\nNext.'))).toEqual(['action: /* *a*⏎⏎BOB⏎Hi.⏎*/', 'action: Next.']);
    const source = '/*\n\nINT. CUT\n\n!kept \\* _as is_\n*/';
    expect(write(read(source))).toBe(source);
  });

  it('does not let an opening that is text reach a closing further on', () => {
    const document = doc(['action', '/* open'], ['action', 'the end */']);
    expect(write(document)).toBe('!/* open\n\nthe end */');
    expect(read(write(document))).toEqual(document);
  });
});

describe('writing', () => {
  it('writes forcing marks only where needed', () => {
    const document = doc(
      ['sceneHeading', 'THE OCEAN'],
      ['sceneHeading', 'int. house'],
      ['action', 'INT. not a heading\nplain\n!shout'],
      ['character', 'McCLANE'],
      ['dialogue', 'Hi.'],
      ['character', 'BOB'],
      ['transition', 'Fade out.'],
      ['transition', 'CUT TO:'],
    );
    expect(write(document)).toBe('.THE OCEAN\n\nint. house\n\n!INT. not a heading\nplain\n!!shout\n\n@McCLANE\nHi.\n\n@BOB\n\n> Fade out.\n\nCUT TO:');
    expect(read(write(document))).toEqual(document);
  });

  it.each(['BOB\nnot dialogue', 'CUT TO:', '# not a section', '@home', '.hidden', '> quote', '!', '(aside)', '~', '/* open', 'Title: x'])(
    'an action block of %j reads back as action',
    text => {
      const document = doc(['action', text]);
      const back = read(write(document));
      expect(show(back)).toEqual(show(document));
    },
  );

  it('writes a dialogue or a parenthetical that no character precedes as action (documented loss)', () => {
    const document = doc(['dialogue', 'Hello?'], ['parenthetical', '(beat)'], ['action', 'She waits.']);
    expect(show(read(write(document)))).toEqual(['action: Hello?', 'action: (beat)', 'action: She waits.']);
    expect(show(read(write(doc(['character', 'BOB'], ['action', 'x'], ['dialogue', 'y']))))).toEqual(['character: BOB', 'action: x', 'action: y']);
  });

  it('adds the parentheses a parenthetical lacks', () => {
    expect(write(doc(['character', 'BOB'], ['parenthetical', 'beat'], ['dialogue', 'Hi.']))).toBe('BOB\n(beat)\nHi.');
  });

  it('does not write empty blocks; keeps the empty lines inside one', () => {
    const document = doc(['action', ''], ['character', 'BOB'], ['dialogue', ''], ['dialogue', 'a\n\nb'], ['action', '\nx\n']);
    expect(write(document)).toBe('BOB\na\n  \nb\n\nx');
    expect(show(read(write(document)))).toEqual(['character: BOB', 'dialogue: a⏎⏎b', 'action: x']);
  });

  it('writes consecutive dialogue blocks as one dialogue', () => {
    expect(show(read(write(doc(['character', 'BOB'], ['dialogue', 'a'], ['dialogue', 'b']))))).toEqual(['character: BOB', 'dialogue: a⏎b']);
  });

  it('writes the line breaks of a one-line element as spaces', () => {
    expect(write(doc(['sceneHeading', 'INT. A\nB']))).toBe('INT. A B');
  });
});

/** A seeded pseudo-random generator: the same documents on every run. */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Characters that mean something in Fountain, and words that open an element.
const PIECES = [
  'INT.',
  'EXT ',
  'CUT TO:',
  'TO:',
  'BOB',
  'É',
  'ß',
  'a',
  'word',
  ' ',
  ' ',
  '  ',
  '\t',
  '.',
  '..',
  '!',
  '@',
  '>',
  '<',
  '^',
  '~',
  '#',
  '=',
  '===',
  '[[',
  ']]',
  '/*',
  '*/',
  '*',
  '**',
  '***',
  '_',
  '\\',
  '(',
  ')',
  '(V.O.)',
  ':',
  'Title:',
  '-',
  '1',
  '&',
  '"',
];

const pick = <T>(next: () => number, list: readonly T[]): T => list[Math.floor(next() * list.length)];

const randomLine = (next: () => number): string => Array.from({ length: Math.floor(next() * 6) }, () => pick(next, PIECES)).join('');

const randomSource = (next: () => number): string =>
  Array.from({ length: Math.floor(next() * 9) }, () => (next() < 0.25 ? pick(next, ['', '  ', ' ']) : randomLine(next))).join('\n');

const ELEMENTS: ScreenplayElement[] = ['action', 'sceneHeading', 'character', 'parenthetical', 'dialogue', 'transition'];
const MARKS = ['bold', 'italic', 'underline'];

const randomDocument = (next: () => number): KmDocument => ({
  type: 'doc',
  content: Array.from({ length: 1 + Math.floor(next() * 6) }, () => {
    const content: KmNode[] = [];
    const runs = Math.floor(next() * 4);
    for (let i = 0; i < runs; i++) {
      if (next() < 0.2) content.push({ type: 'hardBreak' });
      const text = randomLine(next);
      if (!text) continue;
      const marks = MARKS.filter(() => next() < 0.15).map(mark => ({ type: mark }));
      content.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
    }
    const element = pick(next, ELEMENTS);
    return content.length ? { type: element, content } : { type: element };
  }),
});

describe('round trips of random input', () => {
  it('write(read(s)) is idempotent', () => {
    const next = random(20);
    for (let i = 0; i < 6000; i++) {
      const source = randomSource(next);
      const once = write(read(source));
      expect(write(read(once)), JSON.stringify(source)).toBe(once);
    }
  });

  it('read(write(doc)) is stable', () => {
    const next = random(21);
    for (let i = 0; i < 6000; i++) {
      const document = randomDocument(next);
      const once = read(write(document));
      expect(read(write(once)), JSON.stringify(document)).toEqual(once);
    }
  });

  it('keeps the words of any document', () => {
    const next = random(22);
    const words = (text: string) => (text.match(/word|BOB/g) ?? []).length;
    for (let i = 0; i < 2000; i++) {
      const document = randomDocument(next);
      const source = write(document);
      const all = (document.content as KmElementNode[]).map(node => ((node.content ?? []) as KmNode[]).map(child => (child as KmTextNode).text ?? '\n').join('')).join('\n');
      expect(words(source), JSON.stringify(document)).toBeGreaterThanOrEqual(words(all));
    }
  });
});

describe('growth', () => {
  const lines = (line: string) => (size: number) => `${line}\n`.repeat(size);
  const chunks = (chunk: string) => (size: number) => `${chunk}\n\n`.repeat(size);
  const characters = (unit: string) => (size: number) => unit.repeat(Math.ceil((size * 4) / unit.length));

  it.each([
    ['uppercase lines', lines('AAAA')],
    ['opening parentheses', lines('(')],
    ['parentheses on one line', characters('(')],
    ['a cue of parentheses', (size: number) => `A${'('.repeat(size * 4)}\nx`],
    ['asterisks', characters('*')],
    ['unclosed emphasis', characters('**a ')],
    ['underscores', characters('_a ')],
    ['backslashes', characters('\\')],
    ['lines of asterisks', lines('*a')],
    ['boneyard openings', lines('/*')],
    ['boneyard openings on one line', characters('/*')],
    ['boneyard pairs', characters('/**/')],
    ['two spaces', lines('  ')],
    ['forced headings', lines('.a')],
    ['forced transitions', lines('>a')],
    ['cues', chunks('BOB\nhi')],
    ['dialogue of parentheticals', (size: number) => `BOB\n${'(a)\n'.repeat(size)}`],
    ['exclamations', lines('!!')],
    ['spaces then a letter', (size: number) => `${' '.repeat(size * 4)}a`],
  ])(
    'reading and writing %s is linear',
    (label, input) => {
      expectLinearTime(input, source => write(read(source)), 2500, label);
    },
    60_000,
  );

  it('handles 50,000 lines', () => {
    const source = 'INT. A\n\nBOB\nHi *you*.\n\n'.repeat(10_000);
    expect(write(read(source))).toBe(source.trimEnd());
  });
});

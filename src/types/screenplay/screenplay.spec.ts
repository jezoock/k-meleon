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

/** `element: text` (`element(attr=value)` with attributes that are set), a line break as `⏎`, marks around their text as `[bi:text]`. */
const show = (document: KmDocument): string[] =>
  (document.content as KmElementNode[]).map(node => {
    const content = ((node.content ?? []) as KmNode[])
      .map(child => {
        if (child.type === 'hardBreak') return '⏎';
        const { text, marks } = child as KmTextNode;
        const line = text.replace(/\n/g, '⏎');
        return marks?.length ? `[${marks.map(mark => SHORT[mark.type]).join('')}:${line}]` : line;
      })
      .join('');
    const attrs = Object.entries(node.attrs ?? {}).filter(([, value]) => value !== '' && value !== false);
    return `${node.type}${attrs.length ? `(${attrs.map(([name, value]) => `${name}=${value}`).join(',')})` : ''}: ${content}`;
  });

const SHORT: Record<string, string> = { bold: 'b', italic: 'i', underline: 'u', inlineNote: 'note', inlineBoneyard: 'omit' };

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

/** A source that is in canonical form: it reads as `elements`, and is written back as it was. */
const canonical = (source: string, elements: string[]) => {
  expect(show(read(source))).toEqual(elements);
  expect(write(read(source))).toBe(source);
  expect(read(write(read(source)))).toEqual(read(source));
};

describe('title page', () => {
  it('reads the fields at the start, known keys and others, and values of several lines', () => {
    canonical('Title:\n    **_BRICK & STEEL_**\n    FULL RETIRED\nCredit: Written by\nAuthor: Stu Maschwitz\nFormat: feature\nDraft date: 1/1/2026\n\nINT. HOUSE', [
      'titleField(key=Title): [bu:BRICK & STEEL]⏎FULL RETIRED',
      'titleField(key=Credit): Written by',
      'titleField(key=Author): Stu Maschwitz',
      'titleField(key=Format): feature',
      'titleField(key=Draft date): 1/1/2026',
      'sceneHeading: INT. HOUSE',
    ]);
  });

  it('writes an empty value, and normalizes the indentation', () => {
    canonical('Title: X\nContact:', ['titleField(key=Title): X', 'titleField(key=Contact): ']);
    expect(write(read('Title:\n\tOne line'))).toBe('Title: One line');
    expect(write(read('Contact: a\n   b'))).toBe('Contact:\n    a\n    b');
  });

  it('needs a known key, and the start of the value', () => {
    expect(show(read('Format: feature'))).toEqual(['action: Format: feature']);
    expect(show(read('INT. A\n\nTitle: X'))).toEqual(['sceneHeading: INT. A', 'action: Title: X']);
  });

  it('keeps what would read as a title page at the start as what it is', () => {
    for (const document of [doc(['action', 'Title: not one']), doc(['character', 'TITLE: X'], ['dialogue', 'Hi.'])]) {
      expect(read(write(document))).toEqual(document);
    }
  });

  it('writes a field away from the start as action (documented loss)', () => {
    const document: KmDocument = {
      type: 'doc',
      content: [
        { type: 'action', content: [{ type: 'text', text: 'x' }] },
        { type: 'titleField', attrs: { key: 'Credit' }, content: [{ type: 'text', text: 'me' }] },
      ],
    };
    expect(show(read(write(document)))).toEqual(['action: x', 'action: Credit: me']);
  });
});

describe('notes and omitted text', () => {
  it('reads notes within lines and on their own lines', () => {
    canonical('He leaves. [[check *this*]]\n\n[[a note\n  \nof three lines]]\n\nBOB\nHi. [[softly]]\n[[aside]]\nBye.', [
      'action: He leaves. [note:check *this*]',
      'note: a note⏎⏎of three lines',
      'character: BOB',
      'dialogue: Hi. [note:softly]⏎[note:aside]⏎Bye.',
    ]);
  });

  it('reads a boneyard, its text untouched, blank lines and all, and within a line', () => {
    canonical('/* *a*\n\nBOB\nHi.\n*/\n\nNext /* not *this* */ one.', ['boneyard:  *a*⏎⏎BOB⏎Hi.⏎', 'action: Next [omit: not *this* ] one.']);
    canonical('/*\n\nINT. CUT\n\n!kept \\* _as is_\n*/', ['boneyard: ⏎⏎INT. CUT⏎⏎!kept \\* _as is_⏎']);
  });

  it('drops a note or a boneyard with nothing in it, and keeps a boneyard of blank lines', () => {
    for (const source of ['[[]]', '/**/', '[[ ]]', '[[\n  \n]]']) {
      expect(show(read(source)), source).toEqual(['action: ']);
      expect(write(read(source))).toBe('');
    }
    canonical('One.\n\nTwo.', ['action: One.', 'action: Two.']);
    expect(write(read('One.\n\n[[]]\n\n/**/\n\nTwo.'))).toBe('One.\n\nTwo.');
    expect(write(read('[[]]\nBOB\nHi.'))).toBe('BOB\nHi.');
    canonical('/*\n\n*/', ['boneyard: ⏎⏎']);
    expect(show(read('INT. A #1#[[]]'))).toEqual(['sceneHeading(number=1): INT. A']);
    for (const document of [doc(['note', '']), doc(['boneyard', '']), doc(['note', '   '])]) expect(write(document)).toBe('');
  });

  it('keeps brackets and closings that are part of the text', () => {
    for (const document of [doc(['note', 'see [[1]] and ]']), doc(['boneyard', 'a */ b']), doc(['action', '[[literal]] and /*literal*/'])]) {
      expect(read(write(document))).toEqual(document);
    }
    expect(write(doc(['action', '[[literal]] and /*literal*/']))).toBe('\\[[literal]] and /\\*literal\\*/');
  });

  it('does not let an opening that is text reach a closing further on', () => {
    const document = doc(['action', '/* open'], ['action', 'the end */']);
    expect(write(document)).toBe('!/* open\n\nthe end */');
    expect(read(write(document))).toEqual(document);
  });

  it('writes action that is all a note as the note it reads as', () => {
    const document = doc(['action', [{ type: 'text', text: 'x', marks: [{ type: 'inlineNote' }] }]]);
    expect(write(document)).toBe('[[x]]');
    expect(show(read(write(document)))).toEqual(['note: x']);
  });
});

describe('the other elements', () => {
  it('reads sections of each level and synopses', () => {
    canonical('# Act one\n\n## Sequence\n\n### Scene\n\n= He meets *her*.', [
      'section(level=1): Act one',
      'section(level=2): Sequence',
      'section(level=3): Scene',
      'synopsis: He meets [i:her].',
    ]);
    expect(show(read('#\n\n='))).toEqual(['action: #', 'action: =']);
  });

  it('reads page breaks', () => {
    canonical('One.\n\n===\n\nTwo.', ['action: One.', 'pageBreak: ', 'action: Two.']);
    expect(write(read('======'))).toBe('===');
    expect(show(read('=='))).toEqual(['synopsis: =']);
  });

  it('reads lyrics, alone and in a speech', () => {
    canonical('~Happy birthday\n~to *you*', ['lyrics: Happy birthday⏎to [i:you]']);
    canonical('BOB\n~La la\nHe stops.\n~La', ['character: BOB', 'lyrics(inSpeech=true): La la', 'dialogue: He stops.', 'lyrics(inSpeech=true): La']);
    const tilde = doc(['character', 'BOB'], ['dialogue', '~not lyrics']);
    expect(write(tilde)).toBe('BOB\n\\~not lyrics');
    expect(read(write(tilde))).toEqual(tilde);
  });

  it('keeps lyrics and notes that stand apart from a speech apart, with their blank line', () => {
    canonical('BOB\nHi.\n\n~La la', ['character: BOB', 'dialogue: Hi.', 'lyrics: La la']);
    canonical('BOB\nHi.\n~La la', ['character: BOB', 'dialogue: Hi.', 'lyrics(inSpeech=true): La la']);
    canonical('BOB\nHi.\n\n[[aside]]', ['character: BOB', 'dialogue: Hi.', 'note: aside']);
    canonical('BOB\n~a\n\n~b', ['character: BOB', 'lyrics(inSpeech=true): a', 'lyrics: b']);
    // Right under a cue, or its parenthetical, lyrics are what the character says.
    expect(write(read('@BOB\n\n~La'))).toBe('BOB\n~La');
    for (const inSpeech of [false, true, undefined]) {
      const lyrics = { type: 'lyrics', ...(inSpeech === undefined ? {} : { attrs: { inSpeech } }), content: [{ type: 'text', text: 'la' }] };
      const cue = { type: 'character', content: [{ type: 'text', text: 'BOB' }] };
      expect(write({ type: 'doc', content: [cue, lyrics] })).toBe('BOB\n~la');
      expect(write({ type: 'doc', content: [cue, { type: 'parenthetical', content: [{ type: 'text', text: '(low)' }] }, lyrics] })).toBe('BOB\n(low)\n~la');
      expect(write({ type: 'doc', content: [cue, { type: 'note', content: [{ type: 'text', text: 'n' }] }, lyrics] })).toBe('BOB\n[[n]]\n~la');
    }
    // In a document: apart only when it says so (a document without the attribute is as before it).
    const apart = { type: 'lyrics', attrs: { inSpeech: false }, content: [{ type: 'text', text: 'La' }] };
    const speech = doc(['character', 'BOB'], ['dialogue', 'Hi.'], ['note', 'n']).content;
    expect(write({ type: 'doc', content: [...speech, apart] })).toBe('BOB\nHi.\n\n[[n]]\n\n~La');
    expect(write(doc(['character', 'BOB'], ['dialogue', 'Hi.'], ['lyrics', 'La']))).toBe('BOB\nHi.\n~La');
  });

  it('reads centered text', () => {
    canonical('> THE END <\n> or *not* <', ['centered: THE END⏎or [i:not]']);
    expect(write(read('>  THE END  <'))).toBe('> THE END <');
  });

  it('reads dual dialogue', () => {
    canonical('BRICK\nScrew retirement.\n\nSTEEL ^\nScrew retirement.', [
      'character: BRICK',
      'dialogue: Screw retirement.',
      'character(dual=true): STEEL',
      'dialogue: Screw retirement.',
    ]);
    canonical('@McCLANE ^\nHi.', ['character(dual=true): McCLANE', 'dialogue: Hi.']);
    const caret = doc(['character', 'BOB ^'], ['dialogue', 'x']);
    expect(write(caret)).toBe('BOB \\^\nx');
    expect(read(write(caret))).toEqual(caret);
  });

  it('reads scene numbers', () => {
    canonical('INT. HOUSE - DAY #1A#\n\n.FLASHBACK #I-2.#', ['sceneHeading(number=1A): INT. HOUSE - DAY', 'sceneHeading(number=I-2.): FLASHBACK']);
    expect(show(read('INT. APARTMENT #3\n\nINT. A # 2 #'))).toEqual(['sceneHeading: INT. APARTMENT #3', 'sceneHeading: INT. A # 2 #']);
  });

  it('does not leave a lone backslash when a cue ends in escaped spaces (KM-20 review)', () => {
    const document = doc(['character', '\\ ']);
    const once = write(document);
    expect(write(read(once))).toBe(once);
    expect(write(read(write(read('@\\ '))))).toBe(write(read('@\\ ')));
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
  '[[]]',
  '/*',
  '*/',
  '/**/',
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
  'Credit: ',
  'Format:',
  '    ',
  '#1#',
  '-',
  '1',
  '&',
  '"',
];

const pick = <T>(next: () => number, list: readonly T[]): T => list[Math.floor(next() * list.length)];

const randomLine = (next: () => number): string => Array.from({ length: Math.floor(next() * 6) }, () => pick(next, PIECES)).join('');

const randomSource = (next: () => number): string =>
  Array.from({ length: Math.floor(next() * 9) }, () => (next() < 0.25 ? pick(next, ['', '  ', ' ']) : randomLine(next))).join('\n');

const ELEMENTS = Object.keys(screenplay.schema.blocks) as ScreenplayElement[];
const MARKS = Object.keys(screenplay.schema.marks);
/** Notes and omitted text: verbatim between their brackets, never both on one run (the schema excludes it). */
const DELIMITED = ['inlineNote', 'inlineBoneyard'];

const randomAttrs = (next: () => number, element: ScreenplayElement) => {
  if (element === 'sceneHeading') return { number: next() < 0.3 ? '1A' : '' };
  if (element === 'character') return { dual: next() < 0.3 };
  if (element === 'lyrics') return { inSpeech: next() < 0.5 };
  if (element === 'section') return { level: 1 + Math.floor(next() * 3) };
  if (element === 'titleField') return { key: pick(next, ['Title', 'Credit', 'Format', 'Draft date']) };
  return undefined;
};

const randomDocument = (next: () => number): KmDocument => ({
  type: 'doc',
  content: Array.from({ length: 1 + Math.floor(next() * 6) }, () => {
    const element = pick(next, ELEMENTS);
    const verbatim = element === 'note' || element === 'boneyard';
    const content: KmNode[] = [];
    const runs = element === 'pageBreak' ? 0 : Math.floor(next() * 4);
    for (let i = 0; i < runs; i++) {
      if (next() < 0.2) content.push(element === 'boneyard' ? { type: 'text', text: '\n' } : { type: 'hardBreak' });
      let text = randomLine(next);
      const marks = verbatim ? [] : MARKS.filter(() => next() < 0.12);
      if (marks.includes('inlineNote')) marks.splice(0, marks.length, ...marks.filter(mark => mark !== 'inlineBoneyard'));
      // A space at an end of a note or of omitted text that has emphasis around it may move out of the emphasis.
      if (marks.some(mark => DELIMITED.includes(mark))) text = text.trim();
      if (!text) continue;
      content.push(marks.length ? { type: 'text', text, marks: marks.map(type => ({ type })) } : { type: 'text', text });
    }
    const attrs = randomAttrs(next, element);
    return { type: element, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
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

  it('keeps lyrics apart from a speech, or in it, through writing and reading', () => {
    const next = random(23);
    const text = (value: string) => [{ type: 'text', text: value } as KmNode];
    for (let i = 0; i < 2000; i++) {
      const elements = Array.from({ length: 1 + Math.floor(next() * 6) }, () => pick(next, ['dialogue', 'parenthetical', 'lyrics'] as const));
      const content = [
        { type: 'character', content: text('BOB') },
        ...elements.map(element => ({
          type: element,
          content: text(element === 'parenthetical' ? '(a)' : 'a'),
          ...(element === 'lyrics' ? { attrs: { inSpeech: next() < 0.5 } } : {}),
        })),
      ];
      // Lyrics apart: `inSpeech: false`, something said before them, and nothing more said after them.
      const first = elements.findIndex(element => element !== 'parenthetical');
      let ahead = false;
      const apart = elements.reduceRight((count, element, index) => {
        const node = content[index + 1];
        const stays = element !== 'lyrics' || index === first || ('attrs' in node && !!node.attrs?.inSpeech);
        const alone = !stays && !ahead;
        ahead ||= stays;
        return count + (alone ? 1 : 0);
      }, 0);
      const source = write({ type: 'doc', content });
      expect(source.split('\n\n').length - 1 > 0, source).toBe(apart > 0);
      expect(write(read(source))).toBe(source);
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
    ['note openings', lines('[[')],
    ['note openings on one line', characters('[[')],
    ['note pairs', characters('[[a]]')],
    ['closing brackets', characters(']')],
    ['a note of closing brackets', (size: number) => `[[${']'.repeat(size * 4)}]]`],
    ['boneyards', chunks('/*\na\n*/')],
    ['boneyards of blank lines', (size: number) => `/*${'\n\n*a'.repeat(size)}*/`],
    ['an unclosed boneyard of chunks', (size: number) => `/*\n${'a\n\n'.repeat(size)}`],
    ['boneyard closings', lines('a*/')],
    ['boneyard openings in chunks', chunks('/*')],
    ['title fields', (size: number) => 'Title: x\n'.repeat(size)],
    ['lines of a title value', (size: number) => `Title:\n${'    x\n'.repeat(size)}`],
    ['sections', lines('# a')],
    ['number signs', characters('#')],
    ['a heading of number signs', (size: number) => `INT. ${'#a'.repeat(size * 2)}#`],
    ['page breaks', lines('===')],
    ['lyrics', lines('~a')],
    ['centered lines', lines('>a<')],
    ['dual cues', chunks('BOB ^\nhi')],
    ['carets', characters('^')],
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

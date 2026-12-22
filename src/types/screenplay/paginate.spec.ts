import { describe, expect, it } from 'vitest';
import { expectLinearTime } from '../../../test/helpers/timing';
import type { KmDocument, PrintOptions } from '../../core';
import { readValue } from '../../core/format';
import { screenplay } from './index';
import { graphemes, LINES_PER_PAGE, paginateScreenplay, TEXT_WIDTH, wrap } from './paginate';
import type { PaginateOptions, ScreenplayPage } from './paginate';
import { printScreenplay } from './print';

const read = (source: string): KmDocument => readValue(screenplay, source);
const paginate = (source: string, options?: PaginateOptions) => paginateScreenplay(read(source), options);

const textOf = (page: ScreenplayPage): string[] => page.lines.map(line => line.runs.map(run => run.text).join(''));
const all = (pages: ScreenplayPage[]) => pages.map(textOf);

/** `count` action blocks of one line each, `Line 1.`…: with its blank line, a block takes two lines of a page. */
const actions = (count: number, from = 1) => Array.from({ length: count }, (_, i) => `Line ${from + i}.`).join('\n\n');

/** A speech of `count` lines of dialogue. */
const speech = (count: number, name = 'BOB') => `${name}\n${Array.from({ length: count }, (_, i) => `Words ${i + 1}.`).join('\n')}`;

const spaces = (count: number) => ' '.repeat(count);

describe('the metrics', () => {
  it('has 60 columns, 54 lines on US Letter and 58 on A4', () => {
    expect(TEXT_WIDTH).toBe(60);
    expect(LINES_PER_PAGE).toEqual({ letter: 54, a4: 58 });
  });

  it('wraps at spaces, cuts a word longer than the line, keeps the spaces at the start', () => {
    const lines = (text: string, width: number) => wrap({ chars: [...text], styles: [...text].map(() => 0) }, width).map(line => line.chars.join(''));
    expect(lines('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(lines('one two', 7)).toEqual(['one two']);
    expect(lines('abcdefghij kl', 4)).toEqual(['abcd', 'efgh', 'ij', 'kl']);
    expect(lines('    abc def', 8)).toEqual(['    abc', 'def']);
    // Combining marks take no column.
    expect(lines('e\u0301e\u0301 ab', 2)).toEqual(['e\u0301e\u0301', 'ab']);
  });
});

describe('wide characters', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';

  it.each([
    ['CJK', '漢'],
    ['kana', 'あ'],
    ['Hangul', '한'],
    ['fullwidth', 'Ａ'],
    ['emoji', '\u{1F600}'],
    ['a joined emoji', family],
    ['a flag', '\u{1F1EB}\u{1F1F7}'],
    ['an emoji with its variation selector', '\u2764\uFE0F'],
  ])('counts %s as two columns, one cluster', (_, char) => {
    expect(textOf(paginate(char.repeat(70))[0])).toEqual([char.repeat(30), char.repeat(30), char.repeat(10)]);
  });

  it('counts marks and zero-width characters as none', () => {
    const accented = 'e\u0301'.repeat(60);
    expect(textOf(paginate(accented)[0])).toEqual([accented]);
    const joined = 'a\u200D\u200B'.repeat(60);
    expect(textOf(paginate(joined)[0]).join('')).toBe(joined);
    expect(textOf(paginate(joined)[0])).toHaveLength(1);
  });

  it('wraps mixed text at a space, or between two wide characters', () => {
    expect(textOf(paginate(`${'a'.repeat(58)} 漢字`)[0])).toEqual(['a'.repeat(58), '漢字']);
    expect(textOf(paginate(`He says ${'漢'.repeat(40)}`)[0])).toEqual([`He says ${'漢'.repeat(26)}`, '漢'.repeat(14)]);
  });

  it('places wide text on the right and in the centre by its columns', () => {
    expect(textOf(paginate('> 切る')[0])).toEqual([`${spaces(56)}切る`]);
    expect(textOf(paginate('> 完 <')[0])).toEqual([`${spaces(29)}完`]);
  });

  it('has a fallback without Intl.Segmenter', () => {
    const text = `e\u0301${family}\u{1F1EB}\u{1F1F7}\u{1F44D}\u{1F3FD}漢 a`;
    const expected = ['e\u0301', family, '\u{1F1EB}\u{1F1F7}', '\u{1F44D}\u{1F3FD}', '漢', ' ', 'a'];
    expect(Array.from(graphemes(text))).toEqual(expected);
    expect(Array.from(graphemes(text, null))).toEqual(expected);
  });
});

describe('layout', () => {
  it('places each element in its column, with the blank lines between them', () => {
    const source =
      'INT. HOUSE - DAY\n\nJune sits at the table and reads the long letter that arrived this morning.\n\nJUNE (V.O.)\n(to herself, very quietly, as if nobody could hear)\nI never wanted this. Not the house, not the money, not any of it.\n~La la\n\nCUT TO:\n\nEXT. STREET\n\n> THE END <';
    expect(all(paginate(source))).toEqual([
      [
        'INT. HOUSE - DAY',
        '',
        'June sits at the table and reads the long letter that',
        'arrived this morning.',
        '',
        `${spaces(22)}JUNE (V.O.)`,
        `${spaces(16)}(to herself, very quietly,`,
        `${spaces(17)}as if nobody could hear)`,
        `${spaces(10)}I never wanted this. Not the house,`,
        `${spaces(10)}not the money, not any of it.`,
        `${spaces(10)}La la`,
        '',
        `${spaces(53)}CUT TO:`,
        '',
        '',
        'EXT. STREET',
        '',
        `${spaces(26)}THE END`,
      ],
    ]);
  });

  it('prints lyrics that stand apart from a speech after a blank line', () => {
    expect(all(paginate('BOB\nHi.\n\n~La'))).toEqual([[`${spaces(22)}BOB`, `${spaces(10)}Hi.`, '', `${spaces(10)}La`]]);
    expect(all(paginate('BOB\nHi.\n~La'))).toEqual([[`${spaces(22)}BOB`, `${spaces(10)}Hi.`, `${spaces(10)}La`]]);
  });

  it('keeps lyrics right under a cue in its speech, whatever they say', () => {
    const text = (value: string) => [{ type: 'text', text: value }];
    for (const between of [[], [{ type: 'parenthetical', content: text('(low)') }]]) {
      const [page] = paginateScreenplay({
        type: 'doc',
        content: [{ type: 'character', content: text('BOB') }, ...between, { type: 'lyrics', attrs: { inSpeech: false }, content: text('La') }],
      });
      expect(textOf(page)).toEqual([`${spaces(22)}BOB`, ...between.map(() => `${spaces(16)}(low)`), `${spaces(10)}La`]);
    }
  });

  it('keeps the emphasis of the words, and writes lyrics in italics', () => {
    const [page] = paginate('A **bold _word_** here.\n\n~Song');
    expect(page.lines[0].runs).toEqual([{ text: 'A ' }, { text: 'bold ', bold: true }, { text: 'word', bold: true, underline: true }, { text: ' here.' }]);
    expect(page.lines[2].runs).toEqual([{ text: spaces(10) }, { text: 'Song', italic: true }]);
  });

  it('does not print notes, omitted text, sections or synopses', () => {
    const source =
      '# Act one\n\n= A synopsis.\n\n[[A note\nover lines]]\n\n/*\nINT. CUT\n*/\n\nHe [[why?]] leaves /* fast */ now.\n\nBOB\nHi.\n[[aside]]\nBye.\n\n## Two\n\nSpans [[over\nlines]] here.';
    expect(all(paginate(source))).toEqual([['He leaves now.', '', `${spaces(22)}BOB`, `${spaces(10)}Hi.`, `${spaces(10)}Bye.`, '', 'Spans here.']]);
  });

  it('gives an empty page for a document that prints nothing', () => {
    expect(paginate('')).toEqual([{ title: false, number: 1, lines: [] }]);
    expect(paginate('[[nothing]]')).toEqual([{ title: false, number: 1, lines: [] }]);
  });

  it('sets dual dialogue side by side', () => {
    expect(all(paginate('BRICK\nScrew retirement.\n\nSTEEL ^\n(angry)\nScrew retirement, and screw the people.'))).toEqual([
      [`${spaces(7)}BRICK${spaces(26)}STEEL`, `Screw retirement.${spaces(16)}(angry)`, `${spaces(31)}Screw retirement, and screw`, `${spaces(31)}the people.`],
    ]);
    // A `^` with no speech before it is a speech as any other.
    expect(all(paginate('STEEL ^\nHi.'))).toEqual([[`${spaces(22)}STEEL`, `${spaces(10)}Hi.`]]);
  });
});

describe('page breaks', () => {
  it('fills the pages of each paper, numbered from the second', () => {
    const letter = paginate(actions(60));
    expect(letter.map(page => page.lines.length)).toEqual([53, 53, 11]);
    expect(letter.map(page => page.header)).toEqual([undefined, '2.', '3.']);
    expect(textOf(letter[0]).at(-1)).toBe('Line 27.');
    expect(textOf(letter[1])[0]).toBe('Line 28.');
    const a4 = paginate(actions(60), { paper: 'a4' });
    expect(a4.map(page => page.lines.length)).toEqual([57, 57, 3]);
    expect(textOf(a4[1])[0]).toBe('Line 30.');
  });

  it('forces a page break, and prints no empty page', () => {
    expect(all(paginate('===\n\nOne.\n\n===\n\n===\n\nTwo.\n\n==='))).toEqual([['One.'], ['Two.']]);
  });

  it('does not end a page on a scene heading', () => {
    // 26 blocks take 51 lines: the heading fits, not the action after it.
    const pages = paginate(`${actions(26)}\n\nINT. LAST\n\nShe leaves.`);
    expect(textOf(pages[0]).at(-1)).toBe('Line 26.');
    expect(textOf(pages[1])).toEqual(['INT. LAST', '', 'She leaves.']);
    // Two headings in a row go together.
    expect(textOf(paginate(`${actions(25)}\n\nINT. A\n\nINT. B\n\nShe leaves.`)[1])).toEqual(['INT. A', '', '', 'INT. B', '', 'She leaves.']);
  });

  it('does not leave a character cue alone at the foot of a page', () => {
    // The last line is free for the cue, not for what it says.
    const pages = paginate(`${actions(26)}\nmore\n\nBOB\nHi.`);
    expect(textOf(pages[0]).at(-1)).toBe('more');
    expect(textOf(pages[1])).toEqual([`${spaces(22)}BOB`, `${spaces(10)}Hi.`]);
  });

  it('splits a speech with (MORE) and the cue again with (CONT’D)', () => {
    const pages = paginate(`${actions(20)}\n\n${speech(20)}`);
    const first = textOf(pages[0]);
    expect(first.length).toBe(54);
    expect(first.slice(39, 42)).toEqual(['', `${spaces(22)}BOB`, `${spaces(10)}Words 1.`]);
    expect(first.slice(-2)).toEqual([`${spaces(10)}Words 12.`, `${spaces(22)}(MORE)`]);
    expect(textOf(pages[1])).toEqual([`${spaces(22)}BOB (CONT'D)`, ...Array.from({ length: 8 }, (_, i) => `${spaces(10)}Words ${i + 13}.`)]);
  });

  it('splits a speech longer than two pages, with localized labels and a cue that already goes on', () => {
    const pages = paginate(speech(130, "BOB (CONT'D)"), { moreLabel: '(À SUIVRE)', continuedLabel: '(SUITE)' });
    expect(pages.map(page => page.lines.length)).toEqual([54, 54, 27]);
    expect(textOf(pages[0]).at(-1)).toBe(`${spaces(22)}(À SUIVRE)`);
    expect(textOf(pages[1])[0]).toBe(`${spaces(22)}BOB (CONT'D)`);
    expect(textOf(paginate(speech(130), { continuedLabel: '(SUITE)' })[1])[0]).toBe(`${spaces(22)}BOB (SUITE)`);
  });

  it('does not end a page on a parenthetical, nor leave one line on either side', () => {
    const source = `${actions(24)}\nmore\n\nBOB\nOne.\nTwo.\n(beat)\nThree.\nFour.\nFive.`;
    // Room for the cue, three lines and (MORE): the parenthetical would be the last.
    const pages = paginate(source);
    expect(textOf(pages[0]).slice(-3)).toEqual([`${spaces(10)}One.`, `${spaces(10)}Two.`, `${spaces(22)}(MORE)`]);
    expect(textOf(pages[1])[1]).toBe(`${spaces(16)}(beat)`);
    // Three lines cannot be split into two and two.
    expect(textOf(paginate(`${actions(25)}\nmore\n\n${speech(3)}`)[0]).at(-1)).toBe('more');
  });

  it('splits action at the end of a sentence, with two lines at least on each side', () => {
    const lines = Array.from({ length: 12 }, (_, i) => (i === 3 ? 'ends here.' : `goes on ${i + 1}`)).join('\n');
    const pages = paginate(`${actions(24)}\n\n${lines}`);
    expect(textOf(pages[0]).at(-1)).toBe('ends here.');
    expect(textOf(pages[1])[0]).toBe('goes on 5');
    // Room for one line only: the whole block goes on.
    expect(textOf(paginate(`${actions(26)}\nmore\n\na\nb\nc\nd`)[1])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not start a page with a transition: the last lines before it go with it', () => {
    const transition = `${spaces(53)}CUT TO:`;
    // A block too short to be split goes whole.
    expect(textOf(paginate(`${actions(27)}\n\nCUT TO:`)[1])).toEqual(['Line 27.', '', transition]);
    // Action leaves two lines at least on each side.
    const pages = paginate(`${actions(24)}\n\na\nb\nc\nd\ne\nf\n\nCUT TO:`);
    expect(textOf(pages[0]).slice(-2)).toEqual(['c', 'd']);
    expect(textOf(pages[1])).toEqual(['e', 'f', '', transition]);
    // A speech is split with (MORE) and (CONT’D), or goes whole.
    const split = paginate(`${actions(24)}\n\n${speech(5)}\n\nCUT TO:`);
    expect(textOf(split[0]).slice(-2)).toEqual([`${spaces(10)}Words 3.`, `${spaces(22)}(MORE)`]);
    expect(textOf(split[1])).toEqual([`${spaces(22)}BOB (CONT'D)`, `${spaces(10)}Words 4.`, `${spaces(10)}Words 5.`, '', transition]);
    expect(textOf(paginate(`${actions(25)}\n\n${speech(3)}\n\nCUT TO:`)[1])).toEqual([`${spaces(22)}BOB`, ...[1, 2, 3].map(i => `${spaces(10)}Words ${i}.`), '', transition]);
  });

  it('keeps the other rules with a transition', () => {
    const transition = `${spaces(53)}CUT TO:`;
    // The heading goes with the block that goes with the transition; two transitions go together.
    expect(textOf(paginate(`${actions(25)}\n\nINT. A\n\nShe leaves.\n\nCUT TO:`)[1])).toEqual(['INT. A', '', 'She leaves.', '', transition]);
    expect(textOf(paginate(`${actions(26)}\n\nCUT TO:\n\nCUT TO:`)[1])).toEqual(['Line 26.', '', transition, '', transition]);
    // Dual dialogue goes whole.
    expect(textOf(paginate(`${actions(25)}\n\nBRICK\nOne.\nTwo.\n\nSTEEL ^\nHi.\n\nCUT TO:`)[1]).at(-1)).toBe(transition);
    expect(textOf(paginate(`${actions(25)}\n\nBRICK\nOne.\nTwo.\n\nSTEEL ^\nHi.\n\nCUT TO:`)[1])[0]).toBe(`${spaces(7)}BRICK${spaces(26)}STEEL`);
    // After a forced page break, a transition is where it was put.
    expect(all(paginate('A.\n\n===\n\nCUT TO:'))).toEqual([['A.'], [transition]]);
  });

  it('never starts a page with a transition, whatever comes before it', () => {
    const transition = `${spaces(53)}CUT TO:`;
    const units = ['a.', 'a.\nb.\nc.\nd.\ne.', 'INT. A', 'BOB\nHi.', `BOB\n${'Words.\n'.repeat(9)}(beat)\nMore.`, 'x.\n'.repeat(60).trimEnd()];
    for (let shift = 0; shift < 60; shift++) {
      const source = Array.from({ length: 40 }, (_, i) => `${units[(i * 7 + shift) % units.length]}${i % 3 ? '' : '\n\nCUT TO:'}`).join('\n\n');
      for (const page of paginate(source)) {
        expect(textOf(page)[0], `shift ${shift}`).not.toBe(transition);
        expect(page.lines.length).toBeLessThanOrEqual(54);
      }
    }
  });

  it('splits an element longer than a page', () => {
    const dialogue = paginate(speech(200));
    expect(dialogue.every(page => page.lines.length <= 54)).toBe(true);
    const action = paginate(Array.from({ length: 130 }, (_, i) => `${i}`).join('\n'));
    expect(action.map(page => page.lines.length)).toEqual([54, 54, 22]);
    const parentheticals = paginate(`BOB\n${'(a)\n'.repeat(100)}`);
    expect(parentheticals.every(page => page.lines.length <= 54)).toBe(true);
  });
});

describe('speeches that do not fit', () => {
  const words = (count: number) => 'word '.repeat(count);
  const lineCount = (pages: ScreenplayPage[]) => pages.reduce((count, page) => count + page.lines.length, 0);

  it.each([400, 4_000, 16_000])('lays out a cue of %d words as action, on pages in proportion to its length', count => {
    const pages = paginate(`@${words(count)}\nhi`);
    // 12 words of 5 characters on a line of 60.
    const lines = Math.ceil(count / 12) + 1;
    expect(pages.length).toBe(Math.ceil(lines / 54));
    expect(lineCount(pages)).toBe(lines);
    expect(textOf(pages[0])[0]).toBe(words(12).trim());
    expect(textOf(pages.at(-1)!).at(-1)).toBe(`${spaces(10)}hi`);
  });

  it('keeps a cue of four lines as a cue', () => {
    expect(textOf(paginate(`@${words(24)}\nhi`)[0])[0].startsWith(spaces(22))).toBe(true);
    expect(textOf(paginate(`@${words(40)}\nhi`)[0])[0].startsWith('word')).toBe(true);
  });

  it('prints a dual pair taller than a page one speech after the other, with its names and (MORE)', () => {
    const long = (name: string) => `${name}\n${Array.from({ length: 70 }, (_, i) => `Words ${i + 1}.`).join('\n')}`;
    for (const source of [`${long('BRICK')}\n\nSTEEL ^\nHi.`, `BRICK\nHi.\n\n${long('STEEL ^')}`]) {
      const pages = paginate(source);
      const lines = pages.flatMap(textOf);
      expect(pages.every(page => page.lines.length <= 54)).toBe(true);
      expect(lines.filter(line => line.trim() === 'BRICK' || line.trim() === 'STEEL').map(line => line.trim())).toEqual(['BRICK', 'STEEL']);
      expect(lines.filter(line => line.trim() === '(MORE)').length).toBe(1);
      expect(lines.filter(line => line.includes("(CONT'D)")).length).toBe(1);
    }
    // A pair that fits on a page stays side by side, on the next page where this one has no room.
    const pages = paginate(`${actions(26)}\n\nBRICK\nOne.\nTwo.\n\nSTEEL ^\nHi.`);
    expect(textOf(pages[1])[0]).toBe(`${spaces(7)}BRICK${spaces(26)}STEEL`);
  });
});

describe('scene numbers', () => {
  const source = 'INT. A\n\nINT. B #7#\n\nINT. C\n\nINT. D #7A#\n\nINT. E';
  const numbers = (options?: PaginateOptions) =>
    paginate(source, options)[0]
      .lines.filter(line => line.runs.length)
      .map(line => line.number);

  it('keeps the numbers of the value by default', () => {
    expect(numbers()).toEqual([undefined, '7', undefined, '7A', undefined]);
  });

  it('numbers every scene, a number of the value winning', () => {
    expect(numbers({ sceneNumbers: 'auto' })).toEqual(['1', '7', '8', '7A', '8']);
  });

  it('prints none', () => {
    expect(numbers({ sceneNumbers: 'none' })).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe('(CONT’D)', () => {
  const source = 'INT. A\n\nBOB\nOne.\n\nHe waits.\n\nBOB (V.O.)\nTwo.\n\nALICE\nThree.\n\nBOB\nFour.\n\nINT. B\n\nBOB\nFive.';
  const cues = (options?: PaginateOptions) => textOf(paginate(source, options)[0]).filter(line => line.startsWith(spaces(22)));

  it('is not added by default', () => {
    expect(cues().map(line => line.trim())).toEqual(['BOB', 'BOB (V.O.)', 'ALICE', 'BOB', 'BOB']);
  });

  it('marks a character who speaks again after action in the same scene', () => {
    expect(cues({ continued: true }).map(line => line.trim())).toEqual(['BOB', "BOB (V.O.) (CONT'D)", 'ALICE', 'BOB', 'BOB']);
  });
});

describe('the title page', () => {
  const source =
    'Title:\n    BRICK & STEEL\n    FULL RETIRED\nCredit: Written by\nAuthor: Stu Maschwitz\nFormat: feature\nDraft date: 1/1/2026\nContact:\n    12 Main Street\n    Springfield\n\nINT. HOUSE';

  it.each(['letter', 'a4'] as const)('is a page of its own on %s, without a number', paper => {
    const pages = paginate(source, { paper });
    expect(pages.map(page => [page.title, page.number, page.header])).toEqual([
      [true, 0, undefined],
      [false, 1, undefined],
    ]);
    const lines = textOf(pages[0]);
    const height = LINES_PER_PAGE[paper];
    const top = Math.floor(height / 3);
    expect(lines.length).toBe(height);
    expect(lines.slice(top, top + 6)).toEqual([`${spaces(23)}BRICK & STEEL`, `${spaces(24)}FULL RETIRED`, '', `${spaces(25)}Written by`, '', `${spaces(23)}Stu Maschwitz`]);
    expect(lines.slice(-2)).toEqual(['12 Main Street', `Springfield${spaces(41)}1/1/2026`]);
    expect(lines.join('\n')).not.toContain('feature');
  });

  it('is not made of unprinted fields only', () => {
    expect(all(paginate('Title:\nFormat: x\n\nA.'))).toEqual([['A.']]);
  });
});

describe('the print layout', () => {
  const layout = (source: string, options: PrintOptions = {}) => printScreenplay(read(source), options, { label: key => `<${key}>` });

  it.each([
    [undefined, 'letter', '@page { size: letter; margin: 0; }', 'inline-size: 8.5in; block-size: 11in'],
    ['a4', 'a4', '@page { size: A4; margin: 0; }', 'inline-size: 210mm; block-size: 297mm'],
    ['legal', 'letter', '@page { size: letter; margin: 0; }', 'inline-size: 8.5in'],
  ])('has the stylesheet of the paper %s', (paper, expected, page, size) => {
    const result = layout('A.', paper ? ({ paper } as PrintOptions) : {});
    expect(result.paper).toBe(expected);
    expect(result.css).toContain(page);
    expect(result.css).toContain(size);
  });

  it('gives runs with classes, scene numbers in both margins, and the labels of the editor', () => {
    const { pages, className } = layout(`INT. **A** #3#\n\n${actions(20)}\n\n${speech(20)}`);
    expect(className).toBe('km-print--screenplay');
    expect(pages[0].lines[0]).toEqual({ runs: [{ text: 'INT. ' }, { text: 'A', class: 'km-print__bold' }], start: '3', end: '3' });
    expect(pages[0].lines.at(-1)?.runs[0].text).toBe(`${spaces(22)}<more>`);
    expect(pages[1].header).toBe('2.');
    expect(pages[1].lines[0].runs[0].text).toBe(`${spaces(22)}BOB <continued>`);
  });

  it('marks the title page', () => {
    expect(layout('Title: X\n\nA.').pages.map(page => page.class)).toEqual(['km-print__page--title', undefined]);
  });
});

describe('growth', () => {
  it.each([
    ['many elements', (size: number) => 'A.\n\n'.repeat(size)],
    ['one action of many lines', (size: number) => 'a.\n'.repeat(size)],
    ['one very long line', (size: number) => 'word '.repeat(size)],
    ['one very long word', (size: number) => 'a'.repeat(size * 4)],
    ['one very long speech', (size: number) => `BOB\n${'Words.\n'.repeat(size)}`],
    ['one very long line of wide characters', (size: number) => '漢\u{1F600}e\u0301'.repeat(size)],
    ['one very long cue', (size: number) => `@${'A '.repeat(size)}\nx`],
    ['parentheticals', (size: number) => `BOB\n${'(a)\n'.repeat(size)}`],
    ['transitions in a row', (size: number) => `A.\n\n${'CUT TO:\n\n'.repeat(size)}`],
    ['headings in a row', (size: number) => 'INT. A\n\n'.repeat(size)],
    ['dual dialogues', (size: number) => 'A\nx\n\nB ^\ny\n\n'.repeat(size)],
    ['literal note openings', (size: number) => `\\[[a\n`.repeat(size)],
    ['title fields', (size: number) => 'Title: x\n'.repeat(size)],
  ])(
    'paginating %s is linear',
    (label, input) => {
      expectLinearTime(size => read(input(size)), paginateScreenplay, 2500, label);
    },
    60_000,
  );
});

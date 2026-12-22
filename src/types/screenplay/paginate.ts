// The paginator of the `screenplay` type: a document laid out in pages of monospace lines, with the metrics of the trade.
// Courier 12 pt: 10 characters per inch, 6 lines per inch. A text area 60 characters wide, 1.5 in from the left edge of the
// paper, and 1 in from its top and bottom. It is pure (a document in, pages out) and deterministic: every position is a count
// of characters and of lines, never a measure of the browser. The rules: docs/types/screenplay.md#printing.
//
// It is linear in the size of the document: each block is wrapped once (a line looks back at most its width), and each page
// break looks at a page of lines at most.

import type { KmDocument, KmElementNode, KmNode, KmTextNode, PaperSize } from '../../core';

/** How scenes are numbered in print: the numbers of the value (`keep`), every scene (`auto`), or none. */
export type SceneNumbers = 'keep' | 'auto' | 'none';

/** The options of a screenplay in print. */
export interface ScreenplayPrintOptions {
  /** Default `letter`. */
  paper?: PaperSize;
  /**
   * `keep` (default): the scene numbers of the value (`#12#`). `auto`: every scene heading is numbered, a number of the value
   * winning, and the numbering going on from it. `none`: no number.
   */
  sceneNumbers?: SceneNumbers;
  /** `(CONT'D)` when a character speaks again in the same scene after action. Default `false`. */
  continued?: boolean;
}

export interface PaginateOptions extends ScreenplayPrintOptions {
  /** The text at the foot of a page where a speech goes on. Default `(MORE)`. */
  moreLabel?: string;
  /** The extension of the cue that goes on. Default `(CONT'D)`. */
  continuedLabel?: string;
}

/** A run of text of a line, with its emphasis. */
export interface PageRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/** A line of a page: its runs, spaces included (column 0 is the left of the text area), and its scene number. */
export interface PageLine {
  runs: PageRun[];
  number?: string;
}

/** A page: a title page, or a page of the script (`number`: 1 for the first), with its lines from the top of the text area. */
export interface ScreenplayPage {
  title: boolean;
  /** 0 for a title page. */
  number: number;
  /** The page number as printed (`2.`), from the second page of the script. */
  header?: string;
  lines: PageLine[];
}

/** The characters of the text area: 6 in at 10 characters per inch (on A4 as on US Letter, so that the lines are the same). */
export const TEXT_WIDTH = 60;

/** The lines of a page, from its height and margins of 1 in at 6 lines per inch: 11 in (letter), 297 mm (A4). */
export const LINES_PER_PAGE: Readonly<Record<PaperSize, number>> = { letter: Math.floor((11 - 2) * 6), a4: Math.floor((297 / 25.4 - 2) * 6) };

/** A column of text: where it starts and how wide it is. */
interface Column {
  indent: number;
  width: number;
}

const ACTION: Column = { indent: 0, width: TEXT_WIDTH };
const SPEECH = { cue: { indent: 22, width: 38 }, parenthetical: { indent: 16, width: 28 }, dialogue: { indent: 10, width: 35 }, lyrics: { indent: 10, width: 35 } };
/** The columns of each side of dual dialogue, and where the right side starts. */
const DUAL = { cue: { indent: 7, width: 22 }, parenthetical: { indent: 2, width: 25 }, dialogue: { indent: 0, width: 29 }, lyrics: { indent: 0, width: 29 } };
const DUAL_RIGHT = 31;

// Styled text

const BOLD = 1;
const ITALIC = 2;
const UNDERLINE = 4;
const STYLES: Readonly<Record<string, number>> = { bold: BOLD, italic: ITALIC, underline: UNDERLINE };

/** Text as characters (grapheme clusters: what a reader sees as one), each with its emphasis. */
interface Styled {
  chars: string[];
  styles: number[];
}

const empty = (): Styled => ({ chars: [], styles: [] });

/**
 * Where `Intl.Segmenter` is not there: a flag, or a character with the combining marks, variation selectors, skin tones and
 * joined characters after it.
 */
const CLUSTER = /\p{RI}\p{RI}|\P{M}?(?:[\p{M}\p{Emoji_Modifier}]|\u200D[^]?)*/gu;
const ASCII = /^\p{ASCII}*$/u;
/** What is used of `Intl.Segmenter`, which the libraries of the compiler may not declare. */
interface Segmenter {
  segment(text: string): Iterable<{ segment: string }>;
}
const Segmenter = (Intl as unknown as { Segmenter?: new () => Segmenter }).Segmenter;
const SEGMENTER = Segmenter && new Segmenter();

/** The grapheme clusters of a text (which has no CR: an ASCII character is one). */
export const graphemes = (text: string, segmenter: Segmenter | null | undefined = SEGMENTER): ArrayLike<string> => {
  if (ASCII.test(text)) return text;
  if (segmenter) return Array.from(segmenter.segment(text), part => part.segment);
  return (text.match(CLUSTER) ?? []).filter(Boolean);
};

const append = (to: Styled, text: string, style: number): void => {
  const clusters = graphemes(text);
  for (let i = 0; i < clusters.length; i++) {
    to.chars.push(clusters[i]);
    to.styles.push(style);
  }
};

const styled = (text: string, style = 0): Styled => {
  const result = empty();
  append(result, text, style);
  return result;
};

const joined = (...parts: Styled[]): Styled => ({ chars: parts.flatMap(part => part.chars), styles: parts.flatMap(part => part.styles) });

const restyled = (text: Styled, style: number): Styled => ({ chars: text.chars, styles: text.styles.map(value => value | style) });

const toString = (text: Styled): string => text.chars.join('');

/** What takes no column on its own: a combining mark, a zero-width joiner or space, a variation selector. */
const ZERO_WIDTH = /^[\p{M}\p{Default_Ignorable_Code_Point}]+$/u;
/** East Asian Wide and Fullwidth characters (UAX #11), the emoji aside. */
const EAST_ASIAN_WIDE =
  /^[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{16fe0}-\u{16fe4}\u{17000}-\u{18cff}\u{1aff0}-\u{1b2ff}\u{1f200}-\u{1f2ff}\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]/u;
/** An emoji shown as one: by default, with the emoji variation selector, or as a keycap. */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\u20E3/u;

/** The columns a character takes: two for a wide one or an emoji, none for a mark on its own. */
const widthOf = (char: string): number => {
  if (char.length === 1 && char < '\u0300') return 1;
  if (ZERO_WIDTH.test(char)) return 0;
  return EAST_ASIAN_WIDE.test(char) || EMOJI.test(char) ? 2 : 1;
};

const lengthOf = (text: Styled): number => text.chars.reduce((length, char) => length + widthOf(char), 0);

/** Where the spans between `open` and `close` that hold a line break are in a text: notes and boneyards over several lines. */
const spansOf = (text: string, open: string, close: string): [number, number][] => {
  const spans: [number, number][] = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf(open, from);
    if (start < 0) break;
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    from = end + close.length;
    const newline = text.indexOf('\n', start);
    if (newline >= 0 && newline < end) spans.push([start, from]);
  }
  return spans;
};

/** Stands for what is not printed, until the spaces around it are settled. */
const HIDDEN = '\0';

/** The text with each span replaced by one `HIDDEN`. */
const hide = (text: Styled, open: string, close: string): Styled => {
  const spans = spansOf(toString(text), open, close);
  if (!spans.length) return text;
  const result = empty();
  let span = 0;
  let unit = 0;
  for (let index = 0; index < text.chars.length; index++) {
    while (span < spans.length && unit >= spans[span][1]) span++;
    const hidden = span < spans.length && unit >= spans[span][0];
    if (!hidden) {
      result.chars.push(text.chars[index]);
      result.styles.push(text.styles[index]);
    } else if (unit === spans[span][0]) append(result, HIDDEN, 0);
    unit += text.chars[index].length;
  }
  return result;
};

/**
 * The text without what is hidden: no space doubled where something was, and no line that held nothing else (a note on its own
 * line within a speech).
 */
const reveal = (text: Styled): Styled => {
  if (!text.chars.includes(HIDDEN)) return text;
  const result = empty();
  let line = empty();
  let cut = false;
  let hid = false;
  let lines = 0;
  const end = () => {
    // What was before the end of a line leaves no space at it.
    if (cut) while (line.chars[line.chars.length - 1] === ' ') line.styles.length = --line.chars.length;
    if (!hid || line.chars.some(char => char.trim())) {
      if (lines++) append(result, '\n', 0);
      for (let i = 0; i < line.chars.length; i++) {
        result.chars.push(line.chars[i]);
        result.styles.push(line.styles[i]);
      }
    }
    line = empty();
    cut = hid = false;
  };
  text.chars.forEach((char, index) => {
    if (char === HIDDEN) {
      cut = hid = true;
      return;
    }
    if (char === '\n') {
      end();
      return;
    }
    const last = line.chars[line.chars.length - 1];
    if (cut && char === ' ' && (last === undefined || last === ' ')) return;
    cut = false;
    line.chars.push(char);
    line.styles.push(text.styles[index]);
  });
  end();
  return result;
};

/** What a block prints: its text without the notes and omitted text, a tab as four spaces. */
const printed = (node: KmElementNode): Styled => {
  const result = empty();
  for (const child of (node.content ?? []) as KmNode[]) {
    if (child.type === 'hardBreak') append(result, '\n', 0);
    else if (child.type === 'text') {
      const { text, marks = [] } = child as KmTextNode;
      if (marks.some(mark => mark.type === 'inlineNote' || mark.type === 'inlineBoneyard')) {
        append(result, HIDDEN, 0);
        continue;
      }
      const style = marks.reduce((all, mark) => all | (STYLES[mark.type] ?? 0), 0);
      // A NUL of the text would be taken for something hidden.
      append(result, text.replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    '), style);
    }
  }
  return reveal(hide(hide(result, '[[', ']]'), '/*', '*/'));
};

const isBlank = (text: Styled): boolean => !text.chars.some(char => char.trim());

/** The lines of a text, without the blank ones at its ends. */
const splitLines = (text: Styled): Styled[] => {
  const lines: Styled[] = [empty()];
  text.chars.forEach((char, index) => {
    if (char === '\n') lines.push(empty());
    else {
      lines[lines.length - 1].chars.push(char);
      lines[lines.length - 1].styles.push(text.styles[index]);
    }
  });
  let from = 0;
  let to = lines.length;
  while (from < to && isBlank(lines[from])) from++;
  while (to > from && isBlank(lines[to - 1])) to--;
  return lines.slice(from, to);
};

/** A text on one line, a space for each line break, without spaces at its ends. */
const oneLine = (text: Styled): Styled => {
  const chars = text.chars.map(char => (char === '\n' ? ' ' : char));
  let from = 0;
  let to = chars.length;
  while (from < to && !chars[from].trim()) from++;
  while (to > from && !chars[to - 1].trim()) to--;
  return { chars: chars.slice(from, to), styles: text.styles.slice(from, to) };
};

const slice = (text: Styled, from: number, to: number): Styled => {
  while (to > from && text.chars[to - 1] === ' ') to--;
  return { chars: text.chars.slice(from, to), styles: text.styles.slice(from, to) };
};

/**
 * The lines of one line of text in a width of columns: broken at spaces, a word longer than the width cut, and between two wide
 * characters (Chinese and Japanese have no spaces) where the line is full. The spaces at the start stay, those where a line is broken go. `rest`: the width of the lines after the first (a hanging indent).
 */
export const wrap = (text: Styled, width: number, rest = width): Styled[] => {
  const lines: Styled[] = [];
  const { chars } = text;
  let start = 0;
  let room = width;
  while (start < chars.length) {
    let end = start;
    let used = 0;
    let space = -1;
    while (end < chars.length && used + widthOf(chars[end]) <= room) {
      used += widthOf(chars[end]);
      if (chars[end] === ' ') space = end;
      end++;
    }
    // A character wider than the width has a line to itself.
    if (end === start) end++;
    let next = end;
    if (end < chars.length) {
      // Break at the last space that has text before it, else in the word; between two wide characters, where the line is full.
      const wide = end > start && widthOf(chars[end - 1]) === 2 && widthOf(chars[end]) === 2;
      if (!wide && chars[end] !== ' ' && space > start && slice(text, start, space).chars.length) end = next = space;
      while (next < chars.length && chars[next] === ' ') next++;
    }
    lines.push(slice(text, start, end));
    start = next;
    room = rest;
  }
  return lines.length ? lines : [empty()];
};

// Lines

/** The runs of a text: characters of the same emphasis together. */
const runsOf = (text: Styled): PageRun[] => {
  const runs: PageRun[] = [];
  let style = -1;
  text.chars.forEach((char, index) => {
    if (text.styles[index] === style) {
      runs[runs.length - 1].text += char;
      return;
    }
    style = text.styles[index];
    runs.push({ text: char, ...(style & BOLD ? { bold: true } : {}), ...(style & ITALIC ? { italic: true } : {}), ...(style & UNDERLINE ? { underline: true } : {}) });
  });
  return runs;
};

/** A line at a column. */
const lineAt = (indent: number, text: Styled): PageLine => ({ runs: runsOf(text.chars.length ? joined(styled(' '.repeat(Math.max(0, indent))), text) : text) });

const blank = (): PageLine => ({ runs: [] });

/** The lines of a text in a column, each of its own lines wrapped. */
const column = (lines: readonly Styled[], { indent, width }: Column): PageLine[] => lines.flatMap(line => wrap(line, width).map(part => lineAt(indent, part)));

// Units: what is placed on the pages, one after another

/** A line of what a character says. */
interface Said {
  line: PageLine;
  parenthetical: boolean;
}

interface Speech {
  name: Styled;
  said: Said[];
}

type Unit =
  | { kind: 'break' }
  | { kind: 'heading' | 'text' | 'transition'; space: number; lines: PageLine[] }
  | { kind: 'speech'; space: number; cue: PageLine[]; goesOn: PageLine[]; said: Said[] }
  | { kind: 'dual'; space: number; lines: PageLine[] };

/** The blank lines before a scene heading, and before any other element. */
const HEADING_SPACE = 2;
const SPACE = 1;

/**
 * The most lines a character cue takes, (CONT'D) included. A longer one is no name (a paragraph in capitals with a line under
 * it reads as one): its speech is laid out as action, which splits over pages. A page always has room for a cue, what it says
 * and (MORE).
 */
const MAX_CUE_LINES = 4;

/** The character a cue names, without its extensions. */
const nameOf = (cue: string): string =>
  cue
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

/** A cue with the extension that says that it goes on, unless it has it. */
const withContinued = (name: Styled, label: string): Styled =>
  /\(CONT['’]?D\)/i.test(toString(name)) || toString(name).includes(label) ? name : joined(name, styled(` ${label}`));

/** What a speech says, laid out in its columns. */
const saidLines = (parts: readonly { kind: 'parenthetical' | 'dialogue' | 'lyrics'; text: Styled }[], columns: typeof SPEECH): Said[] =>
  parts.flatMap(({ kind, text }): Said[] => {
    const { indent, width } = columns[kind];
    if (kind !== 'parenthetical')
      return splitLines(kind === 'lyrics' ? restyled(text, ITALIC) : text)
        .flatMap(line => wrap(line, width))
        .map(part => ({ line: lineAt(indent, part), parenthetical: false }));
    let content = oneLine(text);
    if (content.chars[0] !== '(') content = joined(styled('('), content);
    if (content.chars[content.chars.length - 1] !== ')') content = joined(content, styled(')'));
    // The lines after the first are indented by one, past the parenthesis.
    return wrap(content, width, width - 1).map((part, index) => ({ line: lineAt(indent + (index ? 1 : 0), part), parenthetical: true }));
  });

/** Two speeches side by side. */
const sideBySide = (left: readonly PageLine[], right: readonly PageLine[]): PageLine[] =>
  Array.from({ length: Math.max(left.length, right.length) }, (_, index) => {
    const first = left[index]?.runs ?? [];
    const second = right[index]?.runs ?? [];
    if (!second.length) return { runs: first };
    const used = first.reduce((length, run) => length + lengthOf(styled(run.text)), 0);
    return { runs: [...first, { text: ' '.repeat(Math.max(1, DUAL_RIGHT - used)) }, ...second] };
  });

/** A speech as read from the document, before it is laid out. */
interface Spoken extends Speech {
  dual: boolean;
  parts: { kind: 'parenthetical' | 'dialogue' | 'lyrics'; text: Styled }[];
}

const cueLines = (name: Styled, columns: typeof SPEECH): PageLine[] => column([name], columns.cue);

/** The units of the blocks of a document (its title page aside). */
const unitsOf = (blocks: readonly KmElementNode[], options: Required<PaginateOptions>): Unit[] => {
  const linesPerPage = LINES_PER_PAGE[options.paper];
  const units: Unit[] = [];
  let number = 0;
  let speaker: string | null = null;
  let acted = false;
  let speech: Spoken | null = null;
  // The speech of the unit before, when it may be the left side of dual dialogue.
  let previous: Spoken | null = null;

  const push = (unit: Unit) => {
    units.push(unit);
    previous = null;
  };
  const act = (kind: 'text' | 'transition', lines: PageLine[]) => {
    if (!lines.length) return;
    push({ kind, space: SPACE, lines });
    acted = true;
  };
  const end = () => {
    if (!speech) return;
    const spoken: Spoken = speech;
    speech = null;
    let name: Styled = spoken.name;
    const who = nameOf(toString(name));
    if (options.continued && acted && who === speaker) name = withContinued(name, options.continuedLabel);
    speaker = who;
    acted = false;
    const left: Spoken | null = previous;
    const paired = spoken.dual && !!left;
    if (paired) {
      const sideOf = (side: Spoken, cue: Styled) => [...cueLines(cue, DUAL), ...saidLines(side.parts, DUAL).map(said => said.line)];
      const lines = sideBySide(sideOf(left, left.name), sideOf(spoken, name));
      // Side by side on one page; a pair taller than one is printed one speech after the other, each with its (MORE).
      if (lines.length <= linesPerPage) {
        units.pop();
        push({ kind: 'dual', space: SPACE, lines });
        // Two voices: neither goes on.
        speaker = null;
        return;
      }
    }
    const goesOn = cueLines(withContinued(name, options.continuedLabel), SPEECH);
    const said = saidLines(spoken.parts, SPEECH);
    if (goesOn.length > MAX_CUE_LINES) {
      act('text', [...column([name], ACTION), ...said.map(entry => entry.line)]);
      speaker = null;
      return;
    }
    push({ kind: 'speech', space: SPACE, cue: cueLines(name, SPEECH), goesOn, said });
    previous = paired ? null : { ...spoken, name };
  };

  // Notes, omitted text, sections and synopses are not printed, and interrupt nothing.
  const printedBlocks = blocks.filter(({ type }) => type !== 'note' && type !== 'boneyard' && type !== 'section' && type !== 'synopsis');
  // Lyrics apart (`inSpeech: false`) stay in a speech when they are the first thing said, or something more is said after them.
  const stays = new Set<KmElementNode>();
  let unsaid = false;
  for (const node of printedBlocks) {
    if (node.type === 'lyrics' && (unsaid || node.attrs?.inSpeech !== false)) stays.add(node);
    unsaid = node.type === 'character' || (unsaid && node.type === 'parenthetical');
  }
  let ahead = false;
  for (let i = printedBlocks.length - 1; i >= 0; i--) {
    const node = printedBlocks[i];
    if (node.type === 'lyrics') {
      if (ahead) stays.add(node);
      ahead ||= stays.has(node);
    } else ahead = node.type === 'dialogue' || node.type === 'parenthetical';
  }

  for (const node of printedBlocks) {
    const element = node.type;
    if (element === 'pageBreak') {
      end();
      push({ kind: 'break' });
      continue;
    }
    const text = printed(node);
    if (isBlank(text)) continue;
    if (element === 'character') {
      end();
      speech = { name: oneLine(text), dual: !!node.attrs?.dual, parts: [], said: [] };
      continue;
    }
    if (speech && (element === 'parenthetical' || element === 'dialogue' || (element === 'lyrics' && stays.has(node)))) {
      speech.parts.push({ kind: element, text });
      continue;
    }
    end();
    switch (element) {
      case 'sceneHeading': {
        const lines = column([oneLine(text)], ACTION);
        const explicit = String(node.attrs?.number ?? '');
        if (explicit) number = parseInt(explicit, 10) || number;
        else number++;
        const shown = options.sceneNumbers === 'none' ? '' : explicit || (options.sceneNumbers === 'auto' ? String(number) : '');
        if (shown) lines[0] = { ...lines[0], number: shown };
        push({ kind: 'heading', space: HEADING_SPACE, lines });
        speaker = null;
        break;
      }
      case 'transition':
        act(
          'transition',
          wrap(oneLine(text), TEXT_WIDTH).map(line => lineAt(TEXT_WIDTH - lengthOf(line), line)),
        );
        break;
      case 'centered':
        act(
          'text',
          splitLines(text).flatMap(line => wrap(oneLine(line), TEXT_WIDTH).map(part => lineAt(Math.floor((TEXT_WIDTH - lengthOf(part)) / 2), part))),
        );
        break;
      case 'lyrics':
        act('text', column(splitLines(restyled(text, ITALIC)), SPEECH.lyrics));
        break;
      default:
        // Action; and what Fountain can only say as action (a dialogue without its character, a field away from the title).
        act('text', column(splitLines(text), ACTION));
    }
  }
  end();
  return units;
};

// The title page

/** The keys of the title page, in the middle and at the bottom left and right; the others are not printed. */
const CENTERED_KEYS = /^(?:title|credit|authors?|source)$/i;
const LEFT_KEYS = /^(?:contact|copyright|notice|notes)$/i;
const RIGHT_KEYS = /^(?:draft date|date|revision)$/i;
const CORNER_WIDTH = 29;

const titlePages = (fields: readonly KmElementNode[], linesPerPage: number): ScreenplayPage[] => {
  const centered: PageLine[] = [];
  const left: PageLine[] = [];
  const right: Styled[] = [];
  for (const field of fields) {
    const key = String(field.attrs?.key ?? '').trim();
    const lines = splitLines(printed(field));
    if (!lines.length) continue;
    if (CENTERED_KEYS.test(key)) {
      if (centered.length) centered.push(blank());
      centered.push(...lines.flatMap(line => wrap(oneLine(line), TEXT_WIDTH).map(part => lineAt(Math.floor((TEXT_WIDTH - lengthOf(part)) / 2), part))));
    } else if (LEFT_KEYS.test(key)) left.push(...column(lines, { indent: 0, width: CORNER_WIDTH }));
    else if (RIGHT_KEYS.test(key)) right.push(...lines.flatMap(line => wrap(oneLine(line), CORNER_WIDTH)));
  }
  // The bottom: the left and the right corners on the same lines, both ending on the last one.
  const height = Math.max(left.length, right.length);
  const bottom = Array.from({ length: height }, (_, index): PageLine => {
    const first = left[index - (height - left.length)]?.runs ?? [];
    const second = right[index - (height - right.length)];
    if (!second) return { runs: first };
    const used = first.reduce((length, run) => length + lengthOf(styled(run.text)), 0);
    return { runs: [...first, ...runsOf(joined(styled(' '.repeat(Math.max(1, TEXT_WIDTH - lengthOf(second) - used))), second))] };
  });
  if (!centered.length && !bottom.length) return [];

  // The centered part a third of the way down, higher when it takes the room of the bottom one.
  const start = centered.length ? Math.max(0, Math.min(Math.floor(linesPerPage / 3), linesPerPage - centered.length - bottom.length - 1)) : 0;
  const lines = [...Array.from({ length: start }, blank), ...centered];
  if (bottom.length) {
    const gap = Math.max(centered.length ? 1 : 0, linesPerPage - lines.length - bottom.length);
    for (let i = 0; i < gap; i++) lines.push(blank());
    lines.push(...bottom);
  }
  const pages: ScreenplayPage[] = [];
  for (let from = 0; from < lines.length; from += linesPerPage) pages.push({ title: true, number: 0, lines: lines.slice(from, from + linesPerPage) });
  return pages;
};

// Pages

/** The fewest lines of a split piece of action, or of a speech on either side of a page. */
const MIN_LINES = 2;
const ENDS_SENTENCE = /[.!?…]["'”’)\]]*\s*$/;

const textOfLine = (line: PageLine): string => line.runs.map(run => run.text).join('');

/** How many of the lines said from `from` go on this page, at most `room` of them: 0 when no split is right. */
const speechSplit = (said: readonly Said[], from: number, room: number): number => {
  for (let count = Math.min(room, said.length - from - MIN_LINES); count >= MIN_LINES; count--) {
    // A page does not end on a parenthetical.
    if (!said[from + count - 1].parenthetical) return count;
  }
  return 0;
};

/** The lines a unit needs at the foot of a page to start there. */
const minimum = (unit: Exclude<Unit, { kind: 'break' }>, linesPerPage: number): number => {
  if (unit.kind === 'speech') {
    const total = unit.cue.length + unit.said.length;
    for (let count = MIN_LINES; count <= unit.said.length - MIN_LINES && unit.cue.length + count + 1 < total; count++)
      if (!unit.said[count - 1].parenthetical) return unit.cue.length + count + 1;
    return Math.min(total, linesPerPage);
  }
  if (unit.kind === 'text') return unit.lines.length < 2 * MIN_LINES ? unit.lines.length : MIN_LINES;
  return Math.min(unit.lines.length, linesPerPage);
};

const paginateUnits = (units: readonly Unit[], linesPerPage: number, moreLabel: string): ScreenplayPage[] => {
  // A transition does not start a page: what is before it keeps room for it (and for those that follow it) after its last lines.
  const tails = new Array<number>(units.length).fill(0);
  let following = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i];
    if (unit.kind === 'transition') following += unit.space + unit.lines.length;
    else {
      tails[i] = following;
      following = 0;
    }
  }
  // The lines a unit needs where it starts: a scene heading takes the start of what follows it with it.
  const keep = new Array<number>(units.length).fill(0);
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i];
    if (unit.kind === 'break') continue;
    const next = units[i + 1];
    if (unit.kind !== 'heading') {
      const least = minimum(unit, linesPerPage);
      const whole = unit.kind === 'speech' ? unit.cue.length + unit.said.length : unit.lines.length;
      // A unit that is not split takes the transition after it with it.
      keep[i] = least >= whole && least + tails[i] <= linesPerPage ? least + tails[i] : least;
    } else {
      const together = unit.lines.length + (next && next.kind !== 'break' ? next.space + keep[i + 1] : 0);
      keep[i] = together <= linesPerPage ? together : unit.lines.length;
    }
  }

  const pages: ScreenplayPage[] = [];
  let page: PageLine[] = [];
  const turn = () => {
    if (!page.length) return;
    const number = pages.length + 1;
    pages.push({ title: false, number, ...(number > 1 ? { header: `${number}.` } : {}), lines: page });
    page = [];
  };
  const spaceFor = (space: number) => (page.length ? space : 0);
  const put = (lines: readonly PageLine[], space: number) => {
    for (let i = spaceFor(space); i > 0; i--) page.push(blank());
    for (const line of lines) page.push(line);
  };

  units.forEach((unit, index) => {
    if (unit.kind === 'break') {
      turn();
      return;
    }
    if (unit.kind === 'speech') {
      const { cue, goesOn, said, space } = unit;
      let from = 0;
      let head = cue;
      // Once per page the speech takes.
      for (;;) {
        const room = linesPerPage - page.length - spaceFor(space) - head.length;
        if (said.length - from + tails[index] <= room) {
          put([...head, ...said.slice(from).map(entry => entry.line)], space);
          return;
        }
        let count = speechSplit(said, from, room - 1);
        if (!count) {
          if (page.length) {
            turn();
            continue;
          }
          if (said.length - from <= room) {
            put([...head, ...said.slice(from).map(entry => entry.line)], space);
            return;
          }
          // No right split in a whole page: it is cut at its foot.
          count = Math.max(1, Math.min(room - 1, said.length - from - 1));
        }
        put([...head, ...said.slice(from, from + count).map(entry => entry.line), lineAt(SPEECH.cue.indent, styled(moreLabel))], space);
        turn();
        from += count;
        head = goesOn;
      }
    }
    const { lines, space, kind } = unit;
    if (page.length && spaceFor(space) + keep[index] > linesPerPage - page.length) turn();
    let from = 0;
    for (;;) {
      const room = linesPerPage - page.length - spaceFor(space);
      const rest = lines.length - from;
      // With room for the transition that follows, or the last lines go on with it.
      if (rest + tails[index] <= room) {
        put(lines.slice(from), space);
        return;
      }
      // Action is split between lines, two at least on each side, at the end of a sentence where one is in reach.
      const most = Math.min(room, rest - MIN_LINES);
      const splits = kind === 'text' || rest > linesPerPage;
      if (!splits || most < MIN_LINES) {
        if (page.length) {
          turn();
          continue;
        }
        if (rest <= room) {
          put(lines.slice(from), space);
          return;
        }
      }
      let count = Math.max(1, most);
      if (kind === 'text')
        for (let i = most; i >= Math.max(MIN_LINES, most - 5); i--) {
          if (ENDS_SENTENCE.test(textOfLine(lines[from + i - 1]))) {
            count = i;
            break;
          }
        }
      put(lines.slice(from, from + count), space);
      turn();
      from += count;
    }
  });
  turn();
  return pages;
};

/**
 * Lays a screenplay (a document of the `screenplay` type) out in pages: the title page first, when the document starts with
 * one, then the pages of the script. A document that prints nothing has one empty page.
 */
export const paginateScreenplay = (document: KmDocument, options: PaginateOptions = {}): ScreenplayPage[] => {
  const all: Required<PaginateOptions> = {
    paper: options.paper === 'a4' ? 'a4' : 'letter',
    sceneNumbers: options.sceneNumbers ?? 'keep',
    continued: !!options.continued,
    moreLabel: options.moreLabel ?? '(MORE)',
    continuedLabel: options.continuedLabel ?? "(CONT'D)",
  };
  const linesPerPage = LINES_PER_PAGE[all.paper];
  const blocks = document.content as KmElementNode[];
  // The title page: the fields at the start (an empty action block before them is not written, nor printed).
  let start = 0;
  const fields: KmElementNode[] = [];
  for (; start < blocks.length; start++) {
    const node = blocks[start];
    if (node.type === 'titleField') fields.push(node);
    else if (!isBlank(printed(node)) || node.type === 'pageBreak') break;
  }
  const pages = [...titlePages(fields, linesPerPage), ...paginateUnits(unitsOf(blocks.slice(start), all), linesPerPage, all.moreLabel)];
  return pages.length ? pages : [{ title: false, number: 1, lines: [] }];
};

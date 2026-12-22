// The Fountain codec of the `screenplay` text type (https://fountain.io/syntax). Fountain's elements depend on their context (an
// uppercase line is a character cue only when a blank line is before it and text after it), which the rules of the declarative
// syntax cannot say: so this is a codec. It reads and writes the blocks line by line, and gives the text of each line to the
// type's syntax for the emphasis marks, the inline notes and boneyards, and the escapes (`context.syntax`). What is supported,
// how it is written back and where it differs from the specification: docs/types/screenplay.md.
//
// Both directions are linear: one pass over the lines, each scan of a line starts where the last one ended, and where a boneyard
// ends is looked up in a table made once.

import type { CodecContext, KmDocument, KmElementNode, KmNode, KmTextNode } from '../../core';

/** The elements of a screenplay: the blocks of the schema. */
export type ScreenplayElement =
  | 'action'
  | 'sceneHeading'
  | 'character'
  | 'parenthetical'
  | 'dialogue'
  | 'transition'
  | 'lyrics'
  | 'centered'
  | 'section'
  | 'synopsis'
  | 'note'
  | 'boneyard'
  | 'pageBreak'
  | 'titleField';

const SCENE_HEADING = /^(?:INT|EXT|EST|INT\/EXT|INT\.\/EXT|I\/E)[.\s]/i;
/** A line of a title page: `Key: value`. */
const TITLE_LINE = /^([\p{L}\p{N}][^:]*):(.*)$/u;
/** The keys that say that the first lines are a title page. */
const KNOWN_KEY = /^(?:title|credit|authors?|source|draft date|date|contact|notice|notes|copyright|revision)$/i;
/** A page break: three `=` or more. */
const PAGE_BREAK = /^={3,}$/;
/** A section: one to six `#`, then its text. */
const SECTION = /^(#{1,6})(?!#)(.*)$/;
/** A note or a boneyard opens. */
const OPENING = /^(?:\[\[|\/\*)/;
/** The characters a scene number is made of. */
const SCENE_NUMBER = /^[\p{L}\p{N}.-]+$/u;
/** The characters the inline syntax may act on: a line without them is its own text. */
const INLINE_SYNTAX = /[*_\\[]/;
/** `!` at the start of an action line that has something after it: the mark that forces action. */
const FORCED_ACTION = /^(\s*)!(?=.)/;
/** A line of a speech that reads as lyrics once a backslash is taken off it, or is escaped from being lyrics. */
const ESCAPED_LYRICS = /^\\+~/;

const isUppercase = (text: string): boolean => /[\p{Lu}\p{Lt}]/u.test(text) && !/\p{Ll}/u.test(text);

/** A character cue: uppercase, but for the extensions in parentheses (`(V.O.)`, `(on the radio)`) and the `^` of dual dialogue. */
const isCue = (line: string): boolean => !line.startsWith('(') && isUppercase(line.replace(/\([^()]*\)/g, '').replace(/\^$/, ''));

/** Whether the lines of a chunk, from `from`, open a title page: how many of them are it (0: none). */
const titleLength = (lines: readonly string[], from: number, to: number): number => {
  let known = false;
  let end = from;
  for (; end < to; end++) {
    const line = lines[end];
    // An indented line (or an empty one of two spaces) goes on with the value above.
    if (end > from && (!line.trim() || /^\s/.test(line))) continue;
    const match = TITLE_LINE.exec(line);
    if (!match) break;
    known ||= KNOWN_KEY.test(match[1].trim());
  }
  return known ? end - from : 0;
};

interface Cue {
  element: 'action' | 'sceneHeading' | 'character' | 'transition' | 'lyrics' | 'centered' | 'section' | 'synopsis' | 'pageBreak';
  /** The text of the element, without its marks. */
  text: string;
  /** Whether a mark (`.`, `@`, `>`) says what the line is. */
  forced: boolean;
  /** The level of a section. */
  level?: number;
}

const isCentered = (text: string): boolean => text.length > 1 && text[0] === '>' && text.endsWith('<') && !text.endsWith('\\<');

/**
 * What a line that starts an element is (after a blank line, or a one-line element). `last`: nothing follows it before the next
 * blank line, which tells a transition (blank lines around it) from a character cue (text after it). Notes and boneyards are
 * looked for before.
 */
const classify = (line: string, last: boolean): Cue => {
  const text = line.trim();
  const action: Cue = { element: 'action', text: line, forced: false };
  if ((text[0] === '!' && text.length > 1) || OPENING.test(text)) return action;
  if (PAGE_BREAK.test(text)) return { element: 'pageBreak', text: '', forced: false };
  if (text[0] === '=' || text[0] === '~') {
    const rest = text.slice(1).trim();
    return rest ? { element: text[0] === '=' ? 'synopsis' : 'lyrics', text: rest, forced: false } : action;
  }
  if (text[0] === '#') {
    const match = SECTION.exec(text);
    const rest = match?.[2].trim();
    return match && rest ? { element: 'section', text: rest, forced: false, level: match[1].length } : action;
  }
  if (text[0] === '>') {
    if (isCentered(text)) {
      const inner = text.slice(1, -1).trim();
      return inner ? { element: 'centered', text: inner, forced: false } : action;
    }
    const rest = text.slice(1).trim().replace(/\\<$/, '<');
    return rest ? { element: 'transition', text: rest, forced: true } : action;
  }
  if ((text[0] === '.' && text[1] !== '.') || text[0] === '@') {
    const rest = text.slice(1).trim();
    if (rest) return { element: text[0] === '.' ? 'sceneHeading' : 'character', text: rest, forced: true };
  }
  if (SCENE_HEADING.test(text)) return { element: 'sceneHeading', text, forced: false };
  if (last && text.endsWith('TO:') && isUppercase(text)) return { element: 'transition', text, forced: false };
  if (!last && isCue(text)) return { element: 'character', text, forced: false };
  return action;
};

/** The scene number at the end of a heading (`INT. A #12A#`), and the heading without it. */
const splitNumber = (text: string): { text: string; number: string } => {
  if (text.endsWith('#')) {
    const open = text.lastIndexOf('#', text.length - 2);
    const number = text.slice(open + 1, -1);
    const rest = text.slice(0, Math.max(0, open)).trimEnd();
    if (open > 0 && rest && SCENE_NUMBER.test(number)) return { text: rest, number };
  }
  return { text, number: '' };
};

/** A note or omitted text with nothing in it: the syntax drops it, so it does not stand between a heading and its number. */
const EMPTY_ASIDE = /(?<!\\)(?:\[\[\]\]|\/\*\*\/)/g;

/** `\^` at the end of a cue is a `^` of the name: one backslash is taken off. */
const unescapeCaret = (name: string): string => (name.endsWith('\\^') ? `${name.slice(0, -2)}^` : name);

/** The `^` of dual dialogue at the end of a cue, and the name without it. */
const splitDual = (text: string): { text: string; dual: boolean } => {
  if (text.endsWith('^') && !text.endsWith('\\^')) {
    const name = text.slice(0, -1).trimEnd();
    if (name) return { text: unescapeCaret(name), dual: true };
  }
  return { text: unescapeCaret(text), dual: false };
};

// Notes and boneyards on their own lines: their text is verbatim, and what would close them is written with a backslash.

const unescapeBoneyard = (text: string): string => text.replace(/\*\\(\\*)\//g, '*$1/');
const escapeBoneyard = (text: string): string => text.replace(/\*(\\*)\//g, '*$1\\/');
// Every `]` followed by `]` (or by the closing `]]`), backslashes between them included.
const unescapeNote = (text: string): string => text.replace(/\]\\(?=\\*(?:\]|$))/g, ']');
const escapeNote = (text: string): string => text.replace(/\](?=\\*(?:\]|$))/g, ']\\');

/** The line that ends the note that line `from` opens: the first that has `]]`, when it ends with it, before `to`; else -1. */
const noteEnd = (lines: readonly string[], from: number, to: number): number => {
  for (let i = from; i < to; i++) {
    const text = lines[i].trim();
    const at = text.indexOf(']]', i === from ? 2 : 0);
    if (at >= 0) return at === text.length - 2 ? i : -1;
  }
  return -1;
};

/** The text between the opening and the closing of a note or a boneyard, from line `from` to line `to`. */
const innerText = (lines: readonly string[], from: number, to: number): string =>
  lines
    .slice(from, to + 1)
    .map((line, index, all) => {
      let text = index ? line.trimEnd() : line.trim();
      if (!index) text = text.slice(2);
      return index === all.length - 1 ? text.slice(0, -2) : text;
    })
    .join('\n');

// Reading

/** The text of inline content, marks aside. */
const textOf = (nodes: readonly KmNode[]): string => nodes.map(node => (node.type === 'text' ? (node as KmTextNode).text : '')).join('');

/** The inline content of a line: its marks and escapes, read by the syntax of the type. */
const readLine = (line: string, context: CodecContext): KmNode[] => {
  if (!line) return [];
  if (!INLINE_SYNTAX.test(line) && !line.includes('/*')) return [{ type: 'text', text: line }];
  const block = context.syntax!.parse(line).content[0] as KmElementNode | undefined;
  return (block?.content as KmNode[] | undefined) ?? [];
};

/** The content of a block of lines, a line break between them; `literal`: the text as it is, no marks read. */
const contentOf = (lines: readonly string[], context: CodecContext, literal = false): KmNode[] => {
  const content: KmNode[] = [];
  lines.forEach((line, index) => {
    if (index) content.push({ type: 'hardBreak' });
    for (const node of literal ? (line ? [{ type: 'text', text: line } as KmNode] : []) : readLine(line, context)) content.push(node);
  });
  return content;
};

const block = (type: ScreenplayElement, content: KmNode[], attrs?: KmElementNode['attrs']): KmElementNode => ({
  type,
  ...(attrs ? { attrs } : {}),
  ...(content.length ? { content } : {}),
});

/** Whether the content is text whose only mark is this one, from end to end. */
const onlyMarked = (content: readonly KmNode[], mark: string): boolean =>
  content.length > 0 && (content as readonly KmTextNode[]).every(node => node.type === 'text' && node.marks?.length === 1 && node.marks[0].type === mark);

/** A block of action; one that is all a note, or omitted text, is that element (as it reads where it starts a line). */
const actionBlock = (content: KmNode[]): KmElementNode => {
  for (const [mark, element] of [
    ['inlineNote', 'note'],
    ['inlineBoneyard', 'boneyard'],
  ] as const)
    if (onlyMarked(content, mark)) return block(element, [{ type: 'text', text: textOf(content) }]);
  return block('action', content);
};

/** The lines without the empty ones at their ends. */
const trimmedLines = (lines: readonly string[]): string[] => {
  let from = 0;
  let to = lines.length;
  while (from < to && !lines[from]) from++;
  while (to > from && !lines[to - 1]) to--;
  return lines.slice(from, to);
};

/** The fields of a title page, lines `from` to `to`. */
const readTitle = (lines: readonly string[], from: number, to: number, context: CodecContext, blocks: KmElementNode[]): void => {
  let key = '';
  let values: string[] = [];
  const end = () => {
    if (key) blocks.push(block('titleField', contentOf(trimmedLines(values), context), { key }));
  };
  for (let i = from; i < to; i++) {
    const line = lines[i];
    const match = !line.trim() || /^\s/.test(line) ? null : TITLE_LINE.exec(line);
    if (match) {
      end();
      key = match[1].trim();
      values = [match[2].trim()];
    } else values.push(line.trim());
  }
  end();
};

/** The parentheticals, dialogue and lyrics after a character cue, up to the blank line: consecutive lines of one kind are one block, lyrics marked `inSpeech`. */
const readSpeech = (lines: readonly string[], from: number, to: number, context: CodecContext, blocks: KmElementNode[]): void => {
  let run: string[] = [];
  let element: 'dialogue' | 'lyrics' = 'dialogue';
  // Without the empty lines at its ends: a block has none.
  const end = () => {
    const text = trimmedLines(run);
    if (text.length) blocks.push(block(element, contentOf(text, context), element === 'lyrics' ? { inSpeech: true } : undefined));
    run = [];
  };
  for (let i = from; i < to; i++) {
    const text = lines[i].trim();
    if (text.startsWith('(') && text.endsWith(')')) {
      end();
      blocks.push(block('parenthetical', contentOf([text], context)));
      continue;
    }
    const next = text.startsWith('~') ? 'lyrics' : 'dialogue';
    if (next !== element) end();
    element = next;
    if (next === 'lyrics') run.push(text.slice(1).trim());
    else run.push(ESCAPED_LYRICS.test(text) ? text.slice(1) : text);
  }
  end();
};

/** Reads Fountain. Never throws: what is no other element is action. */
export const parseFountain = (source: string, context: CodecContext): KmDocument => {
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const count = lines.length;
  // Whether line i belongs to the chunk before it: it has text, or is a line of two spaces or more (an empty line that does not
  // end the element) followed by one that does.
  const continues = new Array<boolean>(count + 1).fill(false);
  // The first line from line i that has a `*/` (-1: none), and whether the first `*/` of a line ends it.
  const closing = new Array<number>(count + 1).fill(-1);
  const closesAtEnd = new Array<boolean>(count).fill(false);
  for (let i = count - 1; i >= 0; i--) {
    const text = lines[i].trim();
    continues[i] = text ? true : lines[i].length >= 2 && continues[i + 1];
    const at = text.indexOf('*/');
    closing[i] = at >= 0 ? i : closing[i + 1];
    closesAtEnd[i] = at >= 0 && at === text.length - 2;
  }

  /** The line that ends the boneyard that line `from` opens, when the first `*\/` after the opening ends a line; else -1. */
  const boneyardEnd = (from: number): number => {
    const text = lines[from].trim();
    const at = text.indexOf('*/', 2);
    if (at >= 0) return at === text.length - 2 ? from : -1;
    const line = closing[from + 1];
    return line >= 0 && closesAtEnd[line] ? line : -1;
  };

  const blocks: KmElementNode[] = [];
  let first = true;
  let chunkEnd = 0;
  for (let i = 0; i < count;) {
    const text = lines[i].trim();
    if (!text) {
      i++;
      continue;
    }
    if (i >= chunkEnd) {
      chunkEnd = i + 1;
      while (chunkEnd < count && continues[chunkEnd]) chunkEnd++;
    }
    if (first) {
      first = false;
      const length = titleLength(lines, i, chunkEnd);
      if (length) {
        readTitle(lines, i, i + length, context, blocks);
        i += length;
        continue;
      }
    }
    if (OPENING.test(text)) {
      const boneyard = text[0] === '/';
      const end = boneyard ? boneyardEnd(i) : noteEnd(lines, i, chunkEnd);
      if (end >= 0) {
        const inner = innerText(lines, i, end);
        // A note or a boneyard with nothing in it is nothing: a block without text is not written either.
        if (boneyard) {
          if (inner) blocks.push(block('boneyard', [{ type: 'text', text: unescapeBoneyard(inner) }]));
        } else if (inner.trim()) blocks.push(block('note', contentOf(trimmedLines(unescapeNote(inner).split('\n')), context, true)));
        i = end + 1;
        continue;
      }
    }
    const cue = classify(lines[i].trimEnd(), i === chunkEnd - 1);
    switch (cue.element) {
      case 'action': {
        // Action goes on to the blank line; `!` forces each of its lines.
        const rest = lines.slice(i, chunkEnd).map(line => line.trimEnd().replace(FORCED_ACTION, '$1'));
        blocks.push(actionBlock(contentOf(rest, context)));
        i = chunkEnd;
        break;
      }
      case 'character': {
        const { text: name, dual } = splitDual(cue.text);
        blocks.push(block('character', contentOf([name], context), dual ? { dual } : undefined));
        readSpeech(lines, i + 1, chunkEnd, context, blocks);
        i = chunkEnd;
        break;
      }
      case 'lyrics':
      case 'centered': {
        // Consecutive lines of lyrics, or centered, are one block.
        const rest = [cue.text];
        for (i++; i < chunkEnd; i++) {
          const next = lines[i].trim();
          if (cue.element === 'lyrics' && next[0] === '~') rest.push(next.slice(1).trim());
          else if (cue.element === 'centered' && isCentered(next)) rest.push(next.slice(1, -1).trim());
          else break;
        }
        blocks.push(block(cue.element, contentOf(trimmedLines(rest), context), cue.element === 'lyrics' ? { inSpeech: false } : undefined));
        break;
      }
      case 'sceneHeading': {
        // A one-line element: what follows is read as after a blank line.
        const { text: heading, number } = splitNumber(cue.text.replace(EMPTY_ASIDE, '').trimEnd());
        blocks.push(block('sceneHeading', contentOf([heading], context), number ? { number } : undefined));
        i++;
        break;
      }
      case 'section':
        blocks.push(block('section', contentOf([cue.text], context), { level: cue.level as number }));
        i++;
        break;
      case 'pageBreak':
        blocks.push({ type: 'pageBreak' });
        i++;
        break;
      default:
        blocks.push(block(cue.element, contentOf([cue.text], context)));
        i++;
    }
  }
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'action' }] };
};

// Writing

/** A block to write: its element, and its lines (split at its line breaks), without blank lines at the ends. */
interface Element {
  element: ScreenplayElement;
  attrs: Readonly<Record<string, unknown>>;
  lines: KmNode[][];
}

/** The inline content of a block, as lines. */
const linesOf = (node: KmElementNode): KmNode[][] => {
  const lines: KmNode[][] = [[]];
  for (const child of (node.content ?? []) as KmNode[]) {
    if (child.type === 'hardBreak') lines.push([]);
    else if (child.type === 'text') {
      (child as KmTextNode).text.split(/\r\n?|\n/).forEach((part, index) => {
        if (index) lines.push([]);
        if (part) lines[lines.length - 1].push({ ...(child as KmTextNode), text: part });
      });
    }
  }
  let from = 0;
  let to = lines.length;
  while (from < to && !textOf(lines[from]).trim()) from++;
  while (to > from && !textOf(lines[to - 1]).trim()) to--;
  return lines.slice(from, to);
};

/** Whether the spaces of a run of text are inside delimiters of its own: a note, a boneyard. */
const isDelimited = (node: KmTextNode): boolean => !!node.marks?.some(mark => mark.type === 'inlineNote' || mark.type === 'inlineBoneyard');

/**
 * A line without the whitespace at its start (`start`) and at its end: taken off the text before it is written, so that no
 * escape is cut in two. What is inside a note or a boneyard stays.
 */
const trimNodes = (nodes: readonly KmNode[], start = true): KmNode[] => {
  const result = nodes.slice() as KmTextNode[];
  let from = 0;
  while (start && from < result.length) {
    const text = isDelimited(result[from]) ? result[from].text : result[from].text.trimStart();
    if (text) {
      result[from] = { ...result[from], text };
      break;
    }
    from++;
  }
  let to = result.length;
  while (to > from) {
    const text = isDelimited(result[to - 1]) ? result[to - 1].text : result[to - 1].text.trimEnd();
    if (text) {
      result[to - 1] = { ...result[to - 1], text };
      break;
    }
    to--;
  }
  return result.slice(from, to);
};

/** The lines of a block on one line, a space between them (a scene heading, a character cue, a transition, a parenthetical). */
const oneLine = (lines: readonly KmNode[][]): KmNode[] => lines.flatMap((line, index): KmNode[] => (index ? [{ type: 'text', text: ' ' }, ...line] : line));

const hasMarks = (nodes: readonly KmNode[]): boolean => nodes.some(node => !!(node as KmTextNode).marks?.length);

/** A line of inline content, written by the syntax of the type: marks as delimiters, what would read as one escaped. */
const writeLine = (nodes: readonly KmNode[], context: CodecContext): string => {
  const text = textOf(nodes);
  if (!hasMarks(nodes) && !INLINE_SYNTAX.test(text) && !text.includes('/*')) return text;
  return context.syntax!.serialize({ type: 'doc', content: [{ type: 'action', content: nodes.slice() }] });
};

/** The same content with no mark on the parenthesis at each end, so that the line starts and ends with them. */
const bareParentheses = (nodes: readonly KmNode[]): KmNode[] => {
  const result = nodes.slice() as KmTextNode[];
  const first = result[0];
  if (first?.marks?.length && first.text.startsWith('(')) result.splice(0, 1, { type: 'text', text: '(' }, { ...first, text: first.text.slice(1) });
  const last = result[result.length - 1];
  if (last?.marks?.length && last.text.endsWith(')')) result.splice(result.length - 1, 1, { ...last, text: last.text.slice(0, -1) }, { type: 'text', text: ')' });
  return result.filter(node => node.text);
};

/** A line that is empty within its element: two spaces, which Fountain does not read as the end of it. */
const EMPTY_LINE = '  ';

/** Whether the lines, at the start of an element, would read as a note or a boneyard. */
const opensBlock = (written: readonly string[], closedLater: boolean): boolean => {
  const text = written[0].trim();
  if (!OPENING.test(text)) return false;
  const close = text[0] === '/' ? '*/' : ']]';
  for (let i = 0; i < written.length; i++) {
    const line = written[i].trim();
    const at = line.indexOf(close, i ? 0 : 2);
    if (at >= 0) return at === line.length - 2;
  }
  // A boneyard may end after a blank line, a note may not.
  return close === '*/' && closedLater;
};

/** The lines of an action block, with `!` where they would read otherwise. `closedLater`: see `serializeFountain`. */
const writeAction = ({ lines }: Element, context: CodecContext, closedLater: boolean): string[] => {
  const written = lines.map(line => writeLine(trimNodes(line, false), context) || EMPTY_LINE);
  const forced = written.map(line => line.replace(FORCED_ACTION, '$1!!'));
  if (opensBlock(forced, closedLater) || classify(forced[0], forced.length === 1).element !== 'action') forced[0] = `!${forced[0]}`;
  return forced;
};

/** A scene heading, a character cue or a transition, with its forcing mark when the line alone would not read as it. */
const writeCue = (element: 'sceneHeading' | 'character' | 'transition', text: string, alone: boolean): string => {
  const read = classify(text, alone);
  if (read.element === element && !read.forced) return text;
  if (element === 'character') return `@${text}`;
  // `..` would not force a scene heading: a space after the mark.
  if (element === 'sceneHeading') return text.startsWith('.') ? `. ${text}` : `.${text}`;
  // `>…<` is centered text: a trailing `<` is escaped.
  return `> ${text.replace(/<$/, '\\<')}`;
};

/** The lines of a note on its own: `[[…]]`, its empty lines as two spaces. The spaces before `]]` are its text. */
const writeNote = ({ lines }: Element): string[] =>
  `[[${escapeNote(lines.map((line, index) => (index < lines.length - 1 ? textOf(line).trimEnd() : textOf(line))).join('\n'))}]]`
    .split('\n')
    .map(line => (line.trim() ? line : EMPTY_LINE));

/** A boneyard, its text as it is (blank lines too). */
const writeBoneyard = ({ lines }: Element): string[] => {
  const text = lines.map(textOf);
  return `/*${escapeBoneyard(text.map((line, index) => (index < text.length - 1 ? line.trimEnd() : line)).join('\n'))}*/`.split('\n');
};

/** The key of a field, as a line of a title page can hold it. */
const fieldKey = (attrs: Element['attrs']): string =>
  String(attrs.key ?? '')
    .replace(/[:\r\n]+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim() || 'Title';

/** A field away from the start, which Fountain cannot say is one: the same lines, as the content of an action block. */
const fieldAsAction = ({ attrs, lines }: Element): Element => {
  const text = (value: string): KmNode => ({ type: 'text', text: value });
  const key = `${fieldKey(attrs)}:`;
  const content =
    lines.length < 2 ? [[text(lines.length ? `${key} ` : key), ...trimNodes(lines[0] ?? [])]] : [[text(key)], ...lines.map(line => [text('    '), ...trimNodes(line)])];
  return { element: 'action', attrs: {}, lines: content };
};

/** One field of the title page: `Key: value`, or the key, then the lines of the value, indented. */
const writeField = ({ attrs, lines }: Element, context: CodecContext): string[] => {
  const key = fieldKey(attrs);
  const values = lines.map(line => writeLine(trimNodes(line), context));
  if (values.length < 2) return [values[0] ? `${key}: ${values[0]}` : `${key}:`];
  return [`${key}:`, ...values.map(value => (value ? `    ${value}` : EMPTY_LINE))];
};

/** The lines of a character cue and of what it says. */
const writeSpeech = ([head, ...said]: Element[], context: CodecContext): string[] => {
  const write = (nodes: readonly KmNode[]) => writeLine(trimNodes(nodes), context);
  const spoken: string[] = [];
  for (const entry of said) {
    const { element, lines } = entry;
    if (element === 'dialogue') {
      for (const line of lines) {
        const written = write(line);
        spoken.push(written ? (/^\\*~/.test(written) ? `\\${written}` : written) : EMPTY_LINE);
      }
    } else if (element === 'lyrics') {
      for (const line of lines) spoken.push(`~${write(line)}`);
    } else if (element === 'note') spoken.push(...writeNote(entry));
    else if (element === 'boneyard') spoken.push(...writeBoneyard(entry));
    else {
      let line = write(bareParentheses(trimNodes(oneLine(lines))));
      if (!line.startsWith('(')) line = `(${line}`;
      if (!line.endsWith(')')) line = `${line})`;
      spoken.push(line);
    }
  }
  let name = write(oneLine(head.lines));
  // A `^` that is part of the name is not the one of dual dialogue.
  if (/\\*\^$/.test(name)) name = `${name.slice(0, -1)}\\^`;
  if (head.attrs.dual) name = `${name} ^`;
  // A cue with nothing after it is only read with its mark.
  return [writeCue('character', name, !spoken.length), ...spoken];
};

/** The lines of a chunk: what one blank line separates from the rest. */
const writeChunk = (chunk: Element[], context: CodecContext, closedLater: boolean): string[] => {
  const [head] = chunk;
  const write = () => writeLine(trimNodes(oneLine(head.lines)), context);
  switch (head.element) {
    case 'titleField':
      return chunk.flatMap(field => writeField(field, context));
    case 'character':
      return writeSpeech(chunk, context);
    case 'sceneHeading': {
      const number = String(head.attrs.number ?? '').replace(/[^\p{L}\p{N}.-]+/gu, '');
      return [writeCue('sceneHeading', number ? `${write()} #${number}#` : write(), true)];
    }
    case 'transition':
      return [writeCue('transition', write(), true)];
    case 'section':
      return [`${'#'.repeat(Math.min(6, Math.max(1, Math.floor(Number(head.attrs.level) || 1))))} ${write()}`];
    case 'synopsis':
      return [`= ${write()}`];
    case 'pageBreak':
      return ['==='];
    case 'lyrics':
      return head.lines.map(line => `~${writeLine(trimNodes(line), context)}`);
    case 'centered':
      return head.lines.map(line => {
        const text = writeLine(trimNodes(line), context);
        return text ? `> ${text} <` : '> <';
      });
    case 'note':
      return writeNote(head);
    case 'boneyard':
      return writeBoneyard(head);
    default: {
      // Action; and a dialogue or a parenthetical that no character precedes, which Fountain can only say as action.
      const aside = asAside(head);
      return aside === head ? writeAction(head, context, closedLater) : writeChunk([aside], context, closedLater);
    }
  }
};

/** A note or a boneyard of one line: within a speech, it is written as one of its lines. */
const isAside = ({ element, lines }: Element): boolean => element === 'note' || (element === 'boneyard' && lines.length === 1);

/** The mark that keeps the first chunk from being read as a title page. */
const TITLE_GUARD: Partial<Record<ScreenplayElement, string>> = { character: '@', sceneHeading: '.', transition: '> ' };

/** The title page, a character with what it says, or one block. */
const chunksOf = (elements: readonly Element[]): Element[][] => {
  // Whether element i comes under a cue with nothing said yet: lyrics there are what the character says, or the cue would be
  // left without its speech.
  let unsaid = false;
  const first = elements.map(entry => {
    const result = unsaid;
    unsaid = entry.element === 'character' || (unsaid && (entry.element === 'parenthetical' || isAside(entry)));
    return result;
  });
  // Whether element i stays under a cue before it, without a blank line: a dialogue or a parenthetical; lyrics that are not
  // apart (`inSpeech: false`) or are the first thing said; and lyrics, a note or a boneyard before something that stays.
  const joins = new Array<boolean>(elements.length + 1).fill(false);
  for (let i = elements.length - 1; i >= 0; i--) {
    const { element, attrs } = elements[i];
    if (element === 'dialogue' || element === 'parenthetical') joins[i] = true;
    else if (element === 'lyrics') joins[i] = attrs.inSpeech !== false || first[i] || joins[i + 1];
    else joins[i] = isAside(elements[i]) && joins[i + 1];
  }
  const chunks: Element[][] = [];
  let speaking = false;
  let title = true;
  elements.forEach((element, i) => {
    if (title && element.element === 'titleField') {
      if (chunks.length) chunks[0].push(element);
      else chunks.push([element]);
      return;
    }
    title = false;
    if (speaking && joins[i]) {
      chunks[chunks.length - 1].push(element);
      return;
    }
    chunks.push([element]);
    speaking = element.element === 'character';
  });
  return chunks;
};

/** Action that is all a note, or omitted text, on one line: that element, as which it reads back. */
const asAside = (action: Element): Element => {
  const content = action.lines.length === 1 ? trimNodes(action.lines[0]) : [];
  for (const [mark, element] of [
    ['inlineNote', 'note'],
    ['inlineBoneyard', 'boneyard'],
  ] as const)
    if (onlyMarked(content, mark)) return { element, attrs: {}, lines: [[{ type: 'text', text: textOf(content) }]] };
  return action;
};

/** The elements of a document that are written: those with text, the page breaks, the fields of the title page. */
const elementsOf = (document: KmDocument): Element[] => {
  const elements: Element[] = [];
  let title = true;
  for (const node of document.content as KmElementNode[]) {
    const element = node.type as ScreenplayElement;
    const attrs = node.attrs ?? {};
    let lines: KmNode[][];
    if (element === 'boneyard') {
      // Verbatim: its blank lines are part of it.
      const text = ((node.content ?? []) as KmNode[])
        .map(child => (child.type === 'hardBreak' ? '\n' : ((child as KmTextNode).text ?? '')))
        .join('')
        .replace(/\r\n?/g, '\n');
      lines = text ? text.split('\n').map(line => (line ? [{ type: 'text', text: line } as KmNode] : [])) : [];
    } else lines = linesOf(node);
    // A field without a value is written (`Draft date:`) in the title page, which is at the start.
    const field = element === 'titleField' && title;
    if (!lines.length && element !== 'pageBreak' && !field) continue;
    title = field;
    const written = element === 'titleField' && !field ? fieldAsAction({ element, attrs, lines }) : { element, attrs, lines };
    elements.push(written.element === 'action' ? asAside(written) : written);
  }
  return elements;
};

/**
 * Writes Fountain in its canonical form: one blank line between elements, none between the fields of the title page, nor between
 * a character, its parentheticals and its dialogue (lyrics `inSpeech: false` after dialogue take one); forcing marks only where needed. A block without text is not written. A
 * dialogue or a parenthetical that no character precedes is written as action: Fountain has no way to say it is one.
 */
export const serializeFountain = (document: KmDocument, context: CodecContext): string => {
  const chunks = chunksOf(elementsOf(document));
  const written = new Array<string>(chunks.length);
  // From the end: whether a boneyard is closed after a chunk says how one that opens is written.
  let closedLater = false;
  for (let i = chunks.length - 1; i >= 0; i--) {
    const lines = writeChunk(chunks[i], context, closedLater);
    const { element } = chunks[i][0];
    // What would read as a title page at the start takes a mark: no line of a title page starts with one.
    if (!i && element !== 'titleField' && titleLength(lines, 0, lines.length)) lines[0] = `${TITLE_GUARD[element] ?? '!'}${lines[0]}`;
    for (const line of lines) {
      const text = line.trim();
      const at = text.indexOf('*/');
      if (at >= 0) {
        closedLater = at === text.length - 2;
        break;
      }
    }
    written[i] = lines.join('\n');
  }
  return written.join('\n\n');
};

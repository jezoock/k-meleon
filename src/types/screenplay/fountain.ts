// The Fountain codec of the `screenplay` text type (https://fountain.io/syntax). Fountain's elements depend on their context (an
// uppercase line is a character cue only when a blank line is before it and text after it), which the rules of the declarative
// syntax cannot say: so this is a codec. It reads and writes the blocks line by line, and gives the text of each line to the
// type's syntax for the emphasis marks and the escapes (`context.syntax`). What is supported, how it is written back and where
// it differs from the specification: docs/types/screenplay.md.
//
// Both directions are linear: one pass over the lines, and each scan of a line starts where the last one ended.

import type { CodecContext, KmDocument, KmElementNode, KmNode, KmTextNode } from '../../core';

/** The elements of a screenplay: the blocks of the schema. */
export type ScreenplayElement = 'action' | 'sceneHeading' | 'character' | 'parenthetical' | 'dialogue' | 'transition';

const SCENE_HEADING = /^(?:INT|EXT|EST|INT\/EXT|INT\.\/EXT|I\/E)[.\s]/i;
/** The keys that open a title page (kept as literal text: the title page is KM-21). */
const TITLE_KEY = /^(?:title|credit|authors?|source|notes|draft date|date|contact|copyright|revision)[ \t]*:/i;
/** What starts a line that is never a cue: lyrics, sections, synopses and page breaks, notes, boneyard (all kept as action). */
const LITERAL = /^(?:[~#=]|\[\[|\/\*)/;
/** The characters the inline syntax may act on: a line without them is its own text. */
const INLINE_SYNTAX = /[*_\\]/;
/** `!` at the start of an action line that has something after it: the mark that forces action. */
const FORCED_ACTION = /^(\s*)!(?=.)/;

const isUppercase = (text: string): boolean => /[\p{Lu}\p{Lt}]/u.test(text) && !/\p{Ll}/u.test(text);

/** A character cue: uppercase, but for the extensions in parentheses (`(V.O.)`, `(on the radio)`) and the `^` of dual dialogue. */
const isCue = (line: string): boolean => !line.startsWith('(') && isUppercase(line.replace(/\([^()]*\)/g, '').replace(/\^$/, ''));

interface Cue {
  element: 'action' | 'sceneHeading' | 'character' | 'transition';
  /** The text of the element, without its forcing mark. */
  text: string;
  /** Whether a mark (`.`, `@`, `>`) says what the line is. */
  forced: boolean;
}

/**
 * What a line that follows a blank line is. `last`: nothing follows it before the next blank line, which tells a transition
 * (blank lines around it) from a character cue (text after it).
 */
const classify = (line: string, last: boolean): Cue => {
  const text = line.trim();
  const action: Cue = { element: 'action', text: line, forced: false };
  if ((text[0] === '!' && text.length > 1) || LITERAL.test(text)) return action;
  if (text[0] === '>') {
    // `> centered <` is kept as action, as it is written.
    if (text.length > 1 && text.endsWith('<') && !text.endsWith('\\<')) return action;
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

/**
 * Whether a line ends a boneyard (`/* … *\/`): `*\/` at its end, and not the `*` of the opening on the line that opens it. A
 * boneyard opens with a line that starts with `/*` after a blank line, and is read only where such a line closes it.
 */
const closes = (line: string, opening: boolean): boolean => {
  const text = line.trim();
  return text.endsWith('*/') && (!opening || text.length >= 4);
};

const opens = (line: string): boolean => line.trimStart().startsWith('/*');

// Reading

/** The inline content of a line: its emphasis marks and escapes, read by the syntax of the type. */
const readLine = (line: string, context: CodecContext): KmNode[] => {
  if (!line) return [];
  if (!INLINE_SYNTAX.test(line)) return [{ type: 'text', text: line }];
  const block = context.syntax!.parse(line).content[0] as KmElementNode | undefined;
  return (block?.content as KmNode[] | undefined) ?? [];
};

/** A block of lines, a line break between them; `literal`: the text as it is, no marks read. */
const block = (type: ScreenplayElement, lines: readonly string[], context: CodecContext, literal = false): KmElementNode => {
  const content: KmNode[] = [];
  lines.forEach((line, index) => {
    if (index) content.push({ type: 'hardBreak' });
    for (const node of literal ? (line ? [{ type: 'text', text: line } as KmNode] : []) : readLine(line, context)) content.push(node);
  });
  return content.length ? { type, content } : { type };
};

/** The parentheticals and dialogue after a character cue, up to the blank line: consecutive lines of dialogue are one block. */
const readDialogue = (lines: readonly string[], from: number, context: CodecContext, blocks: KmElementNode[]): void => {
  let spoken: string[] = [];
  // Without the empty lines at its ends: a block has none.
  const end = () => {
    let first = 0;
    let last = spoken.length;
    while (first < last && !spoken[first]) first++;
    while (last > first && !spoken[last - 1]) last--;
    if (first < last) blocks.push(block('dialogue', spoken.slice(first, last), context));
    spoken = [];
  };
  for (let i = from; i < lines.length; i++) {
    const text = lines[i].trim();
    if (text.startsWith('(') && text.endsWith(')')) {
      end();
      blocks.push(block('parenthetical', [text], context));
    } else spoken.push(text);
  }
  end();
};

/** The blocks of a chunk: lines that no blank line separates. */
const readChunk = (lines: readonly string[], context: CodecContext, blocks: KmElementNode[]): void => {
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    const cue = classify(lines[i], i === lines.length - 1);
    if (cue.element === 'action') {
      // Action goes on to the blank line; `!` forces each of its lines.
      const rest = i ? lines.slice(i) : lines;
      blocks.push(
        block(
          'action',
          rest.map(line => line.replace(FORCED_ACTION, '$1')),
          context,
        ),
      );
      return;
    }
    blocks.push(block(cue.element, [cue.text], context));
    if (cue.element === 'character') {
      readDialogue(lines, i + 1, context, blocks);
      return;
    }
    // A scene heading or a transition is one line: what follows is read as after a blank line.
  }
};

/** Reads Fountain. Never throws: what is no other element is action. */
export const parseFountain = (source: string, context: CodecContext): KmDocument => {
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  // Whether line i belongs to the chunk before it: it has text, or is a line of two spaces or more (an empty line that does not
  // end the element) followed by one that does.
  const continues = new Array<boolean>(lines.length + 1).fill(false);
  // The first line from line i that ends a boneyard (-1: none).
  const closing = new Array<number>(lines.length + 1).fill(-1);
  for (let i = lines.length - 1; i >= 0; i--) {
    continues[i] = lines[i].trim() ? true : lines[i].length >= 2 && continues[i + 1];
    closing[i] = closes(lines[i], false) ? i : closing[i + 1];
  }

  const blocks: KmElementNode[] = [];
  let first = true;
  for (let start = 0; start < lines.length;) {
    if (!lines[start].trim()) {
      start++;
      continue;
    }
    let end = start + 1;
    // A boneyard, blank lines and all, is one action block with its text as it is.
    const close = !opens(lines[start]) ? -1 : closes(lines[start], true) ? start : closing[start + 1];
    if (close >= 0) end = close + 1;
    else while (end < lines.length && continues[end]) end++;
    const chunk = lines.slice(start, end).map(line => line.trimEnd());
    // The title page too.
    if (close >= 0 || (first && TITLE_KEY.test(chunk[0]))) blocks.push(block('action', chunk, context, true));
    else readChunk(chunk, context, blocks);
    first = false;
    start = end;
  }
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'action' }] };
};

// Writing

/** A block that has text: its element, and its lines (split at its line breaks), without blank lines at the ends. */
interface Element {
  element: ScreenplayElement;
  lines: KmNode[][];
}

const textOf = (nodes: readonly KmNode[]): string => nodes.map(node => (node.type === 'text' ? (node as KmTextNode).text : '')).join('');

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

/** The lines of a block on one line, a space between them (a scene heading, a character cue, a transition, a parenthetical). */
const oneLine = (lines: readonly KmNode[][]): KmNode[] => lines.flatMap((line, index): KmNode[] => (index ? [{ type: 'text', text: ' ' }, ...line] : line));

const isMarked = (nodes: readonly KmNode[]): boolean => nodes.some(node => !!(node as KmTextNode).marks?.length);

/** A line of inline content, written by the syntax of the type: marks as delimiters, what would read as one escaped. */
const writeLine = (nodes: readonly KmNode[], context: CodecContext): string => {
  const text = textOf(nodes);
  if (!isMarked(nodes) && !INLINE_SYNTAX.test(text)) return text;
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

/** Whether the lines of a block are a boneyard as it is read: the first that opens it, the last alone that closes it. */
const isBoneyard = (lines: readonly string[]): boolean => opens(lines[0]) && lines.every((line, index) => closes(line, !index) === (index === lines.length - 1));

/**
 * The lines of an action block, with `!` where they would read otherwise. `first`: it is the first of the document, where a
 * title page is read. `closedLater`: a line after the block ends a boneyard.
 */
const writeAction = ({ lines }: Element, context: CodecContext, first: boolean, closedLater: boolean): string[] => {
  const texts = lines.map(line => textOf(line).trimEnd());
  // A boneyard and a title page are read as they are: written so, without marks.
  const boneyard = isBoneyard(texts);
  const literal = boneyard || (first && TITLE_KEY.test(texts[0]));
  if (literal && !lines.some(isMarked)) return boneyard ? texts : texts.map(text => text || EMPTY_LINE);

  const written = lines.map(line => writeLine(line, context).trimEnd() || EMPTY_LINE);
  const forced = written.map(line => line.replace(FORCED_ACTION, '$1!!'));
  // With marks, `!` has a title page or a boneyard read as action, its marks kept.
  const readsOtherwise =
    literal || classify(forced[0], forced.length === 1).element !== 'action' || (opens(forced[0]) && (closedLater || forced.some((line, index) => closes(line, !index))));
  if (readsOtherwise) forced[0] = `!${forced[0]}`;
  return forced;
};

/** A scene heading, a character cue or a transition, with its forcing mark when the line alone would not read as it. */
const writeCue = (element: 'sceneHeading' | 'character' | 'transition', text: string, first: boolean, alone: boolean): string => {
  const read = classify(text, alone);
  if (read.element === element && !read.forced && !(first && TITLE_KEY.test(text))) return text;
  if (element === 'character') return `@${text}`;
  // `..` would not force a scene heading: a space after the mark.
  if (element === 'sceneHeading') return text.startsWith('.') ? `. ${text}` : `.${text}`;
  // `>…<` is centered text: a trailing `<` is escaped.
  return `> ${text.replace(/<$/, '\\<')}`;
};

/** The elements that one blank line separates from the others: a character with what it says, or one block. */
const chunksOf = (elements: readonly Element[]): Element[][] => {
  const chunks: Element[][] = [];
  let speaking = false;
  for (const element of elements) {
    const said = element.element === 'dialogue' || element.element === 'parenthetical';
    if (speaking && said) chunks[chunks.length - 1].push(element);
    else chunks.push([element]);
    speaking = element.element === 'character' || (speaking && said);
  }
  return chunks;
};

/** The lines of a chunk. */
const writeChunk = ([head, ...said]: Element[], context: CodecContext, first: boolean, closedLater: boolean): string[] => {
  const write = (nodes: readonly KmNode[]) => writeLine(nodes, context).trim();
  if (head.element === 'sceneHeading' || head.element === 'transition') return [writeCue(head.element, write(oneLine(head.lines)), first, true)];
  if (head.element !== 'character') return writeAction(head, context, first, closedLater);
  const spoken: string[] = [];
  for (const { element, lines } of said) {
    if (element === 'dialogue') {
      for (const line of lines) spoken.push(write(line) || EMPTY_LINE);
    } else {
      let line = write(bareParentheses(oneLine(lines)));
      if (!line.startsWith('(')) line = `(${line}`;
      if (!line.endsWith(')')) line = `${line})`;
      spoken.push(line);
    }
  }
  // A cue with nothing after it is only read with its mark.
  return [writeCue('character', write(oneLine(head.lines)), first, !spoken.length), ...spoken];
};

/**
 * Writes Fountain in its canonical form: one blank line between elements, none between a character, its parentheticals and its
 * dialogue; forcing marks only where needed. A block without text is not written. A dialogue or a parenthetical that no
 * character precedes is written as action: Fountain has no way to say it is one.
 */
export const serializeFountain = (document: KmDocument, context: CodecContext): string => {
  const elements: Element[] = [];
  for (const node of document.content as KmElementNode[]) {
    const lines = linesOf(node);
    if (lines.length) elements.push({ element: node.type as ScreenplayElement, lines });
  }
  const chunks = chunksOf(elements);
  const written = new Array<string>(chunks.length);
  // From the end: whether a boneyard is closed after a chunk says how one that opens is written.
  let closedLater = false;
  for (let i = chunks.length - 1; i >= 0; i--) {
    const lines = writeChunk(chunks[i], context, !i, closedLater);
    closedLater ||= lines.some(line => closes(line, false));
    written[i] = lines.join('\n');
  }
  return written.join('\n\n');
};

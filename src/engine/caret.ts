// Where a caret of the rich view is in the source, and the other way round (the source view). The source of a type is read by its
// syntax or its codec, which only says what document a string stands for, not where each character came from. So the type itself
// is asked: a sentinel character is put at the caret, and the document or the string is converted with it. A place found this way
// is exact, whatever the syntax (marks, escapes, links, prefixes, repeated words); where the sentinel would change the reading
// (inside markup), or the source is not what the type writes, the text of the rich view is matched against the source
// (src/core/source-view.ts). Each try is one reading or writing of the content, and there are a few at most: linear time.
// Nothing here throws.

import { Transform } from 'prosemirror-transform';
import type { Node } from 'prosemirror-model';
import { matchedBefore, offsetAfterText, offsetBeforeText, offsetByContext } from '../core/source-view';

/** How the engine of the type reads and writes: a string as a document of its schema, and a document as a string. */
export interface SourceAccess {
  read(source: string): Node;
  write(doc: Node): string;
}

/**
 * The text of a document and, for each character, the position right after it, with the line end that separates two
 * textblocks (the caret at the start of a block is after it): the text the rich view shows, as `Node.textBetween()` gives it.
 */
export const textIndex = (doc: Node): { text: string; positions: number[] } => {
  let text = '';
  const positions: number[] = [];
  let first = true;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return !node.isLeaf;
    if (!first) {
      text += '\n';
      positions.push(pos + 1);
    }
    first = false;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        const value = child.text as string;
        for (let index = 0; index < value.length; index++) {
          text += value[index];
          positions.push(start + index + 1);
        }
      } else {
        const leaf = (child.type.spec.leafText as ((node: Node) => string) | undefined)?.(child) ?? '';
        for (const character of leaf) {
          text += character;
          positions.push(start + child.nodeSize);
        }
      }
    });
    return false;
  });
  return { text, positions };
};

/** The offsets tried around one where the sentinel would change the reading, nearest first: past a delimiter or a line prefix. */
const NEARBY = [0, 1, -1, 2, -2, 3, 4];

/** A private-use character that is in neither string: the sentinel. */
export const sentinelFor = (source: string, doc: Node): string | undefined => {
  const text = doc.textContent;
  for (let code = 0xe000; code < 0xe010; code++) {
    const character = String.fromCharCode(code);
    if (!source.includes(character) && !text.includes(character)) return character;
  }
  return undefined;
};

/** The position of the sentinel in the text of a document. */
const find = (doc: Node, sentinel: string): number | undefined => {
  let found: number | undefined;
  doc.descendants((node, pos) => {
    const index = node.isText ? (node.text as string).indexOf(sentinel) : -1;
    if (index >= 0) found ??= pos + index;
    return found === undefined;
  });
  return found;
};

/**
 * The position of the document that is at an offset of its source: where the sentinel put there lands, when the document read
 * with it is the document itself but for the sentinel. `undefined` where it is not (inside markup, a URL).
 */
const positionAt = (doc: Node, source: string, offset: number, sentinel: string, access: SourceAccess): number | undefined => {
  try {
    const marked = access.read(source.slice(0, offset) + sentinel + source.slice(offset));
    const position = find(marked, sentinel);
    if (position === undefined) return undefined;
    return new Transform(marked).delete(position, position + 1).doc.eq(doc) ? position : undefined;
  } catch {
    return undefined;
  }
};

/** The document as its type writes it, with the sentinel at a position; `undefined` where text cannot go there. */
const writeMarked = (doc: Node, position: number, sentinel: string, access: SourceAccess): string | undefined => {
  try {
    const $position = doc.resolve(position);
    if (!$position.parent.inlineContent) return undefined;
    return access.write(new Transform(doc).insert(position, doc.type.schema.text(sentinel, $position.marks())).doc);
  } catch {
    return undefined;
  }
};

/** The offset of the source that is at a position of its document. */
const offsetAt = (doc: Node, position: number, source: string, sentinel: string | undefined, access: SourceAccess): number => {
  const before = doc.textBetween(0, position, '\n');
  const forward = offsetAfterText(source, before);
  if (sentinel === undefined) return forward;
  const written = writeMarked(doc, position, sentinel, access);
  const mark = written?.indexOf(sentinel) ?? -1;
  // The source is what the type writes (the common case): the sentinel says where.
  if (written !== undefined && mark >= 0 && written.slice(0, mark) + written.slice(mark + 1) === source) return mark;
  // A source written another way: the likely places, each checked by reading the source with the sentinel there.
  const after = doc.textBetween(position, doc.content.size, '\n');
  const candidates = new Set<number>();
  const near = written !== undefined && mark >= 0 ? offsetByContext(source, written, mark) : undefined;
  if (near !== undefined) candidates.add(near);
  candidates.add(forward);
  candidates.add(offsetBeforeText(source, after));
  for (const candidate of candidates) if (positionAt(doc, source, candidate, sentinel, access) === position) return candidate;
  return near ?? forward;
};

/** The offsets of the source for the ends of a selection of its document. */
export const sourceOffsetsAt = (doc: Node, selection: { anchor: number; head: number }, source: string, access: SourceAccess): { anchor: number; head: number } => {
  const sentinel = sentinelFor(source, doc);
  const anchor = offsetAt(doc, selection.anchor, source, sentinel, access);
  return { anchor, head: selection.head === selection.anchor ? anchor : offsetAt(doc, selection.head, source, sentinel, access) };
};

/**
 * The positions of a document for two offsets of its source. `text` and `positions` are the text of the document and the
 * position after each of its characters, for the places no sentinel can tell; `start` is the position before any text.
 */
export const positionsAt = (
  doc: Node,
  offsets: { anchor: number; head: number },
  source: string,
  access: SourceAccess,
  { text, positions, start }: { text: string; positions: readonly number[]; start: number },
): { anchor: number; head: number } => {
  const sentinel = sentinelFor(source, doc);
  const at = (offset: number) => {
    if (sentinel !== undefined) {
      for (const shift of NEARBY) {
        const near = offset + shift;
        if (near < 0 || near > source.length) continue;
        const position = positionAt(doc, source, near, sentinel, access);
        if (position !== undefined) return position;
      }
    }
    const found = matchedBefore(source, offset, text);
    return found === 0 ? start : positions[found - 1];
  };
  const anchor = at(offsets.anchor);
  return { anchor, head: offsets.head === offsets.anchor ? anchor : at(offsets.head) };
};

/**
 * The place of a position in the document that takes the place of another (`setValue()` with `keepSelection`): the same place
 * before the first difference and after the last one; between them, where the text around it is found, else the end of what changed.
 */
export const samePlace = (before: Node, after: Node, position: number): number => {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end || position <= start) return Math.min(position, after.content.size);
  // Repeated text can be counted from both ends.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const [changed, written] = [end.a + overlap, end.b + overlap];
  if (position >= changed) return position + written - changed;
  const old = textIndex(before);
  const offset = old.positions.filter(place => place <= position).length;
  const next = textIndex(after);
  // `offsetByContext()` takes the text with one more character at the offset.
  const found = offsetByContext(next.text, `${old.text.slice(0, offset)}\ue000${old.text.slice(offset)}`, offset);
  return found === undefined ? written : Math.min(Math.max(start, found ? next.positions[found - 1] : 0), written);
};

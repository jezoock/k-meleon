// The selected text as a value of its type, and a value in the place of a range (`getSelectedValue()`, `replaceSelection()` of
// `<km-editor>`). Both go through the reader and the writer of the type, as a value and a copy do. Reading checks itself: the value
// it gives is one that, put back in the place of the text it was read from, changes nothing, wherever the syntax has one.

import { Fragment, Slice } from 'prosemirror-model';
import type { Node, NodeType, ResolvedPos } from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { sentinelFor } from './caret';
import type { SourceAccess } from './caret';

/** Where a value goes: the line its start goes in, and whether its end goes in the same line. A type may read it by that (what a character says). */
export interface ValuePlace {
  line: Node;
  within: boolean;
}

/** How the type reads and writes. */
export interface ValueAccess extends SourceAccess {
  read(source: string, into?: ValuePlace): Node;
}

/** A part of a document: two positions. */
export interface DocumentRange {
  from: number;
  to: number;
}

/** The value of a part of a document, and the part it stands for: without the spaces around it that the syntax cannot hold at the ends of a value. */
export interface PartValue extends DocumentRange {
  value: string;
  /** Whether there is nothing but spaces and empty lines: the value is them, which no syntax reads. */
  blank: boolean;
}

const isCode = (node: Node) => !!node.type.spec.code;

// Putting a value in

/** Whether a block read from a value goes on with the block that is there: of the same type, or a line of text (a default block) at a line. */
const continues = (read: Node | null | undefined, there: Node | undefined, line: NodeType): boolean =>
  !!read && !!there && (read.type === there.type || (read.type === line && there.isTextblock && !isCode(there)));

/**
 * One end of blocks that take the place of a range: the content with this end open as deep as the document is there, and where
 * the range then ends. At each level, from `base` down, the block read goes on with the one that is there; a block that the range
 * covers from end to end gives its place; anywhere else what is left of the block that is there stays a block of its own (an empty
 * copy of it at the end of the content opens it). `splits`: both ends are in one line, so what follows the range is of the blocks.
 */
const openEnd = (content: Fragment, $end: ResolvedPos, base: number, side: -1 | 1, line: NodeType, covers: (depth: number) => boolean, splits = false) => {
  /** Whether nothing of the block at this depth is outside the range on this side. */
  const atEdge = (depth: number) => $end.pos === (side < 0 ? $end.start(depth) + $end.depth - depth : $end.end(depth) - $end.depth + depth);
  let open = $end.depth;
  let shells = 0;
  const opened = (blocks: Fragment, depth: number): Fragment => {
    if (depth > $end.depth) return blocks;
    const there = $end.node(depth);
    // An item that starts with a nested list, written with an empty line before it where the syntax wants one: the list goes on.
    const [first] = blocks.content;
    const filled = side < 0 && !there.isTextblock && blocks.childCount > 1 && first.type === line && !first.content.size && blocks.child(1).type === there.type;
    const fragment = filled ? blocks.cut(first.nodeSize) : blocks;
    const read = side < 0 ? fragment.firstChild : fragment.lastChild;
    const goesOn = continues(read, there, line) && !shells;
    // A line of text in a block of another kind keeps the kind of that block, even where the range covers it.
    if (atEdge(depth) && (!goesOn || (covers(depth) && read?.type === there.type))) {
      open = depth - 1;
      return fragment;
    }
    if (goesOn && read) {
      const inner = opened(read.content, depth + 1);
      // What is left of the block that is there stays what it is: ProseMirror keeps the markup of the document at the start, of the content at the end.
      const kept = side > 0 && !splits ? there.copy(inner) : read.copy(inner);
      return fragment.replaceChild(side < 0 ? 0 : fragment.childCount - 1, kept);
    }
    shells++;
    const shell = there.copy(opened(Fragment.empty, depth + 1));
    return side < 0 ? fragment.addToStart(shell) : fragment.addToEnd(shell);
  };
  const result = opened(content, base + 1);
  return { content: result, open: open - base, shells, position: open === $end.depth ? $end.pos : side < 0 ? $end.before(open + 1) : $end.after(open + 1) };
};

/** Puts blocks in the place of a range, at the depth where they go on best with what is there; `undefined`, changing nothing, where they cannot go. */
const placeBlocks = (tr: Transform, { from, to }: DocumentRange, blocks: Fragment, line: NodeType): DocumentRange | undefined => {
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  const shared = $from.sharedDepth(to);
  const sameLine = $from.sameParent($to) && $from.parent.isTextblock;
  const covers = (depth: number) => {
    if (depth > shared) return true;
    return from === $from.start(depth) + $from.depth - depth && to === $to.end(depth) - $to.depth + depth;
  };
  const depths: number[] = [];
  for (let depth = shared; depth >= 0; depth--) if (!$from.node(depth).inlineContent) depths.push(depth);
  const goesOn = (depth: number) =>
    (depth < $from.depth && continues(blocks.firstChild, $from.node(depth + 1), line)) || (depth < $to.depth && continues(blocks.lastChild, $to.node(depth + 1), line));
  for (const base of [...depths.filter(goesOn), ...depths.filter(depth => !goesOn(depth))]) {
    const start = openEnd(blocks, $from, base, -1, line, covers);
    const end = openEnd(start.content, $to, base, 1, line, covers, sameLine);
    try {
      const size = end.content.size - start.open - end.open;
      if (tr.maybeStep(new ReplaceStep(start.position, end.position, new Slice(end.content, start.open, end.open))).failed) continue;
      return { from: start.position + start.shells, to: start.position + size - end.shells };
    } catch {
      // Content that this place does not allow: the next one.
    }
  }
  return undefined;
};

/**
 * Puts a value in the place of a range: in a code block, its text as it is; one line of text in the line that is there; blocks as
 * blocks, whose first and last lines go on with the text around where they are of its kind. Gives where it went; `undefined`,
 * changing nothing, where the document cannot hold it.
 */
export const placeValue = (tr: Transform, range: DocumentRange, value: string, read: ValueAccess['read'], line: NodeType): DocumentRange | undefined => {
  const { from, to } = range;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  const { schema } = tr.doc.type;
  const sameParent = $from.sameParent($to);
  const text = value.replace(/\r\n?/g, '\n');
  // Raw text, and spaces in a line (no value of a syntax is only spaces).
  if (sameParent && $from.parent.isTextblock && text && (isCode($from.parent) || /^[^\S\n]+$/.test(text))) {
    tr.replaceWith(from, to, schema.text(text, isCode($from.parent) ? null : $from.marks()));
    return { from, to: from + text.length };
  }
  const document = value ? read(value, $from.parent.isTextblock ? { line: $from.parent, within: sameParent } : undefined) : undefined;
  const only = document?.childCount === 1 ? (document.firstChild as Node) : undefined;
  // Nothing: the text goes, as with the Delete key.
  if (!document || (only?.type === line && !only.content.size)) {
    tr.deleteRange(from, to);
    const at = tr.mapping.map(to);
    return { from: at, to: at };
  }
  if (only?.isTextblock && !isCode(only) && $from.parent.isTextblock && $to.parent.isTextblock && (only.type === line || (sameParent && only.type === $from.parent.type))) {
    const size = tr.doc.content.size;
    tr.replace(from, to, new Slice(document.content, 1, 1));
    return { from, to: to + tr.doc.content.size - size };
  }
  return placeBlocks(tr, range, document.content, line);
};

// Reading a part

/** Whether the writer of a type can write a piece of a line that its reader reads alone: not RTF, whose values are whole documents. By type of document. */
const pieces = new WeakMap<NodeType, boolean>();

const writesPieces = (access: ValueAccess, line: NodeType): boolean => {
  const known = pieces.get(line);
  if (known !== undefined) return known;
  const { schema } = line;
  const sentinel = '\ue000';
  const mark = Object.values(schema.marks).find(type => line.allowsMarkType(type) && Object.values(type.spec.attrs ?? {}).every(attr => 'default' in attr));
  const document = schema.topNodeType.create(null, line.create(null, schema.text(sentinel, mark && [mark.create()])));
  const plain = schema.topNodeType.create(null, line.create(null, schema.text(sentinel)));
  const written = access.write(plain);
  let result = written === sentinel;
  if (!result && mark) {
    // What is around the text of a line is not of the piece: a piece with a mark says whether the reader knows it without.
    const [before, after] = written.split(sentinel);
    const marked = access.write(document);
    result = marked.startsWith(before) && marked.endsWith(after) && access.read(marked.slice(before.length, marked.length - after.length)).eq(document);
  }
  pieces.set(line, result);
  return result;
};

/** The part of a range between the first and the last thing that is not a space, a line break or an empty line; `undefined` where there is none. Code is kept whole. */
const withoutSpaces = (doc: Node, { from, to }: DocumentRange): DocumentRange | undefined => {
  let start: number | undefined;
  let end = to;
  const keep = (first: number, last: number) => {
    start ??= Math.max(from, first);
    end = Math.min(to, last);
  };
  doc.nodesBetween(from, to, (node, position) => {
    if (node.isTextblock && isCode(node) && node.content.size) {
      keep(position + 1, position + 1 + node.content.size);
      return false;
    }
    if (node.isText) {
      const offset = Math.max(0, from - position);
      const text = (node.text as string).slice(offset, to - position);
      const lead = text.search(/\S/);
      if (lead >= 0) keep(position + offset + lead, position + offset + text.trimEnd().length);
    } else if (node.isLeaf && !node.isTextblock && node.type.spec.leafText?.(node) !== '\n') {
      keep(position, position + node.nodeSize);
    }
    return true;
  });
  return start === undefined || start >= end ? undefined : { from: start, to: end };
};

/** Whether a block holds one kind of blocks only, which are nothing without it: a list and its items, a table and its rows; or a line. */
const isListLike = ({ contentMatch, inlineContent }: NodeType, line: NodeType) => inlineContent || (contentMatch.edgeCount === 1 && contentMatch.edge(0).type !== line);

/** The values that may stand for a part of a document, the one a person would expect first. */
function* valuesOf(doc: Node, { from, to }: DocumentRange, access: ValueAccess, line: NodeType): Generator<string> {
  const $from = doc.resolve(from);
  const top = doc.type;
  if ($from.sameParent(doc.resolve(to)) && $from.parent.isTextblock) {
    if (isCode($from.parent)) {
      yield doc.textBetween(from, to);
      return;
    }
    // A part of a line: its text, without what says which block it is in. The syntax writes it between two sentinels, which keep what it says of a line out of it.
    const content = $from.parent.content.cut($from.parentOffset, $from.parentOffset + to - from);
    const sentinel = writesPieces(access, line) ? sentinelFor('', doc) : undefined;
    if (sentinel) {
      const mark = Fragment.from(top.schema.text(sentinel));
      const written = access.write(top.create(null, line.create(null, mark.append(content).append(mark))));
      yield written.slice(written.indexOf(sentinel) + 1, written.lastIndexOf(sentinel));
    }
    yield access.write(top.create(null, line.create(null, content)));
    return;
  }
  // Blocks: without the blocks around all of them (a quote), as deep as a document can hold them (the items of a list keep their list).
  for (let depth = $from.sharedDepth(to); depth >= 0; depth--) {
    const start = $from.start(depth);
    const content = $from.node(depth).content.cut(from - start, to - start);
    if (depth && (isListLike($from.node(depth).type, line) || !top.validContent(content))) continue;
    yield access.write(top.create(null, content));
    return;
  }
}

/**
 * A part of a document as a value of its type. Where the value of the part does not read back as it (a syntax drops the spaces at the
 * ends of a line, and an empty line), it is that of the part without the spaces at its ends, which are then not of the part.
 */
export const partValue = (doc: Node, range: DocumentRange, access: ValueAccess, line: NodeType): PartValue => {
  const changesNothing = (part: DocumentRange, value: string): boolean => {
    try {
      const tr = new Transform(doc);
      return !!placeValue(tr, part, value, access.read, line) && tr.doc.eq(doc);
    } catch {
      return false;
    }
  };
  const inner = withoutSpaces(doc, range);
  // Only spaces: they are the value.
  if (!inner) return { ...range, value: doc.textBetween(range.from, range.to, '\n'), blank: true };
  let last = '';
  for (const part of inner.from === range.from && inner.to === range.to ? [inner] : [range, inner]) {
    for (const value of valuesOf(doc, part, access, line)) {
      if (changesNothing(part, value)) return { from: part.from, to: part.to, value, blank: false };
      last = value;
    }
  }
  // A text that the syntax cannot write: the value is what a copy of it is.
  return { ...inner, value: last, blank: false };
};

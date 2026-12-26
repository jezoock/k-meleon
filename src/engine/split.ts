// A content split in two at its caret, for a host that makes a block of each part (the block builder, Enter in the middle of a
// text). The split is one of the document (its slices), never of the string: each part is then written by the type, so that its
// escapes and its marks are right in both values.

import { Fragment } from 'prosemirror-model';
import type { Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { SOFT_BREAK } from '../core/vocabulary';

/** Whether a textblock of the document, not code, holds both ends of a selection: what can be split there. */
export const isSplittable = (doc: Node, from: number, to: number): boolean => {
  const $from = doc.resolve(from);
  return $from.depth === 1 && $from.parent.inlineContent && !$from.parent.type.spec.code && $from.sameParent(doc.resolve(to));
};

/** A line break, of the source or typed: a part cannot start nor end with one, as an empty line its value would not keep. */
const isBreak = (node: Node | null): boolean => !!node && (node.type.name === 'hardBreak' || node.type.name === SOFT_BREAK);

/** A space or a tab beside the caret, on the side given: what a syntax that keeps none at the ends of a block drops. */
const isSpace = (node: Node | null, side: 'before' | 'after'): boolean => !!node?.isText && (side === 'before' ? /[ \t]$/ : /^[ \t]/).test(node.text as string);

/**
 * The two documents a splittable selection gives: what is before it and what is after it, the selection itself removed. Where the
 * caret is at an end of a textblock that has another beside it, the parts are whole textblocks, with no empty one left over.
 * `trim` also takes the spaces around the caret away.
 */
export const splitDocument = (doc: Node, from: number, to: number, trim = false): { before: Node; after: Node } | undefined => {
  if (!isSplittable(doc, from, to)) return undefined;
  const tr = new Transform(doc);
  if (from < to) tr.delete(from, to);
  let caret = from;
  const goes = (node: Node | null, side: 'before' | 'after') => isBreak(node) || (trim && isSpace(node, side));
  while (goes(tr.doc.resolve(caret).nodeAfter, 'after')) tr.delete(caret, caret + 1);
  while (goes(tr.doc.resolve(caret).nodeBefore, 'before')) tr.delete(--caret, caret + 1);
  const $caret = tr.doc.resolve(caret);
  const index = $caret.index(0);
  if ($caret.parentOffset === 0 && index > 0) caret = $caret.before();
  else if ($caret.parentOffset === $caret.parent.content.size && index < tr.doc.childCount - 1) caret = $caret.after();
  const { type, attrs, content } = tr.doc;
  // An end of the content: that part is empty, not a textblock of the type of the caret with nothing in it.
  const nothing = () => type.createAndFill(attrs, Fragment.empty) as Node;
  return {
    before: caret <= 1 ? nothing() : tr.doc.cut(0, caret),
    after: caret >= content.size - 1 ? nothing() : tr.doc.cut(caret),
  };
};

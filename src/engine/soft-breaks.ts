// Enter next to a soft break (a line end of the source, shown as a line of the rich view): a block cannot start or end with
// one, as it would be an empty line that the value cannot keep, so the soft break is where the block splits.

import { EditorState } from 'prosemirror-state';
import type { Command, Transaction } from 'prosemirror-state';
import { SOFT_BREAK } from '../core/vocabulary';
import { appendTransaction } from './operations';

/** Enter next to a soft break: it goes, and `split` (what Enter does) applies at the caret it leaves, as one step. */
export const splitAtSoftBreak =
  (split: Command): Command =>
  (state, dispatch, view) => {
    const type = state.schema.nodes[SOFT_BREAK];
    if (!type) return false;
    const tr = state.tr;
    if (!tr.selection.empty) tr.deleteSelection();
    const { $from } = tr.selection;
    const before = $from.nodeBefore?.type === type;
    const after = $from.nodeAfter?.type === type;
    if (!before && !after) return false;
    if (after) tr.delete($from.pos, $from.pos + 1);
    if (before) tr.delete($from.pos - 1, $from.pos);
    const next = EditorState.create({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks });
    let done: Transaction | undefined;
    if (!split(next, transaction => (done = transaction), view) || !done) return false;
    appendTransaction(tr, done);
    dispatch?.(tr.scrollIntoView());
    return true;
  };

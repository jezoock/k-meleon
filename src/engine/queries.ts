// State queries (`StateQuery`): tests of the editor state as data, for `isActive` and `isEnabled`. They read the ProseMirror
// state, so they belong to the engine; a command or a toolbar only ever sees their result.

import type { Attrs as PmAttrs } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { Attrs, CommandSpec, StateQuery } from '../core';

/** Whether the attributes of a node or mark hold the expected values (the ones the query names; the others are free). */
const attrsMatch = (actual: PmAttrs, expected: Attrs | undefined): boolean =>
  !expected || Object.entries(expected).every(([name, value]) => JSON.stringify(actual[name] ?? null) === JSON.stringify(value ?? null));

/**
 * Whether a state query holds at the selection:
 * - `mark`: a caret has it (stored marks first), a range has it on all its text;
 * - `block`: the textblock of the caret (`head`) is of this type;
 * - `within`: the textblock of the caret, or one of its ancestors, is of this type.
 * A name the schema does not have never holds.
 */
export const matchesQuery = (state: EditorState, query: StateQuery): boolean => {
  const { selection, schema } = state;
  if ('mark' in query) {
    const type = schema.marks[query.mark];
    if (!type) return false;
    const has = (marks: readonly { type: unknown; attrs: PmAttrs }[]) => marks.some(mark => mark.type === type && attrsMatch(mark.attrs, query.attrs));
    if (selection.empty) return has(state.storedMarks ?? selection.$from.marks());
    let text = false;
    let everywhere = true;
    state.doc.nodesBetween(selection.from, selection.to, node => {
      if (node.isText) {
        text = true;
        if (!has(node.marks)) everywhere = false;
      }
    });
    return text && everywhere;
  }
  const { $head } = selection;
  const name = 'block' in query ? query.block : query.within;
  if ('block' in query) return $head.parent.type.name === name && attrsMatch($head.parent.attrs, query.attrs);
  for (let depth = $head.depth; depth >= 0; depth--) {
    const node = $head.node(depth);
    if (node.type.name === name && attrsMatch(node.attrs, query.attrs)) return true;
  }
  return false;
};

/**
 * The state query that says whether a command is on: its `isActive`, or, by default, the one its single toggle operation
 * implies (`toggleMark` → `mark`, `toggleBlock` → `block`, `toggleWrap` → `within`). A function (`isActive` as code) is not
 * supported yet, so it is no query; `undefined` for a command that is not a toggle.
 */
export const activeQuery = (spec: CommandSpec): StateQuery | undefined => {
  if (spec.isActive) return typeof spec.isActive === 'function' ? undefined : spec.isActive;
  if (typeof spec.run === 'function' || spec.run.length !== 1) return undefined;
  const [operation] = spec.run;
  switch (operation.op) {
    case 'toggleMark':
      return { mark: operation.mark, ...(operation.attrs ? { attrs: operation.attrs } : {}) };
    case 'toggleBlock':
      return { block: operation.block, ...(operation.attrs ? { attrs: operation.attrs } : {}) };
    case 'toggleWrap':
      return { within: operation.block, ...(operation.attrs ? { attrs: operation.attrs } : {}) };
    default:
      return undefined;
  }
};

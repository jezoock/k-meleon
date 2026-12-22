// State queries (`StateQuery`): tests of the editor state as data, for `isActive` and `isEnabled`. They read the ProseMirror
// state, so they belong to the engine; a command or a toolbar only ever sees their result.

import type { Attrs as PmAttrs, Mark, Node } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { Attrs, CommandSpec, StateQuery } from '../core';

/** What a query reads: a state, or a transaction under way (a command function's edits so far). */
export type QueryState = Pick<EditorState, 'doc' | 'selection' | 'storedMarks'>;

/** Whether the attributes of a node or mark hold the expected values (the ones the query names; the others are free). */
const attrsMatch = (actual: PmAttrs, expected: Attrs | undefined): boolean =>
  !expected || Object.entries(expected).every(([name, value]) => JSON.stringify(actual[name] ?? null) === JSON.stringify(value ?? null));

/**
 * Whether a state query holds at the selection:
 * - `mark`: a caret has it (stored marks first), a range has it on all its text (as `toggleMark` sees it: text where the mark
 *   is not allowed, and text of spaces only, do not count, unless the range holds nothing else);
 * - `block`: the textblock of the caret (`head`) is of this type;
 * - `within`: the textblock of the caret, or one of its ancestors, is of this type.
 * A name the schema does not have never holds.
 */
export const matchesQuery = (state: QueryState, query: StateQuery): boolean => {
  const { selection } = state;
  if ('mark' in query) {
    const type = state.doc.type.schema.marks[query.mark];
    if (!type) return false;
    const has = (marks: readonly { type: unknown; attrs: PmAttrs }[]) => marks.some(mark => mark.type === type && attrsMatch(mark.attrs, query.attrs));
    if (selection.empty) return has(state.storedMarks ?? selection.$from.marks());
    // The selected text: whether it has the mark, and whether it counts (the mark is allowed there, it is not only spaces).
    const parts: { marked: boolean; counts: boolean }[] = [];
    for (const { $from, $to } of selection.ranges) {
      state.doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
        if (!node.isInline) return;
        const blank = node.isText && !/\S/.test(node.textBetween(Math.max(0, $from.pos - pos), Math.min(node.nodeSize, $to.pos - pos)));
        parts.push({ marked: has(node.marks), counts: !!parent?.type.allowsMarkType(type) && !blank });
      });
    }
    const counted = parts.filter(part => part.counts);
    return parts.length > 0 && (counted.length ? counted : parts).every(part => part.marked);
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
 * The blocks a `toggleAttr` operation switches: the innermost block of the type around each selected textblock, without those
 * whose attribute is `null`, unless `off` is `null`.
 */
export const attrTargets = (state: QueryState, block: string, attr: string, off: unknown): { node: Node; pos: number }[] => {
  const type = state.doc.type.schema.nodes[block];
  if (!type?.spec.attrs?.[attr]) return [];
  const found = new Map<number, Node>();
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return true;
      const $pos = state.doc.resolve(pos);
      let depth = $pos.depth;
      while (depth > 0 && $pos.node(depth).type !== type) depth--;
      if (depth > 0) found.set($pos.before(depth), $pos.node(depth));
      return false;
    });
  }
  return [...found].map(([pos, node]) => ({ pos, node })).filter(({ node }) => off === null || node.attrs[attr] !== null);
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

/**
 * The first mark of this name at the selection, with its attributes: at a caret, the one of the text around it (a caret at the edge of
 * a link is in it, as the run `extend` acts on); on a range, the one of the first text that has it. `undefined` when there is none.
 */
export const markAtSelection = (state: QueryState, name: string): Mark | undefined => {
  const type = state.doc.type.schema.marks[name];
  if (!type) return undefined;
  const { selection } = state;
  if (!selection.empty) {
    let found: Mark | undefined;
    for (const { $from, $to } of selection.ranges) {
      state.doc.nodesBetween($from.pos, $to.pos, node => {
        if (!found && node.isInline) found = type.isInSet(node.marks) ?? undefined;
        return !found;
      });
    }
    return found;
  }
  const { $from } = selection;
  const around = [$from.nodeAfter, $from.textOffset === 0 ? $from.nodeBefore : null];
  return around.map(node => (node ? type.isInSet(node.marks) : undefined)).find(mark => !!mark) ?? undefined;
};

// The declarative edit operations of the contracts (`EditOperation`), applied to one ProseMirror transaction: text and
// nodes (KM-03), marks, block types, wrapping and lifting, attributes (KM-10). Where ProseMirror has the command
// (`toggleMark`, `setBlockType`, `wrapInList`, `liftListItem`…), it runs on a state of the transaction so far, and its
// steps are added to the transaction: the operations of a command stay one transaction, one undo step.

import { Fragment, NodeRange, Slice } from 'prosemirror-model';
import type { Mark, MarkType, Node, NodeType, ResolvedPos, Schema } from 'prosemirror-model';
import { setBlockType, toggleMark } from 'prosemirror-commands';
import { liftListItem as liftOutOfList, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState, Selection, TextSelection } from 'prosemirror-state';
import type { Command, Transaction } from 'prosemirror-state';
import { ReplaceAroundStep, canJoin, canSplit, findWrapping, liftTarget } from 'prosemirror-transform';
import type { Attrs, CommandArgs, EditOperation, KmNode, Position } from '../core';
import { SOFT_BREAK } from '../core/vocabulary';
import { hasLineEnd, linesSlice, nodesSlice } from './lines';
import { attrTargets } from './queries';

/**
 * Inserts text between two positions of a textblock. Outside `code` blocks, its line ends separate blocks: one default
 * block per line, as a value with these lines reads.
 */
const insertText = (tr: Transaction, text: string, from: number, to: number) => {
  const $from = tr.doc.resolve(from);
  if (!hasLineEnd(text) || $from.parent.type.spec.code) {
    tr.insertText(text, from, to);
    return;
  }
  tr.replace(from, to, linesSlice(tr.doc.type.schema, text, tr.storedMarks ?? $from.marks()));
};

/**
 * A line break atom (a hard break) inserted at a caret before a soft break takes its place, as a soft break after a line
 * break is an empty line. `false`, changing nothing, anywhere else.
 */
const replaceSoftBreak = (tr: Transaction, node: Node): boolean => {
  const soft = tr.doc.type.schema.nodes[SOFT_BREAK];
  const { empty, $from } = tr.selection;
  if (!soft || node.type === soft || !empty || $from.nodeAfter?.type !== soft || node.type.spec.leafText?.(node) !== '\n') return false;
  tr.replaceWith($from.pos, $from.pos + 1, node);
  tr.setSelection(Selection.near(tr.doc.resolve($from.pos + node.nodeSize)));
  return true;
};

/**
 * The soft breaks of the selected textblocks that are about to become code, as line breaks: ProseMirror turns its line break
 * atom into a line end of the code, and removes any other atom.
 */
const softBreaksToLineBreaks = (tr: Transaction, code: NodeType): void => {
  const { schema } = tr.doc.type;
  const soft = schema.nodes[SOFT_BREAK];
  if (!soft || !code.spec.code) return;
  const found: number[] = [];
  for (const { $from, $to } of tr.selection.ranges) {
    tr.doc.nodesBetween($from.pos, $to.pos, (node, position) => {
      if (!node.isTextblock) return true;
      node.forEach((child, offset) => {
        if (child.type === soft) found.push(position + 1 + offset);
      });
      return false;
    });
  }
  // From the end, so that the positions before stay true.
  const lineBreak = schema.linebreakReplacement;
  for (const position of found.reverse()) tr.replaceWith(position, position + 1, lineBreak ? lineBreak.create() : schema.text('\n'));
};

/** The attributes of an operation, overridden by the arguments of the command. */
const withArgs = (attrs: Attrs | undefined, args: CommandArgs | undefined): Attrs | null => (attrs || args ? { ...attrs, ...args } : null);

/** A node of the schema from its JSON, or `undefined` when the schema does not allow it. */
const nodeFromJSON = (schema: Schema, json: KmNode): Node | undefined => {
  try {
    const node = schema.nodeFromJSON(json);
    node.check();
    return node;
  } catch {
    return undefined;
  }
};

/**
 * A position of the document the command started from, mapped through the operations applied before it; `undefined`
 * when it is outside the document.
 */
const mapPosition = (tr: Transaction, position: Position | undefined, start: Node): number | undefined => {
  if (position === undefined) return undefined;
  if (!Number.isInteger(position) || position < 0 || position > start.content.size) return undefined;
  return tr.mapping.map(position);
};

/** A new transaction from the state a transaction has reached (its document, selection and stored marks). */
export const transactionFrom = (tr: Transaction): Transaction => EditorState.create({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks }).tr;

/** Adds to a transaction what a transaction made from it (`transactionFrom()`) did: its steps, selection and stored marks. */
export const appendTransaction = (tr: Transaction, done: Transaction): void => {
  for (const step of done.steps) tr.step(step);
  if (done.selectionSet) tr.setSelection(Selection.fromJSON(tr.doc, done.selection.toJSON()));
  if (done.storedMarksSet) tr.setStoredMarks(done.storedMarks);
};

/**
 * Runs a ProseMirror command on the state the transaction has reached, and adds what it does to the transaction. `false`,
 * adding nothing, when it does not apply.
 */
const runCommand = (tr: Transaction, command: Command): boolean => {
  let result: Transaction | undefined;
  const state = EditorState.create({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks });
  if (!command(state, transaction => (result = transaction))) return false;
  if (result) appendTransaction(tr, result);
  return true;
};

/** The default block of a schema: the block the document is filled with (the engine's schema puts it first). */
const defaultBlock = (schema: Schema): NodeType => schema.topNodeType.contentMatch.defaultType as NodeType;

/** Whether the attributes of a node hold the values given (the others are free). */
const attrsMatch = (node: Node, attrs: Attrs | null): boolean =>
  !attrs || Object.entries(attrs).every(([name, value]) => JSON.stringify(node.attrs[name] ?? null) === JSON.stringify(value ?? null));

/** The textblocks the selection touches. */
const selectedTextblocks = (tr: Transaction): Node[] => {
  const blocks: Node[] = [];
  for (const range of tr.selection.ranges) {
    tr.doc.nodesBetween(range.$from.pos, range.$to.pos, node => {
      if (node.isTextblock) blocks.push(node);
      return !node.isTextblock;
    });
  }
  return blocks;
};

/** Whether a node or mark can be made with these attributes (a link needs its `href`, a heading level must be allowed). */
const creatable = (type: MarkType | NodeType, attrs: Attrs | null): boolean => {
  try {
    type.create(attrs);
    return true;
  } catch {
    return false;
  }
};

/** Whether a mark is allowed somewhere in the selection (or at the caret). */
const markApplies = (tr: Transaction, type: MarkType): boolean => {
  const { empty, $from, ranges } = tr.selection;
  if (empty) return $from.parent.inlineContent && $from.parent.type.allowsMarkType(type);
  return ranges.some(({ $from: from, $to: to }) => {
    let applies = false;
    tr.doc.nodesBetween(from.pos, to.pos, node => {
      if (applies) return false;
      applies = node.inlineContent && node.type.allowsMarkType(type);
      return true;
    });
    return applies;
  });
};

/**
 * The run of text around a caret that has a mark of this type (the same attributes all along): its range, or `undefined` when the
 * caret is not in one. A caret at the edge of a run counts as in it, where the mark is not `inclusive` (a link) as where it is.
 */
const markRun = (tr: Transaction, type: MarkType): { from: number; to: number } | undefined => {
  const { $from } = tr.selection;
  const parent = $from.parent;
  if (!parent.inlineContent) return undefined;
  const index = $from.index();
  const around = [index < parent.childCount ? index : -1, index > 0 && $from.textOffset === 0 ? index - 1 : -1].filter(i => i >= 0);
  const found = around.map(i => ({ i, mark: type.isInSet(parent.child(i).marks) })).find(candidate => candidate.mark);
  if (!found?.mark) return undefined;
  const { mark } = found;
  const has = (i: number) => mark.isInSet(parent.child(i).marks);
  let first = found.i;
  let last = found.i;
  while (first > 0 && has(first - 1)) first--;
  while (last < parent.childCount - 1 && has(last + 1)) last++;
  const start = $from.start();
  let from = start;
  for (let i = 0; i < first; i++) from += parent.child(i).nodeSize;
  let to = from;
  for (let i = first; i <= last; i++) to += parent.child(i).nodeSize;
  return { from, to };
};

/** Inserts at the caret a text that has the mark, with the marks typed text would get; `false` without a text, or where the mark cannot be. */
const insertMarked = (tr: Transaction, mark: Mark, text: unknown): boolean => {
  const line = typeof text === 'string' ? text.replace(/[\r\n]+/g, ' ') : '';
  if (!line.trim()) return false;
  const marks = mark.addToSet(tr.storedMarks ?? tr.selection.$from.marks());
  // A mark that excludes it (inline code) is there.
  if (!mark.isInSet(marks)) return false;
  tr.replaceSelectionWith(tr.doc.type.schema.text(line, marks), false);
  return true;
};

/**
 * Adds a mark to the selection, or to what is typed next at a caret; with `extend`, to the whole run around the caret, and,
 * at a caret outside one, to the text `insert` gives (none: nothing).
 */
const addMark = (tr: Transaction, type: MarkType, attrs: Attrs | null, extend = false, insert?: unknown): boolean => {
  if (!markApplies(tr, type)) return false;
  const mark = type.create(attrs);
  if (extend && tr.selection.empty) {
    const run = markRun(tr, type);
    if (!run) return insertMarked(tr, mark, insert);
    tr.addMark(run.from, run.to, mark);
    return true;
  }
  if (tr.selection.empty) {
    tr.addStoredMark(mark);
    return true;
  }
  for (const { $from, $to } of tr.selection.ranges) tr.addMark($from.pos, $to.pos, mark);
  return true;
};

/** Removes a mark from the selection, or from what is typed next at a caret; `false` when it is not there. */
const removeMark = (tr: Transaction, type: MarkType, extend = false): boolean => {
  const { empty, $from, ranges } = tr.selection;
  if (empty && extend) {
    const run = markRun(tr, type);
    if (!run) return false;
    tr.removeMark(run.from, run.to, type);
    return true;
  }
  if (empty) {
    if (!type.isInSet(tr.storedMarks ?? $from.marks())) return false;
    tr.removeStoredMark(type);
    return true;
  }
  if (!ranges.some(({ $from: from, $to: to }) => tr.doc.rangeHasMark(from.pos, to.pos, type))) return false;
  for (const { $from: from, $to: to } of ranges) tr.removeMark(from.pos, to.pos, type);
  return true;
};

/** The item type of a list type (`listItem` for `bulletList`), or `undefined` for a block that is not a list. */
export const itemTypeOf = (type: NodeType): NodeType | undefined => {
  const item = type.contentMatch.defaultType;
  // A list holds one kind of block, which holds blocks: its items.
  if (!item || item.isTextblock || item.isLeaf || item.inlineContent || type.contentMatch.edgeCount !== 1) return undefined;
  return item;
};

/** The nearest ancestor of the selection that matches, with its depth. */
const ancestor = ($from: ResolvedPos, $to: ResolvedPos, matches: (node: Node, depth: number) => boolean): { node: Node; depth: number } | undefined => {
  for (let depth = $from.sharedDepth($to.pos); depth > 0; depth--) {
    const node = $from.node(depth);
    if (matches(node, depth)) return { node, depth };
  }
  return undefined;
};

/** The item type of the nearest list around a selection (around both its ends). */
const listItemAround = ($from: ResolvedPos, $to: ResolvedPos): NodeType | undefined => {
  for (let depth = $from.sharedDepth($to.pos); depth >= 0; depth--) {
    const item = itemTypeOf($from.node(depth).type);
    if (item) return item;
  }
  return undefined;
};

/**
 * Lifts the selected list items one level: out of a nested list into the list around it, else out of the list. Every block
 * being in the group `block`, an item may hold another item: ProseMirror's `liftListItem` would leave the items of a nested
 * list in the item around it, so the lift into the outer list is done here, as ProseMirror does it, to that list.
 */
const liftListItem =
  (itemType: NodeType): Command =>
  (state, dispatch) => {
    const { $from, $to } = state.selection;
    let range = $from.blockRange($to, node => node.childCount > 0 && node.firstChild?.type === itemType);
    if (!range) return false;
    if (range.depth < 2 || $from.node(range.depth - 1).type !== itemType) return liftOutOfList(itemType)(state, dispatch);
    const tr = state.tr;
    const { end } = range;
    const endOfList = range.$to.end(range.depth);
    if (end < endOfList) {
      // The items after the lifted ones go into the last of them, as a list.
      tr.step(new ReplaceAroundStep(end - 1, endOfList, end, endOfList, new Slice(Fragment.from(itemType.create(null, range.parent.copy())), 1, 0), 1, true));
      range = new NodeRange(tr.doc.resolve(range.$from.pos), tr.doc.resolve(endOfList), range.depth);
    }
    try {
      tr.lift(range, range.depth - 2);
      tr.doc.check();
    } catch {
      return false;
    }
    const $after = tr.doc.resolve(tr.mapping.map(end, -1) - 1);
    if (canJoin(tr.doc, $after.pos) && $after.nodeBefore?.type === $after.nodeAfter?.type) tr.join($after.pos);
    dispatch?.(tr);
    return true;
  };

/** Lifts the selected blocks out of a wrapper (the given one, else the one around them). */
const liftOut = (tr: Transaction, wrapper?: Node): boolean => {
  const { $from, $to } = tr.selection;
  const range = wrapper ? $from.blockRange($to, node => node === wrapper) : $from.blockRange($to);
  const target = range && liftTarget(range);
  if (!range || target === null || target === undefined) return false;
  tr.lift(range, target);
  return true;
};

/**
 * Wraps the selected blocks in a block: the innermost range of blocks around the selection that it can wrap (the first
 * paragraph of a list item cannot be quoted, as an item starts with a paragraph: the list is then).
 */
const wrap = (tr: Transaction, type: NodeType, attrs: Attrs | null): boolean => {
  const { $from, $to } = tr.selection;
  const innermost = $from.blockRange($to);
  if (!innermost) return false;
  for (let depth = innermost.depth; depth >= 0; depth--) {
    const range = depth === innermost.depth ? innermost : new NodeRange($from, $to, depth);
    const wrapping = findWrapping(range, type, attrs);
    if (wrapping) {
      tr.wrap(range, wrapping);
      return true;
    }
  }
  return false;
};

/**
 * Wraps the selected blocks in a block (a list, a blockquote), or lifts them out of it when they are in one already. A list
 * is the nearest one around the selection: in a list of another kind with the same items (a bullet list, for an ordered
 * one), that list changes kind; in a list of this kind, the items are lifted out of it (one level).
 */
const toggleWrap = (tr: Transaction, name: string, attrs: Attrs | null): boolean => {
  const type = tr.doc.type.schema.nodes[name];
  if (!type || type.isTextblock || type.isLeaf || type.isInline || type === tr.doc.type || !creatable(type, attrs)) return false;
  const { $from, $to } = tr.selection;
  const item = itemTypeOf(type);
  if (!item) {
    const within = ancestor($from, $to, node => node.type === type);
    return within ? liftOut(tr, within.node) : wrap(tr, type, attrs);
  }
  const list = ancestor($from, $to, node => itemTypeOf(node.type) === item);
  if (!list) return runCommand(tr, wrapInList(type, attrs));
  if (list.node.type === type) return runCommand(tr, liftListItem(item));
  try {
    tr.setNodeMarkup($from.before(list.depth), type, { ...list.node.attrs, ...attrs });
  } catch {
    return false;
  }
  return true;
};

/** Lifts the selected blocks out of the block around them: a list item out of its list (one level), else a wrapper. */
const lift = (tr: Transaction): boolean => {
  const item = listItemAround(tr.selection.$from, tr.selection.$to);
  return item ? runCommand(tr, liftListItem(item)) : liftOut(tr);
};

/**
 * Sets attributes of a block: the node at a position, else the nearest block around the selection that has all these
 * attributes (the textblock first). `false` when there is none, or when a value is not allowed.
 */
const setAttrs = (tr: Transaction, attrs: Attrs, at: number | undefined, positioned: boolean): boolean => {
  const names = Object.keys(attrs);
  const declares = (node: Node | null | undefined): node is Node => !!node && !node.isText && names.every(name => name in (node.type.spec.attrs ?? {}));
  let position: number | undefined;
  let node: Node | null | undefined;
  if (positioned) {
    node = at === undefined ? undefined : tr.doc.nodeAt(at);
    position = at;
  } else {
    const { $from } = tr.selection;
    const found = ancestor($from, $from, candidate => declares(candidate));
    node = found?.node;
    position = found && $from.before(found.depth);
  }
  if (!declares(node) || position === undefined) return false;
  const next = { ...node.attrs, ...attrs };
  try {
    node.type.create(next, node.content, node.marks).check();
    tr.setNodeMarkup(position, undefined, next);
  } catch {
    return false;
  }
  return true;
};

/** Applies one operation to a transaction; `false` when it does not apply (nothing is changed then). */
export const applyOperation = (tr: Transaction, operation: EditOperation, args: CommandArgs | undefined, start: Node): boolean => {
  const schema = tr.doc.type.schema;
  switch (operation.op) {
    case 'insertText': {
      const { $from, from, to } = tr.selection;
      if (!$from.parent.inlineContent) return false;
      insertText(tr, operation.text, from, to);
      return true;
    }
    case 'insertNode': {
      const node = nodeFromJSON(schema, operation.node);
      if (!node) return false;
      if (replaceSoftBreak(tr, node)) return true;
      const before = tr.steps.length;
      const slice = nodesSlice([node], tr.selection.$from.parent);
      // One node as ProseMirror places it (an atom in the text, a block after it); text on several lines as blocks.
      if (slice.content.childCount === 1 && slice.openStart === 0 && slice.content.firstChild === node) tr.replaceSelectionWith(node);
      else tr.replaceSelection(slice);
      return tr.steps.length > before;
    }
    case 'replace': {
      const from = operation.from === undefined ? tr.selection.from : mapPosition(tr, operation.from, start);
      const to = operation.to === undefined ? (operation.from === undefined ? tr.selection.to : from) : mapPosition(tr, operation.to, start);
      if (from === undefined || to === undefined || to < from) return false;
      if (typeof operation.content === 'string') {
        if (!tr.doc.resolve(from).parent.inlineContent) return false;
        insertText(tr, operation.content, from, to);
        return true;
      }
      const nodes = (operation.content as readonly KmNode[]).map(json => nodeFromJSON(schema, json));
      if (nodes.some(node => !node)) return false;
      const before = tr.steps.length;
      try {
        tr.replaceRange(from, to, nodesSlice(nodes as Node[], tr.doc.resolve(from).parent));
      } catch {
        return false;
      }
      return tr.steps.length > before || from === to;
    }
    case 'splitBlock': {
      if (!tr.selection.empty) tr.deleteSelection();
      const { $from } = tr.selection;
      if (!$from.parent.isTextblock) return false;
      const type = operation.block ? schema.nodes[operation.block] : undefined;
      if (operation.block && !type) return false;
      const types = type ? [{ type, attrs: withArgs(operation.attrs, args) }] : undefined;
      if (!canSplit(tr.doc, $from.pos, 1, types)) return false;
      tr.split($from.pos, 1, types);
      return true;
    }
    case 'select': {
      const anchor = mapPosition(tr, operation.anchor, start);
      const head = operation.head === undefined ? anchor : mapPosition(tr, operation.head, start);
      if (anchor === undefined || head === undefined) return false;
      tr.setSelection(TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)));
      return true;
    }
    case 'toggleMark':
    case 'addMark':
    case 'removeMark': {
      const type = schema.marks[operation.mark];
      if (!type) return false;
      if (operation.op === 'removeMark') return removeMark(tr, type, operation.extend);
      const attrs = withArgs(operation.attrs, args);
      if (!creatable(type, attrs)) return false;
      if (operation.op !== 'addMark') return runCommand(tr, toggleMark(type, attrs, { removeWhenPresent: false }));
      const { insert } = operation;
      // The text given, unless blank, else the fallback (the URL).
      const text = insert && [args?.[insert.text], args?.[insert.fallback]].find(value => typeof value === 'string' && value.trim() !== '');
      return addMark(tr, type, attrs, operation.extend, text);
    }
    case 'setBlock':
    case 'toggleBlock': {
      const type = schema.nodes[operation.block];
      const attrs = withArgs(operation.attrs, args);
      if (!type?.isTextblock || !creatable(type, attrs)) return false;
      // Toggled off where every selected textblock is that block already: the default block.
      const off = operation.op === 'toggleBlock' && selectedTextblocks(tr).every(node => node.type === type && attrsMatch(node, attrs));
      if (!off) softBreaksToLineBreaks(tr, type);
      return runCommand(tr, off ? setBlockType(defaultBlock(schema)) : setBlockType(type, attrs));
    }
    case 'toggleWrap':
      return toggleWrap(tr, operation.block, withArgs(operation.attrs, args));
    case 'lift':
      return lift(tr);
    case 'sink': {
      const item = listItemAround(tr.selection.$from, tr.selection.$to);
      return !!item && runCommand(tr, sinkListItem(item));
    }
    case 'toggleAttr': {
      const { block, attr, on, off, wrap: wrapper } = operation;
      // No block of the type to switch: the selection gets them first, then `on`.
      if (wrapper && !attrTargets(tr, block, attr, null).length) {
        if (!toggleWrap(tr, wrapper, null)) return false;
        const made = attrTargets(tr, block, attr, null);
        for (const { node, pos } of made) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: on });
        return made.length > 0;
      }
      const targets = attrTargets(tr, block, attr, off);
      const all = targets.every(({ node }) => node.attrs[attr] !== off);
      for (const { node, pos } of targets) {
        if (all || node.attrs[attr] === off) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: all ? off : on });
      }
      return targets.length > 0;
    }
    case 'setAttrs':
      return setAttrs(tr, { ...operation.attrs, ...args }, mapPosition(tr, operation.at, start), operation.at !== undefined);
    default:
      return false;
  }
};

/** Applies operations to a transaction, in order; `false` as soon as one does not apply (the transaction must then be dropped). */
export const applyOperations = (tr: Transaction, operations: readonly EditOperation[], args?: CommandArgs): boolean => {
  const start = tr.doc;
  return operations.every(operation => applyOperation(tr, operation, args, start));
};

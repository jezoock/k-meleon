// The declarative edit operations of the contracts (`EditOperation`), applied to one ProseMirror transaction. KM-03
// implements those plain text needs; the others (marks, block types, wrapping) throw `NotSupportedError` until the
// tasks of the text types that need them implement them.

import type { Node, Schema } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import type { Transaction } from 'prosemirror-state';
import { canSplit } from 'prosemirror-transform';
import type { Attrs, CommandArgs, EditOperation, KmNode, Position } from '../core';
import { NotSupportedError } from '../core/format';
import { hasLineEnd, linesSlice, nodesSlice } from './lines';

/** The operations that are not implemented yet. */
const UNSUPPORTED = new Set(['toggleMark', 'addMark', 'removeMark', 'setBlock', 'toggleBlock', 'toggleWrap', 'lift', 'sink', 'setAttrs']);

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

/** Throws `NotSupportedError` for an operation that is not implemented yet. */
export const assertSupported = (operation: EditOperation) => {
  if (UNSUPPORTED.has(operation.op)) throw new NotSupportedError(`The "${operation.op}" edit operation is not supported yet.`);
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

/** Applies one operation to a transaction; `false` when it does not apply (nothing is changed then). */
export const applyOperation = (tr: Transaction, operation: EditOperation, args: CommandArgs | undefined, start: Node): boolean => {
  assertSupported(operation);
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
    default:
      throw new NotSupportedError(`The "${(operation as { op: string }).op}" edit operation is not supported yet.`);
  }
};

/** Applies operations to a transaction, in order; `false` as soon as one does not apply (the transaction must then be dropped). */
export const applyOperations = (tr: Transaction, operations: readonly EditOperation[], args?: CommandArgs): boolean => {
  // Every operation is checked first, so that an unsupported one throws even after one that does not apply.
  operations.forEach(assertSupported);
  const start = tr.doc;
  return operations.every(operation => applyOperation(tr, operation, args, start));
};

// The behaviours of a text type (`TextTypeBehaviors`, data): where Enter and Tab lead from a block (`blockFlow`), and the
// blocks whose text is in capitals (`uppercase`).

import { isHistoryTransaction } from 'prosemirror-history';
import { keydownHandler } from 'prosemirror-keymap';
import type { Node, Schema } from 'prosemirror-model';
import { AllSelection, Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import type { Command, Transaction } from 'prosemirror-state';
import { ReplaceAroundStep, canSplit } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import type { BlockFlow } from '../core';

/** A change made by code (`setValue()` as an undo step, `apply()`): its text keeps its case. */
export const FROM_CODE = 'kmFromCode';

/** A change made by a command: the text it inserts keeps its case, a block it turns into one in capitals takes them. */
export const BY_COMMAND = 'kmByCommand';

/** The nodes of a paste that keep their case (`ClipboardSpec.keepsCase`), a `Set<Node>`: while they are as they came in. */
export const KEEP_CASE = 'kmKeepCase';

// Capitals

/**
 * A text in capitals, character by character, each one the same length (positions do not move): `ß` is `ẞ`, a character whose
 * capital is more than one stays as it is.
 */
export const toCapitals = (text: string): string =>
  text.replace(/[\p{Ll}\p{Lt}]/gu, character => {
    if (character === 'ß') return 'ẞ';
    const capital = character.toUpperCase();
    return capital.length === character.length ? capital : character;
  });

type Range = readonly [from: number, to: number];

/** Puts in capitals the text of the blocks named that lies in the ranges; the selection and the stored marks stay. */
export const capitalize = (tr: Transaction, blocks: ReadonlySet<string>, ranges: readonly Range[], keep?: ReadonlySet<Node>): void => {
  const found: { from: number; to: number; node: Node; text: string }[] = [];
  const size = tr.doc.content.size;
  for (const [start, end] of ranges) {
    if (end <= start) continue;
    tr.doc.nodesBetween(Math.max(0, start), Math.min(size, end), (node, position) => {
      if (!node.isTextblock) return true;
      if (!blocks.has(node.type.name) || keep?.has(node)) return false;
      node.forEach((child, offset) => {
        if (!child.isText) return;
        const at = position + 1 + offset;
        const from = Math.max(at, start);
        const to = Math.min(at + child.nodeSize, end);
        if (from >= to) return;
        const part = (child.text as string).slice(from - at, to - at);
        const text = toCapitals(part);
        if (text !== part) found.push({ from, to, node: child, text });
      });
      return false;
    });
  }
  if (!found.length) return;
  const { selection, storedMarks } = tr;
  const { anchor, head } = selection;
  const caret = selection instanceof TextSelection;
  // Each replacement is as long as what it replaces: the positions found stay true.
  for (const { from, to, node, text } of found) tr.replaceWith(from, to, tr.doc.type.schema.text(text, node.marks));
  tr.setSelection(caret ? TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)) : Selection.fromJSON(tr.doc, selection.toJSON()));
  if (storedMarks) tr.setStoredMarks(storedMarks);
};

/**
 * Where a transaction wrote: what it inserted (when `inserted`), and the whole of a block it turned into one of these from one
 * that is not.
 */
const writtenRanges = (tr: Transaction, blocks: ReadonlySet<string>, ranges: Range[], inserted: boolean): Range[] => {
  let result = ranges;
  tr.steps.forEach((step, index) => {
    const map = tr.mapping.maps[index];
    // The ranges found move only with a step that changes sizes (a change of type does not: many of them stay linear).
    let moves = false;
    map.forEach((oldStart, oldEnd, newStart, newEnd) => (moves ||= oldEnd - oldStart !== newEnd - newStart));
    if (moves) result = result.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    if (inserted) map.forEach((_oldStart, _oldEnd, from, to) => result.push([from, to]));
    if (!(step instanceof ReplaceAroundStep)) return;
    const before = tr.docs[index].nodeAt(step.from);
    const after = (tr.docs[index + 1] ?? tr.doc).nodeAt(step.from);
    if (after?.isTextblock && before?.isTextblock && blocks.has(after.type.name) && !blocks.has(before.type.name)) result.push([step.from, step.from + after.nodeSize]);
  });
  return result;
};

/**
 * Keeps the text the user writes in these blocks in capitals: what is typed, pasted or dropped into one (a transaction of the
 * view, which says nothing of where it comes from), and a block turned into one, by a key or a command too. Not an undo or a
 * redo, not the text a command inserts (`BY_COMMAND`), nor a change from code (`FROM_CODE`). While an input method composes, it waits for the composition to end (a text
 * changed under it would be typed twice).
 */
export const capitalsPlugin = (names: readonly string[]): Plugin => {
  const blocks: ReadonlySet<string> = new Set(names);
  const key = new PluginKey<Range[]>('km-capitals');
  let view: EditorView | undefined;
  return new Plugin<Range[]>({
    key,
    state: {
      init: () => [],
      apply(tr, pending) {
        if (tr.getMeta(key) === 'done' || isHistoryTransaction(tr)) return [];
        if (!tr.docChanged) return pending;
        // What a plugin appends to a change comes from where that change does.
        const origin = (tr.getMeta('appendedTransaction') as Transaction | undefined) ?? tr;
        // What waits for the end of a composition only moves with a change from code.
        if (origin.getMeta(FROM_CODE)) return pending.map(([from, to]): Range => [tr.mapping.map(from, -1), tr.mapping.map(to, 1)]);
        return writtenRanges(tr, blocks, pending.slice(), !origin.getMeta(BY_COMMAND));
      },
    },
    appendTransaction(transactions, _previous, state) {
      const pending = key.getState(state) as Range[];
      if (!pending.length || view?.composing) return null;
      const tr = state.tr;
      capitalize(tr, blocks, pending, transactions.map(done => done.getMeta(KEEP_CASE) as Set<Node> | undefined).find(Boolean));
      return tr.setMeta(key, 'done');
    },
    view(editorView) {
      view = editorView;
      return {
        destroy: () => {
          view = undefined;
        },
      };
    },
    props: {
      handleDOMEvents: {
        compositionend: editorView => {
          // Once the engine has read what the composition left, a transaction of its own lets the capitals be put.
          setTimeout(() => !editorView.isDestroyed && editorView.dispatch(editorView.state.tr), 50);
          return false;
        },
      },
    },
  });
};

// Block flow

/** Whether Tab is the editor's in a type: one of its blocks changes on Tab or Shift-Tab. */
export const usesTab = (flow: Readonly<Record<string, BlockFlow>> | undefined): boolean => Object.values(flow ?? {}).some(entry => !!(entry.tab || entry.shiftTab));

/**
 * Enter at a caret of a block that has a flow: an empty block changes type, the end of a block starts one of the next type, the
 * start of a block gets an empty one of its own kind before it (so that no block of another type comes between a character and
 * what it says), and elsewhere the block is split in two of its kind.
 */
const flowAt = (schema: Schema, flow: Readonly<Record<string, BlockFlow>>, tr: Transaction): boolean => {
  const { $from } = tr.selection;
  const entry = flow[$from.parent.type.name];
  if (!entry) return false;
  const size = $from.parent.content.size;
  const name = size ? entry.enter : entry.enterEmpty;
  const type = name ? schema.nodes[name] : undefined;
  if (!type) return false;
  if (!size) {
    tr.setBlockType($from.pos, $from.pos, type);
    return true;
  }
  if ($from.parentOffset === 0) {
    const empty = $from.parent.type.createAndFill(entry.enter === $from.parent.type.name ? $from.parent.attrs : null);
    if (!empty || !$from.node(-1).canReplaceWith($from.index(-1), $from.index(-1), empty.type)) return false;
    tr.insert($from.before(), empty);
    return true;
  }
  // A block of the same type goes on as the one before it, with its attributes.
  const after = $from.parentOffset === size ? [{ type, attrs: type === $from.parent.type ? $from.parent.attrs : null }] : undefined;
  if (!canSplit(tr.doc, $from.pos, 1, after)) return false;
  tr.split($from.pos, 1, after);
  return true;
};

/** Enter: with a selection in the text, it is deleted first, then Enter is what it is at the caret left. */
const enter =
  (schema: Schema, flow: Readonly<Record<string, BlockFlow>>): Command =>
  (state, dispatch) => {
    const { selection } = state;
    if (!(selection instanceof TextSelection || selection instanceof AllSelection) || (selection instanceof TextSelection && !flow[selection.$from.parent.type.name])) return false;
    const tr = state.tr;
    if (!selection.empty) tr.deleteSelection();
    if (!flowAt(schema, flow, tr)) return false;
    dispatch?.(tr.scrollIntoView());
    return true;
  };

/** Tab, Shift-Tab: each selected block that has a next type takes it. */
const change =
  (schema: Schema, flow: Readonly<Record<string, BlockFlow>>, way: 'tab' | 'shiftTab'): Command =>
  (state, dispatch) => {
    const { from, to } = state.selection;
    const tr = state.tr;
    state.doc.nodesBetween(from, to, (node, position) => {
      if (!node.isTextblock) return true;
      const name = flow[node.type.name]?.[way];
      const type = name ? schema.nodes[name] : undefined;
      if (type && type !== node.type) tr.setBlockType(position + 1, position + 1, type);
      return false;
    });
    if (!tr.docChanged) return false;
    dispatch?.(tr.scrollIntoView());
    return true;
  };

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/**
 * The keys of a block flow. Tab changes the block, so the keyboard leaves the editor with Escape, then Tab (or Shift-Tab):
 * after Escape, the next Tab is not the editor's.
 */
export const blockFlowPlugin = (schema: Schema, flow: Readonly<Record<string, BlockFlow>>): Plugin => {
  const keys = keydownHandler({ 'Enter': enter(schema, flow), 'Tab': change(schema, flow, 'tab'), 'Shift-Tab': change(schema, flow, 'shiftTab') });
  let released = false;
  const hold = () => {
    released = false;
    return false;
  };
  return new Plugin({
    props: {
      handleDOMEvents: { blur: hold, mousedown: hold },
      handleKeyDown(view, event) {
        // Read-only: nothing changes, and Tab moves the focus.
        if (!view.editable) return false;
        if (event.key === 'Escape') {
          released = true;
          return false;
        }
        if (event.key === 'Tab' && released) return false;
        if (!MODIFIER_KEYS.has(event.key)) released = false;
        return keys(view, event);
      },
    },
  });
};

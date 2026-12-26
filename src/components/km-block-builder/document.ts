// The content of a block builder, without the DOM: the tree, the value it was read from, and the inverses of the changes.
//
// The value contract (docs/adr/0007-block-model.md, "The value contract"): until the first change of the tree, `value` is the
// string the builder was given, verbatim, so that a form does not become dirty by being loaded; from then on it is the tree
// written in the string format, written when read and kept for that tree.

import type { ContentLoss } from '../../core';
import { emptyTree } from '../../core/blocks';
import type { Block, BlockDocumentJson, BlockModel, BlockOperation, BlockTree, OperationResult } from '../../core/blocks';
import { hasRevivable, keepIds } from '../../core/blocks/revive';
import { treeOf } from '../../core/blocks/tree';
import type { CaretSelection } from '../../engine';
import { indexTree } from './structure';

/** The most changes the history keeps. */
export const MAX_HISTORY = 500;

/**
 * The most text the history keeps beyond the tree shown, in characters (`sizeOf()`): the oldest changes are forgotten past it.
 * The last change is always kept.
 */
export const MAX_HISTORY_SIZE = 5_000_000;

/** The pause after which typing in a block starts a new step of the history, in milliseconds (as the history of an editor). */
export const TYPING_PAUSE = 500;

/** Where the focus goes back to when a change is undone or redone: a block, its editor and selection, or the "+" of a list. */
export type HistoryFocus = { kind: 'block'; id: string } | { kind: 'editor'; id: string; selection?: CaretSelection } | { kind: 'inserter'; parent: string };

/** What a change is recorded with. */
export interface ApplyOptions {
  /** The time of the change (`Date.now()`), for the grouping of typing. */
  now?: number;
  /** Where the focus goes when the change is undone, and redone. */
  undo?: HistoryFocus;
  redo?: HistoryFocus;
  /** For a split: the block whose Backspace at its start takes the split back, while it is the last change. */
  rejoin?: string;
}

/**
 * A change, from the tree before it (`before`) to the tree it gave (`tree`). Undo by snapshot gives back `before` (the tree
 * itself, as ADR 0007 recommends), redo `tree`; `inverse` is the list `apply()` returned for the change, kept as it is, which
 * the model trusts applied whole, by the same model, to `tree`.
 *
 * Typing in one block is one entry until a pause: each step with the `merge` key of the last entry replaces its `operations`
 * and its `tree`, so that an entry holds two texts of its block however long the run (the one before it, in `before` and in
 * `inverse`, and the one after, in `operations`). The `inverse` of a merged entry is then the one of the run's first step: it
 * is still the list `apply()` returned, but applied to the tree after the run it is checked as any operation
 * (docs/adr/0008-block-builder.md, "History").
 */
export interface HistoryEntry {
  /** The operations that give `tree` from `before`: for a merged run of typing, those of its last step. */
  operations: readonly BlockOperation[];
  /** The operations that undo the change (of a merged run: its first step), as `apply()` returned them. */
  inverse: readonly BlockOperation[];
  /** The tree before the change. */
  before: BlockTree;
  /** The tree the change gave. */
  tree: BlockTree;
  /** What lets the next change merge into this one: the same key (`text:<id>` for typing in a block). */
  merge?: string;
  /** The time of the last step of the change. */
  time: number;
  /** The text the entry keeps that the tree may not, in characters. */
  size: number;
  /** Where the focus goes when it is undone, and redone. */
  undo?: HistoryFocus;
  redo?: HistoryFocus;
  /** See `ApplyOptions.rejoin`. */
  rejoin?: string;
}

/** The text of attributes, in characters (`undefined`, a value taken away, holds none). */
const attrsSize = (attrs: unknown): number => JSON.stringify(attrs)?.length ?? 0;

/** The text a block holds (its text, its source, its attributes, those of its children), in characters, with a floor per block. */
const textOf = (block: Block): number => {
  let size = 0;
  const stack: Block[] = [block];
  while (stack.length) {
    const next = stack.pop() as Block;
    size += 100;
    // An opaque block's source has its attributes.
    if (next.kind !== 'opaque') size += attrsSize(next.attrs);
    if (next.kind === 'text') size += next.value.length;
    else if (next.kind === 'opaque') size += next.source.length;
    else if (next.kind === 'container') for (const child of next.children) stack.push(child);
  }
  return size;
};

/** The size of an entry: the text its operations take out of the tree or put in, which the entry may be the last to hold. */
export const sizeOf = (before: BlockTree, operations: readonly BlockOperation[]): number => {
  let size = 100;
  for (const operation of operations) {
    if (operation.op === 'insert') size += textOf(operation.block);
    else if (operation.op !== 'move') {
      const block = indexTree(before).places.get(operation.id)?.block;
      if (operation.op === 'replace') size += textOf(operation.block);
      if (operation.op === 'setText') size += (operation.value?.length ?? 0) + (block?.kind === 'text' ? block.value.length : 0);
      // The values set, and those they replace.
      else if (operation.op === 'setAttrs')
        for (const [name, value] of Object.entries(operation.attrs)) size += attrsSize(value) + (block && block.kind !== 'opaque' ? attrsSize(block.attrs[name]) : 0);
      else if (block) size += textOf(block);
    }
  }
  return size;
};

export class BlockDocument {
  /** The tree shown. */
  tree: BlockTree = emptyTree();
  /** The value the tree was read from; `undefined` when it was not read from a string. */
  private raw: string | undefined = '';
  /** The tree `raw` was read as: `raw` is the value while the tree is this one. */
  private read: BlockTree = this.tree;
  /** The value written for a tree, read last. */
  private written: { tree: BlockTree; value: string } | undefined;
  /** The changes made since the content was set that can be undone, oldest first (at most `MAX_HISTORY`). */
  readonly history: HistoryEntry[] = [];
  /** The changes undone that can be redone, the next one last. */
  readonly future: HistoryEntry[] = [];
  /** The last change is closed: the next one does not merge into it (an undo or a redo was made). */
  private sealed = false;
  /** What reading the value lost, not to be told again when it is read again. */
  private losses: readonly ContentLoss[] = [];

  constructor(readonly model: BlockModel) {}

  /** The value: the string given while its tree is shown (until the first change, or once every change is undone), then the tree written in the string format. */
  get value(): string {
    if (this.isPristine) return this.raw as string;
    if (this.written?.tree !== this.tree) this.written = { tree: this.tree, value: this.model.serialize(this.tree) };
    return this.written.value;
  }

  /** Whether the value is the string the builder was given. */
  get isPristine(): boolean {
    return this.raw !== undefined && this.tree === this.read;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Reads a value: the tree it holds, kept with it until the first change. What could not be kept is returned. */
  load(value: string): ContentLoss[] {
    const { tree, losses } = this.model.parse(value);
    this.tree = this.read = tree;
    this.raw = value;
    this.losses = losses;
    this.clearHistory();
    return losses;
  }

  /** Reads the JSON form: the tree, whose value is then written from it. `{ ok: false }`, changing nothing, for what is not one. */
  loadJSON(json: unknown): { ok: true; losses: ContentLoss[] } | { ok: false; error: string } {
    const result = this.model.fromJSON(json);
    if (!result.ok) return { ok: false, error: result.error };
    this.tree = result.tree;
    this.raw = undefined;
    this.losses = [];
    this.clearHistory();
    return { ok: true, losses: result.losses };
  }

  /**
   * Reads the value again when it has blocks of types registered since, keeping it as it is, and the ids of the blocks:
   * only while there is nothing to undo or redo, since the history holds trees read without those types. What could not be
   * kept, and was not told before; `undefined` when nothing changed.
   */
  revive(): ContentLoss[] | undefined {
    if (this.canUndo || this.canRedo || !hasRevivable(this.model.registry, this.tree)) return undefined;
    const value = this.value;
    const { tree, losses } = this.model.parse(value);
    const blocks = keepIds(this.tree.blocks, tree.blocks);
    if (blocks === this.tree.blocks) return undefined;
    this.tree = this.read = treeOf(blocks);
    this.raw = value;
    const told = this.losses;
    this.losses = losses;
    return losses.filter(loss => !told.some(old => old.kind === loss.kind && old.name === loss.name && old.count >= loss.count));
  }

  /** The JSON form of the tree. */
  toJSON(): BlockDocumentJson {
    return this.model.toJSON(this.tree);
  }

  /** The next change does not merge into the last one. */
  seal(): void {
    this.sealed = true;
  }

  /**
   * Applies operations, all or none. A change of the tree makes the value the tree's, and its entry is kept (what was undone is
   * forgotten); an operation that changes nothing keeps the value as it is. A change with the `merge` key of the last entry,
   * within `TYPING_PAUSE` of it, extends it (see HistoryEntry): time and memory per step do not grow with the run.
   */
  apply(operations: BlockOperation | readonly BlockOperation[], merge?: string, options: ApplyOptions = {}): OperationResult {
    const list = Array.isArray(operations) ? (operations as readonly BlockOperation[]) : [operations as BlockOperation];
    const before = this.tree;
    const result = this.model.apply(before, list);
    if (result.ok && result.tree !== before) {
      this.tree = result.tree;
      this.future.length = 0;
      const now = options.now ?? Date.now();
      const last = this.history.at(-1);
      if (merge !== undefined && !this.sealed && last?.merge === merge && last.tree === before && now - last.time <= TYPING_PAUSE) {
        this.history[this.history.length - 1] = { ...last, operations: list, tree: result.tree, time: now, redo: options.redo ?? last.redo, size: sizeOf(last.before, list) };
        return result;
      }
      this.sealed = false;
      this.history.push({
        operations: list,
        inverse: result.inverse,
        before,
        tree: result.tree,
        merge,
        time: now,
        size: sizeOf(before, list),
        undo: options.undo,
        redo: options.redo,
        rejoin: options.rejoin,
      });
      this.trim();
    }
    return result;
  }

  /** Shows the tree before the last change; its entry, or `undefined` when there is none. */
  undo(): HistoryEntry | undefined {
    const entry = this.history.pop();
    if (!entry) return undefined;
    this.tree = entry.before;
    this.future.push(entry);
    this.sealed = true;
    return entry;
  }

  /** Shows again the tree of the last change undone; its entry, or `undefined` when there is none. */
  redo(): HistoryEntry | undefined {
    const entry = this.future.pop();
    if (!entry) return undefined;
    this.tree = entry.tree;
    this.history.push(entry);
    this.sealed = true;
    return entry;
  }

  private clearHistory() {
    this.history.length = 0;
    this.future.length = 0;
    this.sealed = false;
  }

  /** Forgets the oldest changes past the bounds. */
  private trim() {
    let size = 0;
    let from = this.history.length;
    while (from > 0 && this.history.length - from < MAX_HISTORY && (from === this.history.length || size + this.history[from - 1].size <= MAX_HISTORY_SIZE))
      size += this.history[--from].size;
    if (from > 0) this.history.splice(0, from);
  }

  /**
   * Whether there is nothing to submit: no block, or only text blocks whose text is blank (what `required` checks). Opaque,
   * leaf and container blocks are content.
   */
  get isEmpty(): boolean {
    return this.tree.blocks.every(block => block.kind === 'text' && !block.value.trim());
  }
}

// The content of a block builder, without the DOM: the tree, the value it was read from, and the inverses of the changes.
//
// The value contract (docs/adr/0007-block-model.md, "The value contract"): until the first change of the tree, `value` is the
// string the builder was given, verbatim, so that a form does not become dirty by being loaded; from then on it is the tree
// written in the string format, written when read and kept for that tree.

import type { ContentLoss } from '../../core';
import { emptyTree } from '../../core/blocks';
import type { BlockDocumentJson, BlockModel, BlockOperation, BlockTree, OperationResult } from '../../core/blocks';

/** The most changes whose inverses are kept (KM-32b builds the undo history on them). */
export const MAX_HISTORY = 500;

/**
 * A change, from the tree before it (`before`) to the tree it gave (`tree`). Undo by snapshot gives back `before` (the tree
 * itself, as ADR 0007 recommends); `inverse` is the list `apply()` returned for the change, kept as it is, which the model
 * trusts applied whole, by the same model, to `tree`.
 *
 * Typing in one block is one entry: each step with the `merge` key of the last entry replaces its `operations` and its `tree`,
 * so that an entry holds two texts of its block however long the run (the one before it, in `before` and in `inverse`, and the
 * one after, in `operations`). The `inverse` of a merged entry is then the one of the run's first step: it is still the list
 * `apply()` returned, but applied to the tree after the run it is checked as any operation (docs/adr/0008-block-builder.md,
 * "History").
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
}

export class BlockDocument {
  /** The tree shown. */
  tree: BlockTree = emptyTree();
  /** The value the tree was read from, until the tree changes; `undefined` once it has. */
  private raw: string | undefined = '';
  /** The value written for a tree, read last. */
  private written: { tree: BlockTree; value: string } | undefined;
  /** The changes made since the content was set, oldest first (at most `MAX_HISTORY`). */
  readonly history: HistoryEntry[] = [];

  constructor(readonly model: BlockModel) {}

  /** The value: the string given until the first change, then the tree written in the string format. */
  get value(): string {
    if (this.raw !== undefined) return this.raw;
    if (this.written?.tree !== this.tree) this.written = { tree: this.tree, value: this.model.serialize(this.tree) };
    return this.written.value;
  }

  /** Whether the value is still the string the builder was given. */
  get isPristine(): boolean {
    return this.raw !== undefined;
  }

  /** Reads a value: the tree it holds, kept with it until the first change. What could not be kept is returned. */
  load(value: string): ContentLoss[] {
    const { tree, losses } = this.model.parse(value);
    this.tree = tree;
    this.raw = value;
    this.history.length = 0;
    return losses;
  }

  /** Reads the JSON form: the tree, whose value is then written from it. `{ ok: false }`, changing nothing, for what is not one. */
  loadJSON(json: unknown): { ok: true; losses: ContentLoss[] } | { ok: false; error: string } {
    const result = this.model.fromJSON(json);
    if (!result.ok) return { ok: false, error: result.error };
    this.tree = result.tree;
    this.raw = undefined;
    this.history.length = 0;
    return { ok: true, losses: result.losses };
  }

  /** The JSON form of the tree. */
  toJSON(): BlockDocumentJson {
    return this.model.toJSON(this.tree);
  }

  /**
   * Applies operations, all or none. A change of the tree makes the value the tree's, and its entry is kept; an operation that
   * changes nothing keeps the value as it is. A change with the `merge` key of the last entry extends it (see HistoryEntry):
   * time and memory per step do not grow with the run.
   */
  apply(operations: BlockOperation | readonly BlockOperation[], merge?: string): OperationResult {
    const list = Array.isArray(operations) ? (operations as readonly BlockOperation[]) : [operations as BlockOperation];
    const before = this.tree;
    const result = this.model.apply(before, list);
    if (result.ok && result.tree !== before) {
      this.tree = result.tree;
      this.raw = undefined;
      const last = this.history.at(-1);
      if (merge !== undefined && last?.merge === merge && last.tree === before) {
        this.history[this.history.length - 1] = { ...last, operations: list, tree: result.tree };
        return result;
      }
      this.history.push({ operations: list, inverse: result.inverse, before, tree: result.tree, merge });
      if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
    }
    return result;
  }

  /**
   * Whether there is nothing to submit: no block, or only text blocks whose text is blank (what `required` checks). Opaque,
   * leaf and container blocks are content.
   */
  get isEmpty(): boolean {
    return this.tree.blocks.every(block => block.kind === 'text' && !block.value.trim());
  }
}

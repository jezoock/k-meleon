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
 * A change and the operations that undo it. `inverse` is the list `apply()` returned, kept as it is (the model trusts it only
 * whole, applied by the same model to the tree the change gave: `tree`); for steps merged into one (typing in one block), the
 * lists of the steps, newest first, which stay trusted one after the other (docs/adr/0007-block-model.md, "Operations and undo").
 */
export interface HistoryEntry {
  /** The operations of the change, oldest first. */
  operations: readonly BlockOperation[];
  /** The operations that undo it, to apply whole to `tree`. */
  inverse: readonly BlockOperation[];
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
   * Applies operations, all or none. A change of the tree makes the value the tree's, and its inverses are kept; an operation
   * that changes nothing keeps the value as it is. A change with the `merge` key of the last one is merged into it: its inverse
   * list goes before the last one's.
   */
  apply(operations: BlockOperation | readonly BlockOperation[], merge?: string): OperationResult {
    const list = Array.isArray(operations) ? (operations as readonly BlockOperation[]) : [operations as BlockOperation];
    const result = this.model.apply(this.tree, list);
    if (result.ok && result.tree !== this.tree) {
      this.tree = result.tree;
      this.raw = undefined;
      const last = this.history.at(-1);
      if (merge !== undefined && last?.merge === merge) {
        this.history[this.history.length - 1] = { operations: [...last.operations, ...list], inverse: [...result.inverse, ...last.inverse], tree: result.tree, merge };
        return result;
      }
      this.history.push({ operations: list, inverse: result.inverse, tree: result.tree, merge });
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

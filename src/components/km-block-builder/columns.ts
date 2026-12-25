// Changing the number of the columns of `columns` without losing a block (docs/adr/0009-base-blocks.md, "Columns"): a new column
// is empty and goes at the end; the blocks of a column that goes move into the column before it (after it, for the first one).
// Operations only, without the DOM: one list, so one change of the history.

import type { Block, BlockModel, BlockOperation, ContainerBlock } from '../../core/blocks';

/** The columns of a `columns` block (what else it holds, an unknown block, is not one). */
export const columnsOf = (block: ContainerBlock): ContainerBlock[] =>
  block.children.filter((child): child is ContainerBlock => child.kind === 'container' && child.type === 'column');

/** The moves of every block of a column into another one, from an index there, in their order. */
const moveAll = (from: ContainerBlock, to: string, index: number): BlockOperation[] =>
  from.children.map((child: Block, i): BlockOperation => ({ op: 'move', id: child.id, parent: to, index: index + i }));

/** The operations that give `block` a number of columns; `undefined` when it has it, or cannot. */
export const columnCountOperations = (model: BlockModel, block: ContainerBlock, count: number): BlockOperation[] | undefined => {
  const columns = columnsOf(block);
  if (count === columns.length || count < 1 || !columns.length) return undefined;
  if (count > columns.length) {
    const operations: BlockOperation[] = [];
    for (let i = columns.length; i < count; i++) {
      const created = model.createBlock('column');
      if (!created.ok) return undefined;
      operations.push({ op: 'insert', parent: block.id, index: block.children.length + i - columns.length, block: created.block });
    }
    return operations;
  }
  const last = columns[count - 1];
  let end = last.children.length;
  return columns.slice(count).flatMap(column => {
    const moves = moveAll(column, last.id, end);
    end += column.children.length;
    return [...moves, { op: 'remove', id: column.id } as BlockOperation];
  });
};

/**
 * The operations that remove one column, its blocks moved into the column before it (into the one after it for the first),
 * and that column; `undefined` when it is the only one.
 */
export const removeColumnOperations = (block: ContainerBlock, id: string): { operations: BlockOperation[]; into: string } | undefined => {
  const columns = columnsOf(block);
  const at = columns.findIndex(column => column.id === id);
  if (at < 0 || columns.length < 2) return undefined;
  const into = columns[at > 0 ? at - 1 : 1];
  return { into: into.id, operations: [...moveAll(columns[at], into.id, at > 0 ? into.children.length : 0), { op: 'remove', id }] };
};

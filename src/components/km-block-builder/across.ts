// Enter, Backspace and "/" across blocks, without the DOM: what each means for a block, from where the caret is in its editor
// (`CaretContext`, which says when the editor itself would do nothing with the key). The component reads the caret and acts.

import { jsonEqual } from '../../core/blocks/attrs';
import type { Block, BlockModel, BlockOperation, BlockTree, TextBlock } from '../../core/blocks';
import type { JsonValue } from '../../core/document';
import type { CaretContext } from '../../engine';
import { behaviorOf } from './behaviors';
import { indexTree, siblingsOf } from './structure';
import type { BlockPlace, Offered } from './structure';

const hasDefaultAttrs = (model: BlockModel, block: TextBlock): boolean => {
  const specs = model.registry.get(block.type)?.attrs ?? {};
  return Object.entries(block.attrs).every(([name, value]) => specs[name]?.default !== undefined && jsonEqual(value, specs[name].default as JsonValue));
};

/** A new text block of a type, with the text type of another block where the type allows it, else its own. */
export const createFrom = (model: BlockModel, type: string, textType: string): Block | undefined => {
  const same = model.createBlock(type, { textType });
  const created = same.ok ? same : model.createBlock(type);
  return created.ok ? created.block : undefined;
};

/** The block before a block in reading order that is not around it: where the focus goes back to. */
export const previousOf = (tree: BlockTree, id: string): Block | undefined => {
  const { places, order } = indexTree(tree);
  const around = new Set<string>();
  for (let place = places.get(id); place?.parent; place = places.get(place.parent.id)) around.add(place.parent.id);
  for (let at = order.indexOf(id) - 1; at >= 0; at--) if (!around.has(order[at])) return places.get(order[at])?.block;
  return undefined;
};

/** What Enter does at the end of a text block: a new block after it, or out of its container. */
export interface EnterPlan {
  operation: BlockOperation | BlockOperation[];
  block: Block;
}

/**
 * Enter in the last block of a list or a quote, empty: a paragraph after the container, in the place of the block (of the
 * container, when the block was all of it).
 */
const exitPlan = (model: BlockModel, tree: BlockTree, place: BlockPlace & { block: TextBlock }, offered: Offered): EnterPlan | undefined => {
  const { parent, block } = place;
  if (!parent || !behaviorOf(model.registry.get(parent.type)).exits || place.index !== parent.children.length - 1 || !offered(model.defaultBlock)) return undefined;
  const around = indexTree(tree).places.get(parent.id);
  const next = createFrom(model, model.defaultBlock, block.textType);
  if (!around || !next) return undefined;
  const operation: BlockOperation | BlockOperation[] =
    parent.children.length === 1
      ? { op: 'replace', id: parent.id, block: next }
      : [
          { op: 'remove', id: block.id },
          { op: 'insert', parent: around.parent?.id ?? null, index: around.index + 1, block: next },
        ];
  return model.apply(tree, operation).ok ? { operation, block: next } : undefined;
};

/**
 * `undefined`: Enter is the editor's (the caret is not at the free end of the content, the type keeps Enter, or no block may
 * go there). `offered`: the types the builder offers, which bound the paragraph Enter makes.
 */
export const enterPlan = (model: BlockModel, tree: BlockTree, id: string, caret: CaretContext, offered: Offered = () => true): EnterPlan | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text' || !caret.atFreeEnd) return undefined;
  const behavior = behaviorOf(model.registry.get(place.block.type));
  if (behavior.keepsEnter) return undefined;
  if (caret.empty && !place.block.value.trim()) {
    const exit = exitPlan(model, tree, place as BlockPlace & { block: TextBlock }, offered);
    if (exit) return exit;
  }
  // Another item of a list is more of what is there; a paragraph is a new block.
  if (!behavior.repeatsOnEnter && !offered(model.defaultBlock)) return undefined;
  const block = createFrom(model, behavior.repeatsOnEnter ? place.block.type : model.defaultBlock, place.block.textType);
  if (!block) return undefined;
  const operation: BlockOperation = { op: 'insert', parent: place.parent?.id ?? null, index: place.index + 1, block };
  return model.apply(tree, operation).ok ? { operation, block } : undefined;
};

/** What Backspace does at the start of a text block. */
export type BackspacePlan =
  /** The block is empty: it goes, and the focus goes to the end of the block before it. */
  | { kind: 'delete'; operation: BlockOperation; previous: Block }
  /** The block is empty and all of a list or a quote: a paragraph takes the place of the container. */
  | { kind: 'unwrap'; operation: BlockOperation; block: Block }
  /** Its text joins the block before it, a text block of the same text type beside it, when their editor can hold both as they are. */
  | { kind: 'join'; block: TextBlock; into: TextBlock }
  /** Only the focus goes to the block before it. */
  | { kind: 'move'; previous: Block };

/** `undefined`: Backspace is the editor's, or there is no block before. */
export const backspacePlan = (model: BlockModel, tree: BlockTree, id: string, caret: CaretContext, offered: Offered = () => true): BackspacePlan | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text' || !caret.atFreeStart) return undefined;
  const empty = caret.empty && !place.block.value.trim();
  const { parent } = place;
  if (empty && parent && behaviorOf(model.registry.get(parent.type)).exits && parent.children.length === 1 && offered(model.defaultBlock)) {
    const block = createFrom(model, model.defaultBlock, place.block.textType);
    const operation: BlockOperation | undefined = block && { op: 'replace', id: parent.id, block };
    if (block && operation && model.apply(tree, operation).ok) return { kind: 'unwrap', operation, block };
  }
  const previous = previousOf(tree, id);
  if (!previous) return undefined;
  if (empty) {
    const operation: BlockOperation = { op: 'remove', id };
    return model.apply(tree, operation).ok ? { kind: 'delete', operation, previous } : { kind: 'move', previous };
  }
  const sibling = place.index > 0 ? siblingsOf(tree, place.parent)[place.index - 1] : undefined;
  const ownTypeOnly = !!sibling && [place.block, sibling].some(block => behaviorOf(model.registry.get(block.type)).joinsOwnType);
  // A block that joins another goes with its type and its attributes: only one whose attributes say nothing (their defaults).
  if (
    sibling?.kind === 'text' &&
    sibling.textType === place.block.textType &&
    (!ownTypeOnly || sibling.type === place.block.type) &&
    hasDefaultAttrs(model, place.block) &&
    model.apply(tree, { op: 'remove', id }).ok
  )
    return { kind: 'join', block: place.block, into: sibling };
  return { kind: 'move', previous };
};

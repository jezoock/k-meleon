// Enter, Backspace and "/" across blocks, without the DOM: what each means for a block, from where the caret is in its editor
// (`CaretContext`, which says when the editor itself would do nothing with the key). The component reads the caret and acts.

import { jsonEqual } from '../../core/blocks/attrs';
import type { Block, BlockModel, BlockOperation, BlockTree, TextBlock } from '../../core/blocks';
import { isBaseBlockType } from '../../core/blocks/define';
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
 * A new text block where the builder offers one and the rules take it: of the default block (the paragraph), else of the first
 * text type offered that may go there, in the order of the registry. `placed` says what operation puts it there.
 */
const textBlockFor = (
  model: BlockModel,
  tree: BlockTree,
  textType: string,
  offered: Offered,
  placed: (block: Block) => BlockOperation | BlockOperation[],
): EnterPlan | undefined => {
  for (const type of new Set([model.defaultBlock, ...model.registry.names()])) {
    if (!offered(type) || !model.registry.get(type)?.text) continue;
    const block = createFrom(model, type, textType);
    if (!block) continue;
    const operation = placed(block);
    if (model.apply(tree, operation).ok) return { operation, block };
  }
  return undefined;
};

/**
 * Whether Enter in an empty block leaves its container: it is the last one of a list, of a quote, or of a container of the
 * page that keeps another block. A container of the page is never replaced by the paragraph: its attributes (a title, a
 * tone) would go with it unseen.
 */
const isExit = (model: BlockModel, { parent, index }: BlockPlace): boolean => {
  if (!parent || index !== parent.children.length - 1) return false;
  const type = model.registry.get(parent.type);
  return isBaseBlockType(type) ? !!behaviorOf(type).exits : parent.children.length > 1;
};

/**
 * Enter in the last block of such a container, empty: a paragraph after the container, in the place of the block (of the
 * container, when the block was all of it).
 */
const exitPlan = (model: BlockModel, tree: BlockTree, place: BlockPlace & { block: TextBlock }, offered: Offered): EnterPlan | undefined => {
  const { parent, block } = place;
  const around = parent && indexTree(tree).places.get(parent.id);
  if (!parent || !around) return undefined;
  return textBlockFor(model, tree, block.textType, offered, next =>
    parent.children.length === 1
      ? { op: 'replace', id: parent.id, block: next }
      : [
          { op: 'remove', id: block.id },
          { op: 'insert', parent: around.parent?.id ?? null, index: around.index + 1, block: next },
        ],
  );
};

/**
 * `undefined`: Enter is the editor's (the caret is not at the free end of the content, the type keeps Enter, or no block may
 * go there). `'nothing'`: Enter does nothing, not even a line end (a heading). A container that cannot be left (nothing
 * may follow it) takes another block as anywhere else. `offered`: the types the builder offers, which bound the block Enter makes.
 */
export const enterPlan = (model: BlockModel, tree: BlockTree, id: string, caret: CaretContext, offered: Offered = () => true): EnterPlan | 'nothing' | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text') return undefined;
  const { block, parent } = place;
  const behavior = behaviorOf(model.registry.get(block.type));
  if (behavior.keepsEnter) return undefined;
  const otherwise = behavior.singleLine ? 'nothing' : undefined;
  if (!caret.atFreeEnd) return otherwise;
  if (caret.empty && !block.value.trim() && isExit(model, place)) {
    const exit = exitPlan(model, tree, place as BlockPlace & { block: TextBlock }, offered);
    if (exit) return exit;
  }
  const after = (next: Block): BlockOperation => ({ op: 'insert', parent: parent?.id ?? null, index: place.index + 1, block: next });
  // Another item of a list is more of what is there; a paragraph is a new block.
  if (behavior.repeatsOnEnter) {
    const next = createFrom(model, block.type, block.textType);
    return next && model.apply(tree, after(next)).ok ? { operation: after(next), block: next } : otherwise;
  }
  return textBlockFor(model, tree, block.textType, offered, after) ?? otherwise;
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
  if (empty && parent && parent.children.length === 1 && isExit(model, place)) {
    const unwrapped = textBlockFor(model, tree, place.block.textType, offered, block => ({ op: 'replace', id: parent.id, block }));
    if (unwrapped) return { kind: 'unwrap', operation: unwrapped.operation as BlockOperation, block: unwrapped.block };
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

// Enter, Backspace and "/" across blocks, without the DOM: what each means for a block, from where the caret is in its editor
// (`CaretContext`, which says when the editor itself would do nothing with the key). The component reads the caret and acts.

import { jsonEqual } from '../../core/blocks/attrs';
import type { Block, BlockModel, BlockOperation, BlockTree, ContainerBlock, TextBlock } from '../../core/blocks';
import { isBaseBlockType } from '../../core/blocks/define';
import type { JsonValue } from '../../core/document';
import type { CaretContext, SplitContent } from '../../engine';
import { behaviorOf } from './behaviors';
import { indexTree, siblingsOf } from './structure';
import type { BlockPlace, Offered } from './structure';

/** Whether the attributes of a block say nothing (their defaults): it can go without losing a title, a tone, a level. */
const hasDefaultAttrs = (model: BlockModel, block: TextBlock | ContainerBlock): boolean => {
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

/**
 * The block after a block in reading order, where the caret can go: the first one that holds no other (a text, an image), else
 * an empty container.
 */
const nextOf = (tree: BlockTree, id: string): Block | undefined => {
  const { places, order } = indexTree(tree);
  const after = order.slice(order.indexOf(id) + 1).map(next => (places.get(next) as BlockPlace).block);
  return after.find(block => block.kind !== 'container') ?? after[0];
};

/**
 * What Enter does in a text block: a new block after it, out of its container, an empty one before it, or two blocks in its
 * place. `block` is the new one, which takes the caret unless it `stays`.
 */
export interface EnterPlan {
  operation: BlockOperation | BlockOperation[];
  block: Block;
  /** The caret stays where it is, in the block Enter was pressed in (an empty block was put before it). */
  stays?: true;
  /** The block is split: `block` is its second part. */
  splits?: true;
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
  placed: (block: Block) => BlockOperation | BlockOperation[] | undefined,
): EnterPlan | undefined => {
  for (const type of new Set([model.defaultBlock, ...model.registry.names()])) {
    if (!offered(type) || !model.registry.get(type)?.text) continue;
    const block = createFrom(model, type, textType);
    if (!block) continue;
    const operation = placed(block);
    if (operation && model.apply(tree, operation).ok) return { operation, block };
  }
  return undefined;
};

/**
 * Whether Enter in an empty block leaves its container: it is the last one of a list, of a quote, or of a container of the
 * page that keeps another block. Enter never replaces a container of the page by the paragraph: its attributes (a title, a
 * tone) would go with it unseen (Backspace does, for one whose attributes say nothing: `isUnwrapped()`).
 */
const isExit = (model: BlockModel, { parent, index }: BlockPlace): boolean => {
  if (!parent || index !== parent.children.length - 1) return false;
  const type = model.registry.get(parent.type);
  return isBaseBlockType(type) ? !!behaviorOf(type).exits : parent.children.length > 1;
};

/**
 * Whether Backspace in the only block of a container, empty, turns the container into a paragraph: a list or a quote, or a
 * container of the page whose attributes say nothing. One with a title or a tone of its own is never taken away by a key.
 */
const isUnwrapped = (model: BlockModel, container: ContainerBlock): boolean => {
  const type = model.registry.get(container.type);
  return isBaseBlockType(type) ? !!behaviorOf(type).exits : hasDefaultAttrs(model, container);
};

/** A line of plain text as a value of the text type of the editor; `undefined` when the type cannot say it as it is. */
export type WriteText = (text: string) => string | undefined;

/**
 * What puts a text block in the place of a container, the container going with its attributes. The words it has of its own
 * (the citation of a quote) do not go with it: they follow, in another block of the same type. Nothing where they cannot: the
 * container is then not taken away by a key. `textType` is the one `write` writes.
 */
const inPlaceOf =
  (model: BlockModel, tree: BlockTree, container: ContainerBlock, textType: string, write: WriteText | undefined) =>
  (next: Block): BlockOperation | BlockOperation[] | undefined => {
    const replace: BlockOperation = { op: 'replace', id: container.id, block: next };
    const name = behaviorOf(model.registry.get(container.type)).words;
    const words = name === undefined ? undefined : container.attrs[name];
    if (typeof words !== 'string' || !words) return replace;
    const around = indexTree(tree).places.get(container.id);
    const value = next.kind === 'text' && next.textType === textType ? write?.(words) : undefined;
    const created = value === undefined ? undefined : model.createBlock(next.type, { textType, value });
    return around && created?.ok ? [replace, { op: 'insert', parent: around.parent?.id ?? null, index: around.index + 1, block: created.block }] : undefined;
  };

/**
 * Enter in the last block of such a container, empty: a paragraph after the container, in the place of the block (of the
 * container, when the block was all of it).
 */
const exitPlan = (model: BlockModel, tree: BlockTree, place: BlockPlace & { block: TextBlock }, offered: Offered, write?: WriteText): EnterPlan | undefined => {
  const { parent, block } = place;
  const around = parent && indexTree(tree).places.get(parent.id);
  if (!parent || !around) return undefined;
  const only = inPlaceOf(model, tree, parent, block.textType, write);
  return textBlockFor(model, tree, block.textType, offered, next =>
    parent.children.length === 1
      ? only(next)
      : [
          { op: 'remove', id: block.id },
          { op: 'insert', parent: around.parent?.id ?? null, index: around.index + 1, block: next },
        ],
  );
};

/**
 * The block Enter makes beside a block: more of the same for an item of a list, else a text block as `textBlockFor()` finds
 * one. `placed` says what operation puts it there.
 */
const besideBlock = (model: BlockModel, tree: BlockTree, block: TextBlock, offered: Offered, placed: (next: Block) => BlockOperation): EnterPlan | undefined => {
  if (!behaviorOf(model.registry.get(block.type)).repeatsOnEnter) return textBlockFor(model, tree, block.textType, offered, placed);
  const next = createFrom(model, block.type, block.textType);
  return next && model.apply(tree, placed(next)).ok ? { operation: placed(next), block: next } : undefined;
};

/**
 * The block split in two at the caret: its first part keeps the block (its id), the second is a block of the same type, text
 * type and attributes after it, as a block editor does (a heading split in two is two headings of that level). Only where the
 * builder offers the type and the rules take another one there.
 */
const splitPlan = (
  model: BlockModel,
  tree: BlockTree,
  { block, parent, index }: BlockPlace & { block: TextBlock },
  offered: Offered,
  split: () => SplitContent | undefined,
): EnterPlan | undefined => {
  if (!offered(block.type)) return undefined;
  const content = split();
  if (!content) return undefined;
  const created = model.createBlock(block.type, { textType: block.textType, attrs: block.attrs, value: content.after });
  if (!created.ok) return undefined;
  const operation: BlockOperation[] = [
    { op: 'setText', id: block.id, value: content.before },
    { op: 'insert', parent: parent?.id ?? null, index: index + 1, block: created.block },
  ];
  return model.apply(tree, operation).ok ? { operation, block: created.block, splits: true } : undefined;
};

/**
 * `undefined`: Enter is the editor's (the caret is not at the free end of the content nor where it splits, the type keeps Enter,
 * or no block may go there). `'nothing'`: Enter does nothing, not even a line end (a heading). A container that cannot be left
 * (nothing may follow it) takes another block as anywhere else. `offered`: the types the builder offers, which bound the block
 * Enter makes. `split`: the content of the editor split at the caret, asked only where Enter splits.
 */
export const enterPlan = (
  model: BlockModel,
  tree: BlockTree,
  id: string,
  caret: CaretContext,
  offered: Offered = () => true,
  split?: () => SplitContent | undefined,
  write?: WriteText,
): EnterPlan | 'nothing' | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text') return undefined;
  const { block, parent } = place;
  const behavior = behaviorOf(model.registry.get(block.type));
  if (behavior.keepsEnter) return undefined;
  const otherwise = behavior.singleLine ? 'nothing' : undefined;
  if (!caret.atFreeEnd) {
    if (caret.split === 'start') {
      // An empty block before, the caret left in the text.
      const before = besideBlock(model, tree, block, offered, next => ({ op: 'insert', parent: parent?.id ?? null, index: place.index, block: next }));
      return before ? { ...before, stays: true } : otherwise;
    }
    const parts = caret.split && split && splitPlan(model, tree, place as BlockPlace & { block: TextBlock }, offered, split);
    return parts || otherwise;
  }
  if (caret.empty && !block.value.trim() && isExit(model, place)) {
    const exit = exitPlan(model, tree, place as BlockPlace & { block: TextBlock }, offered, write);
    if (exit) return exit;
  }
  // Another item of a list is more of what is there; a paragraph is a new block.
  return besideBlock(model, tree, block, offered, next => ({ op: 'insert', parent: parent?.id ?? null, index: place.index + 1, block: next })) ?? otherwise;
};

/** What Backspace does at the start of a text block. */
export type BackspacePlan =
  /** The block is empty: it goes, and the focus goes to the end of the block before it (at the top: the start of the next). */
  | { kind: 'delete'; operation: BlockOperation; previous?: Block; next?: Block }
  /** The block is empty and all of its container: a paragraph takes the place of the container (its words after it). */
  | { kind: 'unwrap'; operation: BlockOperation | BlockOperation[]; block: Block }
  /** Its text joins the block before it, a text block of the same text type beside it, when their editor can hold both as they are. */
  | { kind: 'join'; block: TextBlock; into: TextBlock }
  /** Only the focus goes to the block before it (at the top, from an empty block: to the one after). */
  | { kind: 'move'; previous?: Block; next?: Block };

/** `undefined`: Backspace is the editor's, or there is no block before (but for an empty block of a container). */
export const backspacePlan = (model: BlockModel, tree: BlockTree, id: string, caret: CaretContext, offered: Offered = () => true, write?: WriteText): BackspacePlan | undefined => {
  const place = indexTree(tree).places.get(id);
  if (!place || place.block.kind !== 'text' || !caret.atFreeStart) return undefined;
  const empty = caret.empty && !place.block.value.trim();
  const { parent } = place;
  if (empty && parent && parent.children.length === 1 && isUnwrapped(model, parent)) {
    const unwrapped = textBlockFor(model, tree, place.block.textType, offered, inPlaceOf(model, tree, parent, place.block.textType, write));
    if (unwrapped) return { kind: 'unwrap', operation: unwrapped.operation, block: unwrapped.block };
  }
  const previous = previousOf(tree, id);
  if (empty) {
    // At the very top of the page, an empty block of a container goes as any empty block does, the caret going forward.
    const to = previous ? { previous } : parent ? { next: nextOf(tree, id) } : undefined;
    if (!to || !(to.previous ?? to.next)) return undefined;
    const operation: BlockOperation = { op: 'remove', id };
    return model.apply(tree, operation).ok ? { kind: 'delete', operation, ...to } : { kind: 'move', ...to };
  }
  if (!previous) return undefined;
  const sibling = place.index > 0 ? siblingsOf(tree, place.parent)[place.index - 1] : undefined;
  const ownTypeOnly = !!sibling && [place.block, sibling].some(block => behaviorOf(model.registry.get(block.type)).joinsOwnType);
  // Code never joins: its lines glued to those of another block would be one line (a comment would take the next one with it).
  const isCode = behaviorOf(model.registry.get(place.block.type)).keepsEnter;
  // A block that joins another goes with its type and its attributes: only one whose attributes say nothing (their defaults),
  // or what the block before it, of its type, says too (the two parts of a split).
  if (
    sibling?.kind === 'text' &&
    !isCode &&
    sibling.textType === place.block.textType &&
    (!ownTypeOnly || sibling.type === place.block.type) &&
    (hasDefaultAttrs(model, place.block) || (sibling.type === place.block.type && jsonEqual(sibling.attrs, place.block.attrs))) &&
    model.apply(tree, { op: 'remove', id }).ok
  )
    return { kind: 'join', block: place.block, into: sibling };
  return { kind: 'move', previous };
};

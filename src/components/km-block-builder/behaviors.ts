// How the keys and the focus treat the blocks of a type, apart from how they are drawn (renderers.tsx) and from the model: what
// the base blocks ask of Enter and Backspace (docs/adr/0009-base-blocks.md, "Keys"). By name, for the base types only, without
// the DOM; internal.

import type { BlockType } from '../../core/blocks';
import { isBaseBlockType } from '../../core/blocks/define';

export interface BlockBehavior {
  /** Enter is never taken over: line ends are content (code). */
  keepsEnter?: boolean;
  /** Enter at the end of one makes another of its type, not a paragraph (the items of a list). */
  repeatsOnEnter?: boolean;
  /** Its text joins (Backspace) a block of its type only, and takes the text of no other. */
  joinsOwnType?: boolean;
  /**
   * A container Enter leaves: on its last block, empty, the block goes after the container as a paragraph (list, quote). And
   * Backspace in its only block, empty, turns the container into a paragraph.
   */
  exits?: boolean;
  /**
   * The attribute of a container that is words of its own (the citation of a quote): where a key takes the container away,
   * they stay, as a paragraph after.
   */
  words?: string;
  /** A new one puts the focus in its first text, not on itself (list, quote). */
  focusInside?: boolean;
  /** Enter never puts a line end in its text: it makes a block after it, or does nothing (a heading). */
  singleLine?: boolean;
}

const NONE: BlockBehavior = Object.freeze({});

const BEHAVIORS: Readonly<Record<string, BlockBehavior>> = {
  'heading': { singleLine: true },
  'list': { exits: true, focusInside: true },
  'list-item': { repeatsOnEnter: true, joinsOwnType: true },
  'quote': { exits: true, focusInside: true, words: 'citation' },
  'code': { keepsEnter: true, joinsOwnType: true },
};

/** The behaviour of a type: that of the base block for a base type; none for a type of the page, whatever its name. */
export const behaviorOf = (type: BlockType | undefined): BlockBehavior =>
  type && isBaseBlockType(type) && Object.prototype.hasOwnProperty.call(BEHAVIORS, type.name) ? BEHAVIORS[type.name] : NONE;

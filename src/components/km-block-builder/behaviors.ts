// How the keys and the focus treat the blocks of a type, apart from how they are drawn (renderers.tsx) and from the model: what
// the base blocks ask of Enter and Backspace (docs/adr/0009-base-blocks.md, "Keys"). By name, without the DOM; internal.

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
  /** A new one puts the focus in its first text, not on itself (list, quote). */
  focusInside?: boolean;
}

const NONE: BlockBehavior = Object.freeze({});

const BEHAVIORS: Readonly<Record<string, BlockBehavior>> = {
  'list': { exits: true, focusInside: true },
  'list-item': { repeatsOnEnter: true, joinsOwnType: true },
  'quote': { exits: true, focusInside: true },
  'code': { keepsEnter: true, joinsOwnType: true },
};

export const behaviorOf = (type: string): BlockBehavior => (Object.prototype.hasOwnProperty.call(BEHAVIORS, type) ? BEHAVIORS[type] : NONE);

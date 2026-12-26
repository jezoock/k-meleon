// The standard vocabulary: node and mark names with a shared meaning. A text type is free to name its nodes, but the
// ones it shares with this list convert to the other types, get a default rendering in the rich view, and reach the
// standard commands and toolbar items. Names are camelCase (they appear in content expressions, which take words only).

/** No attribute. */
export type NoAttrs = Record<never, never>;

/** The standard blocks, by name, with their attributes. */
export interface StandardBlocks {
  /** A paragraph: the default textblock. `plain` has nothing else. */
  paragraph: NoAttrs;
  /** A heading, level 1 to 6. */
  heading: { level: 1 | 2 | 3 | 4 | 5 | 6 };
  /** A quotation, holding blocks. */
  blockquote: NoAttrs;
  /** A bulleted list of `listItem`. `tight` (default `true`) is `false` when its items are spaced apart (CommonMark's loose list). */
  bulletList: { tight?: boolean };
  /** A numbered list of `listItem`, from `start` (1 by default), `tight` as a bulleted list. */
  orderedList: { start?: number; tight?: boolean };
  /**
   * An item of a list, holding blocks (a paragraph first). `checked` makes it a task with a checkbox (GFM's task lists):
   * `true` or `false`; `null` (the default) is a plain item. A conversion to a type without it drops the checkbox, keeps
   * the text and reports the loss.
   */
  listItem: { checked?: boolean | null };
  /** Preformatted code: raw text, no marks; `language` names its language (`js`), if any; `info` is what else a source says of it. */
  codeBlock: { language?: string | null; info?: string | null };
  /** A thematic break, a leaf. */
  horizontalRule: NoAttrs;
}

/** The standard inline marks, by name, with their attributes. */
export interface StandardMarks {
  bold: NoAttrs;
  italic: NoAttrs;
  underline: NoAttrs;
  strike: NoAttrs;
  /** Inline code: excludes the other marks. */
  code: NoAttrs;
  link: { href: string; title?: string | null };
}

/** The standard inline atoms, by name, with their attributes. */
export interface StandardAtoms {
  /** A line break inside a textblock. */
  hardBreak: NoAttrs;
  /**
   * A line end of the source that does not break the line of the rendered text (CommonMark's soft line break): the editor
   * shows the line, a space everywhere the source is rendered.
   */
  softBreak: NoAttrs;
  /** An image; `src` is a URL the host application gives. */
  image: { src: string; alt?: string | null; title?: string | null };
  /**
   * A linked entity (V4): a reference to a record of the host application, inserted by autocompletion, that keeps its
   * id. `kind` says what it refers to (`user`, `tag`), `id` which one, `label` the text shown (`@Léa`). Each text type
   * writes it in its syntax: `[@Léa](km:user/42)` in Markdown, `<span data-km-entity="user" data-id="42">@Léa</span>` in
   * HTML; a type that cannot write it keeps `label` as text.
   * @experimental
   */
  entity: { kind: string; id: string; label: string };
}

/** The name of the soft break atom: what a schema without it takes as a space (a line end where lines are blocks). */
export const SOFT_BREAK = 'softBreak';

/**
 * Standard attributes that only say how the source was laid out, by block: a target type that does not have them loses no
 * content, so `convertTo()` reports no loss.
 */
export const LAYOUT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = { bulletList: ['tight'], orderedList: ['tight'] };

/** A standard block name. */
export type StandardBlockName = keyof StandardBlocks;

/** A standard mark name. */
export type StandardMarkName = keyof StandardMarks;

/** A standard atom name. */
export type StandardAtomName = keyof StandardAtoms;

// What a text type allows: its blocks, marks and inline atoms, their attributes, and how they nest. The engine adapter
// compiles it to an engine schema; it is plain data.

import type { JsonValue } from './document';
import type { Template } from './syntax';

/** A label key: the key of a text in the `labels` of a text type (`bold`), translatable by the host application. */
export type LabelKey = string;

/** The declaration of an attribute. An attribute without `default` is required. */
export interface AttrSpec {
  type: 'string' | 'number' | 'boolean' | 'json';
  default?: JsonValue;
  /** The values it may take (an enumeration). */
  values?: readonly JsonValue[];
  /**
   * What the value is, beyond its type. `'url'`: a URL (`link.href`, `image.src`) that is relative, a `#fragment`, or has
   * the scheme `http`, `https`, `mailto` or `tel` (`isSafeUrl()`), whatever enters the editor: a value, a pasted HTML, a
   * document, a command or an operation. A link whose URL is not safe loses its mark and keeps its text; an image keeps
   * its `text` (its alt text). It also holds when the attribute is rendered (docs/adr/0003-text-type-contract.md).
   *
   * `'token'`: one word of letters, digits, `_`, `+`, `#`, `.` and `-` (a language: `js`, `c++`, `objective-c`), for a value
   * that a rendering puts in a class. A value read or given as a document is cut to its first such word, or takes the
   * default where it has none; a command with another value does not apply. `codeBlock.language` of the standard
   * vocabulary is one whether or not the type says so.
   *
   * `'line'`: one line of text of at most 1,024 characters (the info string of a code fence), without control characters or
   * spaces at its ends. A value read or given as a document is made one line (line ends and tabs become spaces, other
   * control characters are removed, its ends are trimmed), or takes the default where it is then empty or too long; a
   * command with another value does not apply.
   */
  format?: 'url' | 'token' | 'line';
}

/**
 * How a node or mark is shown in the rich view, as an element: `{ tag: 'h{level}' }`. The placeholders of `tag`, `class`
 * and of `attrs` values are attributes of the node. The standard vocabulary has default renderings; a node without one
 * renders as a `div` (block) or `span` (inline) with the class `km-<kind>-<name>` (`km-block-sceneHeading`).
 */
export interface RenderSpec {
  tag: Template;
  /** Classes added to the element: the styling hook of the node. */
  class?: Template;
  /** DOM attributes, by name. */
  attrs?: Readonly<Record<string, Template>>;
}

/** A block of a schema. */
export interface BlockSpec {
  attrs?: Readonly<Record<string, AttrSpec>>;
  /**
   * What the block holds, as a content expression: node names and groups with `|`, `( )`, `*`, `+`, `?` and `{n,m}`, as in
   * ProseMirror (`'inline*'`, `'listItem+'`, `'paragraph block*'`). Default `'inline*'`: a textblock. `''`: a leaf.
   */
  content?: string;
  /** Groups the block belongs to besides `block` (`['list']`), for content expressions. */
  groups?: readonly string[];
  /** The marks allowed in this textblock: names, `'all'` (default) or `'none'`. */
  marks?: readonly string[] | 'all' | 'none';
  /** Raw text: whitespace kept, no marks, no input rules, Enter inserts a newline (`codeBlock`). */
  code?: boolean;
  /** The name shown in block menus and conversion reports. */
  label?: LabelKey;
  render?: RenderSpec;
}

/** An inline mark of a schema. */
export interface MarkSpec {
  attrs?: Readonly<Record<string, AttrSpec>>;
  /** The marks it cannot be combined with: names, or `'all'` (inline code). */
  excludes?: readonly string[] | 'all';
  /** Whether text typed at its end gets it too. Default `true`; `false` for links. */
  inclusive?: boolean;
  label?: LabelKey;
  render?: RenderSpec;
}

/** An inline atom of a schema: a leaf inside text (hard break, image, entity). */
export interface AtomSpec {
  attrs?: Readonly<Record<string, AttrSpec>>;
  /** Its plain text, with attribute placeholders (`'{label}'` for an entity, `'\n'` for a hard break). Default: none. */
  text?: Template;
  label?: LabelKey;
  render?: RenderSpec;
}

/**
 * The schema of a text type. Every block is in the group `block`, every atom and text in `inline`. The schema must have
 * the `defaultBlock` of its syntax (`paragraph` by default); for a type without a syntax (a codec), the default block is
 * the first block of `blocks`.
 */
export interface TextTypeSchema {
  /** The content of the document, as a content expression. Default `'block+'`. */
  content?: string;
  blocks: Readonly<Record<string, BlockSpec>>;
  marks?: Readonly<Record<string, MarkSpec>>;
  atoms?: Readonly<Record<string, AtomSpec>>;
}

// The document model: the JSON form of a document, whatever its text type. It is shaped like ProseMirror's JSON
// (`type`, `attrs`, `content`, `marks`, `text`) so that the engine adapter converts it without a mapping table, but it is
// k-meleon's own contract: no ProseMirror type appears here (docs/adr/0001-engine-encapsulation.md).

/** A JSON value: what an attribute may hold, so that a document always survives `JSON.stringify()`. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** The attributes of a node or a mark (`{ level: 2 }` for a heading, `{ href: '…' }` for a link). */
export type Attrs = { readonly [name: string]: JsonValue };

/**
 * An inline mark on text or on an inline atom: bold, a link… Its `type` is a mark name of the text type's schema.
 * Marks are kept in the order of the schema, without duplicates (as in ProseMirror).
 */
export interface KmMark {
  type: string;
  attrs?: Attrs;
}

/** A run of text, with the marks it carries. `text` is never empty. */
export interface KmTextNode {
  type: 'text';
  text: string;
  marks?: KmMark[];
}

/**
 * A node that is not text: a block (paragraph, heading, list…) or an inline atom (hard break, entity…). Which one it is
 * comes from the schema of the text type, not from the JSON: the name says it.
 */
export interface KmElementNode {
  /** A block or atom name of the text type's schema (camelCase: `paragraph`, `codeBlock`, `hardBreak`). */
  type: string;
  attrs?: Attrs;
  /** The children of a block: blocks, or inline content (text and atoms). Absent for leaves (atoms, `horizontalRule`). */
  content?: KmNode[];
  /** The marks of an inline atom (a bold entity). Blocks have none. */
  marks?: KmMark[];
}

/** Any node of a document. */
export type KmNode = KmTextNode | KmElementNode;

/**
 * A whole document: the root node, `doc`, whose content are blocks. `<km-editor>` gives it with `getDocument()` and
 * takes it with `setDocument()`; `value` is the same document written in the syntax of the active text type
 * (docs/adr/0002-document-model-and-value.md).
 */
export interface KmDocument {
  type: 'doc';
  content: KmNode[];
}

/**
 * A position in the document: an integer between two characters or nodes. Positions are only valid for the document they
 * were taken from. Inside one textblock, consecutive positions are consecutive characters (an inline atom counts one), so
 * an offset from a position the editor gave (the caret, a match) stays in that textblock. Across blocks, the numbering is
 * the engine's: do not compute positions there, take them from the editor.
 */
export type Position = number;

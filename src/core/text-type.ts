// The contract of a text type (docs/adr/0003-text-type-contract.md): what it allows (schema), how it is written (syntax
// or codec), how it is edited (commands, keys, input rules, behaviours, plugins) and shown (toolbar, rendering,
// highlighting). Everything but the escape hatches (codec, command functions, highlighter, plugins) is data.

import type { CommandId, CommandSpec, InputRule, KeyBindings } from './commands';
import type { Attrs, KmDocument, KmElementNode } from './document';
import type { EditorPlugin } from './plugin';
import type { Printer } from './print';
import type { LabelKey, TextTypeSchema } from './schema';
import type { SyntaxDefinition } from './syntax';

/**
 * The name of a text type: kebab-case, unique in a registry (`plain`, `markdown`, `screenplay`). The name `source` is
 * deprecated and refused in 1.0.0: `km-editor--source`, the class it would give an editor, is the class of the source view.
 */
export type TextTypeName = string;

/**
 * The name of an icon of dot-stash's icon set (`$icons` of its SCSS engine: `link`, `pencil`), among them the text editing
 * icons of dot-stash 0.4.0 (`bold`, `italic`, `list-bullet`, `undo`…). `<km-toolbar>` draws the editing icons and `link`; a
 * button with another name, or none, shows its label as text.
 */
export type IconName = string;

/** A button of a toolbar: a command, with an icon and a label (the label of the command by default). */
export interface ToolbarButton {
  command: CommandId;
  icon?: IconName;
  label?: LabelKey;
}

/** A group of buttons: shown side by side (`'group'`, default) or in a drop-down menu (`'menu'`, heading levels). */
export interface ToolbarGroup {
  items: readonly ToolbarButton[];
  label: LabelKey;
  icon?: IconName;
  display?: 'group' | 'menu';
}

/** An item of a toolbar; `'separator'` is a separator. */
export type ToolbarItem = ToolbarButton | ToolbarGroup | 'separator';

/** A clipboard format: a MIME type (`text/plain`, `text/html`, `text/rtf`). */
export type ClipboardFormat = string;

/**
 * What a clipboard format holds: `'source'`, the selection written in this type; `'text'`, its plain text; `'html'`, the
 * HTML of the rich view; or the name of another text type, the selection written in it (when that type is registered).
 */
export type ClipboardContent = 'source' | 'text' | 'html' | TextTypeName;

/** The clipboard formats of a text type. Default: writes `text/plain` (`'text'`) and `text/html`; reads them back. */
export interface ClipboardSpec {
  /** The formats written on copy, and their content. */
  write?: Readonly<Partial<Record<ClipboardFormat, ClipboardContent>>>;
  /** The formats read on paste, by preference: the first one the clipboard has is used. */
  read?: readonly { format: ClipboardFormat; as: ClipboardContent }[];
  /**
   * A copy or a cut that lies within one block writes the text of the selection as `text/plain`, without what the syntax adds
   * (a mark that forces the element, delimiters of emphasis). Default `false`: it is written as `write` says.
   */
  plainWithinBlock?: boolean;
  /**
   * In a type with a `blockFlow`: what a paste into an empty block puts there, from the document read from the clipboard, so
   * that the block's place in the flow is kept. `into`: the empty block (its name and attributes) and the text pasted. One
   * block of the default type then joins the empty block, anything else takes its place, as without this function.
   */
  pasteIntoEmpty?: (document: KmDocument, into: { block: string; attrs: Attrs; text: string }) => KmDocument;
  /**
   * In a type with `behaviors.uppercase`: whether a block read from the clipboard keeps its case where it goes in whole (a
   * name that the source forces, `@McCLANE`). Default: it takes capitals, as typed text does.
   */
  keepsCase?: (block: KmElementNode) => boolean;
}

/**
 * Where Enter and Tab lead from a block (screenplay software): each value is a textblock name of the schema. Without an
 * entry, the key does what it does by default (Enter splits into the same block, or the default block at its end; Tab runs
 * its key binding, if any, else moves the focus). A type with a `tab` or `shiftTab` entry lets the user leave the editor with
 * Escape, then Tab (the next Tab is not the editor's).
 */
export interface BlockFlow {
  /** Enter at the end of a non-empty block: the type of the new block. */
  enter?: string;
  /** Enter in an empty block: the type it becomes. */
  enterEmpty?: string;
  /** Tab: the type the block becomes. */
  tab?: string;
  /** Shift-Tab: the type the block becomes. */
  shiftTab?: string;
}

/** Built-in behaviours a text type turns on, as data. */
export interface TextTypeBehaviors {
  /** Enter and Tab transitions, by block name (screenplay elements). */
  blockFlow?: Readonly<Record<string, BlockFlow>>;
  /**
   * Blocks whose text is in capitals (screenplay scene headings, characters, transitions): what the user types or pastes
   * into one, and the text of a block the user turns into one (by a key or a command), is stored in capitals. A value read by
   * the type, what code writes (`apply()`), and the text a command inserts keep their case.
   */
  uppercase?: readonly string[];
  /** Tab and Shift-Tab indent and outdent lines by `unit`; with `auto`, Enter keeps the indentation (code). */
  indentation?: { unit: string; auto?: boolean };
}

/** A token of highlighted text: a class on `[from, to)`, offsets in the text of the block. */
export interface HighlightToken {
  from: number;
  to: number;
  class: string;
}

/** Syntax highlighting of raw textblocks (code): tokens for the text of a block, recomputed when that block changes. */
export interface Highlighter {
  /** The blocks highlighted (`codeBlock`). */
  blocks: readonly string[];
  highlight(text: string, block: { type: string; attrs: Attrs }): readonly HighlightToken[];
}

/** What a codec gets: its type, and the declarative engine for its syntax, to pre- or post-process. */
export interface CodecContext {
  textType: TextType;
  /** Reads and writes with the type's `syntax`, when it has one. */
  syntax?: { parse(source: string): KmDocument; serialize(document: KmDocument): string };
  /** Reports content that could not be read or written (it ends up in a conversion report or a `kmError`). */
  warn(message: string): void;
}

/**
 * The escape hatch for a format the declarative syntax cannot describe (RTF header tables, Fountain's context rules): code
 * that reads and writes it. A direction the codec does not implement uses the `syntax`.
 */
export interface TextCodec {
  parse?(source: string, context: CodecContext): KmDocument;
  serialize?(document: KmDocument, context: CodecContext): string;
}

/** The fields of a text type, but its format. */
export interface TextTypeBase {
  name: TextTypeName;
  /** The name shown to users (`Markdown`). */
  label: string;
  /** The MIME type of its source (`text/markdown`), for files and the clipboard. */
  mimeType?: string;
  schema: TextTypeSchema;
  commands?: readonly CommandSpec[];
  keymap?: KeyBindings;
  inputRules?: readonly InputRule[];
  toolbar?: readonly ToolbarItem[];
  clipboard?: ClipboardSpec;
  /**
   * Whether the editor can show the source of the type (`mode="source"`, the `toggle-source` command). Default `true`: the source
   * view edits `value` as plain text. `false` for a type whose rich view already is its source (`plain`): the command is
   * unavailable and the editor stays in the rich view (docs/adr/0002-document-model-and-value.md).
   */
  sourceView?: boolean;
  behaviors?: TextTypeBehaviors;
  highlight?: Highlighter;
  /** Classes on `<km-editor>` while the type is active: the styling hook of the type. Default `km-editor--<name>`. */
  className?: string;
  /** The default texts of its label keys, in English; the host application can translate them. */
  labels?: Readonly<Record<LabelKey, string>>;
  plugins?: readonly EditorPlugin[];
  /**
   * How a document of the type is printed: pages of lines, and their stylesheet (`print()` and `printLayout()` of
   * `<km-editor>`). Without it, the type cannot be printed.
   */
  print?: Printer;
}

/**
 * A text type: a kind of text the editor handles (plain text, Markdown, HTML, RTF, screenplay…). Its format is a `syntax`,
 * a `codec`, or both (the codec wins where it implements a direction). Every name it uses (in its syntax, commands, key
 * bindings, toolbar, behaviours) must exist in its schema or among its commands; KM-15 validates it.
 */
export type TextType = TextTypeBase & ({ syntax: SyntaxDefinition; codec?: TextCodec } | { syntax?: SyntaxDefinition; codec: Required<TextCodec> });

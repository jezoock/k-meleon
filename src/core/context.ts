// What commands, behaviours and plugins see of an editor: its state, read-only, and edits as operations. The engine
// adapter implements it; nothing here exposes the engine.

import type { CommandArgs, CommandId, EditOperation, StateQuery } from './commands';
import type { Attrs, KmDocument, Position } from './document';
import type { EditorMode } from './editor';

/**
 * The selection, and what it is in. The editor implements it: it may gain members in a minor release, so that a host implements
 * it in its tests only.
 */
export interface SelectionInfo {
  /** Where the selection started (it does not move when the selection is extended). */
  anchor: Position;
  /** Where it ends: the caret. */
  head: Position;
  /** The smaller of `anchor` and `head`. */
  from: Position;
  /** The larger of `anchor` and `head`. */
  to: Position;
  empty: boolean;
  /** The names of the marks active at the selection (the ones typed text would get). */
  marks: readonly string[];
  /** The textblock of `head`. */
  block: { type: string; attrs: Attrs };
  /**
   * Whether `head` is in code: a raw textblock (a code block, the source view) or inline code (a mark that excludes the others).
   * Text there is not prose: an autocompletion does not open in it.
   */
  code: boolean;
}

/** The editor, for a command, a behaviour or a plugin. */
export interface EditorContext {
  /** The `<km-editor>` element. */
  readonly host: HTMLElement;
  /** The name of the active text type. */
  readonly textType: string;
  readonly mode: EditorMode;
  /** Whether the user cannot edit (`readonly` or `disabled`). Commands still run from code. */
  readonly readOnly: boolean;
  readonly selection: SelectionInfo;
  /** The document, as JSON. It is built for each call: do not call it on every keystroke of a large document. */
  getDocument(): KmDocument;
  /**
   * The text of the selected textblock before the caret, at most `max` characters; an inline atom is U+FFFC, so that
   * `selection.head - text.length` is where the text starts (autocompletion triggers, input rules).
   */
  textBefore(max?: number): string;
  /** The text between two positions; blocks are separated by `\n`, inline atoms are their `text` (see `AtomSpec`). */
  textBetween(from: Position, to: Position): string;
  /** Whether a state query holds at the selection. */
  is(query: StateQuery): boolean;
  /** Applies operations as one transaction (one undo step). Returns `false`, changing nothing, when one does not apply. */
  apply(operations: readonly EditOperation[]): boolean;
  /** Runs a command of the editor (of its text type, its plugins or the core). */
  exec(command: CommandId, args?: CommandArgs): boolean;
  /** Whether a command can run now. */
  canExec(command: CommandId, args?: CommandArgs): boolean;
}

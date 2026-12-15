// Editor plugins: behaviour that data cannot describe (V2 screenplay extras, V4 autocompletion). A plugin adds commands,
// key bindings and input rules as data, and may run code while it is active, through a `PluginContext`.

import type { CommandSpec, InputRule, KeyBindings, KeyChord } from './commands';
import type { EditorContext } from './context';
import type { Position } from './document';

/** Undoes what a setup did: removes listeners, decorations, elements. */
export type Dispose = () => void;

/** A rectangle in viewport coordinates (as `getBoundingClientRect()` gives). */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Something shown over the content without changing the document: classes on a range of text (syntax highlighting, a
 * search match, an autocompletion query), classes on a block, or an element at a position (a widget).
 */
export type Decoration =
  | { kind: 'inline'; from: Position; to: Position; class?: string; attrs?: Readonly<Record<string, string>> }
  | { kind: 'block'; at: Position; class?: string; attrs?: Readonly<Record<string, string>> }
  | { kind: 'widget'; at: Position; render: () => HTMLElement; side?: -1 | 1 };

/** What changed in an update of the editor. */
export interface EditorUpdate {
  docChanged: boolean;
  selectionChanged: boolean;
  /** Whether the change came from the user (typing, pasting, a command) or from code (`value`, `setDocument()`). */
  origin: 'user' | 'api';
}

/** The editor, for an active plugin. */
export interface PluginContext extends EditorContext {
  /** Calls `listener` after every update of the editor. */
  onUpdate(listener: (update: EditorUpdate) => void): Dispose;
  /** Replaces the decorations of this plugin. They are mapped through later edits until replaced again. */
  setDecorations(decorations: readonly Decoration[]): void;
  /**
   * Handles a key before the key bindings: `handler` returns `true` when it handled it (the arrow keys of an open
   * suggestion list). Handlers added last run first.
   */
  onKey(chord: KeyChord, handler: (event: KeyboardEvent) => boolean): Dispose;
  /** The rectangle of a position on screen, to place a floating element (a suggestion list) next to the text. */
  coordsAt(position: Position): Rect;
  /** Shows an element in the overlay layer of the editor (above the content, inside the host). */
  mount(element: HTMLElement): Dispose;
}

/** A plugin of the editor, given by a text type (`TextType.plugins`) or by the host application. */
export interface EditorPlugin {
  /** A unique name (`autocomplete`). */
  name: string;
  commands?: readonly CommandSpec[];
  keymap?: KeyBindings;
  inputRules?: readonly InputRule[];
  /**
   * Runs when the plugin becomes active in an editor (the editor connects, or its text type changes to one that has it);
   * the function it returns runs when it stops being active.
   */
  setup?(context: PluginContext): Dispose | void;
}

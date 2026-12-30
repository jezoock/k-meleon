// Editor plugins: behaviour that data cannot describe (V2 screenplay extras, V4 autocompletion). A plugin adds commands,
// key bindings and input rules as data, and may run code while it is active, through a `PluginContext`. A text type gives
// them (`TextType.plugins`), and so does the host application (`<km-editor>.plugins`, before the type's). Experimental in
// 0.5.0: the shape may change in a minor release (docs/adr/0006-plugins-and-entities.md, docs/guides/plugins.md).

import type { CommandSpec, EditOperation, InputRule, KeyBindings, KeyChord } from './commands';
import type { EditorContext } from './context';
import type { Position } from './document';

/**
 * Undoes what a setup did. The editor removes what the setup registered through its context itself (listeners, key handlers,
 * decorations, mounted elements): a disposer is for the rest (a timer, a request, a listener on `window`).
 * @experimental
 */
export type Dispose = () => void;

/**
 * A rectangle in viewport coordinates (as `getBoundingClientRect()` gives).
 * @experimental
 */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Something shown over the content without changing the document: classes on a range of text (syntax highlighting, a
 * search match, an autocompletion query), classes on a block, or an element at a position (a widget). A block decoration
 * goes on the innermost block around `at` (between blocks, in the document, a list or a quote, the one after it). A decoration out of the document, or an inline
 * one that is empty, is left out.
 *
 * `attrs` are attributes of the DOM: `class` (the one of `attrs` and the one beside it) is added to the classes of the element,
 * and the other keys are set as attributes. `nodeName` is none: it is left out and reported on the console, so that a
 * decoration never wraps what it covers in an element of its own.
 * @experimental
 */
export type Decoration =
  | { kind: 'inline'; from: Position; to: Position; class?: string; attrs?: Readonly<Record<string, string>> }
  | { kind: 'block'; at: Position; class?: string; attrs?: Readonly<Record<string, string>> }
  | { kind: 'widget'; at: Position; render: () => HTMLElement; side?: -1 | 1 };

/**
 * What changed in an update of the editor. The editor gives it: it may gain members in a minor release, and so may the values
 * of `origin`, so that a plugin takes one it does not know as something else, with no exhaustive `switch`.
 * @experimental
 */
export interface EditorUpdate {
  docChanged: boolean;
  selectionChanged: boolean;
  /** Whether the change came from the user (typing, pasting, a command) or from code (`value`, `setDocument()`). */
  origin: 'user' | 'api';
  /**
   * What made a change of the user, where the editor knows it: `paste`, `drop`, `cut`, `history` (undo, redo) or
   * `composition` (an input method, a dead key). Left out for the rest: typing, deleting, a command, an edit of a plugin.
   */
  input?: EditorInput;
}

/**
 * What made a change of the user (`EditorUpdate.input`). It may gain members in a minor release: a plugin takes one it does not
 * know as something else, with no exhaustive `switch`.
 * @experimental
 */
export type EditorInput = 'paste' | 'drop' | 'cut' | 'history' | 'composition';

/**
 * The attributes a plugin may set on the editable element (`PluginContext.setAttributes()`): those of the editable combobox
 * pattern of a suggestion list, which points the element to the list and to its active option while the focus stays in it.
 * @experimental
 */
export type EditableAttribute = 'role' | 'aria-expanded' | 'aria-controls' | 'aria-activedescendant' | 'aria-autocomplete' | 'aria-haspopup' | 'aria-describedby';

/**
 * Values of attributes of the editable element, `null` (or left out) for none: `role` is `combobox` only, `aria-expanded`
 * `true` or `false`, `aria-autocomplete` `list`, `inline`, `both` or `none`, `aria-haspopup` `listbox`, `menu`, `dialog`,
 * `grid`, `tree`, `true` or `false`, and the others ids of elements, separated by spaces.
 * @experimental
 */
export type EditableAttributes = Partial<Record<EditableAttribute, string | null>>;

/**
 * The editor, for an active plugin. Its edits (`apply()`, `exec()`) are the user's: undoable, heard by `kmValueChange`, and in
 * the history of the block builder. Once the plugin stopped, they do nothing and return `false`.
 *
 * The editor implements it: it may gain members in a minor release, so that a host implements it in its tests only.
 * @experimental
 */
export interface PluginContext extends EditorContext {
  /** Calls `listener` after every update of the editor: an edit, or a move of the selection (not a change of decorations). */
  onUpdate(listener: (update: EditorUpdate) => void): Dispose;
  /** Replaces the decorations of this plugin. They are mapped through later edits until replaced again. */
  setDecorations(decorations: readonly Decoration[]): void;
  /**
   * Handles a key before the key bindings: `handler` returns `true` when it handled it (the arrow keys of an open
   * suggestion list). They run only while the user can edit (not `readonly`, not `disabled`), those of the host's plugins
   * first and, within a plugin, the ones added last first. In a block of `<km-block-builder>`, they run before the builder's
   * keys of an editor too (Enter, Escape, the arrows across blocks), so that a handler that takes a key keeps it from the builder.
   */
  onKey(chord: KeyChord, handler: (event: KeyboardEvent) => boolean): Dispose;
  /**
   * The rectangle of a position on screen, to place a floating element (a suggestion list) next to the text. A position out
   * of the document is clamped into it.
   */
  coordsAt(position: Position): Rect;
  /**
   * Shows an element in the overlay layer of the editor: a layer over the viewport (`position: fixed`, in the top layer where
   * the browser has popovers), so that no overflow or stacking context of the page clips it. Place the element with
   * `position: absolute` and the coordinates of `coordsAt()`. The layer lets clicks through; the element takes them. It is
   * raised again over a dialog or a popover the page opens later, when what it holds changes or the content gets the focus.
   */
  mount(element: HTMLElement): Dispose;
  /**
   * Replaces the attributes this plugin sets on the editable element: ARIA attributes of the combobox pattern only (see
   * `EditableAttribute`), over the editor's own (`role="combobox"` replaces `textbox`, and takes `aria-multiline` away while it
   * is set). A name out of the list, or a value that is not allowed, is left out and reported on the console. An empty object
   * gives the editor's own back, as the plugin stopping does. Where two plugins set the same attribute, the first one wins (the
   * host's plugins first).
   */
  setAttributes(attributes: EditableAttributes): void;
  /**
   * Whether `apply(operations)` would apply now, changing nothing: what the schema of the text type takes at a place (an
   * entity, where the type has none, does not apply).
   */
  canApply(operations: readonly EditOperation[]): boolean;
}

/**
 * A plugin of the editor, given by a text type (`TextType.plugins`) or by the host application (`<km-editor>.plugins`).
 * @experimental
 */
export interface EditorPlugin {
  /**
   * A unique name (`autocomplete`): a second active plugin with the same name, or one without a name, is refused (and
   * reported on the console), the host's being first.
   */
  name: string;
  commands?: readonly CommandSpec[];
  keymap?: KeyBindings;
  inputRules?: readonly InputRule[];
  /**
   * Runs when the plugin becomes active in an editor: the rich view shows (the editor connects, leaves the source view), its
   * text type changes to one that has it, or the host sets plugins that have it. The function it returns runs when it stops
   * being active. A setup that throws (or an `async` one that rejects) is reported on the console and stopped;
   * the other plugins go on. An `async` setup gives its disposer later: it runs when the plugin stops, or at once if it has
   * stopped meanwhile.
   */
  setup?(context: PluginContext): Dispose | void | PromiseLike<Dispose | void>;
}

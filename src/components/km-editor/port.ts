// What a component that holds editors (the block builder) asks one, synchronously: it dispatches `kmPort` on the element
// (not bubbling), and the editor puts its port in the detail. Internal: not part of the API of km-editor.

import type { CaretContext, CaretSelection, CarriedContent, JoinedContent, SplitContent } from '../../engine';

/** The event that asks an editor for its port. */
export const PORT_EVENT = 'kmPort';

/**
 * The event an editor dispatches (bubbling) when a plugin opens or closes a list of its editable element (`pluginExpanded()`
 * changed): the block builder closes its "/" menu then, so that one list at a time is the element's.
 */
export const PLUGIN_EXPANDED_EVENT = 'kmPluginExpanded';

export interface EditorPort {
  /** Where the caret is (in the source view, nothing is free: the source is raw text). */
  caret(): CaretContext;
  /** The selection now. */
  selection(): CaretSelection;
  /** Whether the last change of the content is one of its own for a history (a command, a paste, a cut, a drop), not typing. */
  isStep(): boolean;
  /** The content of the editor followed by another value of its type (`EditorEngine.joinWith()`); `undefined` in the source view. */
  join(value: string): JoinedContent | undefined;
  /** The content split in two at the caret (`EditorEngine.splitContent()`); `undefined` in the source view. */
  split(): SplitContent | undefined;
  /** A line of plain text as a value of the editor's type (`EditorEngine.writeText()`). */
  write(text: string): string | undefined;
  /** Puts back a value and a selection the host kept, without `kmInput`. */
  restore(value: string | undefined, selection?: CaretSelection): void;
  /**
   * The content and the caret now, for an editor of the same text type to go on with (`takeOver()`): as they are, a space the
   * value would not keep included. The builder moves what was typed in one editor to another with these (the rich view).
   */
  carry(): CarriedContent;
  takeOver(carried: CarriedContent): void;
  /** Whether an input method is composing text: the focus must not move then. */
  composing(): boolean;
  /** Types a text at the caret, for a host that took an input before the browser inserted it. */
  type(text: string): void;
  /** Focuses the editable element at once, without waiting for `setFocus()`; `at` as there. */
  focus(at?: 'start' | 'end'): void;
  /**
   * Gives the key handlers of the editor's plugins (`onKey()`) a key the host heard first, in the capture phase: `true` when one
   * took it (an open suggestion list takes Enter, Escape and the arrows), and the host stops the key then.
   */
  pluginKey(event: KeyboardEvent): boolean;
  /** Whether a plugin shows a list of the editable element now (an autocompletion): the host keeps its own list closed. */
  pluginExpanded(): boolean;
  /**
   * The attributes of the combobox pattern of a list of the host on the editable element (the "/" menu): over the editor's own,
   * under those of its plugins, so that neither takes the other's away; `undefined` gives the editor's own back. Rich view only.
   */
  setListAttributes(attributes: Readonly<Record<string, string>> | undefined): void;
}

/** The port of a loaded editor; `undefined` before it is. */
export const portOf = (editor: HTMLElement): EditorPort | undefined => {
  const detail: { port?: EditorPort } = {};
  editor.dispatchEvent(new CustomEvent(PORT_EVENT, { detail }));
  return detail.port;
};

// What a component that holds editors (the block builder) asks one, synchronously: it dispatches `kmPort` on the element
// (not bubbling), and the editor puts its port in the detail. Internal: not part of the API of km-editor.

import type { CaretContext, CaretSelection, JoinedContent, SplitContent } from '../../engine';

/** The event that asks an editor for its port. */
export const PORT_EVENT = 'kmPort';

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
  /** Pastes a text at the caret, for a host that took a paste to change it. */
  paste(text: string): void;
  /** Puts back a value and a selection the host kept, without `kmInput`. */
  restore(value: string | undefined, selection?: CaretSelection): void;
}

/** The port of a loaded editor; `undefined` before it is. */
export const portOf = (editor: HTMLElement): EditorPort | undefined => {
  const detail: { port?: EditorPort } = {};
  editor.dispatchEvent(new CustomEvent(PORT_EVENT, { detail }));
  return detail.port;
};

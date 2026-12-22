// The checkbox of a task list item (`listItem` with `checked` `true` or `false`) in the rich view: a real checkbox before the
// item's content. A click or a tap checks or unchecks it, as one undo step, when the user can edit. It is not a stop of the
// Tab key (Tab nests list items): the keyboard uses the command of the type (`toggle-task` in Markdown); a screen reader can
// activate it, and Space checks it when it has the focus.

import type { Node, NodeType } from 'prosemirror-model';
import { splitListItem } from 'prosemirror-schema-list';
import type { Command } from 'prosemirror-state';
import type { EditorView, NodeViewConstructor } from 'prosemirror-view';
import { TASK_ITEM } from './schema';

export interface TaskItemOptions {
  /** The accessible name of the checkboxes. */
  label: () => string;
  /** Checks or unchecks the item that starts at a position. */
  toggle: (position: number) => void;
}

const isTask = (node: Node): boolean => typeof node.attrs.checked === 'boolean';

/** The view of a list item: the element of a plain item, or of a task with its checkbox. */
export const taskItemView =
  ({ label, toggle }: TaskItemOptions): NodeViewConstructor =>
  (node, view, getPos) => {
    const document = view.dom.ownerDocument;
    const dom = document.createElement('li');
    const { type } = node;
    // A plain item that becomes a task, or the reverse, is drawn again.
    if (!isTask(node)) return { dom, contentDOM: dom, update: next => next.type === type && !isTask(next) };
    dom.className = TASK_ITEM.item;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = TASK_ITEM.checkbox;
    box.contentEditable = 'false';
    box.tabIndex = -1;
    const contentDOM = document.createElement('div');
    contentDOM.className = TASK_ITEM.content;
    dom.append(box, contentDOM);
    let current = node;
    const show = () => {
      const checked = current.attrs.checked === true;
      box.checked = checked;
      box.toggleAttribute('checked', checked);
    };
    show();
    syncCheckbox(view, box, label());
    // The press keeps the focus and the selection where they are.
    box.addEventListener('mousedown', event => event.preventDefault());
    box.addEventListener('click', event => {
      const position = view.editable ? getPos() : undefined;
      // Cancelled, the browser puts the checkbox back as it was.
      if (position === undefined) event.preventDefault();
      else toggle(position);
    });
    return {
      dom,
      contentDOM,
      update: next => {
        if (next.type !== type || !isTask(next)) return false;
        current = next;
        show();
        return true;
      },
      // Events of the checkbox are not the editor's (no selection of the item, no handling of its keys).
      stopEvent: event => event.target === box,
      ignoreMutation: mutation => mutation.type !== 'selection' && (mutation.target === box || (mutation.type === 'attributes' && mutation.target === dom)),
    };
  };

/** Gives a checkbox its name, and disables it when the user cannot edit. */
const syncCheckbox = (view: EditorView, box: HTMLInputElement, label: string) => {
  box.setAttribute('aria-label', label);
  box.disabled = !view.editable;
};

/** Updates every checkbox of a view: whether it can be used, and its name (they change without the document). */
export const syncCheckboxes = (view: EditorView, label: string) => {
  view.dom.querySelectorAll<HTMLInputElement>(`input.${TASK_ITEM.checkbox}`).forEach(box => syncCheckbox(view, box, label));
};

/** Enter in a list item: a new item. The new one of a task has a checkbox of its own, unchecked. */
export const splitItem = (itemType: NodeType): Command => {
  const split = splitListItem(itemType);
  return (state, dispatch, view) => {
    const { $from } = state.selection;
    const item = $from.depth > 1 ? $from.node(-1) : undefined;
    if (!dispatch || item?.type !== itemType || !isTask(item)) return split(state, dispatch, view);
    // At the start of the text of an item, the new item is the empty one left before it.
    const before = $from.parentOffset === 0 && $from.index(-1) === 0 && $from.parent.content.size > 0;
    return split(
      state,
      tr => {
        const { $from: $caret } = tr.selection;
        let position = $caret.before($caret.depth - 1);
        if (before) position -= tr.doc.resolve(position).nodeBefore?.nodeSize ?? 0;
        const node = tr.doc.nodeAt(position);
        if (node?.type === itemType) tr.setNodeMarkup(position, undefined, { ...node.attrs, checked: false });
        dispatch(tr);
      },
      view,
    );
  };
};

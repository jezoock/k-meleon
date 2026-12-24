// What the builder reads from or does to the DOM outside of its render: the order of the items of a list, put back as the
// tree has them, and where the caret is in an editor.

/** The key of an item of a list of blocks: the id of its block. */
const keyOf = (element: Element): string | null => element.getAttribute('data-key');

/**
 * Puts the items of a list (its children with a `data-key`) in the order of `keys`, moving as few as it can: each item that
 * is not where it should be is put before the first one that is not placed yet. The other children (the parts of the list)
 * are not moved. The order of the DOM is then the order the builder last drew, which Stencil's keyed diff takes for granted.
 */
export const restoreOrder = (list: Element, keys: readonly string[]): void => {
  const items = new Map<string, Element>();
  for (const child of Array.from(list.children)) {
    const key = keyOf(child);
    if (key !== null) items.set(key, child);
  }
  const nextItem = (element: Element | null): Element | null => {
    let next = element;
    while (next && keyOf(next) === null) next = next.nextElementSibling;
    return next;
  };
  let reference = nextItem(list.firstElementChild);
  for (const key of keys) {
    const item = items.get(key);
    if (!item) continue;
    if (item === reference) reference = nextItem(reference.nextElementSibling);
    else list.insertBefore(item, reference);
  }
};

/** The box of the caret of a collapsed range: its own, else the one of the element it is in or next to. */
const caretBox = (range: Range): DOMRect => {
  const rects = Array.from(range.getClientRects()).filter(rect => rect.height > 0);
  if (rects.length) return rects[0];
  const container = range.startContainer;
  let element: Element | null = container.nodeType === Node.ELEMENT_NODE ? (container as Element) : container.parentElement;
  if (container.nodeType === Node.ELEMENT_NODE) {
    const child = container.childNodes[range.startOffset] ?? container.childNodes[range.startOffset - 1];
    if (child?.nodeType === Node.ELEMENT_NODE) element = child as Element;
  }
  return (element ?? (container as Element)).getBoundingClientRect();
};

/**
 * Whether the caret is on the first line (`top`) and on the last line (`bottom`) of an editable element: nothing of the
 * content is drawn above it, or below it. Both `false` without a collapsed selection in the element. Lines are told apart
 * by their boxes, so a wrapped line counts as several, as the arrow keys see them.
 */
export const caretEdge = (content: HTMLElement): { top: boolean; bottom: boolean } => {
  const selection = content.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return { top: false, bottom: false };
  const caret = selection.getRangeAt(0);
  if (!content.contains(caret.startContainer)) return { top: false, bottom: false };
  const box = caretBox(caret);
  const lineHeight = parseFloat(getComputedStyle(content).lineHeight);
  const half = (box.height || (Number.isFinite(lineHeight) ? lineHeight : 16)) / 2;
  /** The boxes of the content between the caret and one end of the element. */
  const boxes = (toStart: boolean) => {
    const range = content.ownerDocument.createRange();
    range.selectNodeContents(content);
    if (toStart) range.setEnd(caret.startContainer, caret.startOffset);
    else range.setStart(caret.startContainer, caret.startOffset);
    return Array.from(range.getClientRects()).filter(rect => rect.height > 0);
  };
  return {
    top: boxes(true).every(rect => rect.top > box.top - half),
    bottom: boxes(false).every(rect => rect.bottom < box.bottom + half),
  };
};

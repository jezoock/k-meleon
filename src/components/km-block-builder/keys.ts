// The keys of the block builder, as pure functions of a key event (see the readme, "Keyboard"). The component reads the DOM
// (where the caret is) and acts; what a key means is decided here.

/** What a key event says: its key and its modifiers. */
export interface KeyInput {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  keyCode?: number;
  code?: string;
}

const hasModifier = (event: KeyInput) => !!(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);

/** Where the focus goes from a block (its item has the focus): the block before or after it in reading order, the first or the last. */
export type BlockStep = -1 | 1 | 'first' | 'last';

/**
 * The keys of a block that has the focus itself (not an element in it), once its list let them go (a block picked up moves
 * with the arrow keys instead): Up and Down go to the block before and after it, Home and End to the first and last block.
 */
export const blockKeyStep = (event: KeyInput): BlockStep | undefined => {
  if (hasModifier(event)) return undefined;
  switch (event.key) {
    case 'ArrowUp':
      return -1;
    case 'ArrowDown':
      return 1;
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    default:
      return undefined;
  }
};

/**
 * The keys of the editor of a text block that leave it: Up on its first line and Down on its last line go to the block before
 * and after it (`edge` says whether the caret is there), Escape goes to the block itself.
 */
export const editorKeyAction = (event: KeyInput, edge: { top: boolean; bottom: boolean }): -1 | 1 | 'block' | undefined => {
  if (hasModifier(event)) return undefined;
  if (event.key === 'ArrowUp' && edge.top) return -1;
  if (event.key === 'ArrowDown' && edge.bottom) return 1;
  if (event.key === 'Escape') return 'block';
  return undefined;
};

/**
 * The index of the item a key moves to in a row of `count` items (a toolbar: Left and Right, Home and End, from right to left
 * when `rtl`) or a column (a menu: Up and Down, Home and End), wrapping at the ends; `undefined` for another key.
 */
export const rovingIndex = (event: KeyInput, index: number, count: number, axis: 'row' | 'column', rtl = false): number | undefined => {
  if (count <= 0 || event.altKey || event.ctrlKey || event.metaKey) return undefined;
  const back = axis === 'row' ? (rtl ? 'ArrowRight' : 'ArrowLeft') : 'ArrowUp';
  const forward = axis === 'row' ? (rtl ? 'ArrowLeft' : 'ArrowRight') : 'ArrowDown';
  switch (event.key) {
    case back:
      return (index - 1 + count) % count;
    case forward:
      return (index + 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
};

/** Alt+F10: from a block or its editor, to the block toolbar (as from an editor to its formatting toolbar). */
export const isToolbarShortcut = (event: KeyInput): boolean => event.key === 'F10' && !!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

/** The `z` or `y` of the key pressed, whatever its layout writes there: by its `keyCode`, or its `code` without one. */
const positionLetter = ({ keyCode, code }: KeyInput) => {
  if (keyCode) return keyCode === 90 ? 'z' : keyCode === 89 ? 'y' : '';
  return code === 'KeyZ' ? 'z' : code === 'KeyY' ? 'y' : '';
};

/**
 * The keys of the history of the builder: Mod-z undoes, Mod-Shift-z and Mod-y redo (`Mod`: Command on Apple platforms,
 * Control elsewhere), as in an editor. On a layout that gives no Latin letter there (Cyrillic, Greek…), the letter is the one of
 * the key pressed, as the keymaps of an editor read it (`keyCode`, or `code` where there is none).
 */
export const historyKey = (event: KeyInput, apple: boolean): 'undo' | 'redo' | undefined => {
  const mod = apple ? event.metaKey : event.ctrlKey;
  if (!mod || event.altKey || (apple ? event.ctrlKey : event.metaKey)) return undefined;
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : positionLetter(event);
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  return key === 'y' && !event.shiftKey ? 'redo' : undefined;
};

/** Whether a key is pressed with Shift and no other modifier. */
export const isShiftOnly = (event: KeyInput): boolean => !!event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;

/** Whether a key is pressed alone: no modifier. */
export const isPlainKey = (event: KeyInput): boolean => !hasModifier(event);

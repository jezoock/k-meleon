// Key bindings: the platform-neutral chords of the contracts (`Mod-b`, `Shift-Enter`) in ProseMirror's notation.

import type { KeyBindings } from '../core';

export { toEngineChord } from '../core/keys';

/** The key bindings of every editor (the core commands): undo, redo, select all. */
export const CORE_KEYMAP: KeyBindings = {
  'Mod-z': 'undo',
  'Mod-Shift-z': 'redo',
  'Mod-y': 'redo',
  'Mod-a': 'select-all',
};

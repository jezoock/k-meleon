// Key bindings: the platform-neutral chords of the contracts (`Mod-b`, `Shift-Enter`) in ProseMirror's notation.

import type { KeyBindings, KeyChord } from '../core';

/** The modifiers of a chord, by name in the contracts (any case), and their name for ProseMirror. */
const MODIFIERS: Record<string, string> = { mod: 'Mod', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' };

/** Key names written as words where `KeyboardEvent.key` gives a character. */
const KEY_NAMES: Record<string, string> = { space: ' ', spacebar: ' ' };

/** The key bindings of every editor (the core commands): undo, redo, select all. */
export const CORE_KEYMAP: KeyBindings = {
  'Mod-z': 'undo',
  'Mod-Shift-z': 'redo',
  'Mod-y': 'redo',
  'Mod-a': 'select-all',
};

/**
 * A chord in ProseMirror's notation: modifiers in a fixed order, then the key. Throws for an unknown modifier or a chord
 * without a key.
 */
export const toEngineChord = (chord: KeyChord): string => {
  // A `-` at the end is the key itself (`Mod--`).
  const parts = chord.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  if (!key) throw new RangeError(`The key binding "${chord}" has no key.`);
  const modifiers = new Set<string>();
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (!modifier) throw new RangeError(`The key binding "${chord}" has an unknown modifier "${part}" (Mod, Ctrl, Alt, Shift or Meta).`);
    modifiers.add(modifier);
  }
  const name = KEY_NAMES[key.toLowerCase()] ?? key;
  return [...['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'].filter(modifier => modifiers.has(modifier)), name].join('-');
};

// Key bindings of a text type (`Mod-b`) as a toolbar shows them: `⌘B` or `Ctrl+B` in a tooltip, `Meta+B` or `Control+B` in
// `aria-keyshortcuts`. `Mod` is Cmd on Apple platforms and Ctrl elsewhere.

import type { KeyChord } from '../../core';

/** The platform, as a navigator tells it (the parts that say whether it is an Apple one). */
export interface PlatformInfo {
  userAgentData?: { platform?: string };
  platform?: string;
}

/** Whether the platform is an Apple one (macOS, iOS, iPadOS), where `Mod` is the Command key. */
export const isApplePlatform = (info: PlatformInfo | undefined = typeof navigator === 'undefined' ? undefined : (navigator as PlatformInfo)): boolean =>
  /mac|iphone|ipad|ipod/i.test(info?.userAgentData?.platform || info?.platform || '');

const MODIFIERS: Record<string, 'Mod' | 'Ctrl' | 'Alt' | 'Shift' | 'Meta'> = { mod: 'Mod', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' };

/** A chord split in its modifiers (Mod resolved to Meta or Ctrl) and its key; `undefined` for a chord that has no key. */
const parse = (chord: KeyChord, apple: boolean): { modifiers: Set<'Ctrl' | 'Alt' | 'Shift' | 'Meta'>; key: string } | undefined => {
  // A `-` at the end is the key itself (`Mod--`).
  const parts = chord.split(/-(?!$)/);
  const key = parts.pop();
  if (!key) return undefined;
  const modifiers = new Set<'Ctrl' | 'Alt' | 'Shift' | 'Meta'>();
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (!modifier) return undefined;
    modifiers.add(modifier === 'Mod' ? (apple ? 'Meta' : 'Ctrl') : modifier);
  }
  return { modifiers, key };
};

const MAC_SYMBOLS = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' } as const;
const MAC_KEYS: Record<string, string> = { Enter: '↩', Tab: '⇥', Backspace: '⌫', Delete: '⌦', Escape: '⎋', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
const KEY_NAMES: Record<string, string> = { ' ': 'Space', 'space': 'Space', 'spacebar': 'Space', 'Esc': 'Escape' };

const keyName = (key: string) => KEY_NAMES[key.toLowerCase()] ?? KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));

/** A chord as a person reads it: `⌘⇧8` on an Apple platform, `Ctrl+Shift+8` elsewhere. An invalid chord gives `''`. */
export const formatShortcut = (chord: KeyChord, apple: boolean): string => {
  const parsed = parse(chord, apple);
  if (!parsed) return '';
  const key = keyName(parsed.key);
  if (apple) {
    const symbols = (['Ctrl', 'Alt', 'Shift', 'Meta'] as const).filter(modifier => parsed.modifiers.has(modifier)).map(modifier => MAC_SYMBOLS[modifier]);
    return `${symbols.join('')}${MAC_KEYS[key] ?? key}`;
  }
  return [...(['Ctrl', 'Alt', 'Shift', 'Meta'] as const).filter(modifier => parsed.modifiers.has(modifier)), key].join('+');
};

/** A chord as `aria-keyshortcuts` writes it: `Meta+B`, `Control+Alt+1`, `Control+Shift+8`. An invalid chord gives `''`. */
export const toAriaKeyShortcut = (chord: KeyChord, apple: boolean): string => {
  const parsed = parse(chord, apple);
  if (!parsed) return '';
  const names = { Meta: 'Meta', Ctrl: 'Control', Alt: 'Alt', Shift: 'Shift' } as const;
  const modifiers = (['Meta', 'Ctrl', 'Alt', 'Shift'] as const).filter(modifier => parsed.modifiers.has(modifier)).map(modifier => names[modifier]);
  return [...modifiers, keyName(parsed.key)].join('+');
};

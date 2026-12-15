import { describe, expect, it } from 'vitest';
import { CORE_COMMAND_IDS } from '../core';
import { CORE_KEYMAP, toEngineChord } from './keymap';

describe('key chords', () => {
  it.each([
    ['Mod-b', 'Mod-b'],
    ['Shift-Mod-z', 'Mod-Shift-z'],
    ['mod-alt-1', 'Mod-Alt-1'],
    ['Ctrl-Meta-Enter', 'Ctrl-Meta-Enter'],
    ['Tab', 'Tab'],
    ['Mod--', 'Mod--'],
    ['Mod-Space', 'Mod- '],
  ])('%s is %s for the engine', (chord, expected) => {
    expect(toEngineChord(chord)).toBe(expected);
  });

  it('refuses an unknown modifier', () => {
    expect(() => toEngineChord('Cmd-b')).toThrow(/unknown modifier "Cmd"/);
  });

  it('binds core commands only in the core key map', () => {
    expect(Object.values(CORE_KEYMAP).every(id => (CORE_COMMAND_IDS as readonly string[]).includes(id as string))).toBe(true);
  });
});

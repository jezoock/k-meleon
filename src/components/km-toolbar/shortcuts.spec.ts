import { describe, expect, it } from 'vitest';
import { formatShortcut, isApplePlatform, toAriaKeyShortcut } from './shortcuts';

describe('isApplePlatform', () => {
  it.each([
    [{ platform: 'MacIntel' }, true],
    [{ platform: 'iPhone' }, true],
    [{ platform: 'iPad' }, true],
    [{ userAgentData: { platform: 'macOS' }, platform: 'Linux x86_64' }, true],
    [{ platform: 'Linux x86_64' }, false],
    [{ platform: 'Win32' }, false],
    [{}, false],
    [undefined, false],
  ])('%j → %s', (info, expected) => {
    expect(isApplePlatform(info)).toBe(expected);
  });
});

describe('formatShortcut', () => {
  it.each([
    ['Mod-b', '⌘B', 'Ctrl+B'],
    ['Mod-Shift-8', '⇧⌘8', 'Ctrl+Shift+8'],
    ['Mod-Alt-1', '⌥⌘1', 'Ctrl+Alt+1'],
    ['Mod-Shift-z', '⇧⌘Z', 'Ctrl+Shift+Z'],
    ['Ctrl-Alt-Shift-k', '⌃⌥⇧K', 'Ctrl+Alt+Shift+K'],
    ['Tab', '⇥', 'Tab'],
    ['Shift-Enter', '⇧↩', 'Shift+Enter'],
    ['Mod-Space', '⌘Space', 'Ctrl+Space'],
    ['Mod--', '⌘-', 'Ctrl+-'],
    ['meta-b', '⌘B', 'Meta+B'],
  ])('%s is %s on an Apple platform, %s elsewhere', (chord, apple, other) => {
    expect(formatShortcut(chord, true)).toBe(apple);
    expect(formatShortcut(chord, false)).toBe(other);
  });

  it('gives nothing for a chord that has no key or an unknown modifier', () => {
    expect(formatShortcut('Cmd-b', false)).toBe('');
    expect(formatShortcut('', true)).toBe('');
  });
});

describe('toAriaKeyShortcut', () => {
  it.each([
    ['Mod-b', 'Meta+B', 'Control+B'],
    ['Mod-Alt-1', 'Meta+Alt+1', 'Control+Alt+1'],
    ['Mod-Shift-8', 'Meta+Shift+8', 'Control+Shift+8'],
    ['Shift-Enter', 'Shift+Enter', 'Shift+Enter'],
    ['Tab', 'Tab', 'Tab'],
    ['Ctrl-Meta-x', 'Meta+Control+X', 'Meta+Control+X'],
  ])('%s is %s on an Apple platform, %s elsewhere', (chord, apple, other) => {
    expect(toAriaKeyShortcut(chord, true)).toBe(apple);
    expect(toAriaKeyShortcut(chord, false)).toBe(other);
  });

  it('gives nothing for an invalid chord', () => {
    expect(toAriaKeyShortcut('Cmd-b', false)).toBe('');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolbarSpec } from '../../core';
import { STANDARD_LABELS } from './labels';
import { buildToolbar, commandsOf, isButtonDisabled, resetWarnings, warnUnknownCommand } from './model';

const spec = (overrides: Partial<ToolbarSpec> = {}): ToolbarSpec => ({
  type: 'test',
  items: [],
  commands: { 'bold': { label: 'bold' }, 'italic': { label: 'italic' }, 'heading-1': { label: 'heading1' }, 'heading-2': {}, 'undo': {}, 'toggle-source': {} },
  shortcuts: { 'bold': ['Mod-b'], 'heading-1': ['Mod-Alt-1'], 'undo': ['Mod-z'], 'redo': ['Mod-Shift-z', 'Mod-y'] },
  labels: { formatting: 'Formatting', blockType: 'Block type', heading1: 'Heading 1' },
  ...overrides,
});

const options = { labels: [undefined, { bold: 'Bold of the type' }, STANDARD_LABELS], apple: false, warn: vi.fn() };

afterEach(() => {
  options.warn.mockReset();
  resetWarnings();
});

describe('buildToolbar', () => {
  it('builds a button: label, icon, shortcut and title', () => {
    const [bold] = buildToolbar(spec({ items: [{ command: 'bold', icon: 'bold' }] }), options);
    expect(bold).toMatchObject({
      kind: 'button',
      command: 'bold',
      label: 'Bold of the type',
      icon: 'bold',
      shortcut: 'Ctrl+B',
      keyShortcuts: 'Control+B',
      title: 'Bold of the type (Ctrl+B)',
    });
    const [apple] = buildToolbar(spec({ items: [{ command: 'bold', icon: 'bold' }] }), { ...options, apple: true });
    expect(apple).toMatchObject({ shortcut: '⌘B', keyShortcuts: 'Meta+B', title: 'Bold of the type (⌘B)' });
  });

  it('resolves the label of a button: its own key, then its command, then the id, then a text made from it', () => {
    const items = buildToolbar(
      spec({
        items: [{ command: 'bold', label: 'custom' }, { command: 'italic' }, { command: 'heading-1' }, { command: 'heading-2' }, { command: 'undo' }, { command: 'toggle-source' }],
      }),
      { ...options, labels: [{ custom: 'My bold' }, { bold: 'Bold of the type' }, STANDARD_LABELS] },
    );
    expect(items.map(item => (item.kind === 'button' ? item.label : ''))).toEqual(['My bold', 'Italic', 'Heading 1', 'Heading 2', 'Undo', 'Source']);
  });

  it('leaves the key binding and the title short when there is none, and gives all the bindings to aria-keyshortcuts', () => {
    const items = buildToolbar(spec({ items: [{ command: 'italic' }, { command: 'redo' }], commands: { italic: {}, redo: {} } }), options);
    expect(items[0]).toMatchObject({ title: 'Italic' });
    expect(items[0]).not.toHaveProperty('shortcut');
    expect(items[0]).not.toHaveProperty('keyShortcuts');
    expect(items[1]).toMatchObject({ shortcut: 'Ctrl+Shift+Z', keyShortcuts: 'Control+Shift+Z Control+Y' });
  });

  it('keeps an icon the toolbar can draw, and drops the others, which leaves the label as text', () => {
    const items = buildToolbar(spec({ items: [{ command: 'bold', icon: 'bold' }, { command: 'italic', icon: 'no-such-icon' }, { command: 'undo' }] }), options);
    expect(items.map(item => (item.kind === 'button' ? (item.icon ?? null) : 'x'))).toEqual(['bold', null, null]);
  });

  it('builds groups and menus, resolving their labels and icons', () => {
    const items = buildToolbar(
      spec({
        items: [
          { label: 'formatting', items: [{ command: 'bold' }, { command: 'italic' }] },
          { label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'heading-1' }, { command: 'heading-2' }] },
          { label: 'noText', icon: 'unknown', display: 'group', items: [{ command: 'undo' }] },
        ],
      }),
      { ...options, labels: [{ formatting: 'Formatting', blockType: 'Block type' }, STANDARD_LABELS] },
    );
    expect(items).toMatchObject([
      { kind: 'group', label: 'Formatting', items: [{ command: 'bold' }, { command: 'italic' }] },
      { kind: 'menu', label: 'Block type', icon: 'heading', items: [{ command: 'heading-1' }, { command: 'heading-2' }] },
      { kind: 'group', label: 'No text', items: [{ command: 'undo' }] },
    ]);
    expect(new Set(items.flatMap(item => (item.kind === 'separator' ? [] : [item.key, ...('items' in item ? item.items.map(button => button.key) : [])]))).size).toBe(8);
  });

  it('leaves out the unknown commands, warns for each, and drops the groups and separators they leave empty', () => {
    const items = buildToolbar(
      spec({
        items: [
          'separator',
          { command: 'ghost' },
          'separator',
          { command: 'bold' },
          'separator',
          { label: 'blockType', display: 'menu', items: [{ command: 'phantom' }] },
          'separator',
          { command: 'ghost' },
        ],
      }),
      options,
    );
    expect(items.map(item => item.kind)).toEqual(['button']);
    expect(options.warn.mock.calls).toEqual([
      ['ghost', 'test'],
      ['phantom', 'test'],
      ['ghost', 'test'],
    ]);
  });

  it('keeps one separator between items', () => {
    const items = buildToolbar(spec({ items: [{ command: 'bold' }, 'separator', 'separator', { command: 'italic' }, 'separator'] }), options);
    expect(items.map(item => item.kind)).toEqual(['button', 'separator', 'button']);
  });

  it('is empty for a type without a toolbar', () => {
    expect(buildToolbar(spec(), options)).toEqual([]);
  });
});

describe('warnUnknownCommand', () => {
  it('warns once for a text type and a command', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warnUnknownCommand('ghost', 'one');
    warnUnknownCommand('ghost', 'one');
    warnUnknownCommand('ghost', 'two');
    warnUnknownCommand('phantom', 'one');
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0][0]).toContain('"ghost"');
    expect(warn.mock.calls[0][0]).toContain('"one"');
  });
});

describe('commandsOf', () => {
  it('lists the commands of the buttons, groups and menus once', () => {
    const items = buildToolbar(
      spec({
        items: [
          { command: 'bold' },
          { label: 'formatting', items: [{ command: 'bold' }, { command: 'italic' }] },
          'separator',
          { label: 'blockType', display: 'menu', items: [{ command: 'heading-1' }] },
        ],
      }),
      options,
    );
    expect(commandsOf(items)).toEqual(['bold', 'italic', 'heading-1']);
  });
});

describe('isButtonDisabled', () => {
  const enabled = { enabled: true, active: false, toggle: false };
  const rich = { locked: false, mode: 'rich' };

  it('is disabled where the command cannot run, or is not known yet', () => {
    expect(isButtonDisabled('bold', enabled, rich)).toBe(false);
    expect(isButtonDisabled('bold', { ...enabled, enabled: false }, rich)).toBe(true);
    expect(isButtonDisabled('bold', undefined, rich)).toBe(true);
  });

  it('is disabled for every command while the editor is readonly or disabled', () => {
    expect(isButtonDisabled('bold', enabled, { locked: true, mode: 'rich' })).toBe(true);
    expect(isButtonDisabled('undo', enabled, { locked: true, mode: 'rich' })).toBe(true);
  });

  it('leaves a command that keeps the content available, unless the editor is disabled', () => {
    for (const mode of ['rich', 'source']) {
      expect(isButtonDisabled('print', enabled, { locked: true, disabled: false, mode }, true)).toBe(false);
      expect(isButtonDisabled('print', enabled, { locked: true, disabled: true, mode }, true)).toBe(true);
      expect(isButtonDisabled('print', { ...enabled, enabled: false }, { locked: false, mode }, true)).toBe(true);
    }
  });

  it('is disabled in the source view, but for the command that leaves it', () => {
    expect(isButtonDisabled('bold', enabled, { locked: false, mode: 'source' })).toBe(true);
    expect(isButtonDisabled('toggle-source', enabled, { locked: false, mode: 'source' })).toBe(false);
  });
});

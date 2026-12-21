import { describe, expect, it } from 'vitest';
import type { TextType } from '../core';
import { markdown } from '../../test/fixtures/text-types';
import { plain } from '../types/plain';
import { buildToolbarSpec } from './toolbar';

describe('buildToolbarSpec', () => {
  it('has the core commands, undo and redo as items and no texts for plain text', () => {
    const spec = buildToolbarSpec(plain);
    expect(spec).toMatchObject({
      type: 'plain',
      items: [
        { command: 'undo', icon: 'undo' },
        { command: 'redo', icon: 'redo' },
      ],
      labels: {},
    });
    expect(Object.keys(spec.commands)).toEqual(['undo', 'redo', 'select-all', 'toggle-source']);
    expect(spec.shortcuts).toEqual({ 'undo': ['Mod-z'], 'redo': ['Mod-Shift-z', 'Mod-y'], 'select-all': ['Mod-a'] });
  });

  it('gives the toolbar, commands with their labels, key bindings and texts of a type', () => {
    const spec = buildToolbarSpec(markdown);
    expect(spec.type).toBe(markdown.name);
    expect(spec.items).toBe(markdown.toolbar);
    expect(spec.commands.bold).toEqual({ label: 'bold' });
    expect(spec.commands['sink-list-item']).toEqual({});
    expect(spec.commands.undo).toEqual({});
    expect(spec.shortcuts.bold).toEqual(['Mod-b']);
    expect(spec.shortcuts['heading-1']).toEqual(['Mod-Alt-1']);
    expect(spec.labels.bold).toBe('Bold');
  });

  it('adds the commands and key bindings of the plugins, and keeps the first binding of a chord', () => {
    const type: TextType = {
      ...plain,
      name: 'with-plugin',
      commands: [{ id: 'one', run: [{ op: 'insertText', text: '1' }] }],
      keymap: { 'Mod-1': 'one', 'Mod-z': 'one' },
      plugins: [{ name: 'p', commands: [{ id: 'two', label: 'two', run: [{ op: 'insertText', text: '2' }] }], keymap: { 'Mod-2': { command: 'two' }, 'Mod-1': 'two' } }],
    };
    const spec = buildToolbarSpec(type);
    expect(spec.commands.two).toEqual({ label: 'two' });
    // The plugin's key map is consulted first: it has `Mod-1`.
    expect(spec.shortcuts.two).toEqual(['Mod-2', 'Mod-1']);
    expect(spec.shortcuts.one).toEqual(['Mod-z']);
    // `Mod-z` is the type's: the core's `undo` has lost it.
    expect(spec.shortcuts.undo).toBeUndefined();
  });
});

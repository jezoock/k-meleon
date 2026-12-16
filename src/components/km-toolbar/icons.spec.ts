import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TextType, ToolbarItem } from '../../core';
import { textTypes } from '../../../test/fixtures/text-types';
import { TOOLBAR_ICONS, isToolbarIcon } from './icons';

describe('the icons of the toolbar', () => {
  it('are the ones the stylesheet draws, and all of them are in the icon set of dot-stash', () => {
    const source = readFileSync(new URL('./km-toolbar.scss', import.meta.url), 'utf8');
    const list = /\$km-toolbar-icons:\s*\(([^)]*)\)/.exec(source)?.[1] ?? '';
    const drawn = list
      .split(',')
      .map(name => name.trim())
      .filter(Boolean);
    expect(drawn).toEqual([...TOOLBAR_ICONS]);

    const icons = JSON.parse(readFileSync(new URL('../../../node_modules/dot-stash/scss/engine/icons/icons.json', import.meta.url), 'utf8')) as { icons: Record<string, unknown> };
    for (const name of TOOLBAR_ICONS) expect(Object.keys(icons.icons), name).toContain(name);
  });

  it('cover the 34 text editing icons of dot-stash 0.4.0, and link', () => {
    for (const name of ['bold', 'italic', 'underline', 'strikethrough', 'heading-3', 'list-bullet', 'blockquote', 'code-block', 'source-code', 'undo', 'redo', 'link']) {
      expect(isToolbarIcon(name), name).toBe(true);
    }
    expect(TOOLBAR_ICONS.filter(name => !['link', 'angle-down'].includes(name))).toHaveLength(34);
  });

  it('are the ones the toolbars of the fixture text types use', () => {
    const names = (items: readonly ToolbarItem[]): (string | undefined)[] =>
      items.flatMap(item => (item === 'separator' ? [] : 'items' in item ? [item.icon, ...names(item.items)] : [item.icon]));
    for (const type of textTypes as TextType[]) for (const name of names(type.toolbar ?? [])) if (name) expect(isToolbarIcon(name), `${type.name}: ${name}`).toBe(true);
  });

  it('say that a missing or unknown name is not one', () => {
    expect(isToolbarIcon(undefined)).toBe(false);
    expect(isToolbarIcon('')).toBe(false);
    expect(isToolbarIcon('no-such-icon')).toBe(false);
  });
});

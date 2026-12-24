// The items of a toolbar, built from the `ToolbarSpec` of the active text type: labels resolved, icons checked, key bindings
// formatted, unknown commands left out. Pure: the component draws the result.

import type { CommandId, CommandState, LabelKey, ToolbarButton, ToolbarGroup, ToolbarItem, ToolbarSpec } from '../../core';
import { isToolbarIcon } from './icons';
import { camelCase, humanize, resolveText } from './labels';
import type { LabelTable } from './labels';
import { formatShortcut, toAriaKeyShortcut } from './shortcuts';

/** A button, in the toolbar or in a menu. */
export interface ToolbarButtonModel {
  kind: 'button';
  /** Unique in the toolbar: the roving tabindex and the focus use it. */
  key: string;
  command: CommandId;
  label: string;
  /** The icon, when the toolbar can draw it: without one, the label is the text of the button. */
  icon?: string;
  /** The first key binding, as a person reads it (`Ctrl+B`). */
  shortcut?: string;
  /** All the key bindings, for `aria-keyshortcuts` (`Control+B`). */
  keyShortcuts?: string;
  /** The tooltip: the label, and the key binding in brackets. */
  title: string;
  /** The command changes nothing in the content (`CommandSpec.keepsContent`). */
  keepsContent?: boolean;
}

/** Buttons side by side, as a labelled group. */
export interface ToolbarGroupModel {
  kind: 'group';
  key: string;
  label: string;
  items: ToolbarButtonModel[];
}

/** A menu button, whose menu holds the buttons of a group. */
export interface ToolbarMenuModel {
  kind: 'menu';
  key: string;
  label: string;
  icon?: string;
  items: ToolbarButtonModel[];
}

export interface ToolbarSeparatorModel {
  kind: 'separator';
  key: string;
}

export type ToolbarItemModel = ToolbarButtonModel | ToolbarGroupModel | ToolbarMenuModel | ToolbarSeparatorModel;

export interface BuildOptions {
  /** The texts by label key, the highest priority first (the application's, then the text type's, then the standard ones). */
  labels: readonly (LabelTable | undefined)[];
  /** Whether `Mod` is the Command key. */
  apple: boolean;
  /** Commands whose buttons are left out (undo and redo, where the component around the editor has its own). */
  omit?: ReadonlySet<CommandId>;
  /** Called once per unknown command (the default logs a `console.warn`). */
  warn?: (command: CommandId, type: string) => void;
}

const warned = new Set<string>();

/** Warns once per text type and command: an item whose command nobody defined is left out. */
export const warnUnknownCommand = (command: CommandId, type: string): void => {
  const key = `${type}\n${command}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[km-toolbar] The toolbar of the text type "${type}" has a button for the unknown command "${command}": it is left out.`);
};

/** Forgets what was warned of (for the tests). */
export const resetWarnings = (): void => warned.clear();

const isGroup = (item: ToolbarItem): item is ToolbarGroup => typeof item === 'object' && 'items' in item;

/** The commands a list of items runs, without repeating one. */
export const commandsOf = (items: readonly ToolbarItemModel[]): CommandId[] => {
  const commands = new Set<CommandId>();
  for (const item of items) {
    if (item.kind === 'button') commands.add(item.command);
    else if (item.kind === 'group' || item.kind === 'menu') item.items.forEach(button => commands.add(button.command));
  }
  return [...commands];
};

/** The items of the toolbar of a text type, ready to draw; the text of a label, icon and shortcut resolved. */
export const buildToolbar = (spec: ToolbarSpec, { labels, apple, omit, warn = warnUnknownCommand }: BuildOptions): ToolbarItemModel[] => {
  // Keys come from what the item is, not where it is: the tab stop survives a rebuild (a change of text type) that keeps the command.
  const used = new Map<string, number>();
  const uniqueKey = (base: string) => {
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    return count === 1 ? base : `${base}~${count}`;
  };
  const text = (keys: readonly (LabelKey | undefined)[], fallback: string) => resolveText(keys, labels, fallback);

  const button = (item: ToolbarButton): ToolbarButtonModel | undefined => {
    if (omit?.has(item.command)) return undefined;
    const command = spec.commands[item.command];
    if (!command) {
      warn(item.command, spec.type);
      return undefined;
    }
    const label = text([item.label, command.label, item.command, camelCase(item.command)], humanize(item.command));
    const chords = spec.shortcuts[item.command] ?? [];
    const shortcut = chords.length ? formatShortcut(chords[0], apple) : '';
    const keyShortcuts = chords
      .map(chord => toAriaKeyShortcut(chord, apple))
      .filter(Boolean)
      .join(' ');
    return {
      kind: 'button',
      key: uniqueKey(`command:${item.command}`),
      command: item.command,
      label,
      ...(isToolbarIcon(item.icon) ? { icon: item.icon } : {}),
      ...(shortcut ? { shortcut } : {}),
      ...(keyShortcuts ? { keyShortcuts } : {}),
      title: shortcut ? `${label} (${shortcut})` : label,
      ...(command.keepsContent ? { keepsContent: true } : {}),
    };
  };

  // No separator at the ends, nor two in a row (the items around them may have been left out).
  const built: ToolbarItemModel[] = [];
  const add = (item: ToolbarItemModel) => {
    if (item.kind === 'separator' && (!built.length || built[built.length - 1].kind === 'separator')) return;
    built.push(item);
  };
  for (const item of spec.items) {
    if (item === 'separator') {
      add({ kind: 'separator', key: uniqueKey('separator') });
    } else if (isGroup(item)) {
      const items = item.items.map(button).filter((model): model is ToolbarButtonModel => !!model);
      if (!items.length) continue;
      const label = text([item.label], humanize(item.label));
      if (item.display === 'menu') add({ kind: 'menu', key: uniqueKey(`menu:${item.label}`), label, ...(isToolbarIcon(item.icon) ? { icon: item.icon } : {}), items });
      else add({ kind: 'group', key: uniqueKey(`group:${item.label}`), label, items });
    } else {
      const model = button(item);
      if (model) add(model);
    }
  }
  if (built[built.length - 1]?.kind === 'separator') built.pop();
  return built;
};

/**
 * Whether a button is unavailable: the editor is read-only or disabled (`locked`), or the view is the source and the command is
 * not the one that leaves it, or the command cannot run now. A command that keeps the content (`keepsContent`: print) is only
 * unavailable in a disabled editor, or when it cannot run.
 */
export const isButtonDisabled = (
  command: CommandId,
  state: CommandState | undefined,
  context: { locked: boolean; disabled?: boolean; mode: string },
  keepsContent = false,
): boolean => {
  if (keepsContent) return !!context.disabled || !state?.enabled;
  return context.locked || (context.mode === 'source' && command !== 'toggle-source') || !state?.enabled;
};

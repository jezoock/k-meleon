// The toolbar of a text type, as data for `<km-toolbar>`: its items, the commands it knows with their labels, their key
// bindings and the default texts (`ToolbarSpec`). Pure: it reads the type, not the engine.

import { CORE_COMMAND_IDS } from '../core';
import type { CommandId, KeyChord, TextType, ToolbarSpec } from '../core';
import { CORE_KEYMAP, toEngineChord } from './keymap';

/** The toolbar of a text type: see `ToolbarSpec`. A chord bound twice belongs to the first binding, as the key maps are consulted. */
export const buildToolbarSpec = (type: TextType): ToolbarSpec => {
  const plugins = type.plugins ?? [];
  const commands: Record<CommandId, { label?: string; keepsContent?: boolean }> = {};
  for (const id of CORE_COMMAND_IDS) commands[id] = {};
  for (const command of [...(type.commands ?? []), ...plugins.flatMap(plugin => plugin.commands ?? [])]) {
    commands[command.id] = { ...(command.label ? { label: command.label } : {}), ...(command.keepsContent ? { keepsContent: true } : {}) };
  }

  // The order of the key maps of the engine: the plugins', the type's, the core's.
  const maps = [...plugins.map(plugin => plugin.keymap).filter(map => !!map), type.keymap ?? {}, CORE_KEYMAP];
  const taken = new Set<string>();
  const shortcuts: Record<CommandId, KeyChord[]> = {};
  for (const map of maps) {
    for (const [chord, binding] of Object.entries(map ?? {})) {
      let key: string;
      try {
        key = toEngineChord(chord);
      } catch {
        continue;
      }
      if (taken.has(key)) continue;
      taken.add(key);
      const command = typeof binding === 'string' ? binding : binding.command;
      (shortcuts[command] ??= []).push(chord);
    }
  }
  return { type: type.name, items: type.toolbar ?? [], commands, shortcuts, labels: type.labels ?? {} };
};

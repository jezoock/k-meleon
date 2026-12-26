// The data of a plugin, checked before the editor uses it (KM-40). A text type's plugins were checked with the type
// (`defineTextType()`), but a host gives its own at run time, from JavaScript too: a misspelt chord (`Ctlr-x`), an input rule
// that is not one or a command without `run` would throw while the editor builds its key bindings and rules, and leave it
// blank or without its plugins. Such a plugin is refused instead (and reported), and the others run.

import type { EditableAttribute, EditorPlugin, InputRule, TextType } from '../core';
import { inputRuleProblems } from '../core/input-rules';
import { toEngineChord } from './keymap';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why a plugin cannot be used by an editor of a type (the first problem found), or `undefined` when it can. */
export const pluginProblem = (plugin: EditorPlugin, type: TextType): string | undefined => {
  const { setup, commands, keymap, inputRules } = plugin as Partial<Record<keyof EditorPlugin, unknown>>;
  if (setup !== undefined && typeof setup !== 'function') return 'its setup is not a function';
  if (commands !== undefined) {
    if (!Array.isArray(commands)) return 'its commands are not a list';
    for (const [i, command] of commands.entries()) {
      if (!isObject(command) || typeof command.id !== 'string' || !command.id) return `its command ${i + 1} has no id`;
      const run = command.run;
      if (typeof run !== 'function' && !(Array.isArray(run) && run.every(op => isObject(op) && typeof op.op === 'string')))
        return `its command "${command.id}" has neither a list of operations nor a function to run`;
    }
  }
  if (keymap !== undefined) {
    if (!isObject(keymap)) return 'its keymap is not an object of bindings by chord';
    for (const [chord, binding] of Object.entries(keymap)) {
      try {
        toEngineChord(chord);
      } catch (error) {
        return `its key binding "${chord}": ${(error as Error).message.replace(/\.$/, '')}`;
      }
      const command = isObject(binding) ? binding.command : binding;
      if (typeof command !== 'string' || !command) return `its key binding "${chord}" names no command`;
    }
  }
  if (inputRules !== undefined) {
    if (!Array.isArray(inputRules)) return 'its input rules are not a list';
    for (const [i, rule] of inputRules.entries()) if (!isObject(rule) || typeof rule.match !== 'string') return `its input rule ${i + 1} has no match`;
    try {
      const [problem] = inputRuleProblems(type, inputRules as InputRule[]);
      if (problem) return `its input rule ${problem.index + 1} (${problem.match}) ${problem.reason.replace(/\.$/, '')}`;
    } catch (error) {
      return `its input rules: ${(error as Error).message}`;
    }
  }
  return undefined;
};

/** The values a plugin may give each attribute of the editable element: a list, or a pattern of ids separated by spaces. */
const EDITABLE_ATTRIBUTES: Readonly<Record<EditableAttribute, readonly string[] | RegExp>> = {
  'role': ['combobox'],
  'aria-expanded': ['true', 'false'],
  'aria-autocomplete': ['list', 'inline', 'both', 'none'],
  'aria-haspopup': ['listbox', 'menu', 'dialog', 'grid', 'tree', 'true', 'false'],
  'aria-controls': /^[\w.:-]{1,256}(?: [\w.:-]{1,256}){0,7}$/,
  'aria-activedescendant': /^[\w.:-]{1,256}$/,
  'aria-describedby': /^[\w.:-]{1,256}(?: [\w.:-]{1,256}){0,7}$/,
};

/**
 * Why a plugin cannot set an attribute of the editable element to a value (`PluginContext.setAttributes()`), or `undefined`
 * when it can: the attributes of the combobox pattern only, each with the values it takes, so that a plugin can neither make
 * the element something else (a `role` of its own, `contenteditable`, an event handler) nor point it to anything but ids.
 */
export const editableAttributeProblem = (name: string, value: unknown): string | undefined => {
  if (!Object.prototype.hasOwnProperty.call(EDITABLE_ATTRIBUTES, name)) return `"${name}" is not one of ${Object.keys(EDITABLE_ATTRIBUTES).join(', ')}`;
  if (value === null || value === undefined) return undefined;
  const allowed = EDITABLE_ATTRIBUTES[name as EditableAttribute];
  const ok = typeof value === 'string' && (Array.isArray(allowed) ? allowed.includes(value) : (allowed as RegExp).test(value));
  return ok ? undefined : `"${name}" cannot be ${JSON.stringify(value)?.slice(0, 80)}`;
};

// `defineTextType()`: the way to write a text type. It checks the whole definition up front (validate.ts) and returns it
// frozen, so that what was checked cannot change. In TypeScript, a command, mark or block that is referred to by a literal the
// definition does not declare is a compile-time error.

import type { CoreCommandId } from './commands';
import type { TextType } from './text-type';
import { warnOfDeprecatedName } from './text-type-name';
import { assertTextType } from './validate';

/** The types `defineTextType()` made: checked and frozen, the registry does not check them again. */
const defined = new WeakSet<object>();

/** Whether a type was made by `defineTextType()`. */
export const isDefinedTextType = (type: TextType): boolean => defined.has(type);

/** A reference to a declared name: a literal that is not one of them is an error; a `string` cannot be told (no error). */
type Known<Reference, Name extends string> = Reference extends string ? (string extends Reference ? Reference : Reference extends Name ? Reference : Name) : Reference;

type CommandIds<Commands> = Commands extends readonly (infer Command)[] ? (Command extends { id: infer Id extends string } ? Id : never) : never;
type PluginCommandIds<Plugins> = Plugins extends readonly (infer Plugin)[]
  ? Plugin extends { commands?: infer Commands }
    ? CommandIds<Exclude<Commands, undefined>>
    : never
  : never;
type CommandNames<T extends TextType> = CoreCommandId | CommandIds<T['commands']> | PluginCommandIds<T['plugins']>;
type Names<Specs> = Specs extends object ? Extract<keyof Specs, string> : never;

/** An object with one of its properties checked, the others as they are. */
type CheckedProperty<Value, Key extends string, Name extends string> = { [P in keyof Value]: P extends Key ? Known<Value[P], Name> : Value[P] };
type CheckedItem<Item, C extends string> = Item extends { items: infer Buttons }
  ? { [P in keyof Item]: P extends 'items' ? { [I in keyof Buttons]: CheckedProperty<Buttons[I], 'command', C> } : Item[P] }
  : Item extends string
    ? Item
    : CheckedProperty<Item, 'command', C>;
type CheckedItems<Items, C extends string> = { [I in keyof Items]: CheckedItem<Items[I], C> };
type CheckedKeymap<Keymap, C extends string> = {
  [Chord in keyof Keymap]: Keymap[Chord] extends string ? Known<Keymap[Chord], C> : CheckedProperty<Keymap[Chord], 'command', C>;
};
type CheckedOperation<Operation, B extends string, M extends string> = Operation extends { mark: unknown }
  ? CheckedProperty<Operation, 'mark', M>
  : CheckedProperty<Operation, 'block', B>;
type CheckedCommands<Commands, B extends string, M extends string> = {
  [I in keyof Commands]: {
    [P in keyof Commands[I]]: P extends 'run'
      ? Commands[I][P] extends readonly unknown[]
        ? { [J in keyof Commands[I][P]]: CheckedOperation<Commands[I][P][J], B, M> }
        : Commands[I][P]
      : Commands[I][P];
  };
};

/** What the references of a definition must be, by the names it declares. */
export type CheckedReferences<T extends TextType> = {
  toolbar?: CheckedItems<T['toolbar'], CommandNames<T>>;
  keymap?: CheckedKeymap<T['keymap'], CommandNames<T>>;
  commands?: CheckedCommands<T['commands'], Names<T['schema']['blocks']>, Names<T['schema']['marks']>>;
};

/** A copy of the arrays and plain objects of a definition, frozen all the way down; functions and instances of classes are kept as they are. */
const freeze = <V>(value: V, copies: Map<unknown, unknown>): V => {
  if (typeof value !== 'object' || value === null) return value;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value;
  const known = copies.get(value);
  if (known) return known as V;
  const copy: Record<string, unknown> = (Array.isArray(value) ? [] : {}) as Record<string, unknown>;
  copies.set(value, copy);
  for (const [key, child] of Object.entries(value)) copy[key] = freeze(child, copies);
  return Object.freeze(copy) as V;
};

/**
 * Defines a text type: checks the whole definition (name, schema, syntax, commands, toolbar, key bindings, prompts, input
 * rules, `sourceView`) and returns a frozen copy of it, which `registerTextType()` takes. Every array and plain object is copied
 * and frozen, those of `codec`, `plugins` and `highlight` included, so that what was checked cannot change; functions and
 * instances of classes are kept as they are (state that changes belongs there, or in a closure). Throws one
 * `TextTypeDefinitionError` listing every problem.
 */
export const defineTextType = <const T extends TextType>(definition: T & CheckedReferences<T>): T => {
  assertTextType(definition);
  warnOfDeprecatedName(definition.name);
  const copy = freeze(definition as TextType, new Map()) as unknown as T;
  defined.add(copy);
  return copy;
};

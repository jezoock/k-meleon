// The registry of text types: the types an application can use, registered as objects or as lazy loaders
// (docs/adr/0005-packaging-and-entry-points.md). KM-05 implements it and exports `registerTextType()`, which registers in
// the default registry that every `<km-editor>` of the page uses.

import { isDefinedTextType } from './define';
import type { TextType, TextTypeName } from './text-type';
import { TEXT_TYPE_NAME, warnOfDeprecatedName } from './text-type-name';
import { assertTextType } from './validate';

export { TEXT_TYPE_NAME };

/**
 * Loads a text type on demand: `() => import('k-meleon/types/markdown')`. The module gives the type as its default export
 * or as an export named after it (`markdown`).
 */
export type TextTypeLoader = () => Promise<TextType | { default: TextType } | Readonly<Record<string, unknown>>>;

/** The text types of a page. `plain` is always registered. */
export interface TextTypeRegistry {
  /**
   * Registers a type, or a loader for a type of that name, loaded when an editor first uses it. A type given as an object is
   * checked as `defineTextType()` does (a `TextTypeDefinitionError` when it has problems), one given by a loader when loaded. Registering a name again
   * replaces it for the editors that use it from then on (an editor that already uses the old one keeps it until its `type`
   * is set again). The name is kebab-case (`TEXT_TYPE_NAME`), else it throws a `TypeError`; the built-in types (`plain`)
   * cannot be replaced. The name `source` is deprecated: it is registered with a warning, and refused in 1.0.0, as
   * `km-editor--source` is the class of the source view.
   */
  register(type: TextType): void;
  register(name: TextTypeName, loader: TextTypeLoader): void;
  /** Whether a type (or its loader) is registered. */
  has(name: TextTypeName): boolean;
  /** The type, when it is already there: registered as an object, or loaded. `undefined` for an unknown name or a type not loaded yet. */
  get(name: TextTypeName): TextType | undefined;
  /**
   * The type, loaded once: the loader runs on the first call only, and calls made while it runs share it. Rejects for an
   * unknown name, a failed load (the loader's error, a `TypeError` when the module gives no text type of that name, or a
   * `TextTypeDefinitionError` when the type has problems):
   * a failure is not remembered, the next call runs the loader again.
   */
  load(name: TextTypeName): Promise<TextType>;
  /** The registered names, loaded or not: the built-in ones first, then in order of registration. */
  names(): TextTypeName[];
}

/** The signature of `registerTextType()`, the default registry's `register`. */
export type RegisterTextType = TextTypeRegistry['register'];

/** Whether a value has the shape of a text type: a name and a schema (`assertTextType()` checks the rest). */
const isTextType = (value: unknown): value is TextType =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as TextType).name === 'string' &&
  typeof (value as TextType).schema === 'object' &&
  (value as TextType).schema !== null;

/** `block-builder` → `blockBuilder`: the name of the export of a type module whose name is not an identifier. */
const camelCase = (name: string) => name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

/**
 * The text type a loader gave: the type itself, or a module whose default export is the type, or whose export is named
 * after it (`markdown`, `blockBuilder`). Throws a `TypeError` when it is none of them, or is a type of another name.
 */
export const resolveTextType = (name: TextTypeName, loaded: unknown): TextType => {
  const module = typeof loaded === 'object' && loaded !== null ? (loaded as Record<string, unknown>) : {};
  const type = [loaded, module.default, module[name], module[camelCase(name)]].find(isTextType);
  if (!type)
    throw new TypeError(
      `The loader of the text type "${name}" gave no text type: expected the type, or a module with it as its default export or as an export named "${camelCase(name)}".`,
    );
  if (type.name !== name) throw new TypeError(`The loader of the text type "${name}" gave the text type "${type.name}".`);
  return type;
};

/** The rules of `defineTextType()` for a type that was not made by it; one that was is already checked. */
const check = (type: TextType): TextType => {
  if (!isDefinedTextType(type)) assertTextType(type);
  return type;
};

/** A registered name: the type once there, and the loader and the load in progress, until then. */
interface Entry {
  type?: TextType;
  loader?: TextTypeLoader;
  loading?: Promise<TextType>;
}

/**
 * Creates a registry of text types, with built-in ones that are always there and cannot be replaced. The default registry
 * of a page (the one `registerTextType()` and every `<km-editor>` use) has `plain`: see `src/default-registry.ts`.
 */
export const createTextTypeRegistry = (builtIns: readonly TextType[] = []): TextTypeRegistry => {
  // A Map, not an object: a name such as `constructor` is not a type.
  const entries = new Map<TextTypeName, Entry>(builtIns.map(type => [type.name, { type }]));
  const reserved = new Set(entries.keys());

  function checkName(name: string): void {
    if (!TEXT_TYPE_NAME.test(name)) throw new TypeError(`"${name}" is not a name for a text type: use kebab-case (plain, markdown, block-builder).`);
    if (reserved.has(name)) throw new Error(`The text type "${name}" is built in and cannot be replaced.`);
  }

  function register(type: TextType): void;
  function register(name: TextTypeName, loader: TextTypeLoader): void;
  function register(first: TextType | TextTypeName, loader?: TextTypeLoader): void {
    if (typeof first === 'string') {
      checkName(first);
      if (typeof loader !== 'function') throw new TypeError(`The loader of the text type "${first}" is not a function.`);
      warnOfDeprecatedName(first);
      entries.set(first, { loader });
    } else {
      if (!isTextType(first)) throw new TypeError('A text type needs a name and a schema.');
      checkName(first.name);
      check(first);
      warnOfDeprecatedName(first.name);
      entries.set(first.name, { type: first });
    }
  }

  const load = (name: TextTypeName): Promise<TextType> => {
    const entry = entries.get(name);
    if (!entry) return Promise.reject(new Error(`The text type "${name}" is not registered.`));
    if (entry.type) return Promise.resolve(entry.type);
    if (entry.loading) return entry.loading;
    const loader = entry.loader as TextTypeLoader;
    // The loader may throw, or return something that is not a promise: both are a failed load.
    const loading = Promise.resolve()
      .then(loader)
      .then(loaded => check(resolveTextType(name, loaded)))
      .then(
        type => {
          // Registered again while it loaded: those who asked got this one, the new registration is not touched.
          entry.loading = undefined;
          entry.type = type;
          return type;
        },
        error => {
          entry.loading = undefined;
          throw error;
        },
      );
    entry.loading = loading;
    return loading;
  };

  return {
    register,
    has: name => entries.has(name),
    get: name => entries.get(name)?.type,
    load,
    names: () => [...entries.keys()],
  };
};

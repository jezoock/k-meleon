// The registry of text types: the types an application can use, registered as objects or as lazy loaders
// (docs/adr/0005-packaging-and-entry-points.md). KM-05 implements it and exports `registerTextType()`, which registers in
// the default registry that every `<km-editor>` of the page uses.

import type { TextType, TextTypeName } from './text-type';

/**
 * Loads a text type on demand: `() => import('k-meleon/types/markdown')`. The module gives the type as its default export
 * or as an export named after it (`markdown`).
 */
export type TextTypeLoader = () => Promise<TextType | { default: TextType } | Readonly<Record<string, unknown>>>;

/** The text types of a page. `plain` is always registered. */
export interface TextTypeRegistry {
  /**
   * Registers a type, or a loader for a type of that name, loaded when an editor first uses it. Registering a name again
   * replaces it for the editors that use it from then on.
   */
  register(type: TextType): void;
  register(name: TextTypeName, loader: TextTypeLoader): void;
  /** Whether a type (or its loader) is registered. */
  has(name: TextTypeName): boolean;
  /** The type, loaded once: the loader runs on the first call only. Rejects for an unknown name or a failed load. */
  load(name: TextTypeName): Promise<TextType>;
  /** The registered names, loaded or not. */
  names(): TextTypeName[];
}

/** The signature of `registerTextType()`, the default registry's `register`. */
export type RegisterTextType = TextTypeRegistry['register'];

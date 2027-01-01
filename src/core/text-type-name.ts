import { deprecated } from './deprecated';

/**
 * The names a text type may have: kebab-case, starting with a letter (`plain`, `screenplay`, `block-builder`). The name
 * `source` is deprecated and refused in 1.0.0: `km-editor--<name>` is the class of an editor's type, and `km-editor--source`
 * is the class of its source view.
 */
export const TEXT_TYPE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Warns of a name that is accepted until 1.0.0 only (docs/adr/0013-public-api-for-1.0.md, item 11). */
export const warnOfDeprecatedName = (name: string): void => {
  if (name === 'source') deprecated('a text type named "source"', 'give the type another name (`km-editor--source` is the class of the source view)');
};

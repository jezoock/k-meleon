// What a value of an attribute may be (`AttrSpec`): the engine checks every value with it, the validation of a text type the
// defaults and the values a definition gives.

import type { AttrSpec } from './schema';
import { isSafeUrl } from './url';

/** Why a value is not one of an attribute, or `undefined` when it is. Nothing is converted: a number attribute takes numbers only. */
export const attrValueProblem = (spec: AttrSpec, value: unknown): string | undefined => {
  if (value === null && spec.default === null) return undefined;
  if (spec.type !== 'json' && typeof value !== spec.type) return `must be a ${spec.type}`;
  if (spec.values && !spec.values.includes(value as never)) return 'has a value it does not allow';
  if (spec.format === 'url' && !isSafeUrl(value)) return 'must be a safe URL (relative, #fragment, http, https, mailto or tel)';
  return undefined;
};

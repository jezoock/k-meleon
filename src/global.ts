// The global script of the Stencil build (`globalScript` in stencil.config.ts): runs once, before the components load, in
// the lazy build (`dist`, `www`). It pre-registers the built-in text types.
import { registerBuiltInTypes } from './built-in-types';
import { getDefaultRegistry } from './default-registry';

export default () => registerBuiltInTypes(getDefaultRegistry());

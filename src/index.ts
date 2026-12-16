// The entry point of the package: what `import … from 'k-meleon'` gives (the components are in `k-meleon/components`):
// the version, the contracts of the core (types only, but `CORE_COMMAND_IDS`) and `registerTextType()`.
export * from './core';
export { registerTextType } from './default-registry';
export type { Components, JSX } from './components';

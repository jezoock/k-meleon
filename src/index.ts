// The entry point of the package: what `import … from 'k-meleon'` gives (the components are in `k-meleon/components`):
// the version, and the contracts of the core (types only, but `CORE_COMMAND_IDS`).
export * from './core';
export type { Components, JSX } from './components';

// The entry point of the package: what `import … from 'k-meleon'` gives (the components are in `k-meleon/components`):
// the version, the contracts of the core (types only, but `CORE_COMMAND_IDS`) and `registerTextType()`.
export * from './core';
export { registerTextType } from './default-registry';
// The types of the events of the components, for an application that listens in TypeScript (`addEventListener('kmInput', (event: KmEditorCustomEvent<ValueChangeDetail>) => …)`).
// `<km-toolbar>` has no event of its own, so there is no `KmToolbarCustomEvent`.
export type { BlockHistoryDetail, BlockUploadDetail, Components, JSX, KmBlockBuilderCustomEvent, KmEditorCustomEvent } from './components';
// The upload a host gives to `<km-block-builder>` for the files of its images.
export type { BlockUpload, BlockUploadContext, BlockUploadResult } from './components/km-block-builder/upload';

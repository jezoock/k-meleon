// The engine adapter: the only layer that imports ProseMirror (docs/adr/0001-engine-encapsulation.md). The components use
// `EditorEngine`; nothing of ProseMirror goes past it.

export { EditorEngine } from './editor';
export type { ClientBox, ContentChange, ContentSnapshot, EditorEngineOptions, PromptRequest } from './editor';
export { CORE_KEYMAP, toEngineChord } from './keymap';
export { buildToolbarSpec } from './toolbar';

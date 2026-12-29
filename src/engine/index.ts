// The engine adapter: the only layer that imports ProseMirror (docs/adr/0001-engine-encapsulation.md). The components use
// `EditorEngine`; nothing of ProseMirror goes past it.

export { convertDocument } from './conversion';
export type { Conversion } from './conversion';
export { EditorEngine } from './editor';
export type {
  CaretContext,
  CaretSelection,
  ClientBox,
  ContentChange,
  JoinedContent,
  SplitContent,
  CarriedContent,
  ContentSnapshot,
  EditorEngineOptions,
  PromptRequest,
  SelectionTracker,
} from './editor';
export { CORE_KEYMAP, toEngineChord } from './keymap';
export { buildToolbarSpec } from './toolbar';

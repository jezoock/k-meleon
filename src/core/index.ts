// The core of k-meleon: framework-agnostic TypeScript, with no Stencil and no ProseMirror import (docs/architecture.md).
// The contracts between the editor, the text types and the plugins (types only), the registry of text types, `defineTextType()` and a few constants.

/** The version of the core API: raised when the contracts between the editor and the text types change. */
export const VERSION = '0.5.1';

export { CORE_COMMAND_IDS } from './commands';
export { ConversionError } from './conversion';
export { defineTextType } from './define';
export { TextTypeDefinitionError } from './validate';
export type { CheckedReferences } from './define';
export type { TextTypeIssue } from './validate';
export { TEXT_TYPE_NAME, createTextTypeRegistry, resolveTextType } from './registry';
export { inputRulesOf, syntaxInputRules } from './input-rules';
export { MAX_URL_LENGTH, SAFE_URL_SCHEMES, isSafeUrl } from './url';
export { ENTITY_KIND, ENTITY_SCHEME, MAX_ENTITY_ID_LENGTH, MAX_ENTITY_LABEL_LENGTH } from './entity';
export type { Entity } from './entity';
export { readEntities } from './read-entities';

export type {
  AutocompleteInsert,
  AutocompleteMatch,
  AutocompleteOptions,
  AutocompleteTrigger,
  CharacterNamesOptions,
  CreateAutocomplete,
  DataProvider,
  ProviderContext,
  JsonSourceOptions,
  SearchOptions,
  StaticSourceOptions,
  StaticSuggestion,
  Suggestion,
} from './autocomplete';
export type {
  CommandArgs,
  CommandFn,
  CommandPrompt,
  CommandId,
  CommandSpec,
  CoreCommandId,
  EditOperation,
  InputRule,
  KeyBinding,
  KeyBindings,
  KeyChord,
  MatchGroup,
  PromptField,
  PromptFieldKind,
  StateQuery,
} from './commands';
export type { EditorContext, SelectionInfo } from './context';
export type { Attrs, JsonValue, KmDocument, KmElementNode, KmMark, KmNode, KmTextNode, Position } from './document';
export type {
  CommandState,
  ContentLoss,
  ConversionLossDetail,
  ConversionPromptDetail,
  ConversionReport,
  ConvertOptions,
  EditorApi,
  EditorErrorCode,
  EditorErrorDetail,
  EditorEventMap,
  EditorLabels,
  EditorMethods,
  EditorMode,
  EditorProperties,
  ModeChangeDetail,
  PromptDetail,
  PromptFieldDetail,
  PrintPreview,
  ReplaceSelectionOptions,
  SelectedValue,
  SelectionChangeDetail,
  SetContentOptions,
  ToolbarSpec,
  TypeChangeDetail,
  ValueChangeDetail,
} from './editor';
export type { Decoration, Dispose, EditableAttribute, EditableAttributes, EditorInput, EditorPlugin, EditorUpdate, PluginContext, Rect } from './plugin';
export type { PaperSize, PrintContext, Printer, PrintLayout, PrintLine, PrintOptions, PrintPage, PrintRun } from './print';
export type { RegisterTextType, TextTypeLoader, TextTypeRegistry } from './registry';
export type { AtomSpec, AttrSpec, BlockSpec, LabelKey, MarkSpec, RenderSpec, TextTypeSchema } from './schema';
export type {
  AtomRule,
  AttrMapping,
  BlockRule,
  BlockCheckbox,
  CommentBlockRule,
  ContainerTightness,
  ContentMode,
  DelimiterMarkRule,
  EmbedContent,
  EscapeRules,
  FenceBlockRule,
  MarkRule,
  PlaceholderPatterns,
  PrefixBlockRule,
  Separator,
  SyntaxDefinition,
  TagAtomRule,
  TagBlockRule,
  TagMarkRule,
  Template,
  TemplateAtomRule,
  TemplateBlockRule,
  TemplateMarkRule,
  WhitespacePolicy,
} from './syntax';
export type {
  BlockFlow,
  ClipboardContent,
  ClipboardFormat,
  ClipboardSpec,
  CodecContext,
  Highlighter,
  HighlightToken,
  IconName,
  TextCodec,
  TextType,
  TextTypeBase,
  TextTypeBehaviors,
  TextTypeName,
  ToolbarButton,
  ToolbarGroup,
  ToolbarItem,
} from './text-type';
export type { NoAttrs, StandardAtomName, StandardAtoms, StandardBlockName, StandardBlocks, StandardMarkName, StandardMarks } from './vocabulary';

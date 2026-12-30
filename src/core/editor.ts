// The public API of `<km-editor>`: its properties, methods and events, as the host application sees them. The component
// (KM-03, KM-04) implements it; Stencil requires public methods to be asynchronous, hence the promises.

import type { CommandArgs, CommandId, KeyChord, PromptFieldKind } from './commands';
import type { SelectionInfo } from './context';
import type { KmDocument } from './document';
import type { Entity } from './entity';
import type { EditorPlugin } from './plugin';
import type { PrintLayout, PrintOptions } from './print';
import type { LabelKey } from './schema';
import type { TextTypeName, ToolbarItem } from './text-type';

/** The view of the editor: the rendered text (`rich`, default) or its source in the syntax of the type (`source`). */
export type EditorMode = 'rich' | 'source';

/**
 * The texts of `<km-editor>` and of its toolbar, to translate them (the `labels` property). Besides the texts of the editor,
 * it translates any label key of a text type (`bold`, `heading2`, `blockType`: `labels` of `TextType`, `label` of a command or
 * of a toolbar item) and the texts of `<km-toolbar>` (`toolbar`).
 */
export interface EditorLabels {
  /** The message of a `required` editor left empty (`validationMessage`). Default: the browser's own, in its language. */
  valueMissing?: string;
  /** The accessible name of the toolbar. Default: "Text formatting". */
  toolbar?: string;
  /**
   * The text of a label key; the English default of the text type (or of the standard vocabulary) for what is missing. The texts of
   * the prompt of a command (the link dialog) are keys too: `url`, `title`, `apply`, `cancel`, `removeLink`, `required`,
   * `urlInvalid`; the name of the dialog is the label of the command (`link`). The confirmation of a conversion has `convertTo`
   * (its name, `{type}` stands for the name of the target type), `convertLoss` (the sentence above the list of losses, `{type}` as
   * well) and `convert` (its action); each loss is named by the key of the block, mark or atom (`heading`, `bold`, `image`), and
   * `text`, `level`, `language`, `info`, `start`, `alt`, `href`, `src` for what it became or the attribute that was dropped.
   */
  [key: LabelKey]: string | undefined;
}

/** The properties of `<km-editor>` (and their attributes, in kebab-case). */
export interface EditorProperties {
  /** The content, written in the syntax of the active text type (docs/adr/0002-document-model-and-value.md). */
  value: string;
  /** The name of the active text type. Default `plain`. */
  type: TextTypeName;
  /**
   * The view: the rendered text (`rich`, default) or its source (`source`): the value of the active type edited as plain text
   * (docs/adr/0002-document-model-and-value.md). A type without a source view (`plain`) stays `rich`.
   */
  mode: EditorMode;
  /** The name of the field in a form: the form data gets `value` under it. */
  name?: string;
  /** Shown while the editor is empty. */
  placeholder?: string;
  /**
   * The user can read, select and copy, but not edit; the value is submitted with the form. Code can still change the
   * content (`value`, `setValue()`, `setDocument()`, `exec()`, `undo()`, `redo()`), as with a native read-only field.
   */
  readonly: boolean;
  /** The user cannot edit nor focus; the value is not submitted. */
  disabled: boolean;
  /** The form is invalid while the editor is empty. */
  required: boolean;
  /** The accessible name of the editable area: it comes before the `<label>` elements of the editor. */
  label?: string;
  /** Renders a `<km-toolbar>` before the editable area, connected to this editor. Default `false`. */
  toolbar: boolean;
  /** The texts of the editor, as an object or a JSON string; the English or browser's ones for what is missing. */
  labels?: EditorLabels | string;
  /**
   * The plugins of the host (`EditorPlugin`, docs/guides/plugins.md): behaviour in code, with commands, key bindings and input rules
   * as data, and a `setup()` that runs while the plugin is active. A property only (no attribute): `editor.plugins = [mentions]`.
   * They come before the plugins of the text type: their key handlers and bindings run first. A plugin is active while the rich
   * view is shown: its setup runs when the editor connects, when its type changes and when this property is given other plugins,
   * its disposer when the editor disconnects, the type changes, the plugins change or the source view opens. A new array of the
   * same plugin objects, in the same order, changes nothing: they keep running. A name is unique among the active plugins: a
   * second plugin with the name of one before it, or one whose data the editor cannot use (a chord that is none), is refused (a
   * console error). Experimental in 0.5.0.
   * @experimental
   */
  plugins: readonly EditorPlugin[];
  /** The validity, as the `validity` of a native control (read-only). */
  readonly validity: ValidityState;
  /** The message of an invalid editor, as the `validationMessage` of a native control (read-only). */
  readonly validationMessage: string;
  /** Whether the form validates the editor (read-only): not while it is disabled or readonly. */
  readonly willValidate: boolean;
}

/** Options of `setValue()` and `setDocument()`. */
export interface SetContentOptions {
  /**
   * Emit `kmInput` (and `kmChange`), as a user edit would: `kmChange` follows when the editor loses focus with a value
   * different from the one it had when it got focus, at once when it does not have the focus. Default `false`.
   */
  emit?: boolean;
  /** Keep the undo history (the change is one undo step). Default `false`: the history starts again. */
  addToHistory?: boolean;
  /**
   * Keep the caret, or the selection, at the same place of the text, as well as it can be found in the new content. The editor
   * neither takes the focus nor scrolls. Default `false`: the caret goes to the start (to the end with `addToHistory`).
   */
  keepSelection?: boolean;
}

/** The selection, as `getSelectedValue()` gives it: plain data, which can be stored or sent and given back. */
export interface SelectedValue {
  /**
   * What is selected, in the syntax of the active type (in the source view, the source that is selected). A part of a line (a
   * paragraph, a heading, a list item) is its text, without the mark of its block; several blocks are blocks. The spaces at its
   * ends that the syntax cannot hold are left out, and stay in the document. `''` for a caret.
   */
  readonly value: string;
  /** Whether nothing is selected: the selection is a caret. */
  readonly empty: boolean;
  /** What `replaceSelection()` finds the same text by, later. */
  readonly id: string;
}

/** Options of `replaceSelection()`. */
export interface ReplaceSelectionOptions {
  /**
   * The selection to replace, as `getSelectedValue()` gave it, whatever was selected or edited since: the same text is replaced
   * where it is now, or nothing is. Without this option, the current selection.
   */
  selection?: Pick<SelectedValue, 'id'>;
  /** Select what was put in. Default `false`: the caret goes after it where it was selected, else the selection stays. */
  select?: boolean;
}

/** Content that a conversion or a parse could not keep. */
export interface ContentLoss {
  kind: 'block' | 'mark' | 'atom' | 'attr';
  /** The node, mark or attribute name (`table`, `underline`, `heading.level`). */
  name: string;
  /** How many were lost. */
  count: number;
  /** What it became, if anything: a block name (`paragraph` for a heading), or `text` (an entity kept as its label). */
  fallback?: string;
}

/** Options of `convertTo()`. */
export interface ConvertOptions {
  /** Only report what would be lost: nothing changes, nothing is emitted. Default `false`. */
  dryRun?: boolean;
  /**
   * Ask the user first when the conversion would lose content (`ConversionReport.lossless` is `false`): the dialog of the editor
   * lists the losses, or the host answers `kmPrompt` (`PromptDetail.conversion`). Cancelling converts nothing (`applied` is `false`).
   * A lossless conversion does not ask. Default `false`: it converts without asking.
   */
  confirm?: boolean;
  /** Emit `kmInput` (and `kmChange`) when the conversion changes the value. Default `true`: the host did not write the new value. */
  emit?: boolean;
}

/** What `convertTo()` did, or would do. */
export interface ConversionReport {
  from: TextTypeName;
  to: TextTypeName;
  /** Whether nothing was lost. */
  lossless: boolean;
  losses: readonly ContentLoss[];
  /** Whether the editor was converted (`false` for a dry run). */
  applied: boolean;
}

/** The state of a command at the selection, for a toolbar button. */
export interface CommandState {
  /** Whether it can run now (`canExec()`, without throwing for what the engine does not support yet: `false`). */
  enabled: boolean;
  /** Whether it is on at the selection: a pressed button. Always `false` for a command that is not a toggle. */
  active: boolean;
  /** Whether the command has an on state (it has `isActive`, or a single toggle operation): a toggle button, `aria-pressed`. */
  toggle: boolean;
}

/**
 * What a toolbar needs to know of the active text type (`getToolbar()`): its items, which commands exist, their label keys,
 * their key bindings, and the default English texts. Plain data: a toolbar does not see the type, nor the engine.
 */
export interface ToolbarSpec {
  /** The active text type. */
  type: TextTypeName;
  /** The `toolbar` of the type (empty without one). */
  items: readonly ToolbarItem[];
  /** The commands the editor knows (the core ones, the type's and its plugins'), with the label key of each, if it has one. */
  commands: Readonly<Record<CommandId, { label?: LabelKey; keepsContent?: boolean }>>;
  /** The key bindings of the commands, in the notation of the type (`Mod-b`), the first one being the one to show. */
  shortcuts: Readonly<Record<CommandId, readonly KeyChord[]>>;
  /** The texts of the label keys the type defines, in English. */
  labels: Readonly<Record<LabelKey, string>>;
}

/** The methods of `<km-editor>`. Each waits for the text type to be loaded. */
export interface EditorMethods {
  /** The value, written in the syntax of the active type. */
  getValue(): Promise<string>;
  /** Replaces the content with a value in the syntax of the active type. */
  setValue(value: string, options?: SetContentOptions): Promise<void>;
  /** The document, as JSON. */
  getDocument(): Promise<KmDocument>;
  /**
   * The linked entities of the content (`entity` atoms: the mentions an autocompletion inserted), in the order of the text:
   * `{ kind, id, label }`. In the source view, those of the typed source. While the text type loads, it is waited for: the
   * answer is that of the value read in it, not of the plain text shown meanwhile. Experimental in 0.5.0; `readEntities()`
   * of `k-meleon` reads them from a value without an editor (in Node too).
   * @experimental
   */
  getEntities(): Promise<Entity[]>;
  /** Replaces the content with a document; nodes that the schema of the type does not allow are dropped (a `kmError`). */
  setDocument(document: KmDocument, options?: SetContentOptions): Promise<void>;
  /** What is selected, in the syntax of the active type, and an id to replace it later. */
  getSelectedValue(): Promise<SelectedValue>;
  /**
   * Replaces the selection, or one that was read before (`{ selection }`), with a value in the syntax of the active type, as one undo
   * step. `false`, changing nothing, when the text that was read is no longer there, or the value cannot go there.
   */
  replaceSelection(value: string, options?: ReplaceSelectionOptions): Promise<boolean>;
  /** Runs a command; `false` when it cannot run. */
  exec(command: CommandId, args?: CommandArgs): Promise<boolean>;
  /**
   * Runs a command as the user would from the interface: a command that asks for arguments (`prompt`) which it is not given opens
   * a prompt (`kmPrompt`, else the built-in dialog); the others run as `exec()`. Resolves with `true` once the command ran, or the
   * prompt is open; `false` when it cannot run.
   */
  runCommand(command: CommandId, args?: CommandArgs): Promise<boolean>;
  /** Whether a command can run now. */
  canExec(command: CommandId, args?: CommandArgs): Promise<boolean>;
  /**
   * The state of several commands at the selection, in one call (a toolbar refreshes all its buttons on each selection
   * change): by command id. An unknown command is `{ enabled: false, active: false, toggle: false }`. It does not take
   * `readonly` or `disabled` into account, as `canExec()`.
   */
  getCommandStates(commands: readonly CommandId[]): Promise<Record<CommandId, CommandState>>;
  /** The toolbar of the active text type, as data (see `ToolbarSpec`). */
  getToolbar(): Promise<ToolbarSpec>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  /** Whether the editor is valid; an invalid editor gets an `invalid` event (as `checkValidity()` of a native control, but asynchronous). */
  checkValidity(): Promise<boolean>;
  /** As `checkValidity()`, and the browser shows the message of an invalid editor, whose editable area takes the focus. */
  reportValidity(): Promise<boolean>;
  /** Focuses the editable area (`focus` is a reserved name of elements in Stencil). */
  setFocus(options?: { at?: 'start' | 'end' }): Promise<void>;
  /**
   * Converts the content to another text type (loading it if needed) and makes it the active type. With `dryRun`, only
   * reports what would be lost. Setting `type` instead reads the current value in the new type's syntax. Rejects with a
   * `ConversionError` when the type is not registered or fails to load: nothing changes.
   */
  convertTo(type: TextTypeName, options?: ConvertOptions): Promise<ConversionReport>;
  /**
   * Prints the content as its type lays it out (`TextType.print`), with the browser's print dialog. `false`, printing nothing,
   * when the active type cannot be printed.
   */
  print(options?: PrintOptions): Promise<boolean>;
  /** The pages `print()` would print, for a host that shows its own preview or prints its own way; `null` without printing. */
  printLayout(options?: PrintOptions): Promise<PrintPreview | null>;
}

/** What `printLayout()` gives: the pages as data, and as elements. */
export interface PrintPreview extends PrintLayout {
  /**
   * The pages as elements: one `div.km-print` with a `section.km-print__page` per page, text nodes and classes only (no
   * inline style, no event handler). `css` lays them out.
   */
  fragment: DocumentFragment;
}

/** The whole API of `<km-editor>`. */
export type EditorApi = EditorProperties & EditorMethods;

/** `kmInput` and `kmChange`: the value after the change (it may be written when read, not before). */
export interface ValueChangeDetail {
  readonly value: string;
}

/** `kmSelectionChange`. */
export interface SelectionChangeDetail {
  selection: SelectionInfo;
}

/** `kmTypeChange`: the new type is loaded and active. `report` is there when the content was converted. */
export interface TypeChangeDetail {
  type: TextTypeName;
  previousType: TextTypeName;
  report?: ConversionReport;
}

/** A loss of a conversion as a person reads it (`PromptDetail.conversion`). */
export interface ConversionLossDetail extends ContentLoss {
  /** What it is, in the language of the editor: `Heading → Paragraph`, `Bold`, `Image → Text`, `Link · Title`. */
  text: string;
}

/** What a conversion asks the user to confirm (`PromptDetail.conversion`). */
export interface ConversionPromptDetail {
  report: ConversionReport;
  /** The sentence above the list: what the conversion does to the content. */
  message: string;
  losses: readonly ConversionLossDetail[];
}

/** A field of a prompt, as the host application gets it (`PromptDetail`). */
export interface PromptFieldDetail {
  /** The name of the argument the value is given under (`href`). */
  name: string;
  /** The text of the label, translated. */
  label: string;
  kind: PromptFieldKind;
  required: boolean;
  /** The current value, read from the document where the selection is in the mark (`''` otherwise). */
  value: string;
}

/**
 * `kmPrompt`: a command asks the user for arguments (the `link` of Markdown asks for the URL). The event is cancelable: without
 * `preventDefault()` the editor shows its own dialog; with it, the host application shows its own (a native sheet of a mobile
 * shell) and answers through `apply()`, `remove()` or `cancel()`, once.
 */
export interface PromptDetail {
  /** The command that asked; `convert` for the confirmation of a conversion (`convertTo(type, { confirm: true })`), which is no command. */
  command: CommandId;
  /** The text of the label of the command (`Link`): the name of the prompt. */
  label: string;
  fields: readonly PromptFieldDetail[];
  /** Whether the fields were read from the document: the selection is in what the command edits (a link). */
  editing: boolean;
  /**
   * Only for the confirmation of a conversion: what it would lose. `apply()` (with no values) converts, `cancel()` converts nothing;
   * the dialog has no fields.
   */
  conversion?: ConversionPromptDetail;
  /** The text of the action that undoes it (`Remove link`), where `remove()` is there. */
  removeLabel?: string;
  /**
   * Runs the command with the values (by field name; an empty one leaves its argument out), as one undo step, and gives the focus
   * back to the editor. `false`, changing nothing, when a value is refused (a required one is empty, a URL is not safe) or the
   * command cannot run: the prompt stays open.
   */
  apply(values: Readonly<Record<string, string>>): boolean;
  /** Runs the command that undoes the edit (`unlink`): only where the selection is in the mark. */
  remove?(): boolean;
  /** Closes the prompt and gives the focus back to the editor, with its selection. */
  cancel(): void;
}

/** `kmModeChange`: the editor switched between its rich view and its source view. */
export interface ModeChangeDetail {
  mode: EditorMode;
  previousMode: EditorMode;
}

/** The kinds of `kmError`. */
export type EditorErrorCode = 'type-unknown' | 'type-load-failed' | 'parse-failed' | 'content-dropped';

/** `kmError`: something failed without an exception the host application could catch (a lazy load, a parse). */
export interface EditorErrorDetail {
  code: EditorErrorCode;
  message: string;
  type?: TextTypeName;
  cause?: unknown;
}

/**
 * The events of `<km-editor>`, by name: `CustomEvent`s that bubble and cross shadow roots (`composed`).
 * - `kmInput`: after every change of the content by the user (as `input`).
 * - `kmChange`: when the user commits a change: the editor loses focus with a value different from the one it had when it
 *   got focus (as `change`), once per focus. Changes from code do not emit either, unless `emit` asks for it.
 * - `kmSelectionChange`: the selection moved, or the marks at the caret changed (not for a change from code).
 * - `kmFocus`, `kmBlur`: the editable area got or lost focus.
 * - `kmPrompt`: a command asks the user for arguments; cancelable (see `PromptDetail`).
 * - `kmTypeChange`, `kmModeChange`: the text type or the view changed (`kmTypeChange` has the `report` of a conversion).
 * - `kmError`: see `EditorErrorDetail`.
 */
export interface EditorEventMap {
  kmInput: CustomEvent<ValueChangeDetail>;
  kmChange: CustomEvent<ValueChangeDetail>;
  kmSelectionChange: CustomEvent<SelectionChangeDetail>;
  kmFocus: CustomEvent<void>;
  kmBlur: CustomEvent<void>;
  kmPrompt: CustomEvent<PromptDetail>;
  kmTypeChange: CustomEvent<TypeChangeDetail>;
  kmModeChange: CustomEvent<ModeChangeDetail>;
  kmError: CustomEvent<EditorErrorDetail>;
}

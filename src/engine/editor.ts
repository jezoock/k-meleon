// The editor of the engine adapter: a ProseMirror state for one text type, with its history, key bindings and clipboard;
// the value read and written in the type's format; commands; and, while mounted, a ProseMirror view. The components use
// it without seeing ProseMirror (docs/adr/0001-engine-encapsulation.md). It works without a view too (in Node, for tests).

import type { Node, NodeType, Schema, Slice } from 'prosemirror-model';
import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { undoInputRule } from 'prosemirror-inputrules';
import { closeHistory, history, isHistoryTransaction, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { AllSelection, EditorState, NodeSelection, Plugin, Selection, TextSelection } from 'prosemirror-state';
import type { Command, Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { EditorView } from 'prosemirror-view';
import type { DirectEditorProps } from 'prosemirror-view';
import type {
  CommandArgs,
  CommandId,
  CommandSpec,
  CommandState,
  ContentLoss,
  EditOperation,
  EditorContext,
  EditorMode,
  EditorPlugin,
  EditorInput,
  EditorUpdate,
  KeyBindings,
  KmDocument,
  PromptField,
  Position,
  ReplaceSelectionOptions,
  SelectedValue,
  SelectionInfo,
  SetContentOptions,
  TextType,
} from '../core';
import { inputRulesOf } from '../core/input-rules';
import { CHANGED_TEXTBLOCK } from '../core/internal';
import { SyntaxWriteCache, defaultBlockOf, readValue, writeValue, writeValueCached } from '../core/format';
import { positionsAt, samePlace, sourceOffsetsAt, textIndex } from './caret';
import type { SourceAccess } from './caret';
import { BY_COMMAND, FROM_CODE, blockFlowPlugin, capitalsPlugin, usesTab } from './behaviors';
import { clipboardPlugin } from './clipboard';
import { BlockJsonCache, fromEngineDocument, toEngineDocument } from './document';
import { enterRuleMatches, inputRulesPlugins } from './input-rules';
import { CORE_KEYMAP, toEngineChord } from './keymap';
import { appendTransaction, applyOperations, itemTypeOf, transactionFrom } from './operations';
import { splitAtSoftBreak } from './soft-breaks';
import { isSplittable, splitDocument } from './split';
import { splitItem, syncCheckboxes, taskItemView } from './task-item';
import { isEmptyDocument, placeholderPlugin } from './placeholder';
import { pluginProblem } from './plugin-check';
import { PluginRuntime } from './plugins';
import type { PluginEntry } from './plugins';
import { activeQuery, attrTargets, markAtSelection, matchesQuery } from './queries';
import type { QueryState } from './queries';
import { compileSchema } from './schema';
import { partValue, placeValue } from './selected-value';
import type { DocumentRange, PartValue, ValuePlace } from './selected-value';

/** A change of the content. */
export interface ContentChange {
  /** Who made it: the user (typing, pasting, a command, undo) or code (`setValue()`, `setDocument()`). */
  origin: 'user' | 'api';
  /** Whether the host should hear of it (`kmInput`): every user change, a change from code with `emit: true`. */
  emit: boolean;
  /** The value after the change, written when read (cached). */
  readonly value: string;
}

/** A command that asks the user for arguments, and what the fields hold now (`EditorEngine.promptRequest()`). */
export interface PromptRequest {
  command: CommandId;
  /** The fields of the command, each with its value read from the document (`''` without one). */
  fields: readonly (PromptField & { value: string })[];
  /** Whether a value was read from the document: the selection is in what the command edits. */
  editing: boolean;
  /** The command that undoes the edit, where `editing` (the `remove` of the prompt of the command). */
  remove?: { command: CommandId; label: string };
}

/** A box on the page, in CSS pixels of the viewport. */
export interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A range of the document that follows the edits made after it was taken (`EditorEngine.trackSelection()`). Opaque. */
export interface SelectionTracker {
  readonly __tracker: never;
}

interface TrackedRange {
  from: number;
  to: number;
  valid: boolean;
  /** A caret is gone with the text around it (a prompt still opens at the place left). */
  exact?: boolean;
}

/** A selection that was read (`selectedValue()`): where it is now, what it held, and how much of its ends its value leaves out. */
interface ReadSelection {
  range: TrackedRange;
  content: Slice;
  value: string;
  blank: boolean;
  lead: number;
  trail: number;
}

/** How many of the selections that were read an editor knows: enough for a host that reads each one while the user drags. */
const MAX_READ_SELECTIONS = 1000;

/** The start of the ids of the selections: of this load of the module, so that an id kept from another page names nothing here. */
const SELECTION_IDS = `km-selection-${Math.random().toString(36).slice(2)}-`;

let selectionCount = 0;

export interface EditorEngineOptions {
  textType: TextType;
  /** The initial value, in the type's format. Default `''`. */
  value?: string;
  /** The initial content, as a document of the schema of the type, instead of `value`: the value is then written when read. */
  document?: KmDocument;
  /** The view this engine is, for the `mode` of the contexts of commands. Default `rich`. */
  mode?: EditorMode;
  /**
   * Whether the host keeps the history itself (the block builder): the editor's own undo and redo then do nothing, from their
   * keys, the "Undo" of the browser, `exec()` or a toolbar.
   */
  hostHistory?(): boolean;
  /**
   * The content is one line now (a heading of the block builder): what is pasted or dropped with several lines goes in as one,
   * a space where each line ended. Read at each paste and drop.
   */
  singleLine?(): boolean;
  /** Called after each change of the content. */
  onChange?(change: ContentChange): void;
  /** Called when the selection moved, or the marks at the caret changed (by the user or a command, not by a change from code). */
  onSelectionChange?(selection: SelectionInfo): void;
  /**
   * Called instead of running a command that asks for arguments it was not given, when a key binding runs it (`Mod-k`): the host
   * of the engine shows its prompt, and runs the command with the values.
   */
  onPrompt?(request: PromptRequest): void;
  /** Called when content is dropped, because the schema of the type does not allow it. */
  onContentDropped?(losses: ContentLoss[]): void;
  /** Called by the `toggle-source` command (`exec()`, or a key bound to it): the host of the engine swaps the views. `false`: it could not. */
  onToggleSource?(): boolean;
  /** Whether the `toggle-source` command can run now (`canExec()`). Without it, it cannot. */
  canToggleSource?(): boolean;
  /** Finds a text type by name: for documents of another type in a value (embedded) or on the clipboard. */
  resolveType?(name: string): TextType | undefined;
  /** The `<km-editor>` element: the `host` of the contexts commands get. */
  host?: HTMLElement;
  /** The label of the checkboxes of task list items, the start of their accessible names (`refreshCheckboxes()`). Default `Completed`. */
  checkboxLabel?(): string;
  /** The plugins of the host, before those of the type (`setPlugins()`). */
  plugins?: readonly EditorPlugin[];
  /** Called when the attributes the plugins set on the editable element changed (`pluginExpanded` may have). */
  onPluginAttributes?(): void;
  /** Called with each element a plugin mounted in the overlay layer (`<km-editor>` loads the list of suggestions then). */
  onPluginMount?(element: HTMLElement): void;
}

/** A collapsed or ranged selection as two positions of the document. */
export interface CaretSelection {
  anchor: number;
  head: number;
}

/**
 * Where the caret is, for a host that takes Enter, Backspace or "/" for itself (the block builder): each flag is true only when
 * the key would do nothing of its own in the editor.
 */
export interface CaretContext {
  selection: CaretSelection;
  /** Enter at this caret would only start an empty paragraph after the content: the host may start something of its own. */
  atFreeEnd: boolean;
  /**
   * Enter at this caret would only split a textblock of the document in two (or start an empty one before it, `'start'`: the
   * very start of a content that has text): the host may split its own block there (`splitContent()`). Left out otherwise.
   */
  split?: 'start' | 'within';
  /** Backspace at this caret would delete nothing and undo nothing: it is at the start of a first paragraph or heading. */
  atFreeStart: boolean;
  /** One empty paragraph. */
  empty: boolean;
  /** The text of a document that is one paragraph of text only; `undefined` otherwise. */
  line: string | undefined;
}

/** Two contents joined into one value, with the caret at the place where they meet. */
export interface JoinedContent {
  value: string;
  selection: CaretSelection;
}

/** A content split in two at the caret: the value of what is before it, and of what is after it. */
export interface SplitContent {
  before: string;
  after: string;
}

/** What one editor of a type hands to another (`EditorEngine.carry()`). */
export interface CarriedContent {
  document: KmDocument;
  selection: CaretSelection;
  /** The marks typed text would get, when they were set apart from the text around the caret. */
  marks?: unknown[];
}

/** The content of the editor at a moment, to tell later whether it changed (`EditorEngine.snapshot()`). Opaque. */
export interface ContentSnapshot {
  readonly __snapshot: never;
}

/** Whether a transaction is a change of its own for a history: of a command or of code, or a paste, a cut or a drop. */
const isStep = (tr: Transaction): boolean => !!tr.getMeta(BY_COMMAND) || !!tr.getMeta(FROM_CODE) || ['paste', 'cut', 'drop'].includes(tr.getMeta('uiEvent') as string);

/** The "Undo" and "Redo" of the browser (a context menu, a phone keyboard) do nothing where the host keeps the history. */
const hostHistoryPlugin = (isHostHistory: () => boolean): Plugin =>
  new Plugin({
    props: {
      handleDOMEvents: {
        beforeinput: (_view, event) => {
          if (!isHostHistory() || (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo')) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });

/** A text type compiled for the engine, once per type object. */
interface CompiledType {
  schema: Schema;
}

const compiled = new WeakMap<TextType, CompiledType>();

const compile = (type: TextType): CompiledType => {
  let result = compiled.get(type);
  if (!result) {
    result = { schema: compileSchema(type) };
    compiled.set(type, result);
  }
  return result;
};

/** The ProseMirror schema of a text type, compiled once per type object (the schema of every engine of the type). */
export const schemaOf = (type: TextType): Schema => compile(type).schema;

/** How many commands a command function may run inside one another (a command running itself ends there: `false`). */
const MAX_COMMAND_DEPTH = 32;

/** The names of the marks typed text would get. */
const marksAt = (state: QueryState): string[] => (state.storedMarks ?? state.selection.$from.marks()).map(mark => mark.type.name);

/** The selection of a state, and the marks and the block at the caret. */
const selectionOf = (state: QueryState): SelectionInfo => {
  const { anchor, head, from, to, empty, $head } = state.selection;
  // Inline code: a mark of the schema's `code` kind (`excludes: 'all'`), on the text before the head or typed there.
  const code = !!$head.parent.type.spec.code || (state.storedMarks ?? $head.marks()).some(mark => !!mark.type.spec.code);
  return {
    anchor,
    head,
    from,
    to,
    empty,
    marks: marksAt(state),
    block: { type: $head.parent.type.name, attrs: { ...$head.parent.attrs } as SelectionInfo['block']['attrs'] },
    code,
  };
};

/** The text of the textblock of the caret before it, at most `max` characters; an inline atom is U+FFFC (one position). */
const textBefore = (state: QueryState, max = Infinity): string => {
  const { $head } = state.selection;
  if (!$head.parent.inlineContent) return '';
  const start = Number.isFinite(max) ? Math.max(0, $head.parentOffset - Math.max(0, Math.floor(max))) : 0;
  return $head.parent.textBetween(start, $head.parentOffset, undefined, '\uFFFC');
};

/** The text between two positions (clamped to the document): blocks separated by a line end, atoms as their text. */
const textBetween = (doc: Node, from: Position, to: Position): string => {
  const clamp = (position: Position) => Math.min(Math.max(0, Math.floor(Number(position) || 0)), doc.content.size);
  const [start, end] = [clamp(from), clamp(to)].sort((a, b) => a - b);
  return doc.textBetween(start, end, '\n');
};

/** The item types of the lists of a schema (`listItem`). */
const listItemTypes = (schema: Schema): NodeType[] => [
  ...new Set(
    Object.values(schema.nodes)
      .map(type => itemTypeOf(type))
      .filter(item => !!item),
  ),
];

/** The arguments with a sample value for each required field of a prompt that has none (a dry run of the command). */
const withSamples = (args: CommandArgs | undefined, fields: readonly PromptField[]): CommandArgs => {
  const samples = Object.fromEntries(
    fields.filter(field => field.required && !hasValue(args?.[field.name])).map(field => [field.name, field.kind === 'url' ? 'https://example.com' : 'x']),
  );
  return { ...args, ...samples };
};

/** How many times in a row setups may set new plugins (`setPlugins()` during a setup) before the editor stops following. */
const MAX_DEFERRED_ROUNDS = 8;

/** Whether an argument was given a value: a string that is not empty, or anything else but `null`. */
const hasValue = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

/** What was told of the plugins the editors of a holder share (`activePlugins()`), by plugin. */
const toldRefusals = new WeakMap<object, Set<string>>();

/**
 * Reports a refused plugin on the console. In the editors of a holder that keeps their history (the blocks of a builder), which
 * share its plugins, a plugin that does not suit their type is told once for each reason, not once for each block.
 */
const refuse = (plugin: unknown, shared: boolean, message: string, ...details: unknown[]) => {
  if (shared && typeof plugin === 'object' && plugin !== null) {
    let told = toldRefusals.get(plugin);
    if (!told) toldRefusals.set(plugin, (told = new Set()));
    if (told.has(message)) return;
    told.add(message);
  }
  console.error(message, ...details);
};

/**
 * The plugins that are active in an editor: the host's, then the type's, each name once. A plugin without a name, with the name
 * of one before it, or whose data the editor cannot use (a chord that is none, an input rule without `match`: `pluginProblem()`),
 * is refused (and reported on the console): none of it applies, not its commands, keys, rules or setup.
 */
const activePlugins = (host: readonly EditorPlugin[], type: TextType, shared: boolean): PluginEntry[] => {
  const names = new Set<string>();
  const entries: PluginEntry[] = [];
  const candidates: PluginEntry[] = [...host.map(plugin => ({ plugin, host: true })), ...(type.plugins ?? []).map(plugin => ({ plugin, host: false }))];
  for (const entry of candidates) {
    const name = (entry.plugin as Partial<EditorPlugin> | null)?.name;
    if (typeof name !== 'string' || !name) {
      refuse(entry.plugin, shared, 'k-meleon: a plugin without a name was refused.', entry.plugin);
      continue;
    }
    if (names.has(name)) {
      refuse(
        entry.plugin,
        shared,
        `k-meleon: the plugin "${name}" was refused: an active plugin has that name already${entry.host ? '' : ` (a plugin of the host, before those of the type "${type.name}")`}.`,
      );
      continue;
    }
    const problem = pluginProblem(entry.plugin, type);
    if (problem) {
      refuse(entry.plugin, shared, `k-meleon: the plugin "${name}" was refused: ${problem}.`, entry.plugin);
      continue;
    }
    names.add(name);
    entries.push(entry);
  }
  return entries;
};

/** Where the textblock that holds a range starts, `undefined` when no one textblock holds it. */
const textblockAround = (doc: Node, from: number, to: number): number | undefined => {
  const $from = doc.resolve(from);
  return $from.parent.inlineContent && to <= $from.end() ? $from.start() : undefined;
};

/**
 * Where the one textblock that holds every change of transactions starts, in the document after them; `undefined` when a
 * change reaches further: another textblock, two of them, or the structure around one (`CHANGED_TEXTBLOCK`). Each step is
 * looked at in the document before it (what it removes) and after the last one (what it puts there).
 */
export const changedTextblock = (transactions: readonly Transaction[]): number | undefined => {
  const steps = transactions.flatMap(tr => tr.steps.map((step, i) => ({ step: step as { from?: number; to?: number; pos?: number }, before: tr.docs[i] })));
  if (!steps.length) return undefined;
  const after = transactions[transactions.length - 1].doc;
  const mapping = new Mapping(transactions.flatMap(tr => tr.mapping.maps));
  let found: number | undefined;
  for (let i = 0; i < steps.length; i++) {
    const { step, before } = steps[i];
    // A range (a replacement, a mark) or one node (its attributes); a step of neither is of the whole document.
    const from = step.from ?? step.pos;
    const to = step.to ?? (step.pos === undefined ? undefined : step.pos + 1);
    if (from === undefined || to === undefined) return undefined;
    const was = textblockAround(before, from, to);
    const rest = mapping.slice(i);
    const is = textblockAround(after, rest.map(from, -1), rest.map(to, 1));
    if (was === undefined || is === undefined || rest.map(was, -1) !== is || (found !== undefined && is !== found)) return undefined;
    found = is;
  }
  return found;
};

/**
 * What made a transaction of the user, from what the view and the history say of it (`EditorUpdate.input`): a plugin tells
 * typing from the rest by it (an autocompletion opens on typing only).
 */
const inputOf = (tr: Transaction): EditorInput | undefined => {
  if (isHistoryTransaction(tr)) return 'history';
  const event: unknown = tr.getMeta('uiEvent');
  if (tr.getMeta('paste') || event === 'paste') return 'paste';
  if (event === 'drop' || event === 'cut') return event;
  return tr.getMeta('composition') !== undefined ? 'composition' : undefined;
};

export class EditorEngine {
  readonly textType: TextType;
  readonly schema: Schema;
  private state: EditorState;
  private view: EditorView | undefined;
  private commands: Map<CommandId, CommandSpec>;
  /** The plugins the host gave (`setPlugins()`), and the active ones: the host's, then the type's, each name once. */
  private hostPlugins: readonly EditorPlugin[] = [];
  /** Plugins set while setups or disposers ran, set once they are done (`setPlugins()`), and how many times in a row. */
  private deferredPlugins: readonly EditorPlugin[] | undefined;
  private deferredRounds = 0;
  private active: PluginEntry[] = [];
  /** What runs the plugins while the view is mounted (src/engine/plugins.ts). */
  private readonly runtime: PluginRuntime;
  /** One history for every configuration of the plugins. */
  private readonly historyPlugin = history();
  private readonly onChange: EditorEngineOptions['onChange'];
  private readonly onSelectionChange: EditorEngineOptions['onSelectionChange'];
  private readonly onContentDropped: EditorEngineOptions['onContentDropped'];
  private readonly onPrompt: EditorEngineOptions['onPrompt'];
  private readonly onToggleSource: EditorEngineOptions['onToggleSource'];
  private readonly canToggleSource: EditorEngineOptions['canToggleSource'];
  private readonly hostHistory: EditorEngineOptions['hostHistory'];
  private readonly singleLine: EditorEngineOptions['singleLine'];
  private readonly mode: EditorMode;
  private readonly resolveType: EditorEngineOptions['resolveType'];
  private readonly host: HTMLElement | undefined;
  private readonly checkboxLabel: () => string;
  /** The string the content was set to, while the document is the one it gave (ADR 0002: kept until the first edit). */
  private source: { doc: Node; value: string } | undefined;
  /** The last serialization, by document. */
  private written: { doc: Node; value: string } | undefined;
  /**
   * What writing the value keeps between edits: the JSON of the blocks, by node, and what the syntax wrote them as. An edit
   * changes a few blocks; the value is written again from the others as they were (the same string as writing it whole).
   */
  private readonly blockJson = new BlockJsonCache();
  private readonly writeCache = new SyntaxWriteCache();
  /** The plugins of every state of this editor: history, key bindings, clipboard. */
  private plugins: Plugin[] | undefined;
  /** Whether the last transaction that changed the content is a step of its own (`isStep()`). */
  private stepChange = false;
  /** What the user can do: edit (default), or only read and select. */
  private editable = true;
  /** How deep the view is in `setProps()` (`setViewProps()`), and whether the state changed meanwhile: it draws again then. */
  private drawing = 0;
  private redraw = false;
  /** The attributes of the editable element, besides its class. */
  private attributes: Readonly<Record<string, string>> = {};
  /** The text shown while the document is empty. */
  private placeholder: string | undefined;
  /** The selections taken for prompts the host answers later: mapped through each edit. */
  private readonly trackers = new Set<TrackedRange>();
  /** The selections that were read, by id, oldest first: their ranges are tracked. */
  private readonly readSelections = new Map<string, ReadSelection>();
  private lastRead = '';

  constructor(options: EditorEngineOptions) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the getters of the runtime's host read the engine.
    const engine = this;
    this.textType = options.textType;
    this.schema = compile(options.textType).schema;
    this.hostPlugins = [...(options.plugins ?? [])];
    this.active = activePlugins(this.hostPlugins, options.textType, !!options.hostHistory?.());
    this.commands = this.commandsOfPlugins();
    this.runtime = new PluginRuntime({
      get view() {
        return engine.view;
      },
      get state() {
        return engine.state;
      },
      get editable() {
        return engine.editable;
      },
      context: () => this.liveContext(),
      applyQuietly: tr => {
        this.state = this.state.apply(tr);
        this.view?.updateState(this.state);
        // In a listener of an event the view caused while it drew (`setViewProps()`): drawn again once it is done.
        if (this.drawing) this.redraw = true;
      },
      attributesChanged: () => {
        this.setViewProps({ attributes: () => this.viewAttributes() });
        options.onPluginAttributes?.();
      },
      mounted: element => options.onPluginMount?.(element),
    });
    this.onChange = options.onChange;
    this.onSelectionChange = options.onSelectionChange;
    this.onContentDropped = options.onContentDropped;
    this.onPrompt = options.onPrompt;
    this.onToggleSource = options.onToggleSource;
    this.canToggleSource = options.canToggleSource;
    this.hostHistory = options.hostHistory;
    this.singleLine = options.singleLine;
    this.mode = options.mode ?? 'rich';
    this.resolveType = options.resolveType;
    this.host = options.host;
    this.checkboxLabel = options.checkboxLabel ?? (() => 'Completed');
    if (options.document) {
      // A document, not a string: its value is written when read.
      this.state = this.createState(this.convert(options.document));
    } else {
      const value = options.value ?? '';
      this.state = this.createState(this.parse(value));
      this.source = { doc: this.state.doc, value };
    }
  }

  // Content

  /** The value: the string it was set to until the content changes, then the document written in the type's format. */
  getValue(): string {
    return this.valueOf(this.state.doc);
  }

  /** Replaces the content with a value in the type's format. */
  setValue(value: string, options: SetContentOptions = {}): void {
    this.replaceDocument(this.parse(value), options, value);
  }

  /** Whether the document is empty: one default block, with nothing in it. */
  get isEmpty(): boolean {
    return isEmptyDocument(this.state.doc, this.schema.nodes[defaultBlockOf(this.textType)]);
  }

  /** The content now, to compare later with `differsFrom()` (as a value, without writing it). */
  snapshot(): ContentSnapshot {
    return this.state.doc as unknown as ContentSnapshot;
  }

  /** Whether the content is not the one of a snapshot. */
  differsFrom(snapshot: ContentSnapshot): boolean {
    return !this.state.doc.eq(snapshot as unknown as Node);
  }

  /** The document, as JSON (a copy). */
  getDocument(): KmDocument {
    return fromEngineDocument(this.state.doc);
  }

  /** Replaces the content with a document; what the schema does not allow is dropped, and returned. */
  setDocument(document: KmDocument, options: SetContentOptions = {}): ContentLoss[] {
    const { node, losses } = toEngineDocument(this.schema, document);
    if (losses.length) this.onContentDropped?.(losses);
    this.replaceDocument(node, options);
    return losses;
  }

  /** A value of this type as a document, without touching the content (the source view's `getDocument()`). Reading never throws. */
  parseValue(value: string): KmDocument {
    return fromEngineDocument(toEngineDocument(this.schema, readValue(this.textType, value, { resolveType: this.resolveType })).node);
  }

  /** A document as a value of this type, without touching the content (the source view's `setDocument()`); what the schema does not allow is dropped. */
  writeDocument(document: KmDocument): string {
    const { node, losses } = toEngineDocument(this.schema, document);
    if (losses.length) this.onContentDropped?.(losses);
    return this.valueOf(node);
  }

  /** A document of the schema of the type: what it does not allow is dropped, and reported. */
  private convert(document: KmDocument): Node {
    const { node, losses } = toEngineDocument(this.schema, document);
    if (losses.length) this.onContentDropped?.(losses);
    return node;
  }

  /** The value of a document of this editor (one it had: the detail of a change), written when read. */
  private valueOf(doc: Node): string {
    if (this.source?.doc === doc) return this.source.value;
    if (this.written?.doc !== doc) this.written = { doc, value: this.write(doc) };
    return this.written.value;
  }

  private write(doc: Node): string {
    const options = { resolveType: this.resolveType };
    // A codec is given a copy of its own, as it may change it; the syntax engine changes nothing, so it can be given the
    // blocks kept from the last time.
    if (this.textType.codec?.serialize) return writeValue(this.textType, fromEngineDocument(doc), options);
    return writeValueCached(this.textType, this.blockJson.documentOf(doc), this.writeCache, options);
  }

  private parse(value: string): Node {
    const { node, losses } = toEngineDocument(this.schema, readValue(this.textType, value, { resolveType: this.resolveType }));
    if (losses.length) this.onContentDropped?.(losses);
    return node;
  }

  /**
   * Puts a document in: one undo step of its own with `addToHistory` (the history group is closed before and after it, so
   * that it never merges with the user's edits), else a new state (the history starts again). `value` is the string the
   * document was read from, given back until the next change; it is recorded before the listeners hear of the change.
   */
  private replaceDocument(doc: Node, { emit = false, addToHistory = false, keepSelection = false }: SetContentOptions, value?: string) {
    const { doc: before, selection } = this.state;
    const kept = (after: Node): Selection =>
      selection instanceof AllSelection
        ? new AllSelection(after)
        : TextSelection.between(after.resolve(samePlace(before, after, selection.anchor)), after.resolve(samePlace(before, after, selection.head)));
    let state: EditorState;
    if (addToHistory) {
      const tr = this.state.tr.replaceWith(0, before.content.size, doc.content);
      if (keepSelection) tr.setSelection(kept(tr.doc));
      this.mapTrackers(tr);
      state = this.state.apply(closeHistory(tr).setMeta(FROM_CODE, true));
      state = state.apply(closeHistory(state.tr));
    } else {
      state = this.createState(doc, keepSelection ? kept(doc) : undefined);
    }
    // The same document again (the value the editor has): the decorations of the plugins stay, as no update tells them to
    // draw them again. Another document: they go, and the update (`docChanged`, origin `api`) tells the plugins.
    const carried = this.runtime.carryDecorations(this.state, state);
    if (carried) state = state.apply(carried);
    const previous = this.state;
    this.state = state;
    this.source = value === undefined ? undefined : { doc: state.doc, value };
    this.view?.updateState(state);
    this.notify(state.doc, 'api', emit);
    this.update(previous, 'api');
  }

  // What a host asks (the block builder)

  /** Whether the last change of the content is one of its own for a history (a command, a paste, a cut, a drop), not typing. */
  get isStepChange(): boolean {
    return this.stepChange;
  }

  /** Whether the host keeps the history: the editor's own undo and redo do nothing. */
  private get isHostHistory(): boolean {
    return !!this.hostHistory?.();
  }

  /** The selection now. */
  get caretSelection(): CaretSelection {
    const { anchor, head } = this.state.selection;
    return { anchor, head };
  }

  /**
   * Reads the selection of the page: one that just moved may not have been read yet, as ProseMirror reads it on `selectionchange`,
   * and on its own keys, which a host that asks about a key hears first. No public method does it (`domObserver` of prosemirror-view).
   */
  private flushSelection() {
    (this.view as unknown as { domObserver?: { flush?(): void } } | undefined)?.domObserver?.flush?.();
  }

  /** Where the caret is, and what Enter and Backspace would do there (see `CaretContext`). */
  caretContext(): CaretContext {
    this.flushSelection();
    const { doc, selection } = this.state;
    const behaviors = this.textType.behaviors;
    const caret = selection instanceof TextSelection && selection.empty ? selection.$from : undefined;
    // A caret in a textblock that is a child of the document, not code: nothing around it that Enter or Backspace would leave.
    const plainBlock = !!caret && caret.depth === 1 && !caret.parent.type.spec.code;
    const atEnd = plainBlock && caret.parentOffset === caret.parent.content.size && caret.after(1) === doc.content.size;
    const atStart = plainBlock && caret.parentOffset === 0 && caret.before(1) === 0;
    const flows = !!behaviors?.blockFlow || !!behaviors?.indentation;
    const binds = (key: string) =>
      // The bindings of the type and of the active plugins, the host's included: a plugin that binds Enter keeps it.
      [this.textType.keymap, ...this.active.map(({ plugin }) => plugin.keymap)].some(map => Object.keys(map ?? {}).some(chord => toEngineChord(chord) === key));
    // With a selection in one textblock too: Enter would delete it, then split there.
    const splits =
      selection instanceof TextSelection &&
      isSplittable(doc, selection.from, selection.to) &&
      !flows &&
      !binds('Enter') &&
      (!selection.empty || !enterRuleMatches(this.schema, this.inputRules(), this.state));
    const only = doc.childCount === 1 ? doc.firstChild : null;
    let line: string | undefined;
    if (only && only.type.name === defaultBlockOf(this.textType)) {
      let text = true;
      only.forEach(child => (text &&= child.isText));
      if (text) line = only.textContent;
    }
    return {
      selection: this.caretSelection,
      atFreeEnd: atEnd && !flows && !binds('Enter') && !enterRuleMatches(this.schema, this.inputRules(), this.state),
      atFreeStart: atStart && !binds('Backspace') && !undoInputRule(this.state),
      ...(splits ? { split: selection.empty && selection.from === 1 && doc.firstChild?.content.size ? ('start' as const) : ('within' as const) } : {}),
      empty: this.isEmpty,
      line,
    };
  }

  /**
   * The content of this editor followed by another value of its type, as one value: the two documents merged, the first
   * textblock of `value` going on in the last one of this content, with the caret where they meet. The value is the merged
   * document as the type writes it, never one string glued to the other: a syntax would read `**bol****d**`, or two paragraphs
   * of HTML, as something else. Where that cannot be (no two textblocks to merge, a merged document that would not read back,
   * or a content the type does not read whole, which writing would cut), `value` follows with no rewriting: end
   * to end, or with a line end or a blank line between them, reading back as the two contents one after the other. `undefined`
   * when no such string exists, so that nothing is lost.
   */
  joinWith(value: string): JoinedContent | undefined {
    const first = this.getValue();
    const before = this.state.doc;
    let lost = false;
    const read = (text: string): Node => {
      const { node, losses } = toEngineDocument(this.schema, readValue(this.textType, text, { resolveType: this.resolveType }));
      lost ||= losses.length > 0;
      return node;
    };
    const after = read(value);
    const nothing = (doc: Node) => isEmptyDocument(doc, this.schema.nodes[defaultBlockOf(this.textType)]);
    const at = (text: string, position: number): JoinedContent => {
      const { anchor } = Selection.near(read(text).resolve(position), 1);
      return { value: text, selection: { anchor, head: anchor } };
    };
    // A source that reads as nothing (an HTML comment, a link definition) would be left out of the join.
    const unused = this.valueOf(this.schema.topNodeType.createAndFill() as Node);
    const hidden = (source: string, doc: Node) => nothing(doc) && !!source.trim() && source !== unused;
    if (hidden(first, before) || hidden(value, after)) return undefined;
    if (nothing(before)) return { value, selection: at(value, 0).selection };
    if (nothing(after)) return { value: first, selection: at(first, read(first).content.size).selection };
    const reads = (text: string, doc: Node) => {
      lost = false;
      const node = read(text);
      return !lost && node.eq(doc);
    };
    // Both contents are all their strings say: writing the merged one then leaves nothing of them out.
    const whole = reads(value, after) && reads(first, before);
    const last = before.lastChild as Node;
    const next = after.firstChild as Node;
    // Attributes of the documents (a title page) that differ cannot be merged: the strings then say what they can.
    if (whole && before.sameMarkup(after) && last.isTextblock && next.isTextblock && !last.type.spec.code && !next.type.spec.code) {
      const inline = last.copy(last.content.append(next.content));
      const merged = before.copy(before.content.replaceChild(before.childCount - 1, inline).append(after.content.cut(next.nodeSize)));
      const seam = before.content.size - 1;
      const written = this.write(merged);
      if (reads(written, merged)) return at(written, seam);
      if (reads(first + value, merged)) return at(first + value, seam);
    }
    const both = before.copy(before.content.append(after.content));
    for (const separator of ['', '\n', '\n\n']) if (reads(first + separator + value, both)) return at(first + separator + value, before.content.size);
    return undefined;
  }

  /**
   * The content split in two at the selection (src/engine/split.ts), each part written by the type: what is before and what is
   * after. The spaces around the caret are kept where the type keeps them (plain text), else they go (Markdown, HTML).
   * `undefined` when a part would not read back as it is, so that nothing is rewritten into something else.
   */
  splitContent(): SplitContent | undefined {
    this.flushSelection();
    const { doc, selection } = this.state;
    const written = (part: Node): string | undefined => {
      const value = this.write(part);
      const { node, losses } = toEngineDocument(this.schema, readValue(this.textType, value, { resolveType: this.resolveType }));
      return !losses.length && node.eq(part) ? value : undefined;
    };
    for (const trim of [false, true]) {
      const parts = selection instanceof TextSelection ? splitDocument(doc, selection.from, selection.to, trim) : undefined;
      if (!parts) return undefined;
      const before = written(parts.before);
      const after = before === undefined ? undefined : written(parts.after);
      if (before !== undefined && after !== undefined) return { before, after };
    }
    return undefined;
  }

  /**
   * A line of plain text as a value of the type: what would read as something else is escaped. `undefined` when the type
   * cannot say it as it is (it would not read back as that text).
   */
  writeText(text: string): string | undefined {
    const block = { type: defaultBlockOf(this.textType), content: [{ type: 'text', text }] };
    const { node } = toEngineDocument(this.schema, { type: 'doc', content: [block] });
    const value = this.write(node);
    const read = toEngineDocument(this.schema, readValue(this.textType, value, { resolveType: this.resolveType }));
    return !read.losses.length && read.node.eq(node) && node.textContent === text ? value : undefined;
  }

  /**
   * Gives the editor a value and a selection that a host keeps (its undo): the value is put in as a change of code would be
   * (no `kmInput`), then the selection, scrolled to.
   */
  restore(value: string | undefined, selection?: CaretSelection): void {
    if (value !== undefined && value !== this.getValue()) this.setValue(value, { addToHistory: true });
    if (!selection) return;
    const { doc } = this.state;
    const clamp = (position: number) => Math.min(Math.max(0, position), doc.content.size);
    this.dispatch(this.state.tr.setSelection(TextSelection.between(doc.resolve(clamp(selection.anchor)), doc.resolve(clamp(selection.head)))).scrollIntoView());
  }

  /** The content, the selection and the marks typed text would get, for another editor of the type (`takeOver()`). */
  carry(): CarriedContent {
    this.flushSelection();
    return { document: this.getDocument(), selection: this.caretSelection, marks: this.state.storedMarks?.map(mark => mark.toJSON()) };
  }

  /** Puts in what an editor of the same type carried, as a change of code would (no `kmInput`). */
  takeOver({ document, selection, marks }: CarriedContent): void {
    this.setDocument(document, { addToHistory: true });
    this.restore(undefined, selection);
    if (marks) this.dispatch(this.state.tr.setStoredMarks(marks.map(mark => this.schema.markFromJSON(mark))));
  }

  /** Whether an input method is composing text in the view. */
  get isComposing(): boolean {
    return !!this.view?.composing;
  }

  // The selected text

  /**
   * The selection as a value of the type (src/engine/selected-value.ts), with an id for `replaceSelection()`: the range is
   * tracked through the edits, and what it holds is kept, to be compared.
   */
  selectedValue(): SelectedValue {
    this.flushSelection();
    const { doc, selection } = this.state;
    const { from, to } = selection;
    const empty = from === to || this.isEmpty;
    const last = this.readSelections.get(this.lastRead);
    // Read again as it was: the same selection.
    if (last?.range.valid && last.range.from === from && last.range.to === to && last.content.eq(doc.slice(from, to))) return { value: last.value, empty, id: this.lastRead };
    const part = this.partOf({ from, to });
    const range: TrackedRange = { from, to, valid: true, exact: true };
    const id = `${SELECTION_IDS}${++selectionCount}`;
    this.lastRead = id;
    this.trackers.add(range);
    this.readSelections.set(id, { range, content: doc.slice(from, to), value: part.value, blank: part.blank, lead: part.from - from, trail: to - part.to });
    if (this.readSelections.size > MAX_READ_SELECTIONS) this.forgetSelection(this.readSelections.keys().next().value as string);
    return { value: part.value, empty, id };
  }

  /** The value of a range, and the part of it that it stands for. */
  private partOf(range: DocumentRange): PartValue {
    const { doc } = this.state;
    if (range.from === range.to || this.isEmpty) return { ...range, value: '', blank: true };
    // The whole document: its value, the string it was set to until the first edit.
    if (range.from === 0 && range.to === doc.content.size) return { ...range, value: this.getValue(), blank: false };
    return partValue(doc, range, { read: (value, into) => this.readInto(value, into).node, write: node => this.write(node) }, this.line);
  }

  /** The default block of the type: a line of text. */
  private get line(): NodeType {
    return this.schema.nodes[defaultBlockOf(this.textType)];
  }

  /**
   * Reads a value that goes in a line, as a paste does: a type may read it by the block it goes in (`pasteIntoEmpty`). Where the
   * value goes over the end of the line, that is for its first block only: the others are what they say.
   */
  private readInto(value: string, into?: ValuePlace) {
    const document = readValue(this.textType, value, { resolveType: this.resolveType });
    const hook = into && this.textType.clipboard?.pasteIntoEmpty;
    if (!hook) return toEngineDocument(this.schema, document);
    const place = { block: into.line.type.name, attrs: into.line.attrs, text: value };
    const [first, ...others] = document.content;
    const read = into.within ? hook(document, place) : hook({ type: 'doc', content: [first] }, { ...place, text: value.trim().split(/\n[^\S\n]*\n/)[0] });
    return toEngineDocument(this.schema, into.within ? read : { type: 'doc', content: [...read.content, ...others] });
  }

  private forgetSelection(id: string) {
    const read = this.readSelections.get(id);
    if (read) this.trackers.delete(read.range);
    this.readSelections.delete(id);
  }

  /**
   * Puts a value in the place of the selection, or of one that was read, as one undo step, as the user (but as code for the
   * automatic capitals). `false`, changing nothing, when the text that was read is no longer there as it was, or the document cannot
   * hold the value there. The selection moves only with the text it held, or with `select`; the view then scrolls to it, where it has the focus.
   */
  replaceSelection(value: string, options: ReplaceSelectionOptions = {}): boolean {
    this.flushSelection();
    const { doc, selection } = this.state;
    let whole: DocumentRange = { from: selection.from, to: selection.to };
    let part: PartValue;
    const id = options.selection?.id;
    if ('selection' in options) {
      // What was given names a selection, or nothing is replaced: never the current selection instead.
      const read = id === undefined ? undefined : this.readSelections.get(id);
      if (!read?.range.valid || !doc.slice(read.range.from, read.range.to).eq(read.content)) return false;
      whole = { from: read.range.from, to: read.range.to };
      part = { from: whole.from + read.lead, to: whole.to - read.trail, value: read.value, blank: read.blank };
    } else {
      part = this.partOf(whole);
    }
    const tr = this.state.tr;
    // Spaces alone are no value of a syntax: put back, they are what is there.
    const same = part.blank && value === part.value;
    const losses: ContentLoss[] = [];
    const read = (source: string, into?: ValuePlace) => {
      const result = this.readInto(source, into);
      losses.push(...result.losses);
      return result.node;
    };
    // Nothing in its place: the whole selection goes, with the spaces its value leaves out.
    const placed = same ? part : placeValue(tr, value ? part : whole, value, read, this.line);
    if (!placed) return false;
    if (losses.length) this.onContentDropped?.(losses);
    const changed = !tr.doc.eq(doc);
    const held = selection.from === whole.from && selection.to === whole.to;
    // The same text: nothing to undo, nothing to tell.
    const done = changed ? tr : this.state.tr;
    if (options.select) done.setSelection(this.selectionOver(done.doc, placed));
    else if (changed && held) done.setSelection(Selection.near(done.doc.resolve(placed.to), -1));
    if (id !== undefined && changed) this.forgetSelection(id);
    if (changed || options.select) this.dispatchStep(done.setMeta(FROM_CODE, true), held || !!options.select);
    return true;
  }

  /** The selection of what is between two positions: a thing that is no text (an image, a rule) as itself. */
  private selectionOver(doc: Node, { from, to }: DocumentRange): Selection {
    const $from = doc.resolve(from);
    const node = $from.nodeAfter;
    if (node && !node.isText && node.isLeaf && !node.isTextblock && from + node.nodeSize === to && NodeSelection.isSelectable(node)) return new NodeSelection($from);
    return TextSelection.between($from, doc.resolve(to));
  }

  // State and transactions

  /** Carries the tracked ranges through an edit; one whose text was deleted is no longer there. */
  private mapTrackers(tr: Transaction) {
    for (const range of this.trackers) {
      if (!range.valid) continue;
      const from = tr.mapping.mapResult(range.from, 1);
      const to = tr.mapping.mapResult(range.to, -1);
      const wasRange = range.from < range.to;
      range.from = from.pos;
      range.to = Math.max(from.pos, to.pos);
      if (wasRange && (range.from >= range.to || (from.deleted && to.deleted))) range.valid = false;
      // A caret in text that was deleted.
      if (range.exact && !wasRange && from.deletedAcross) range.valid = false;
    }
  }

  private createState(doc: Node, selection: Selection = Selection.atStart(doc)): EditorState {
    // A new state (a value, a type): the positions the trackers hold mean nothing in it.
    this.trackers.forEach(range => (range.valid = false));
    this.plugins ??= this.createPlugins();
    return EditorState.create({ doc, selection, plugins: this.plugins });
  }

  private createPlugins(): Plugin[] {
    const bindings = (map: KeyBindings) =>
      Object.fromEntries(
        Object.entries(map).map(([chord, binding]) => {
          const { command, args } = typeof binding === 'string' ? { command: binding, args: undefined } : binding;
          const run: Command = (_state, dispatch) => {
            // The key is taken, and does nothing: the browser must not undo either.
            if ((command === 'undo' || command === 'redo') && this.isHostHistory) return true;
            // The source view: the views are swapped once the key is handled (the view this key went through goes away).
            if (command === 'toggle-source') {
              if (!this.canToggleSource?.()) return false;
              if (dispatch) queueMicrotask(() => this.exec(command));
              return true;
            }
            if (dispatch && this.onPrompt) {
              // A command that asks for arguments: the prompt of the host, which runs it with the values.
              const request = this.promptRequest(command, args);
              if (request) {
                this.onPrompt(request);
                return true;
              }
            }
            return dispatch ? this.exec(command, args) : this.canExec(command, args);
          };
          return [toEngineChord(chord), run];
        }),
      );
    const type = this.textType;
    const splitItems = listItemTypes(this.schema).map(item => splitItem(item));
    return [
      // The key handlers of the active plugins (`onKey()`), before every key binding, and their decorations.
      this.runtime.plugin,
      // Before the history, which would take the "Undo" of the browser itself.
      hostHistoryPlugin(() => this.isHostHistory),
      this.historyPlugin,
      // Conversions while typing (and Backspace right after one undoes it): the rules of the plugins (the host's, then the type's),
      // then those of the type and of its syntax.
      ...inputRulesPlugins(this.schema, this.inputRules(), new Set(type.behaviors?.uppercase)),
      ...(type.behaviors?.uppercase?.length ? [capitalsPlugin(type.behaviors.uppercase)] : []),
      // The bindings of the plugins (the host's, then the type's), of the type, of the core, then ProseMirror's base (Enter, Backspace…).
      ...this.active.filter(({ plugin }) => plugin.keymap).map(({ plugin }) => keymap(bindings(plugin.keymap as KeyBindings))),
      keymap(bindings(type.keymap ?? {})),
      keymap(bindings(CORE_KEYMAP)),
      // Enter and Tab from a block to the next (screenplay elements), where no binding of the type says otherwise.
      ...(type.behaviors?.blockFlow ? [blockFlowPlugin(this.schema, type.behaviors.blockFlow)] : []),
      // Enter next to a soft break splits there. Enter in a list item: a new item (in an empty last item, ProseMirror's Enter
      // then lifts it out of the list).
      keymap({ Enter: chainCommands(splitAtSoftBreak(chainCommands(...splitItems, baseKeymap.Enter)), ...splitItems) }),
      // A line break where the type has no binding for it: a new block, as Enter.
      keymap({ ...baseKeymap, 'Shift-Enter': baseKeymap.Enter }),
      clipboardPlugin(type, this.schema, this.resolveType, () => !!this.singleLine?.()),
      placeholderPlugin(() => this.placeholder, this.schema.nodes[defaultBlockOf(type)]),
    ];
  }

  /** The input rules of the active plugins (the host's, then the type's), then those of the type and of its syntax. */
  private inputRules() {
    return [...this.active.flatMap(({ plugin }) => plugin.inputRules ?? []), ...inputRulesOf(this.textType)];
  }

  /**
   * The commands of the type and of its active plugins, then those of the host's plugins: an id the type has is the type's. A
   * plugin of the type that was refused (a host plugin has its name) brings none.
   */
  private commandsOfPlugins(): Map<CommandId, CommandSpec> {
    const ofType = [...(this.textType.commands ?? []), ...this.active.flatMap(({ plugin, host }) => (host ? [] : (plugin.commands ?? [])))];
    const commands = new Map(ofType.map(command => [command.id, command]));
    for (const { plugin, host } of this.active) {
      if (!host) continue;
      for (const command of plugin.commands ?? []) {
        if (commands.has(command.id)) console.error(`k-meleon: the command "${command.id}" of the plugin "${plugin.name}" was refused: the editor has one with that id.`);
        else commands.set(command.id, command);
      }
    }
    return commands;
  }

  /** Applies a transaction of the user: from the view, a key binding or a command. */
  private dispatch = (tr: Transaction) => {
    const previous = this.state;
    // With what the plugins add to it (capitals).
    const { state, transactions } = previous.applyTransaction(tr);
    this.state = state;
    this.view?.updateState(this.state);
    if (this.drawing) this.redraw = true;
    const changed = transactions.filter(transaction => transaction.docChanged);
    changed.forEach(transaction => this.mapTrackers(transaction));
    if (changed.length) this.stepChange = changed.some(isStep);
    if (changed.length) this.notify(this.state.doc, 'user', true);
    if (this.selectionMoved(previous, this.state)) this.onSelectionChange?.(this.selectionInfo);
    this.update(previous, 'user', inputOf(tr), changed);
  };

  /**
   * Tells the active plugins of an update: the content or the selection changed since `previous`, by the transactions of the
   * user `changed`.
   */
  private update(previous: EditorState, origin: EditorUpdate['origin'], input?: EditorInput, changed: readonly Transaction[] = []) {
    const docChanged = !previous.doc.eq(this.state.doc);
    const selectionChanged = !previous.selection.eq(this.state.selection);
    if (!docChanged && !selectionChanged) return;
    const textblock = docChanged && this.runtime.running ? changedTextblock(changed) : undefined;
    const update: EditorUpdate = input ? { docChanged, selectionChanged, origin, input } : { docChanged, selectionChanged, origin };
    // Not enumerable: an update of a plugin has the members of its public type, and no other that a copy or a comparison sees.
    if (textblock !== undefined) Object.defineProperty(update, CHANGED_TEXTBLOCK, { value: textblock });
    this.runtime.notify(update);
  }

  /**
   * Applies a command's transaction, as the user: an undo step of its own, which neither what was typed before nor what is
   * typed after joins (the history groups the edits made in quick succession).
   */
  private dispatchStep(tr: Transaction, scroll = true) {
    this.dispatch(closeHistory(scroll ? tr.scrollIntoView() : tr));
    if (!tr.docChanged) return;
    this.state = this.state.apply(closeHistory(this.state.tr));
    this.view?.updateState(this.state);
  }

  /** Whether the selection, or the marks typed text would get, are not the same in two states. */
  private selectionMoved(previous: EditorState, next: EditorState): boolean {
    return !previous.selection.eq(next.selection) || marksAt(previous).join() !== marksAt(next).join();
  }

  private notify(doc: Node, origin: ContentChange['origin'], emit: boolean) {
    if (!this.onChange) return;
    const valueOf = (node: Node) => this.valueOf(node);
    this.onChange({
      origin,
      emit,
      get value() {
        return valueOf(doc);
      },
    });
  }

  // Commands

  /**
   * Runs a command, as the user would: one transaction, one undo step. `false`, changing nothing, when it cannot run (its
   * `isEnabled` does not hold, an operation does not apply, its function returns `false`), or is unknown. `toggle-source` is the
   * host's to do (`onToggleSource`); an error of a command function is thrown.
   */
  exec(command: CommandId, args?: CommandArgs): boolean {
    if (command === 'undo' || command === 'redo') return !this.isHostHistory && (command === 'undo' ? undo : redo)(this.state, this.dispatch);
    if (command === 'toggle-source') return !!this.canToggleSource?.() && !!this.onToggleSource?.();
    const tr = this.state.tr;
    if (!this.perform(command, args, tr, 0, false)) return false;
    this.dispatchStep(tr.setMeta(BY_COMMAND, true));
    return true;
  }

  /**
   * Whether a command can run now: its `isEnabled` holds, and its operations apply to a copy of the state (a dry run). A
   * command function is not run for this (it could open a dialog): it can run unless its `isEnabled` says otherwise. Never
   * throws (an error is `false`).
   */
  canExec(command: CommandId, args?: CommandArgs): boolean {
    try {
      if (command === 'toggle-source') return !!this.canToggleSource?.();
      if (command === 'undo' || command === 'redo') return !this.isHostHistory && (command === 'undo' ? undo : redo)(this.state);
      return this.perform(command, args, this.state.tr, 0, true);
    } catch {
      return false;
    }
  }

  /**
   * The state of commands at the selection: whether each one can run, whether it is on (its `isActive`, a query or a
   * function, or the one its single toggle operation implies), and whether it is a toggle at all. Never throws: an unknown
   * command is all `false`, an error of a function is `false`.
   */
  commandStates(ids: readonly CommandId[]): Record<CommandId, CommandState> {
    const states: Record<CommandId, CommandState> = {};
    for (const id of ids) {
      const spec = this.commands.get(id);
      const query = spec ? activeQuery(spec) : undefined;
      const isActive = spec?.isActive;
      // A single `toggleAttr`: on where the blocks it switches are all on (not at its `off` value).
      const [operation] = spec && !isActive && typeof spec.run !== 'function' && spec.run.length === 1 ? spec.run : [];
      const switched = operation?.op === 'toggleAttr' ? attrTargets(this.state, operation.block, operation.attr, operation.off) : undefined;
      const active =
        typeof isActive === 'function'
          ? this.evaluate(isActive, this.state.tr, 0)
          : switched
            ? switched.length > 0 && switched.every(({ node }) => node.attrs[(operation as { attr: string }).attr] !== (operation as { off: unknown }).off)
            : !!query && matchesQuery(this.state, query);
      states[id] = { enabled: this.canExec(id), active, toggle: !!query || !!switched || typeof isActive === 'function' };
    }
    return states;
  }

  /**
   * The prompt a command needs to run from the interface: `undefined` when it asks for nothing, is given what it asks for, cannot
   * run now (even with values), or the user cannot edit. A command asks when it has a `prompt` and a required field has no value,
   * or none of its fields was given. The fields hold the values of the document where the selection is in their mark.
   */
  promptRequest(command: CommandId, args?: CommandArgs): PromptRequest | undefined {
    const spec = this.commands.get(command);
    const prompt = spec?.prompt;
    if (!prompt || !this.editable) return undefined;
    const { selection } = this.state;
    // The fields of this place: some are asked only where the command inserts text.
    const asked = prompt.fields.filter(field => !field.atCaretOutside || (selection.empty && !markAtSelection(this.state, field.atCaretOutside)));
    const given = asked.filter(field => hasValue(args?.[field.name]));
    if (given.length > 0 && !asked.some(field => field.required && !hasValue(args?.[field.name]))) return undefined;
    if (!this.canExec(command, args)) return undefined;
    let editing = false;
    const fields = asked.map(field => {
      const { from } = field;
      const block = this.state.selection.$head.parent;
      const found = !from ? undefined : 'mark' in from ? markAtSelection(this.state, from.mark) : block.type.name === from.block ? block : undefined;
      const stored = found?.attrs[from?.attr ?? field.name];
      if (found && from && 'mark' in from) editing = true;
      return { ...field, value: stored === undefined || stored === null ? '' : String(stored) };
    });
    return { command, fields, editing, ...(editing && prompt.remove ? { remove: prompt.remove } : {}) };
  }

  /** Takes the selection as it is now, to run a command on it later (a prompt the host answers), after other edits and moves of the caret. */
  trackSelection(): SelectionTracker {
    const { from, to } = this.state.selection;
    const range: TrackedRange = { from, to, valid: true };
    this.trackers.add(range);
    return range as unknown as SelectionTracker;
  }

  /** Lets go of a tracked selection. */
  releaseSelection(tracker: SelectionTracker): void {
    this.trackers.delete(tracker as unknown as TrackedRange);
  }

  /**
   * Runs a command on a tracked selection, mapped through the edits since: as one undo step, with the selection of the editor set
   * to it. `false`, changing nothing, when the text it covered is gone, or the command cannot run.
   */
  execAt(tracker: SelectionTracker, command: CommandId, args?: CommandArgs): boolean {
    const range = tracker as unknown as TrackedRange;
    if (!range.valid) return false;
    const doc = this.state.doc;
    if (range.to > doc.content.size) return false;
    const tr = this.state.tr.setSelection(TextSelection.between(doc.resolve(range.from), doc.resolve(range.to)));
    if (!this.perform(command, args, tr, 0, false)) return false;
    this.dispatchStep(tr.setMeta(BY_COMMAND, true));
    return true;
  }

  undo(): boolean {
    return this.exec('undo');
  }

  redo(): boolean {
    return this.exec('redo');
  }

  /**
   * Adds what a command does to a transaction: all of it, or, when it cannot run, nothing (`false`). Its operations, or its
   * function, act on a transaction of their own, from the state the given one has reached; it is added once it is done.
   * `depth` counts the commands that run it (a command function running others), to stop endless recursions. A `dry` run
   * (to tell whether it can run) does not run a function: it says what its `isEnabled` says.
   */
  private perform(id: CommandId, args: CommandArgs | undefined, tr: Transaction, depth: number, dry: boolean): boolean {
    if (depth > MAX_COMMAND_DEPTH) return false;
    const spec = this.commands.get(id);
    if (!spec) {
      // Undo, redo and the source view are not edits a command can be made of: only `select-all` is.
      if (id !== 'select-all') return false;
      tr.setSelection(new AllSelection(tr.doc));
      return true;
    }
    const { isEnabled, run } = spec;
    // A dry run of a command that asks for arguments: it could run with a value for each, which the user has not given yet.
    if (dry && spec.prompt) args = withSamples(args, spec.prompt.fields);
    if (isEnabled && !(typeof isEnabled === 'function' ? this.evaluate(isEnabled, tr, depth) : matchesQuery(tr, isEnabled))) return false;
    if (typeof run === 'function' && dry) return true;
    const own = transactionFrom(tr);
    if (typeof run === 'function') {
      const context = this.contextOf(own, depth + 1, true);
      try {
        if (!run(context.context, args)) return false;
      } finally {
        context.close();
      }
    } else if (!applyOperations(own, run, args)) {
      return false;
    }
    // A command that says that it keeps the content runs in a read-only editor: it must.
    if (spec.keepsContent && own.docChanged) return false;
    appendTransaction(tr, own);
    return true;
  }

  /** The result of an `isActive` or `isEnabled` function, at the state a transaction has reached; an error is `false`. */
  private evaluate(test: (context: EditorContext) => boolean, tr: Transaction, depth: number): boolean {
    const context = this.contextOf(transactionFrom(tr), depth + 1, false);
    try {
      return !!test(context.context);
    } catch {
      return false;
    } finally {
      context.close();
    }
  }

  /**
   * The editor, for a command function or an `isActive` or `isEnabled` function: while it runs, its reads and edits are
   * those of a transaction (one undo step, dispatched when the command is done). Once closed, the context of a command that
   * ran (`live`) is the editor's: an edit it makes later, after a dialog, is a transaction of its own. The context of a
   * test (`isActive`, `isEnabled`), which ran on a copy, edits nothing ever: its `apply()` and `exec()` are `false`.
   */
  private contextOf(transaction: Transaction, depth: number, live: boolean): { context: EditorContext; close(): void } {
    let tr: Transaction | undefined = transaction;
    const current = (): QueryState => tr ?? this.state;
    const readOnly = () => !this.editable;
    const context: EditorContext = {
      // Without an element (an editor of tests, in Node), `undefined`.
      host: this.host as HTMLElement,
      textType: this.textType.name,
      mode: this.mode,
      get readOnly() {
        return readOnly();
      },
      get selection() {
        return selectionOf(current());
      },
      getDocument: () => fromEngineDocument(current().doc),
      textBefore: max => textBefore(current(), max),
      textBetween: (from, to) => textBetween(current().doc, from, to),
      is: query => matchesQuery(current(), query),
      apply: operations => {
        if (!tr) return live && this.apply(operations);
        const own = transactionFrom(tr);
        if (!applyOperations(own, operations)) return false;
        appendTransaction(tr, own);
        return true;
      },
      // In a test, on its copy, a command is a dry run: a function is not run.
      exec: (command, args) => (tr ? this.perform(command, args, tr, depth, !live) : live && this.exec(command, args)),
      canExec: (command, args) => {
        if (!tr) return this.canExec(command, args);
        try {
          return this.perform(command, args, transactionFrom(tr), depth, true);
        } catch {
          return false;
        }
      },
    };
    return { context, close: () => (tr = undefined) };
  }

  // View

  /** Whether Tab is a key of the editor: the keyboard then leaves it with Escape, then Tab. */
  get usesTab(): boolean {
    return usesTab(this.textType.behaviors?.blockFlow);
  }

  /** Whether the editor is shown (mounted in an element). */
  get mounted(): boolean {
    return !!this.view;
  }

  /**
   * Shows the editor: its editable element is appended to `place`, and the plugins start (their setups run). Nothing happens when
   * it is already mounted.
   */
  mount(place: HTMLElement): void {
    if (this.view) return;
    this.view = new EditorView(place, {
      state: this.state,
      dispatchTransaction: this.dispatch,
      editable: () => this.editable,
      attributes: () => this.viewAttributes(),
      nodeViews: this.schema.nodes.listItem?.spec.attrs?.checked
        ? { listItem: taskItemView({ label: () => this.checkboxLabel(), toggle: position => this.toggleCheckbox(position) }) }
        : {},
    });
    this.runtime.start(this.active);
    this.applyDeferredPlugins();
  }

  /**
   * Gives the editor the plugins of the host (before those of its type): the plugins running stop, the key bindings, input rules and
   * commands follow, and, while the editor is mounted, the plugins start again. The content, the selection and the history stay.
   * The same plugins (the same objects, in the same order), in a new array or not, change nothing: they keep running. Asked while
   * setups or disposers run (a setup that sets `plugins`), the change waits until they are done.
   */
  setPlugins(plugins: readonly EditorPlugin[]): void {
    const next = [...(plugins ?? [])];
    if (this.runtime.busy) {
      this.deferredPlugins = next;
      return;
    }
    if (next.length === this.hostPlugins.length && next.every((plugin, index) => plugin === this.hostPlugins[index])) return;
    // The new key bindings, rules and commands first: if they cannot be made, the plugins running go on.
    const before = { hostPlugins: this.hostPlugins, active: this.active, commands: this.commands, plugins: this.plugins };
    const active = activePlugins(next, this.textType, this.isHostHistory);
    // The same plugins active (another one given was refused): they keep running.
    if (active.length === before.active.length && active.every((entry, index) => entry.plugin === before.active[index].plugin)) {
      this.hostPlugins = next;
      return;
    }
    try {
      this.hostPlugins = next;
      this.active = active;
      this.commands = this.commandsOfPlugins();
      this.plugins = this.createPlugins();
    } catch (error) {
      Object.assign(this, before);
      console.error('k-meleon: the plugins were refused: the editor could not use them.', error);
      return;
    }
    const running = !!this.view;
    this.runtime.stop();
    this.state = this.state.reconfigure({ plugins: this.plugins });
    this.view?.updateState(this.state);
    if (running) this.runtime.start(this.active);
    this.applyDeferredPlugins();
  }

  /** Plugins set while setups or disposers ran: set now. A setup that sets new plugins each time is stopped after a few rounds. */
  private applyDeferredPlugins() {
    const next = this.deferredPlugins;
    if (!next) return;
    this.deferredPlugins = undefined;
    if (++this.deferredRounds > MAX_DEFERRED_ROUNDS) {
      console.error(`k-meleon: the plugins were refused: setups set new plugins ${MAX_DEFERRED_ROUNDS} times in a row.`);
      this.deferredRounds = 0;
      return;
    }
    try {
      this.setPlugins(next);
    } finally {
      this.deferredRounds = 0;
    }
  }

  /** The names of the active plugins, in order (the host's, then the type's): for tests. */
  get pluginNames(): string[] {
    return this.active.map(({ plugin }) => plugin.name);
  }

  /** The editor as a context for its plugins: reads of the state now, edits as the user's. */
  private liveContext(): EditorContext {
    const { context, close } = this.contextOf(this.state.tr, 0, true);
    close();
    return context;
  }

  /** Updates the checkboxes of the view: whether they can be used (the user can edit), and their name. */
  refreshCheckboxes(): void {
    if (this.view) syncCheckboxes(this.view, this.checkboxLabel());
  }

  /** Checks or unchecks the task that starts at a position, as the user: one undo step. The view does not scroll. */
  private toggleCheckbox(position: number) {
    const node = this.state.doc.nodeAt(position);
    if (typeof node?.attrs.checked !== 'boolean') return;
    this.dispatchStep(this.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, checked: !node.attrs.checked }).setMeta(BY_COMMAND, true), false);
  }

  /** Whether the user can edit (default), or only read and select; the editable element is `contenteditable` or not. */
  setEditable(editable: boolean): void {
    if (this.editable === editable) return;
    this.editable = editable;
    this.setViewProps({ editable: () => this.editable });
    this.refreshCheckboxes();
  }

  /**
   * Gives props to the view, then draws it again if the state changed while it drew: an element that stops being editable
   * loses the focus while the view patches its attributes, and what `focusout` listeners apply then (a plugin that closes its
   * list takes its decorations and attributes away) is drawn in a nested update, which the rest of the first one draws over.
   */
  private setViewProps(props: Partial<DirectEditorProps>): void {
    const view = this.view;
    if (!view) return;
    const nested = this.drawing > 0;
    this.drawing++;
    try {
      view.setProps(props);
    } finally {
      this.drawing--;
    }
    if (nested) this.redraw = true;
    else if (this.redraw || view.state !== this.state) {
      this.redraw = false;
      view.updateState(this.state);
    }
  }

  /** Sets the attributes of the editable element (ARIA, `tabindex`…), besides its class and `contenteditable`; the former ones go. */
  setAttributes(attributes: Readonly<Record<string, string>>): void {
    this.attributes = attributes;
    this.setViewProps({ attributes: () => this.viewAttributes() });
  }

  /**
   * The attributes of the editable element: its class, the host's (`setAttributes()`), and over them those the plugins set (the
   * combobox pattern of a suggestion list). A combobox is one line for assistive technologies: no `aria-multiline` while a plugin
   * makes it one.
   */
  private viewAttributes(): Record<string, string> {
    const attributes: Record<string, string> = { class: 'km-editor__content', ...this.attributes, ...this.runtime.attributes() };
    if (attributes.role !== this.attributes.role) delete attributes['aria-multiline'];
    return attributes;
  }

  /**
   * A key down in the editable element, from a host that hears keys before the view (the block builder, in the capture phase): the
   * key handlers of the plugins (`onKey()`) as for a key the view hears, once what was typed before it is read. `true` when one
   * took it: the host stops the key then, so that neither its own keys nor the view's run.
   */
  pluginKey(event: KeyboardEvent): boolean {
    if (!this.view || !this.runtime.hasKeys) return false;
    this.flushSelection();
    return this.runtime.handleKey(event);
  }

  /** Whether a plugin shows a list of the editable element now (it set `aria-expanded="true"` on it). */
  get pluginExpanded(): boolean {
    return this.runtime.expanded;
  }

  /** Sets the text shown while the document is empty (none: `undefined` or `''`). It is not part of the content. */
  setPlaceholder(text: string | undefined): void {
    if (this.placeholder === (text || undefined)) return;
    this.placeholder = text || undefined;
    this.view?.updateState(this.state);
  }

  /**
   * Removes the view (its element and listeners) once the plugins have stopped (their disposers run); the content, selection and
   * history stay, for a later `mount()`.
   */
  unmount(): void {
    if (this.view) this.runtime.stop();
    this.view?.destroy();
    this.view = undefined;
    this.applyDeferredPlugins();
  }

  /** Focuses the editable element, and puts the caret at the start or the end. */
  focus(at?: 'start' | 'end'): void {
    if (!this.view) return;
    if (at) {
      const doc = this.state.doc;
      this.dispatch(this.state.tr.setSelection(at === 'start' ? Selection.atStart(doc) : Selection.atEnd(doc)).scrollIntoView());
    }
    this.view.focus();
    // A view that is not editable does not take the focus itself: its element can be focused (readonly), so it does.
    if (!this.view.editable) (this.view.dom as HTMLElement).focus({ preventScroll: true });
  }

  /** The box of the selection on the page (the caret, or the selected text), `undefined` while the editor is not shown. */
  selectionBox(): ClientBox | undefined {
    if (!this.view) return undefined;
    try {
      const { from, to } = this.state.selection;
      const [start, end] = [this.view.coordsAtPos(from), this.view.coordsAtPos(to)];
      return { left: Math.min(start.left, end.left), top: Math.min(start.top, end.top), right: Math.max(start.right, end.right), bottom: Math.max(start.bottom, end.bottom) };
    } catch {
      return undefined;
    }
  }

  /** The selection, as positions (for tests and the contexts). */
  get selection(): { anchor: number; head: number } {
    const { anchor, head } = this.state.selection;
    return { anchor, head };
  }

  /** The selection, and the marks and the block at the caret. */
  get selectionInfo(): SelectionInfo {
    return selectionOf(this.state);
  }

  // The caret from one view to the other

  /** The text before the anchor and before the head of the selection, as the rich view shows it (blocks separated by a line end). */
  textBeforeSelection(): { anchor: string; head: string } {
    const { doc, selection } = this.state;
    return { anchor: doc.textBetween(0, selection.anchor, '\n'), head: doc.textBetween(0, selection.head, '\n') };
  }

  /**
   * Where the selection is in `source`, the value this document was read from or is written as (the source view): the offsets of the
   * anchor and of the head (src/engine/caret.ts). Never throws.
   */
  sourceOffsetsOfSelection(source: string): { anchor: number; head: number } {
    return sourceOffsetsAt(this.state.doc, this.state.selection, source, this.sourceAccess());
  }

  /** How the type reads and writes, for the caret: what a reading drops is not reported, as nothing changes. */
  private sourceAccess(): SourceAccess {
    return {
      read: source => toEngineDocument(this.schema, readValue(this.textType, source, { resolveType: this.resolveType })).node,
      // The document with a sentinel in one block: written from the blocks kept, but that one.
      write: doc => this.write(doc),
    };
  }

  /**
   * Puts the selection where the source offsets (`anchor`, `head`, in the string `source` this document was read from) are in the
   * text (src/engine/caret.ts). A change of the selection only: no event, no history.
   */
  selectBySource(source: string, offsets: { anchor: number; head: number }): void {
    const { doc } = this.state;
    const { text, positions } = textIndex(doc);
    const start = Selection.atStart(doc).from;
    const { anchor, head } = positionsAt(doc, offsets, source, this.sourceAccess(), { text, positions, start });
    this.setSelectionQuietly(TextSelection.between(doc.resolve(anchor), doc.resolve(head)));
  }

  /** The selection as offsets in the text of a source view (one raw block): the anchor and the head. */
  sourceOffsets(): { anchor: number; head: number } {
    const { anchor, head } = this.state.selection;
    return { anchor: Math.max(0, anchor - 1), head: Math.max(0, head - 1) };
  }

  /** Puts the selection at offsets of the text of a source view (one raw block). */
  selectSourceOffsets(offsets: { anchor: number; head: number }): void {
    const { doc } = this.state;
    const limit = doc.content.size - 1;
    const at = (offset: number) => 1 + Math.min(Math.max(0, offset), Math.max(0, limit - 1));
    this.setSelectionQuietly(TextSelection.between(doc.resolve(at(offsets.anchor)), doc.resolve(at(offsets.head))));
  }

  /**
   * Types a text at the selection, as the user would (input rules apply): for a host that takes an input whose own insertion
   * cannot be trusted, because it changed what is being typed into.
   */
  typeText(text: string): void {
    const view = this.view;
    if (!view) return;
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(text, from, to).scrollIntoView();
    if (!view.someProp('handleTextInput', handle => handle(view, from, to, text, insert))) view.dispatch(insert());
  }

  private setSelectionQuietly(selection: Selection) {
    const previous = this.state;
    this.state = this.state.apply(this.state.tr.setSelection(selection));
    this.view?.updateState(this.state);
    this.update(previous, 'api');
  }

  /** Applies edit operations as one transaction (one undo step), as the user (but as code for the automatic capitals); `false`, changing nothing, when one does not apply. */
  apply(operations: readonly EditOperation[], args?: CommandArgs): boolean {
    const tr = this.state.tr;
    if (!applyOperations(tr, operations, args)) return false;
    this.dispatchStep(tr.setMeta(FROM_CODE, true));
    return true;
  }
}

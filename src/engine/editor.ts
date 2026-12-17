// The editor of the engine adapter: a ProseMirror state for one text type, with its history, key bindings and clipboard;
// the value read and written in the type's format; commands; and, while mounted, a ProseMirror view. The components use
// it without seeing ProseMirror (docs/adr/0001-engine-encapsulation.md). It works without a view too (in Node, for tests).

import type { Node, Schema } from 'prosemirror-model';
import { baseKeymap, selectAll } from 'prosemirror-commands';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { EditorState, Selection } from 'prosemirror-state';
import type { Command, Plugin, Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { CORE_COMMAND_IDS } from '../core';
import type { CommandArgs, CommandId, CommandSpec, CommandState, ContentLoss, EditOperation, KeyBindings, KmDocument, SelectionInfo, SetContentOptions, TextType } from '../core';
import { NotSupportedError, defaultBlockOf, readValue, writeValue } from '../core/format';
import { clipboardPlugin } from './clipboard';
import { fromEngineDocument, toEngineDocument } from './document';
import { CORE_KEYMAP, toEngineChord } from './keymap';
import { applyOperations } from './operations';
import { isEmptyDocument, placeholderPlugin } from './placeholder';
import { activeQuery, matchesQuery } from './queries';
import { compileSchema } from './schema';

/** A change of the content. */
export interface ContentChange {
  /** Who made it: the user (typing, pasting, a command, undo) or code (`setValue()`, `setDocument()`). */
  origin: 'user' | 'api';
  /** Whether the host should hear of it (`kmInput`): every user change, a change from code with `emit: true`. */
  emit: boolean;
  /** The value after the change, written when read (cached). */
  readonly value: string;
}

export interface EditorEngineOptions {
  textType: TextType;
  /** The initial value, in the type's format. Default `''`. */
  value?: string;
  /** Called after each change of the content. */
  onChange?(change: ContentChange): void;
  /** Called when the selection moved, or the marks at the caret changed (by the user or a command, not by a change from code). */
  onSelectionChange?(selection: SelectionInfo): void;
  /** Called when content is dropped, because the schema of the type does not allow it. */
  onContentDropped?(losses: ContentLoss[]): void;
  /** Finds a text type by name: for documents of another type in a value (embedded) or on the clipboard. */
  resolveType?(name: string): TextType | undefined;
}

/** The content of the editor at a moment, to tell later whether it changed (`EditorEngine.snapshot()`). Opaque. */
export interface ContentSnapshot {
  readonly __snapshot: never;
}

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

/** The commands of a type and of its plugins, by id. */
const commandsOf = (type: TextType): Map<CommandId, CommandSpec> =>
  new Map([...(type.commands ?? []), ...(type.plugins ?? []).flatMap(plugin => plugin.commands ?? [])].map(command => [command.id, command]));

export class EditorEngine {
  readonly textType: TextType;
  readonly schema: Schema;
  private state: EditorState;
  private view: EditorView | undefined;
  private readonly commands: Map<CommandId, CommandSpec>;
  private readonly onChange: EditorEngineOptions['onChange'];
  private readonly onSelectionChange: EditorEngineOptions['onSelectionChange'];
  private readonly onContentDropped: EditorEngineOptions['onContentDropped'];
  private readonly resolveType: EditorEngineOptions['resolveType'];
  /** The string the content was set to, while the document is the one it gave (ADR 0002: kept until the first edit). */
  private source: { doc: Node; value: string } | undefined;
  /** The last serialization, by document. */
  private written: { doc: Node; value: string } | undefined;
  /** The plugins of every state of this editor: history, key bindings, clipboard. */
  private plugins: Plugin[] | undefined;
  /** What the user can do: edit (default), or only read and select. */
  private editable = true;
  /** The attributes of the editable element, besides its class. */
  private attributes: Readonly<Record<string, string>> = {};
  /** The text shown while the document is empty. */
  private placeholder: string | undefined;

  constructor(options: EditorEngineOptions) {
    this.textType = options.textType;
    this.schema = compile(options.textType).schema;
    this.commands = commandsOf(options.textType);
    this.onChange = options.onChange;
    this.onSelectionChange = options.onSelectionChange;
    this.onContentDropped = options.onContentDropped;
    this.resolveType = options.resolveType;
    const value = options.value ?? '';
    this.state = this.createState(this.parse(value));
    this.source = { doc: this.state.doc, value };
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

  /** The value of a document of this editor (one it had: the detail of a change), written when read. */
  private valueOf(doc: Node): string {
    if (this.source?.doc === doc) return this.source.value;
    if (this.written?.doc !== doc) this.written = { doc, value: writeValue(this.textType, fromEngineDocument(doc), { resolveType: this.resolveType }) };
    return this.written.value;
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
  private replaceDocument(doc: Node, { emit = false, addToHistory = false }: SetContentOptions, value?: string) {
    let state: EditorState;
    if (addToHistory) {
      state = this.state.apply(closeHistory(this.state.tr.replaceWith(0, this.state.doc.content.size, doc.content)));
      state = state.apply(closeHistory(state.tr));
    } else {
      state = this.createState(doc);
    }
    this.state = state;
    this.source = value === undefined ? undefined : { doc: state.doc, value };
    this.view?.updateState(state);
    this.notify(state.doc, 'api', emit);
  }

  // State and transactions

  private createState(doc: Node): EditorState {
    this.plugins ??= this.createPlugins();
    return EditorState.create({ doc, selection: Selection.atStart(doc), plugins: this.plugins });
  }

  private createPlugins(): Plugin[] {
    const bindings = (map: KeyBindings) =>
      Object.fromEntries(
        Object.entries(map).map(([chord, binding]) => {
          const { command, args } = typeof binding === 'string' ? { command: binding, args: undefined } : binding;
          const run: Command = (_state, dispatch) => {
            try {
              return this.run(command, args, !!dispatch);
            } catch (error) {
              // A key bound to what is not supported yet does what it would do without the binding.
              if (error instanceof NotSupportedError) return false;
              throw error;
            }
          };
          return [toEngineChord(chord), run];
        }),
      );
    const type = this.textType;
    return [
      history(),
      // The bindings of the type's plugins, of the type, of the core, then ProseMirror's base (Enter, Backspace…).
      ...(type.plugins ?? []).filter(plugin => plugin.keymap).map(plugin => keymap(bindings(plugin.keymap as KeyBindings))),
      keymap(bindings(type.keymap ?? {})),
      keymap(bindings(CORE_KEYMAP)),
      // A line break where the type has no binding for it: a new block, as Enter.
      keymap({ ...baseKeymap, 'Shift-Enter': baseKeymap.Enter }),
      clipboardPlugin(type, this.schema, this.resolveType),
      placeholderPlugin(() => this.placeholder, this.schema.nodes[defaultBlockOf(type)]),
    ];
  }

  /** Applies a transaction of the user: from the view, a key binding or a command. */
  private dispatch = (tr: Transaction) => {
    const previous = this.state;
    this.state = previous.apply(tr);
    this.view?.updateState(this.state);
    if (tr.docChanged) this.notify(this.state.doc, 'user', true);
    if (this.selectionMoved(previous, this.state)) this.onSelectionChange?.(this.selectionInfo);
  };

  /** Whether the selection, or the marks typed text would get, are not the same in two states. */
  private selectionMoved(previous: EditorState, next: EditorState): boolean {
    return !previous.selection.eq(next.selection) || this.marksAt(previous).join() !== this.marksAt(next).join();
  }

  private marksAt(state: EditorState): string[] {
    return (state.storedMarks ?? state.selection.$from.marks()).map(mark => mark.type.name);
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

  /** Runs a command; `false` when it cannot run, or is unknown. Throws `NotSupportedError` for what is not implemented yet. */
  exec(command: CommandId, args?: CommandArgs): boolean {
    return this.run(command, args, true);
  }

  /** Whether a command can run now. */
  canExec(command: CommandId, args?: CommandArgs): boolean {
    return this.run(command, args, false);
  }

  /**
   * The state of commands at the selection: whether each one can run (a command that needs what the engine does not support
   * yet cannot), whether it is on, and whether it is a toggle at all. Never throws; an unknown command is all `false`.
   */
  commandStates(ids: readonly CommandId[]): Record<CommandId, CommandState> {
    const states: Record<CommandId, CommandState> = {};
    for (const id of ids) {
      const spec = this.commands.get(id);
      const query = spec ? activeQuery(spec) : undefined;
      let enabled = false;
      try {
        enabled = this.canExec(id);
      } catch (error) {
        if (!(error instanceof NotSupportedError)) throw error;
      }
      states[id] = { enabled, active: !!query && matchesQuery(this.state, query), toggle: !!query };
    }
    return states;
  }

  undo(): boolean {
    return this.exec('undo');
  }

  redo(): boolean {
    return this.exec('redo');
  }

  private run(id: CommandId, args: CommandArgs | undefined, apply: boolean): boolean {
    const dispatch = apply ? this.dispatch : undefined;
    const spec = this.commands.get(id);
    if (spec) {
      if (typeof spec.run === 'function') throw new NotSupportedError(`The command "${id}" is a function: commands as functions are not supported yet.`);
      // A state query can only disable a command: where it holds, the operations still have to apply (a dry run). An
      // `isEnabled` function needs an `EditorContext`, which the engine cannot build yet: it is ignored, as before.
      if (spec.isEnabled && typeof spec.isEnabled !== 'function' && !matchesQuery(this.state, spec.isEnabled)) return false;
      const tr = this.state.tr;
      if (!applyOperations(tr, spec.run, args)) return false;
      dispatch?.(tr.scrollIntoView());
      return true;
    }
    if ((CORE_COMMAND_IDS as readonly string[]).includes(id)) {
      switch (id) {
        case 'undo':
          return undo(this.state, dispatch);
        case 'redo':
          return redo(this.state, dispatch);
        case 'select-all':
          return selectAll(this.state, dispatch);
        default:
          throw new NotSupportedError(`The command "${id}" is not supported yet.`);
      }
    }
    return false;
  }

  // View

  /** Whether the editor is shown (mounted in an element). */
  get mounted(): boolean {
    return !!this.view;
  }

  /** Shows the editor: its editable element is appended to `place`. Nothing happens when it is already mounted. */
  mount(place: HTMLElement): void {
    if (this.view) return;
    this.view = new EditorView(place, {
      state: this.state,
      dispatchTransaction: this.dispatch,
      editable: () => this.editable,
      attributes: () => ({ class: 'km-editor__content', ...this.attributes }),
    });
  }

  /** Whether the user can edit (default), or only read and select; the editable element is `contenteditable` or not. */
  setEditable(editable: boolean): void {
    if (this.editable === editable) return;
    this.editable = editable;
    this.view?.setProps({ editable: () => this.editable });
  }

  /** Sets the attributes of the editable element (ARIA, `tabindex`…), besides its class and `contenteditable`; the former ones go. */
  setAttributes(attributes: Readonly<Record<string, string>>): void {
    this.attributes = attributes;
    this.view?.setProps({ attributes: () => ({ class: 'km-editor__content', ...this.attributes }) });
  }

  /** Sets the text shown while the document is empty (none: `undefined` or `''`). It is not part of the content. */
  setPlaceholder(text: string | undefined): void {
    if (this.placeholder === (text || undefined)) return;
    this.placeholder = text || undefined;
    this.view?.updateState(this.state);
  }

  /** Removes the view (its element and listeners); the content, selection and history stay, for a later `mount()`. */
  unmount(): void {
    this.view?.destroy();
    this.view = undefined;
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

  /** The selection, as positions (for tests and the contexts). */
  get selection(): { anchor: number; head: number } {
    const { anchor, head } = this.state.selection;
    return { anchor, head };
  }

  /** The selection, and the marks and the block at the caret. */
  get selectionInfo(): SelectionInfo {
    const { anchor, head, from, to, empty, $head } = this.state.selection;
    return {
      anchor,
      head,
      from,
      to,
      empty,
      marks: this.marksAt(this.state),
      block: { type: $head.parent.type.name, attrs: { ...$head.parent.attrs } as SelectionInfo['block']['attrs'] },
    };
  }

  /** Applies edit operations as one transaction (one undo step), as the user; `false`, changing nothing, when one does not apply. */
  apply(operations: readonly EditOperation[], args?: CommandArgs): boolean {
    const tr = this.state.tr;
    if (!applyOperations(tr, operations, args)) return false;
    this.dispatch(tr.scrollIntoView());
    return true;
  }
}

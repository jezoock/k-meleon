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
import type { CommandArgs, CommandId, CommandSpec, ContentLoss, EditOperation, KeyBindings, KmDocument, SetContentOptions, TextType } from '../core';
import { NotSupportedError, readValue, writeValue } from '../core/format';
import { clipboardPlugin } from './clipboard';
import { fromEngineDocument, toEngineDocument } from './document';
import { CORE_KEYMAP, toEngineChord } from './keymap';
import { applyOperations } from './operations';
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
  /** Called when content is dropped, because the schema of the type does not allow it. */
  onContentDropped?(losses: ContentLoss[]): void;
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
  private readonly onContentDropped: EditorEngineOptions['onContentDropped'];
  /** The string the content was set to, while the document is the one it gave (ADR 0002: kept until the first edit). */
  private source: { doc: Node; value: string } | undefined;
  /** The last serialization, by document. */
  private written: { doc: Node; value: string } | undefined;
  /** The plugins of every state of this editor: history, key bindings, clipboard. */
  private plugins: Plugin[] | undefined;

  constructor(options: EditorEngineOptions) {
    this.textType = options.textType;
    this.schema = compile(options.textType).schema;
    this.commands = commandsOf(options.textType);
    this.onChange = options.onChange;
    this.onContentDropped = options.onContentDropped;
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
    if (this.written?.doc !== doc) this.written = { doc, value: writeValue(this.textType, fromEngineDocument(doc)) };
    return this.written.value;
  }

  private parse(value: string): Node {
    const { node, losses } = toEngineDocument(this.schema, readValue(this.textType, value));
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
      clipboardPlugin(type, this.schema),
    ];
  }

  /** Applies a transaction of the user: from the view, a key binding or a command. */
  private dispatch = (tr: Transaction) => {
    this.state = this.state.apply(tr);
    this.view?.updateState(this.state);
    if (tr.docChanged) this.notify(this.state.doc, 'user', true);
  };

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
      if (!apply && spec.isEnabled) throw new NotSupportedError(`The command "${id}" has an isEnabled test: they are not supported yet.`);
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
      attributes: { class: 'km-editor__content' },
    });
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
  }

  /** The selection, as positions (for tests and the contexts). */
  get selection(): { anchor: number; head: number } {
    const { anchor, head } = this.state.selection;
    return { anchor, head };
  }

  /** Applies edit operations as one transaction (one undo step), as the user; `false`, changing nothing, when one does not apply. */
  apply(operations: readonly EditOperation[], args?: CommandArgs): boolean {
    const tr = this.state.tr;
    if (!applyOperations(tr, operations, args)) return false;
    this.dispatch(tr.scrollIntoView());
    return true;
  }
}

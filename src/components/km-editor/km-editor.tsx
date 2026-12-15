import { Component, Element, Event, EventEmitter, Host, Method, Prop, Watch, h } from '@stencil/core';
import type { CommandArgs, CommandId, EditorErrorDetail, KmDocument, SetContentOptions, TextType, TextTypeName, ValueChangeDetail } from '../../core';
import { EditorEngine } from '../../engine';
import type { ContentChange } from '../../engine';
import { plain } from '../../types/plain';

/** The text types this version knows: `plain` only (the registry comes with KM-05). */
// A Map, not an object: a name such as `constructor` is not a type.
const TEXT_TYPES: ReadonlyMap<TextTypeName, TextType> = new Map([['plain', plain]]);

/**
 * A text editor, for plain text and, as plugins, other kinds of text (text types). Its content is `value`, a string in
 * the syntax of its text type (`plain`: the text, one paragraph per line); `getDocument()` gives it as JSON.
 * Each change by the user emits `kmInput`; a change from code (`value`, `setValue()`, `setDocument()`) does not, and starts
 * the undo history again, unless its options say otherwise.
 * Light DOM, as every component of dot-stash: the theme styles it from the page. The editable element
 * (`.km-editor__content`) belongs to the editing engine: do not change its content.
 */
@Component({
  tag: 'km-editor',
  styleUrl: 'km-editor.scss',
  shadow: false,
})
export class KmEditor {
  @Element() hostContainer: HTMLKmEditorElement;

  /** The value set before the editor exists. */
  private pendingValue = '';
  private engine: EditorEngine | undefined;
  /** The element the engine's editable element is mounted in (`.km-editor__surface`). */
  private surface: HTMLElement | undefined;

  /**
   * The content, in the syntax of the text type: for `plain`, the text, one paragraph per line. It is the string it was
   * set to until the content changes, then the content written in the canonical form of the syntax (written when read).
   * Setting it replaces the content without `kmInput` and starts the undo history again (`setValue()` has options);
   * setting the value it already has does nothing. Default: the empty string.
   */
  @Prop()
  get value(): string {
    return this.engine ? this.engine.getValue() : this.pendingValue;
  }
  set value(value: string) {
    const text = value === null || value === undefined ? '' : String(value);
    if (!this.engine) this.pendingValue = text;
    else if (text !== this.engine.getValue()) this.engine.setValue(text);
  }

  /**
   * The name of the text type. Default `plain`, the only type of this version: any other name emits `kmError`
   * (`type-unknown`), and the editor stays plain text.
   */
  @Prop() type: TextTypeName = 'plain';

  /** The active text type: the one the content is read and written in (always `plain` until the registry, KM-05). */
  private activeType: TextType = plain;

  /** After each change of the content by the user (typing, pasting, a command, undo): `detail.value` is the new value. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmInput: EventEmitter<ValueChangeDetail>;

  /** Something failed without an exception to catch: an unknown text type, content the type does not allow. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmError: EventEmitter<EditorErrorDetail>;

  //#region LIFECYCLE

  componentWillLoad() {
    this.typeWatcher(this.type);
    this.ensureEngine();
  }

  componentDidLoad() {
    this.mount();
  }

  /** Back in the document after a move: the engine shows the content it kept. */
  connectedCallback() {
    this.mount();
  }

  /** Out of the document: the view goes (its listeners with it); the content, selection and history stay. */
  disconnectedCallback() {
    this.engine?.unmount();
  }

  private mount() {
    if (this.engine && this.surface && this.hostContainer.isConnected) this.engine.mount(this.surface);
  }

  /** The engine, created on first use with the value set so far (a method can be called before the element loads). */
  private ensureEngine(): EditorEngine {
    this.engine ??= new EditorEngine({
      textType: this.activeType,
      value: this.pendingValue,
      onChange: this.changeHandler,
      onContentDropped: losses =>
        this.kmError.emit({
          code: 'content-dropped',
          message: `Content the text type "${this.activeType.name}" does not allow was dropped: ${losses.map(loss => `${loss.count} ${loss.kind} "${loss.name}"`).join(', ')}.`,
          type: this.activeType.name,
          cause: losses,
        }),
    });
    return this.engine;
  }

  private changeHandler = (change: ContentChange) => {
    if (!change.emit) return;
    // The value is written when the listener reads it.
    this.kmInput.emit({
      get value() {
        return change.value;
      },
    });
  };

  @Watch('type')
  typeWatcher(name: TextTypeName) {
    const known = TEXT_TYPES.get(name || 'plain');
    if (!known) {
      this.kmError.emit({ code: 'type-unknown', message: `The text type "${name}" is not known: the editor uses "plain".`, type: name });
    }
  }

  //#endregion

  //#region METHODS

  /** The value, in the syntax of the text type (as `value`). */
  @Method()
  async getValue(): Promise<string> {
    return this.ensureEngine().getValue();
  }

  /**
   * Replaces the content with a value in the syntax of the text type. By default it emits nothing and starts the undo
   * history again; `{ emit: true }` emits `kmInput`, `{ addToHistory: true }` makes it one undo step.
   */
  @Method()
  async setValue(value: string, options?: SetContentOptions): Promise<void> {
    this.ensureEngine().setValue(value ?? '', options);
  }

  /** The content as a JSON document (a copy). */
  @Method()
  async getDocument(): Promise<KmDocument> {
    return this.ensureEngine().getDocument();
  }

  /**
   * Replaces the content with a JSON document, with the options of `setValue()`. What the schema of the text type does not
   * allow is dropped (a mark) or kept as text (a block, an atom), and `kmError` (`content-dropped`) lists it.
   */
  @Method()
  async setDocument(document: KmDocument, options?: SetContentOptions): Promise<void> {
    this.ensureEngine().setDocument(document, options);
  }

  /**
   * Runs a command: one of the core (`undo`, `redo`, `select-all`) or of the text type, as the user would (it emits
   * `kmInput`). `false` when it cannot run now, or is unknown. Rejects for a command this version does not support yet
   * (`toggle-source`).
   */
  @Method()
  async exec(command: CommandId, args?: CommandArgs): Promise<boolean> {
    return this.ensureEngine().exec(command, args);
  }

  /** Whether a command can run now. */
  @Method()
  async canExec(command: CommandId, args?: CommandArgs): Promise<boolean> {
    return this.ensureEngine().canExec(command, args);
  }

  /** Undoes the last change; `false` when there is none. */
  @Method()
  async undo(): Promise<boolean> {
    return this.ensureEngine().undo();
  }

  /** Redoes the last undone change; `false` when there is none. */
  @Method()
  async redo(): Promise<boolean> {
    return this.ensureEngine().redo();
  }

  /** Focuses the editable element; `at` puts the caret at the start or the end of the content. */
  @Method()
  async setFocus(options?: { at?: 'start' | 'end' }): Promise<void> {
    this.ensureEngine().focus(options?.at);
  }

  //#endregion

  render() {
    const type = this.activeType;
    return (
      <Host class={`km-editor ${type.className ?? `km-editor--${type.name}`}`}>
        {/* Stencil renders no child in the surface: the engine owns what is in it. */}
        <div class="km-editor__surface" ref={element => (this.surface = element)}></div>
      </Host>
    );
  }
}

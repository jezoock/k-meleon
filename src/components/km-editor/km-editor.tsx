import { AttachInternals, Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, Watch, h } from '@stencil/core';
import type {
  CommandArgs,
  CommandId,
  CommandState,
  ContentLoss,
  ConversionReport,
  ConvertOptions,
  EditorErrorDetail,
  EditorLabels,
  EditorMode,
  EditorPlugin,
  Entity,
  KmDocument,
  ModeChangeDetail,
  PrintOptions,
  PrintPreview,
  PromptDetail,
  ReplaceSelectionOptions,
  SelectedValue,
  SelectionChangeDetail,
  SelectionInfo,
  SetContentOptions,
  TextType,
  TextTypeName,
  ToolbarSpec,
  TypeChangeDetail,
  ValueChangeDetail,
} from '../../core';
import { ConversionError } from '../../core/conversion';
import { entitiesOf } from '../../core/entity';
import { checkSchema, checkSyntax } from '../../core/format';
import { readEntities } from '../../core/read-entities';
import { SOURCE_TYPE, hasSourceView } from '../../core/source-view';
import { getDefaultRegistry } from '../../default-registry';
import { EditorEngine, buildToolbarSpec, convertDocument } from '../../engine';
import type { ContentChange, ContentSnapshot, PromptRequest, SelectionTracker } from '../../engine';
import { plain } from '../../types/plain';
import { STANDARD_LABELS, humanize, resolveText } from '../km-toolbar/labels';
import {
  checkValidity,
  getLabelIds,
  getLabels,
  getLabelText,
  getValidationMessage,
  getValidity,
  getValueMissingMessage,
  getWillValidate,
  reportValidity,
  resolveLabels,
  setCustomState,
  setFormValue,
  setValueMissing,
} from './form';
import { PrintJob, renderPrint } from './print';
import { PLUGIN_EXPANDED_EVENT } from './port';
// The collection of dot-stash, which `<ds-suggestions>` of the autocompletion is from: the editor loads it on demand in the
// custom elements build (./suggestion-list.ts). The collection is imported by its name, which Stencil takes away from the output
// once it knows its components: the import of `dot-stash/components/ds-suggestions.js` would copy the component, with a runtime,
// into the chunk of the editor.
import 'dot-stash';
import { loadSuggestionList } from './suggestion-list';
import type { EditorPort } from './port';
import { placePrompt, readPromptValues } from './prompt';
import type { Box, Viewport } from './prompt';

/** The custom state of an editor whose invalid state the user should see (`:state(user-invalid)`). */
const USER_INVALID_STATE = 'user-invalid';

/** The class of the editable element, created by the engine. */
const CONTENT_SELECTOR = '.km-editor__content';

/** The internal signal the connected toolbars listen to: the content changed, whoever changed it (not part of the API). */
const REFRESH_SIGNAL = 'kmToolbarRefresh';

/** The source view of a type: the internal type of the source view, with the keys the type binds to `toggle-source` (to leave it). */
const sourceTypes = new WeakMap<TextType, TextType>();

const sourceTypeOf = (type: TextType): TextType => {
  let source = sourceTypes.get(type);
  if (!source) {
    const chords = buildToolbarSpec(type).shortcuts['toggle-source'] ?? [];
    source = chords.length ? { ...SOURCE_TYPE, keymap: Object.fromEntries(chords.map(chord => [chord, 'toggle-source'])) } : SOURCE_TYPE;
    sourceTypes.set(type, source);
  }
  return source;
};

/** A prompt the built-in dialog shows: what the command asks, what the user typed, and what is wrong with it. */
interface OpenPrompt {
  detail: PromptDetail;
  values: Record<string, string>;
  errors: Record<string, 'required' | 'urlInvalid'>;
  /** The number of the prompt: a new one is drawn, placed and focused afresh. */
  id: number;
}

let nextId = 0;

/**
 * A text editor, for plain text and, as plugins, other kinds of text (text types). Its content is `value`, a string in
 * the syntax of its text type (`plain`: the text, one paragraph per line); `getDocument()` gives it as JSON.
 * Each change by the user emits `kmInput`; a change from code (`value`, `setValue()`, `setDocument()`) does not, and starts
 * the undo history again, unless its options say otherwise.
 * It is a form field, as a `textarea`: form-associated (`name`, `required`, `disabled`, a disabled `<fieldset>`, a form
 * reset), it submits its `value`, and a `<label>` names it. Its editable element is a `textbox` (`aria-multiline`).
 * Light DOM, as every component of dot-stash: the theme styles it from the page. The editable element
 * (`.km-editor__content`) belongs to the editing engine: do not change its content.
 */
@Component({
  tag: 'km-editor',
  styleUrl: 'km-editor.scss',
  shadow: false,
  formAssociated: true,
})
export class KmEditor {
  @Element() hostContainer: HTMLKmEditorElement;

  @AttachInternals({
    states: {
      /** The editor is invalid (`required` and empty) and the user should see it: after an `invalid` event or a change by the user, until a form reset. */
      'user-invalid': false,
    },
  })
  internals: ElementInternals;

  private readonly rootId = `km-editor-${++nextId}`;

  /** The value set before the editor exists. */
  private pendingValue = '';
  /** The engine the user sees: the one of the rich view, or the one of the source view while it is open. */
  private engine: EditorEngine | undefined;
  /** The engine of the active text type: shown in the rich view, kept (with its history) out of the document while the source view is open. */
  private richEngine: EditorEngine | undefined;
  /** The engine of the source view (the internal text type of one raw block), while it is open. */
  private sourceEngine: EditorEngine | undefined;
  /** The pages being printed, if any. */
  private readonly printJob = new PrintJob();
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
   * The name of the text type, one of the registry (`registerTextType()`): `plain` (default) or a type the page registered;
   * the lazy build (`k-meleon/loader`) also knows its built-in types. A type registered as a loader loads when an editor
   * first uses it, once for all the editors. While it loads the editor shows its value as the type it has reads it (`--loading`,
   * `aria-busy`), and `value` is unchanged. A name nobody registered emits `kmError` (`type-unknown`), a type that fails to
   * load `kmError` (`type-load-failed`): the editor keeps the type it has (`plain` at the start), so this property names the
   * type asked for, and the class `km-editor--<name>` the one in use. Setting `type` on a live editor reads the current `value`
   * in the syntax of the new type, starts the undo history again, and emits `kmTypeChange` (no `kmInput`, no `kmChange`); the
   * caret goes to the start. It does not convert the content (`convertTo()` does).
   */
  @Prop({ reflect: true, mutable: true }) type: TextTypeName = 'plain';

  /**
   * The view: `rich` (default) shows the rendered text, `source` shows the value of the text type as plain text, in monospace
   * (`km-editor--source`), which the user edits as it is typed: `value` is that text, with no normalisation, and `kmInput` fires
   * on each edit. The source view has its own undo history; going back to `rich` reads the source (reading never fails) and
   * applies it as one undo step of the rich history, with the caret kept at the same place of the text. `value` stays the typed source until the next edit in the rich view. The same as
   * the `toggle-source` command (`exec('toggle-source')`, the toolbar button). A type without a source view (`plain`: its rich
   * view is its source) keeps `rich`: the property goes back to it, as for an unknown value, and `kmModeChange` says so. An editor whose type is still loading
   * waits for it. Setting `type` while in the source view keeps it (the text is read in the new syntax, the history starts again),
   * unless the new type has no source view. `readonly`, `disabled` and `setValue()` apply to the source text as to the rich one.
   */
  @Prop({ reflect: true, mutable: true }) mode: EditorMode = 'rich';

  /** The name of the field in the form data: the form data gets `value` under it (an editor without a name submits nothing). */
  @Prop({ reflect: true }) name: string;

  /**
   * Text shown while the editor is empty (one empty block), and given to assistive technologies (`aria-placeholder`).
   * It is not part of the content: it is not in `value`, and the document does not have it.
   */
  @Prop() placeholder: string;

  /**
   * The user can read, select and copy the content, but not edit it. The editor stays in the Tab order, and its value is
   * submitted with the form (`aria-readonly`, and, as a native read-only field, it is not validated). Code keeps its
   * power over the content, as with a native read-only field: `value`, `setValue()`, `setDocument()`, `exec()`, `undo()`
   * and `redo()` still change it.
   */
  @Prop({ reflect: true }) readonly: boolean;

  /**
   * The user cannot edit nor focus the editor (`aria-disabled`, the `--disabled` class), and its value is not submitted.
   * A disabled `<fieldset>` around it disables it too, without changing this prop.
   */
  @Prop({ reflect: true }) disabled: boolean;

  /**
   * The editor must not be empty for its form to be submitted (`valueMissing`, `aria-required`): the browser shows a
   * message at the editable element, which gets the focus. Not while it is `readonly` or disabled, as for a native field.
   */
  @Prop({ reflect: true }) required: boolean;

  /**
   * The accessible name of the editable element (`aria-label`). Without it, a `<label>` element names the editor:
   * `<label for="<id of the editor>">` or a `<label>` around it (a click on it focuses the editor).
   */
  @Prop() label: string;

  /**
   * Renders a `<km-toolbar>` before the editable area, connected to this editor: the buttons of the `toolbar` of the active
   * text type. To put the toolbar elsewhere, leave it off and use `<km-toolbar for="<id of the editor>">`.
   */
  @Prop() toolbar = false;

  /**
   * The texts of the editor and of its toolbar, to translate them: an object or a JSON string (`{"valueMissing": "Écrivez un
   * texte.", "bold": "Gras"}`). `valueMissing`: the message of a required editor left empty, instead of the browser's own;
   * `toolbar`: the name of the toolbar; any other key is a label key of the text type (`bold`, `heading2`), over its English text.
   */
  @Prop() labels: EditorLabels | string = {};

  /**
   * The plugins of the host (`EditorPlugin`, docs/guides/plugins.md): behaviour in code, with commands, key bindings and input rules
   * as data, and a `setup()` that runs while the plugin is active. A property only (no attribute): `editor.plugins = [mentions]`.
   * They come before the plugins of the text type: their key handlers and bindings run first. A plugin is active while the rich
   * view is shown: its setup runs when the editor connects, when its type changes and when this property is given other plugins,
   * its disposer when the editor disconnects, the type changes, the plugins change or the source view opens. A new array of the
   * same plugin objects, in the same order, changes nothing: they keep running. A name is unique among the active plugins: a
   * second plugin with the name of one before it, or one whose data the editor cannot use (a chord that is none), is refused (a
   * console error).
   */
  @Prop() plugins: readonly EditorPlugin[] = [];

  /** The validity of the editor, as the `validity` of a native control (read-only; once the component is loaded). */
  @Prop() get validity(): ValidityState {
    return getValidity(this.internals);
  }

  /** The message of an invalid editor, as the `validationMessage` of a native control (read-only): `labels.valueMissing`, else the browser's own. */
  @Prop() get validationMessage(): string {
    return getValidationMessage(this.internals);
  }

  /** Whether the form validates the editor (read-only), as the browser tells it: not while it is disabled (its `disabled`, or a disabled fieldset) or `readonly`. */
  @Prop() get willValidate(): boolean {
    return getWillValidate(this.internals);
  }

  /** Disabled by its form: a disabled `<fieldset>` around it, or its own `disabled` attribute (`formDisabledCallback`). */
  @State() formDisabled = false;
  /** Whether the validity is shown (`aria-invalid`, `--invalid`): after an `invalid` event or a change by the user, until a form reset. */
  @State() isValidityShown = false;
  /** Whether the document is empty (one empty block). */
  @State() isEmpty = true;
  /** Whether the source view is shown (`mode` says what is asked for, this what is there). */
  @State() isSource = false;

  /** The value a form reset gives back: the one set before the first edit by the user (as the default value of a `textarea`). */
  private defaultValue = '';
  /** Whether the user changed the content since the load or the last reset. */
  private userEdited = false;
  /** The focus the editable element has now: the content when it got it, and whether the value may have changed since. */
  private focusSession: { snapshot: ContentSnapshot; changed: boolean; carried?: boolean } | undefined;
  /** Whether the value is being put back by a form reset or a restore: it is not a new default value. */
  private restoring = false;
  /** The attributes last given to the editable element, as text. */
  private contentAttributes = '';

  /** The active text type: the one the content is read and written in. `plain` until the type of `type` is there. */
  @State() activeType: TextType = plain;
  /** Whether the text type `type` names is loading: the editor shows its value as the active type reads it, until it is there. */
  @State() isLoadingType = false;
  /** The number of the last change of `type`: a type that arrives for an older one is ignored. */
  private typeRequest = 0;
  /** Whether `type` has been looked at (before the first engine is made). */
  private typeStarted = false;
  /** The type being loaded when the element left the document: asked for again when it is back. */
  private interruptedType: TextTypeName | undefined;
  /** Whether the engine is being replaced: the focus events it causes are not the user's. */
  private switching = false;
  /** While the engine is mounted: the setups of its plugins run, and what they apply is a change. */
  private mounting = false;
  /** The prompt the built-in dialog shows, if any. */
  @State() openPrompt: OpenPrompt | undefined;
  /**
   * The prompt, built-in or the host's, that has not been answered: what `apply()`, `remove()` and `cancel()` act on. A command's
   * has a request and the selection it applies to; the confirmation of a conversion has `resolve`, which gets `true` when the user
   * confirms and `false` when the prompt ends any other way.
   */
  private activePrompt: { id: number; request?: PromptRequest; settled: boolean; selection?: SelectionTracker; resolve?: (confirmed: boolean) => void } | undefined;
  private promptCount = 0;
  /** The number of the prompt that has not been placed and focused yet. */
  private promptToPlace: number | undefined;
  private promptDialog: HTMLElement | undefined;

  /** After each change of the content by the user (typing, pasting, a command, undo): `detail.value` is the new value. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmInput: EventEmitter<ValueChangeDetail>;

  /** The editor lost focus with a value different from the one it had when it got focus, as the `change` of a native field. `detail.value` is the value. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmChange: EventEmitter<ValueChangeDetail>;

  /** The selection moved, or the marks at the caret changed (not by a change from code): `detail.selection` tells where. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmSelectionChange: EventEmitter<SelectionChangeDetail>;

  /** The editable element got the focus. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmFocus: EventEmitter<void>;

  /** The editable element lost the focus. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmBlur: EventEmitter<void>;

  /** Something failed without an exception to catch: an unknown text type, a type that did not load, content the type does not allow. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmError: EventEmitter<EditorErrorDetail>;

  /**
   * A command asks the user for arguments (the `link` of Markdown asks for the URL), from a button of the toolbar, a key binding
   * (`Mod-k`) or `runCommand()`. `detail` (`PromptDetail`) has the command, its fields with their current values, and `apply()`,
   * `remove()` and `cancel()`. Cancelable: without `preventDefault()` the editor shows its own dialog; with it, the host
   * application shows its own (a native sheet of a mobile shell) and answers through `detail`, once.
   */
  @Event({ bubbles: true, composed: true, cancelable: true }) kmPrompt: EventEmitter<PromptDetail>;

  /**
   * The editor switched between its rich view and its source view (`mode`, the `toggle-source` command): `detail.mode` is the new
   * one, `detail.previousMode` the one before. Also when a type that was loading makes the `mode` asked for possible, and when
   * a change of `type` to a type without a source view takes the editor back to `rich`. Not for the view the editor starts with.
   *
   * A source view that is refused emits it too, so that a host that mirrors `mode` stays in sync: `mode="source"` was asked for
   * (also at the start) and the type has none, so `mode` is back to `rich`. The view did not change: `detail.mode` and
   * `detail.previousMode` are both `rich`, which tells a refusal apart. A type that is still loading is waited for first.
   */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmModeChange: EventEmitter<ModeChangeDetail>;

  /**
   * The active text type changed: `detail.type` is the new one, `detail.previousType` the one before. After a change of
   * `type` once the new type is loaded; also when a type that was loading becomes active. Not when a type is unknown or fails to load
   * (`kmError`: the editor keeps its type). Not for the type the editor starts with, when it is there at once.
   */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmTypeChange: EventEmitter<TypeChangeDetail>;

  //#region LIFECYCLE

  componentWillLoad() {
    this.ensureEngine();
    // The view asked for with the attribute: not a change, the editor starts in it (a type still loading is waited for).
    this.syncMode(true);
    this.isEmpty = this.engine.isEmpty;
    this.updateFormState();
  }

  /** The state of the content the properties decide: its attributes, whether it can be edited, its placeholder. */
  componentDidRender() {
    this.syncContent();
    this.settlePrompt();
  }

  componentDidLoad() {
    this.mount();
  }

  /** Back in the document after a move: the engine shows the content it kept. */
  connectedCallback() {
    this.mount();
    if (this.interruptedType !== undefined) this.requestType(this.interruptedType);
  }

  /** Out of the document: the view goes (its listeners with it); the content, selection and history stay. */
  disconnectedCallback() {
    // A type still loading is not waited for: the editor is not shown as loading, and asks again when it is back.
    if (this.isLoadingType) {
      this.interruptedType = this.type || 'plain';
      this.typeRequest++;
      this.isLoadingType = false;
    }
    this.focusSession = undefined;
    this.closePrompt(false);
    this.printJob.end();
    this.engine?.unmount();
  }

  private mount() {
    if (this.engine && this.surface && this.hostContainer.isConnected) {
      this.mounting = true;
      try {
        this.engine.mount(this.surface);
      } finally {
        this.mounting = false;
      }
      // The editable element exists now: its attributes, and the anchor of the validity.
      this.contentAttributes = '';
      this.syncContent();
      this.updateFormState();
    }
  }

  /** The editable element, once the engine has mounted. */
  private get content(): HTMLElement | null {
    return this.hostContainer.querySelector<HTMLElement>(CONTENT_SELECTOR);
  }

  /** The engine, created on first use with the value set so far (a method can be called before the element loads). */
  private ensureEngine(): EditorEngine {
    if (!this.engine) {
      this.defaultValue = this.pendingValue;
      // The type is looked at first: one that is there already (`plain`, a registered object, a loaded one) is the one the value is read in.
      if (!this.typeStarted) this.requestType(this.type);
      this.richEngine = this.createEngine({ value: this.pendingValue });
      this.engine = this.richEngine;
    }
    return this.engine;
  }

  /** An engine for the active type, with the content read in its syntax (a value) or given as a document of its schema. */
  private createEngine(content: { value: string } | { document: KmDocument }): EditorEngine {
    const textType = this.activeType;
    return new EditorEngine({
      textType,
      ...content,
      resolveType: name => getDefaultRegistry().get(name),
      host: this.hostContainer,
      checkboxLabel: () => this.labelText('taskCompleted', 'taskCompleted'),
      hostHistory: this.isHostHistory,
      singleLine: this.isSingleLine,
      plugins: this.pluginList(),
      onPluginMount: loadSuggestionList,
      onPluginAttributes: this.pluginAttributesHandler,
      onChange: this.changeHandler,
      onSelectionChange: this.selectionHandler,
      onPrompt: request => this.showPrompt(request),
      onToggleSource: () => this.toggleSource(),
      canToggleSource: () => this.canToggleSource(),
      onContentDropped: losses =>
        this.kmError.emit({
          code: 'content-dropped',
          message: `Content the text type "${textType.name}" does not allow was dropped: ${losses.map(loss => `${loss.count} ${loss.kind} "${loss.name}"`).join(', ')}.`,
          type: textType.name,
          cause: losses,
        }),
    });
  }

  /** Whether a plugin showed a list of the editable element, as told last (`PLUGIN_EXPANDED_EVENT`). */
  private pluginExpanded = false;
  /** The attributes a list of the host sets on the editable element (the "/" menu of the block builder: `setListAttributes()`). */
  private hostList: Record<string, string> | undefined;

  /** The plugins changed the attributes of the editable element: a component that holds the editor hears when one opens or closes a list. */
  private pluginAttributesHandler = () => {
    const expanded = !!this.richEngine?.pluginExpanded;
    if (expanded === this.pluginExpanded) return;
    this.pluginExpanded = expanded;
    this.hostContainer.dispatchEvent(new CustomEvent(PLUGIN_EXPANDED_EVENT, { bubbles: true, detail: { expanded } }));
  };

  /** A component that holds editors keeps their history (`data-km-history="host"`, the block builder). */
  private isHostHistory = () => this.hostContainer.getAttribute('data-km-history') === 'host';

  /** A component that holds editors says which hold one line (`data-km-lines="one"`, the heading of the block builder). */
  private isSingleLine = () => this.hostContainer.getAttribute('data-km-lines') === 'one';

  private changeHandler = (change: ContentChange) => {
    // The editor swapping its engines puts content in one (the source applied to the rich view): not a change of the value. What
    // the setup of a plugin applies once the view shows is one (it runs in `mount()`).
    if (this.switching && !this.mounting) {
      this.isEmpty = this.engine.isEmpty;
      return;
    }
    if (change.origin === 'user') {
      this.userEdited = true;
      // Changed by the user: its validity shows (as :user-invalid).
      this.isValidityShown = true;
    } else if (!this.userEdited && !this.restoring) {
      // A value from code before the first edit is the default one (not the one a form reset or a restore puts back).
      this.defaultValue = change.value;
    }
    this.isEmpty = this.engine.isEmpty;
    this.updateFormState();
    // The toolbars show what the commands can do now, whoever changed the content (a `setValue()` that emits nothing too).
    this.hostContainer.dispatchEvent(new CustomEvent(REFRESH_SIGNAL));
    if (!change.emit) {
      // A change from code that does not emit (a value, a form reset, a restore) is not one the user commits: it is the value the
      // focus session compares with from now on.
      if (change.origin === 'api' && this.focusSession) this.focusSession = { snapshot: this.engine.snapshot(), changed: false };
      return;
    }
    // The value is written when the listener reads it.
    this.kmInput.emit({
      get value() {
        return change.value;
      },
    });
    // The change is to be committed when the focus leaves; without the focus, it is at once.
    if (this.focusSession) this.focusSession.changed = true;
    else this.kmChange.emit({ value: change.value });
  };

  private selectionHandler = (selection: SelectionInfo) => {
    this.kmSelectionChange.emit({ selection });
  };

  @Watch('type')
  typeWatcher(name: TextTypeName) {
    this.requestType(name);
  }

  /** The plugins change: those running stop, and the new ones start where the rich view is shown (the source view keeps none). */
  @Watch('plugins')
  pluginsWatcher() {
    this.richEngine?.setPlugins(this.pluginList());
  }

  /** The plugins of `plugins`: an array, else none. */
  private pluginList(): readonly EditorPlugin[] {
    return Array.isArray(this.plugins) ? this.plugins : [];
  }

  @Watch('mode')
  modeWatcher() {
    this.syncMode();
  }

  /**
   * Makes the type of `type` the active one: at once when it is there (`plain`, an object, a type loaded before), else when
   * it has loaded, the editor going on meanwhile. A name nobody registered, or a type that fails to load, emits `kmError` and
   * the editor keeps the type it has (`plain` at the start), whatever `type` says. A change of `type` before a load ends cancels it.
   */
  private requestType(name: TextTypeName) {
    this.typeStarted = true;
    this.interruptedType = undefined;
    const target = name || 'plain';
    const request = ++this.typeRequest;
    this.isLoadingType = false;
    const registry = getDefaultRegistry();
    const loaded = registry.get(target);
    if (loaded) {
      this.activateType(loaded);
    } else if (!registry.has(target)) {
      // The editor stays as it is: on the type it has, which is `plain` when it starts.
      this.kmError.emit({ code: 'type-unknown', message: `The text type "${target}" is not registered: the editor keeps "${this.activeType.name}".`, type: target });
      this.syncMode(true);
    } else {
      this.isLoadingType = true;
      registry.load(target).then(
        type => {
          if (request !== this.typeRequest) return;
          this.isLoadingType = false;
          this.activateType(type);
        },
        error => {
          // A load nobody waits for any more is not reported: the editor has moved on.
          if (request !== this.typeRequest) return;
          this.isLoadingType = false;
          this.kmError.emit({
            code: 'type-load-failed',
            message: `The text type "${target}" could not be loaded${error instanceof Error ? `: ${error.message}` : ''}. The editor keeps "${this.activeType.name}".`,
            type: target,
            cause: error,
          });
          this.syncMode();
        },
      );
    }
  }

  /**
   * Switches the editor to a text type: the current value is read in its syntax, in a new engine (its schema, history and key
   * maps are the type's), or, for a conversion, the converted document is put in it. It is a new state, not an edit by the
   * user: no `kmInput`, no `kmChange` (but for a conversion that changes the value), the value as a form field follows. In the
   * source view the text stays, in a new source engine (the history starts again, the caret goes to the start), unless the new
   * type has no source view: the editor then goes back to the rich view. Before the editor has an engine, it only decides the
   * type the first one is made with.
   */
  private activateType(type: TextType, conversion?: { document: KmDocument; report: ConversionReport; emit: boolean }) {
    const previous = this.activeType;
    if (type === previous && !conversion) return;
    try {
      checkSchema(type);
      checkSyntax(type);
    } catch (error) {
      // A schema the engine would not render, or a syntax it cannot honour: the type does not load, the editor keeps the one it has.
      this.kmError.emit({
        code: 'type-load-failed',
        message: `The text type "${type.name}" could not be loaded: ${(error as Error).message} The editor keeps "${previous.name}".`,
        type: type.name,
        cause: error,
      });
      return;
    }
    const active = this.engine;
    if (!active) {
      this.activeType = type;
      return;
    }
    this.closePrompt(false);
    const hadFocus = !!this.focusSession;
    // The focus may be in a toolbar of the editor, which a change of type does not take it from.
    const contentFocused = !!this.content && this.content.ownerDocument.activeElement === this.content;
    const wasMounted = active.mounted;
    const wasSource = !!this.sourceEngine;
    // The value as it is now (the string it was set to, until the user edited it; in the source view, the text as typed), read again in the syntax of the new type.
    const before = active.getValue();
    // Removing the focused element makes the browser fire its focus events: they are not the user leaving the editor.
    this.switching = true;
    try {
      this.focusSession = undefined;
      active.unmount();
      this.activeType = type;
      const rich = this.createEngine(conversion ? { document: conversion.document } : { value: before });
      this.richEngine = rich;
      this.sourceEngine = wasSource && hasSourceView(type) ? this.createSourceEngine(rich.getValue()) : undefined;
      this.engine = this.sourceEngine ?? rich;
      if (wasMounted) this.mount();
      if (hadFocus) {
        if (contentFocused) this.engine.focus();
        this.focusSession = { snapshot: this.engine.snapshot(), changed: false };
      }
    } finally {
      this.switching = false;
    }
    this.isEmpty = this.engine.isEmpty;
    this.updateFormState();
    this.kmTypeChange.emit({ type: type.name, previousType: previous.name, ...(conversion ? { report: conversion.report } : {}) });
    // The new type has no source view: the editor is back in the rich view.
    if (wasSource && !this.sourceEngine) this.modeChanged('source', false);
    if (conversion) {
      // The value the conversion wrote, which the host did not (as `setValue()` with `emit`): `kmInput` when it differs from the old one.
      const after = this.engine;
      const changed = after.getValue() !== before;
      this.changeHandler({
        origin: 'api',
        emit: changed && conversion.emit,
        get value() {
          return after.getValue();
        },
      });
      // What the focus session sees of the conversion is a change by the user: it counts when the focus leaves.
      if (changed && conversion.emit && this.focusSession) this.focusSession.carried = true;
    }
    this.syncMode();
  }

  //#endregion

  //#region SOURCE VIEW

  /** Whether the source view can be shown, or left: the active type has one, or it is open already. */
  private canToggleSource(): boolean {
    return !!this.engine && (!!this.sourceEngine || hasSourceView(this.activeType));
  }

  /** The `toggle-source` command: `false` when the type has no source view. */
  private toggleSource(): boolean {
    if (!this.canToggleSource()) return false;
    this.mode = this.sourceEngine ? 'rich' : 'source';
    this.syncMode();
    return true;
  }

  /** The engine of the source view, with the text as its value (the exact string: the value of the rich view). */
  private createSourceEngine(text: string): EditorEngine {
    return new EditorEngine({
      textType: sourceTypeOf(this.activeType),
      value: text,
      mode: 'source',
      host: this.hostContainer,
      hostHistory: this.isHostHistory,
      singleLine: this.isSingleLine,
      onChange: this.changeHandler,
      onSelectionChange: this.selectionHandler,
      onToggleSource: () => this.toggleSource(),
      canToggleSource: () => this.canToggleSource(),
    });
  }

  /**
   * Makes the view the one `mode` asks for. A source view the type cannot have is not entered: `mode` goes back to `rich` and
   * `kmModeChange` says so, unless the type is still loading (the one that arrives may have one). `initial` for the view the
   * editor starts with: entering it emits no `kmModeChange`.
   */
  private syncMode(initial = false) {
    if (!this.richEngine) return;
    if (this.mode !== 'source' && this.mode !== 'rich') this.mode = 'rich';
    if (this.mode === 'source' && !this.sourceEngine) {
      if (hasSourceView(this.activeType)) this.enterSource(initial);
      else if (!this.isLoadingType) this.refuseSource();
    } else if (this.mode === 'rich' && this.sourceEngine) {
      this.leaveSource();
    }
  }

  /** The source view asked for is not there: `mode` goes back to `rich`, and the host, which may mirror it, is told. */
  private refuseSource() {
    this.mode = 'rich';
    this.kmModeChange.emit({ mode: 'rich', previousMode: 'rich' });
  }

  /** Shows the source of the value as typed text, the caret where the same text is. */
  private enterSource(initial: boolean) {
    const rich = this.richEngine as EditorEngine;
    this.closePrompt(false);
    const text = rich.getValue();
    const offsets = rich.sourceOffsetsOfSelection(text);
    const source = this.createSourceEngine(text);
    source.selectSourceOffsets(offsets);
    this.sourceEngine = source;
    this.showEngine(source);
    this.modeChanged('rich', initial);
  }

  /**
   * Back to the rich view: the typed source is read in the syntax of the type and put in the rich document as one undo step
   * (the history of the source view goes with the view), `value` staying the typed text until the next edit; nothing is applied
   * when the source is the value the rich view has. The caret goes where the same text is.
   */
  private leaveSource() {
    const source = this.sourceEngine as EditorEngine;
    const rich = this.richEngine as EditorEngine;
    this.closePrompt(false);
    const text = source.getValue();
    const offsets = source.sourceOffsets();
    this.sourceEngine = undefined;
    this.showEngine(rich, () => {
      if (text !== rich.getValue()) rich.setValue(text, { addToHistory: true });
      rich.selectBySource(text, offsets);
    });
    this.modeChanged('source', false);
  }

  /**
   * Shows another engine in place of the shown one, the focus going with it: the editable element is replaced, which the browser
   * tells with focus events that are not the user leaving. The focus session goes on (`kmChange` for what was typed before or after).
   * `prepare` runs once the engine is the shown one, before it is mounted.
   */
  private showEngine(next: EditorEngine, prepare?: () => void) {
    const old = this.engine as EditorEngine;
    const contentFocused = !!this.content && this.content.ownerDocument.activeElement === this.content;
    const wasMounted = old.mounted;
    this.switching = true;
    try {
      old.unmount();
      this.engine = next;
      prepare?.();
      if (wasMounted) this.mount();
      if (contentFocused) next.focus();
      if (this.focusSession) this.focusSession = { snapshot: next.snapshot(), changed: this.focusSession.changed, carried: this.focusSession.changed || this.focusSession.carried };
    } finally {
      this.switching = false;
    }
  }

  /** The view changed: the state, the class and the attribute follow, the form value is the same text, the toolbars refresh, and the host hears of it. */
  private modeChanged(previousMode: EditorMode, silent: boolean) {
    const mode: EditorMode = this.sourceEngine ? 'source' : 'rich';
    this.isSource = mode === 'source';
    this.mode = mode;
    this.isEmpty = this.engine.isEmpty;
    this.updateFormState();
    this.hostContainer.dispatchEvent(new CustomEvent(REFRESH_SIGNAL));
    if (!silent) this.kmModeChange.emit({ mode, previousMode });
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
   * history again; `{ emit: true }` emits `kmInput`, `{ addToHistory: true }` makes it one undo step, `{ keepSelection: true }`
   * keeps the caret at the same place of the text.
   */
  @Method()
  async setValue(value: string, options?: SetContentOptions): Promise<void> {
    this.ensureEngine().setValue(value ?? '', options);
  }

  /** The content as a JSON document (a copy). */
  @Method()
  async getDocument(): Promise<KmDocument> {
    const engine = this.ensureEngine();
    // In the source view, the document is the typed source, read in the syntax of the type.
    return this.sourceEngine ? (this.richEngine as EditorEngine).parseValue(engine.getValue()) : engine.getDocument();
  }

  /**
   * The linked entities of the content (`entity` atoms: the mentions an autocompletion inserted), in the order of the text:
   * `{ kind, id, label }`. In the source view, those of the typed source. While the text type loads, it is waited for: the
   * answer is that of the value read in it, not of the plain text shown meanwhile. `readEntities()`
   * of `k-meleon` reads them from a value without an editor (in Node too).
   */
  @Method()
  async getEntities(): Promise<Entity[]> {
    this.ensureEngine();
    // The type asked for is not the one the content is held in yet (it loads, or the editor left the page while it did):
    // plain text has no entity, so the value is read in that type, as the editor will once it has it.
    const pending = this.isLoadingType ? this.type || 'plain' : this.interruptedType;
    if (pending !== undefined) {
      const registry = getDefaultRegistry();
      // A type that fails to load leaves the content as it is.
      const type = await registry.load(pending).catch(() => undefined);
      if (type) return readEntities(type, this.ensureEngine().getValue(), { resolveType: name => registry.get(name) });
    }
    return entitiesOf(await this.getDocument());
  }

  /**
   * Replaces the content with a JSON document, with the options of `setValue()`. What the schema of the text type does not
   * allow is dropped (a mark) or kept as text (a block, an atom), and `kmError` (`content-dropped`) lists it.
   */
  @Method()
  async setDocument(document: KmDocument, options?: SetContentOptions): Promise<void> {
    const engine = this.ensureEngine();
    // In the source view, the document is shown as its source: the text is the document written in the syntax of the type.
    if (this.sourceEngine) engine.setValue((this.richEngine as EditorEngine).writeDocument(document), options);
    else engine.setDocument(document, options);
  }

  /**
   * What is selected, in the syntax of the text type, or, in the source view, the source that is selected: `value`, `empty` (a
   * caret) and `id`, for `replaceSelection()`. A part of a line (a paragraph, a heading, a list item) is its text without the mark
   * of its block (`**bold** text`, no `# `, no `- `); several blocks are blocks (`- one`, `- two`). The spaces at the ends that the
   * syntax cannot hold are left out, and stay in the document when the text is replaced. RTF gives a whole RTF document.
   */
  @Method()
  async getSelectedValue(): Promise<SelectedValue> {
    return this.ensureEngine().selectedValue();
  }

  /**
   * Replaces the selection with a value in the syntax of the text type, read as `setValue()` reads it (the source as it is in the
   * source view and in a code block). One line of text goes in the line, several blocks as blocks, an empty value deletes. It is
   * one undo step, as the user would do it: it emits `kmInput` (then `kmChange` by the usual rules), and code can do it in a
   * `readonly` or `disabled` editor, as `exec()`. The editor does not take the focus.
   *
   * - **`selection`**: what `getSelectedValue()` gave, to replace that text later, whatever the user did meanwhile: it is found
   *   where the edits around it took it. `false`, changing nothing, when it is no longer there as it was read (edited, deleted,
   *   replaced, a new value, another type), or not in this view (read in the other one).
   * - **`select`**: what was put in is selected. Otherwise the caret goes after it when the selection was that text, else the
   *   selection of the user stays where it is. The view scrolls to a selection that moved in the focused editor only, as for `exec()`.
   */
  @Method()
  async replaceSelection(value: string, options?: ReplaceSelectionOptions): Promise<boolean> {
    return this.ensureEngine().replaceSelection(value ?? '', options);
  }

  /**
   * Runs a command: one of the core (`undo`, `redo`, `select-all`, `toggle-source`) or of the text type, as the user would (it
   * emits `kmInput`), as one undo step. `false`, changing nothing, when it cannot run now, or is unknown (`toggle-source` of a type
   * without a source view). Rejects with the error of a command function. In the source view only the core commands run: the
   * source has its own undo history, and `select-all`.
   */
  @Method()
  async exec(command: CommandId, args?: CommandArgs): Promise<boolean> {
    return this.engineFor(command).exec(command, args);
  }

  /**
   * Runs a command as the user would from the interface (the toolbar, a key binding): as `exec()`, except that a command that asks
   * for arguments it is not given (`link` without `href`) opens a prompt: `kmPrompt`, else the built-in dialog, whose Apply runs
   * the command with the values, as one undo step. Resolves with `true` once the command ran or the prompt is open, `false` when it
   * cannot run (or the user cannot edit and it needs a prompt).
   */
  @Method()
  async runCommand(command: CommandId, args?: CommandArgs): Promise<boolean> {
    const engine = this.engineFor(command);
    const request = engine.promptRequest(command, args);
    if (request) {
      // The user cannot edit: there is nobody to ask.
      if (this.isDisabled || this.readonly) return false;
      this.showPrompt(request);
      return true;
    }
    return engine.exec(command, args);
  }

  /**
   * Whether a command can run now: its `isEnabled` holds and its operations apply (a command function is not run for this).
   * A command that asks for arguments (`prompt`) is tried with a sample value for each it was not given. Never rejects (an error is `false`).
   */
  @Method()
  async canExec(command: CommandId, args?: CommandArgs): Promise<boolean> {
    return this.engineFor(command).canExec(command, args);
  }

  /**
   * The state of several commands at the selection in one call: `{ enabled, active, toggle }` by command id (an unknown one
   * is all `false`, an error of a function is `false`). What a toolbar refreshes on each change of the selection; `readonly` and `disabled` do not count, as for `canExec()`.
   */
  @Method()
  async getCommandStates(commands: readonly CommandId[]): Promise<Record<CommandId, CommandState>> {
    const states = this.ensureEngine().commandStates(commands);
    if (this.sourceEngine) {
      // What keeps the content runs from the source view too: its state is that of the rich view.
      for (const command of commands) if (this.engineFor(command) === this.richEngine) Object.assign(states, (this.richEngine as EditorEngine).commandStates([command]));
    }
    // The source view is the editor's: it can be left, and it is on while the source is shown (a pressed toolbar button).
    if (commands.includes('toggle-source')) states['toggle-source'] = { enabled: this.canToggleSource(), active: !!this.sourceEngine, toggle: true };
    return states;
  }

  /**
   * The engine a command runs on: the shown one; in the source view, a command of the type that keeps the content (print) is the
   * rich one's, which knows it.
   */
  private engineFor(command: CommandId): EditorEngine {
    const engine = this.ensureEngine();
    return this.sourceEngine && buildToolbarSpec(this.activeType).commands[command]?.keepsContent ? (this.richEngine as EditorEngine) : engine;
  }

  /** The toolbar of the active text type, as data: its items, commands, labels and key bindings (what `<km-toolbar>` draws). */
  @Method()
  async getToolbar(): Promise<ToolbarSpec> {
    this.ensureEngine();
    return buildToolbarSpec(this.activeType);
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

  /** Whether the editor is valid; an invalid editor gets an `invalid` event (as the `checkValidity()` of a native control, but asynchronous). */
  @Method()
  async checkValidity(): Promise<boolean> {
    this.updateFormState();
    return checkValidity(this.internals);
  }

  /** As `checkValidity()`, and the browser shows the message of an invalid editor, at its editable element, which takes the focus. */
  @Method()
  async reportValidity(): Promise<boolean> {
    this.updateFormState();
    return reportValidity(this.internals);
  }

  /** Focuses the editable element; `at` puts the caret at the start or the end of the content. Nothing happens while the editor is disabled. */
  @Method()
  async setFocus(options?: { at?: 'start' | 'end' }): Promise<void> {
    if (!this.isDisabled) this.ensureEngine().focus(options?.at);
  }

  /**
   * Converts the content to another text type and makes it the active type: the document is mapped into the schema of the target
   * (an unknown block becomes the default block of the target with its text, an unknown mark is dropped, an unknown atom becomes
   * its text, an attribute the target does not declare is dropped) and `value` becomes the converted document written in the
   * syntax of the target. Resolves with the `ConversionReport`: `losses` lists each loss with its kind, name, count and what it
   * became, `lossless` and `applied` are set. A conversion to the active type changes nothing (`applied: false`).
   *
   * - **`dryRun`**: reports and changes nothing, emits nothing.
   * - **`confirm`**: when the conversion would lose content, the user is asked first, with the losses listed: the built-in dialog
   *   of the prompts, or `kmPrompt` (`PromptDetail.conversion`, `command: 'convert'`), which the host cancels to show its own.
   *   Cancelling converts nothing (`applied: false`). A lossless conversion does not ask.
   * - **Events**: `kmTypeChange` (with the `report`), then `kmInput` (and `kmChange` as for any change) when the value changed,
   *   unless `emit` is `false`: unlike `setValue()`, the host did not write the new value. No event for a dry run.
   * - **History**: it starts again, as for a change of `type`; the caret goes to the start; in the source view, the source shows the
   *   converted value (or the editor goes back to the rich view when the target has no source view).
   * - **Errors**: a type that is not registered or fails to load rejects with a `ConversionError` (`code` `type-unknown` or
   *   `type-load-failed`); nothing changes. Setting `type` reports the same failures with `kmError` instead, as it cannot reject.
   */
  @Method()
  async convertTo(type: TextTypeName, options: ConvertOptions = {}): Promise<ConversionReport> {
    this.ensureEngine();
    const target = await this.resolveTarget(type);
    const conversion = this.convertCurrent(target);
    // A dry run, or a conversion to where the editor is: nothing to apply, nothing to ask.
    if (target === this.activeType || options.dryRun) return conversion.report;
    if (options.confirm && !conversion.report.lossless && !(await this.confirmConversion(conversion.report, target))) return conversion.report;
    // The content may have changed while the user was asked (or the type loaded): converted again, from what is there now.
    const fresh = this.convertCurrent(target);
    if (target === this.activeType) return fresh.report;
    const report: ConversionReport = { ...fresh.report, applied: true };
    this.activateType(target, { document: fresh.document, report, emit: options.emit !== false });
    // The type the editor shows: its attribute follows.
    this.type = target.name;
    return report;
  }

  /** The text type of a name, loaded and checked; a `ConversionError` when it cannot be. */
  private async resolveTarget(name: TextTypeName): Promise<TextType> {
    const target = name || 'plain';
    const registry = getDefaultRegistry();
    let type = registry.get(target);
    if (!type) {
      if (!registry.has(target)) throw new ConversionError('type-unknown', `The text type "${target}" is not registered: the content stays "${this.activeType.name}".`, target);
      try {
        type = await registry.load(target);
      } catch (error) {
        throw new ConversionError(
          'type-load-failed',
          `The text type "${target}" could not be loaded${error instanceof Error ? `: ${error.message}` : ''}. The content stays "${this.activeType.name}".`,
          target,
          error,
        );
      }
    }
    try {
      checkSchema(type);
      checkSyntax(type);
    } catch (error) {
      throw new ConversionError(
        'type-load-failed',
        `The text type "${target}" could not be loaded: ${(error as Error).message} The content stays "${this.activeType.name}".`,
        target,
        error,
      );
    }
    return type;
  }

  /** The content as the target type would hold it, and the report of what it costs (nothing is applied). */
  private convertCurrent(target: TextType): { document: KmDocument; report: ConversionReport } {
    const engine = this.ensureEngine();
    const source = this.activeType;
    // In the source view, what is converted is the typed text, read in the syntax of the type.
    const document = this.sourceEngine ? (this.richEngine as EditorEngine).parseValue(engine.getValue()) : engine.getDocument();
    const same = target === source;
    const { document: converted, losses } = same ? { document, losses: [] as ContentLoss[] } : convertDocument(source, target, document);
    return { document: converted, report: { from: source.name, to: target.name, lossless: losses.length === 0, losses, applied: false } };
  }

  /**
   * Prints the content as its text type lays it out (`screenplay`: pages of A4 or US Letter, `options.paper`), with the print
   * dialog of the browser. The pages are put in the document, out of sight on screen, and taken out when the dialog closes; the
   * content, the value and the history do not change. `false`, printing nothing, for a type that cannot be printed, or when the
   * editor left the document or another `print()` replaced this one before the dialog opened.
   */
  @Method()
  async print(options: PrintOptions = {}): Promise<boolean> {
    const preview = await this.printLayout(options);
    // Removed while the pages were made: no job for an editor that is gone.
    if (!preview || !this.hostContainer.isConnected) return false;
    const document = this.hostContainer.ownerDocument;
    const font = document.defaultView?.getComputedStyle(this.hostContainer).getPropertyValue('--km-screenplay-font') ?? '';
    return this.printJob.print(document, preview.fragment, preview.css, { '--km-screenplay-font': font.trim() });
  }

  /**
   * The pages `print()` would print, for a host with its own preview or its own way to print: the layout as data, its
   * stylesheet (`css`, with its `@page` rule) and its elements (`fragment`: classes and text only). `null` for a type that
   * cannot be printed.
   */
  @Method()
  async printLayout(options: PrintOptions = {}): Promise<PrintPreview | null> {
    const engine = this.ensureEngine();
    const printer = this.activeType.print;
    if (!printer) return null;
    // In the source view, what is printed is the typed text, read in the syntax of the type.
    const content = this.sourceEngine ? (this.richEngine as EditorEngine).parseValue(engine.getValue()) : engine.getDocument();
    const layout = printer(content, options ?? {}, { label: key => this.labelText(key, humanize(key)) });
    return { ...layout, fragment: renderPrint(this.hostContainer.ownerDocument, layout) };
  }

  //#endregion

  //#region FORM

  /** Disabled by its own prop, or by its form (a disabled `<fieldset>`). */
  private get isDisabled(): boolean {
    return !!(this.disabled || this.formDisabled);
  }

  /** Required, empty, and the user could fill it: not disabled nor read-only. */
  private get isValueMissing(): boolean {
    return !!this.required && this.isEmpty && !this.isDisabled && !this.readonly;
  }

  @Watch('required')
  @Watch('readonly')
  @Watch('disabled')
  @Watch('labels')
  @Watch('formDisabled')
  @Watch('isValidityShown')
  formStateWatcher() {
    this.updateFormState();
    // The user can no longer edit: what a prompt would apply is not theirs to apply.
    if (this.isDisabled || this.readonly) this.closePrompt(false);
  }

  /** The form value (none while disabled; the state the browser restores is the value), the validity and the custom state. */
  private updateFormState() {
    if (!this.engine) return;
    const value = this.engine.getValue();
    const isMissing = this.isValueMissing;
    setFormValue(this.internals, this.isDisabled ? null : value, value);
    setValueMissing(this.internals, this.hostContainer, isMissing, resolveLabels(this.labels).valueMissing || getValueMissingMessage(), this.content);
    setCustomState(this.internals, USER_INVALID_STATE, this.isValidityShown && isMissing);
  }

  /** A form reset: the value set before the first edit, and the validity no longer shown. */
  formResetCallback() {
    // The engine first: it takes the default value from the value set so far.
    this.ensureEngine();
    this.userEdited = false;
    this.isValidityShown = false;
    this.putBack(this.defaultValue);
  }

  /** Sets the value for a reset or a restore, which leave the default value as it is. */
  private putBack(value: string) {
    this.restoring = true;
    try {
      this.ensureEngine().setValue(value);
    } finally {
      this.restoring = false;
    }
  }

  /** The browser gives back the value (history navigation, autofill). */
  formStateRestoreCallback(state: unknown) {
    if (typeof state === 'string') this.putBack(state);
  }

  /** A disabled `<fieldset>` around the editor, or its own `disabled` attribute. */
  formDisabledCallback(isDisabled: boolean) {
    this.formDisabled = isDisabled;
  }

  /** `checkValidity()` or `reportValidity()` of the editor or of its form, or a submission, found it invalid: it shows it. */
  @Listen('invalid')
  invalidHandler({ target }: { target: EventTarget | null }) {
    if (target === this.hostContainer) this.isValidityShown = true;
  }

  //#endregion

  //#region PROMPT

  /** The text of a label key: the `labels` of the editor, the text type's (and `others`), then the English standard ones. */
  private labelText(key: string | undefined, fallback: string, others: readonly (TextType['labels'] | undefined)[] = []): string {
    return resolveText([key], [resolveLabels(this.labels), this.activeType.labels, ...others, STANDARD_LABELS], fallback);
  }

  /** A loss of a conversion as a person reads it: `Heading → Paragraph`, `Bold`, `Image → Text`, `Code block · Language`. */
  private lossText(loss: ContentLoss, target: TextType): string {
    const label = (key: string) => this.labelText(key, humanize(key), [target.labels]);
    const [name, attribute] = loss.name.split('.');
    const what = attribute ? `${label(name)} · ${label(attribute)}` : label(name);
    return loss.fallback ? `${what} → ${label(loss.fallback)}` : what;
  }

  /**
   * Asks the user to confirm a conversion that loses content, with the losses listed: `kmPrompt` first (`command: 'convert'`, the
   * `conversion` detail, `apply()` converts, `cancel()` does not), which the host cancels to show its own; else the built-in dialog.
   * Resolves with `true` when the user confirms, `false` when the prompt ends any other way (cancelled, Escape, a press outside, the
   * focus leaving, no dialog to show).
   */
  private confirmConversion(report: ConversionReport, target: TextType): Promise<boolean> {
    return new Promise<boolean>(resolve => {
      this.closePrompt(false);
      const engine = this.ensureEngine();
      const id = ++this.promptCount;
      const active = { id, settled: false, resolve };
      this.activePrompt = active;
      const answered = () => !active.settled && this.activePrompt === active;
      const named = (text: string) => text.replace('{type}', target.label);
      const detail: PromptDetail = {
        command: 'convert',
        label: named(this.labelText('convertTo', 'Convert to {type}')),
        fields: [],
        editing: false,
        conversion: {
          report,
          message: named(this.labelText('convertLoss', 'Converting to {type} loses content:')),
          losses: report.losses.map(loss => ({ ...loss, text: this.lossText(loss, target) })),
        },
        apply: () => {
          if (!answered()) return false;
          resolve(true);
          this.closePrompt(true);
          return true;
        },
        cancel: () => {
          if (answered()) this.closePrompt(true);
        },
      };
      const event = this.kmPrompt.emit(detail) as CustomEvent<PromptDetail> | undefined;
      // The host shows its own: the prompt stays active until it answers.
      if (event?.defaultPrevented) return;
      if (!engine.mounted || this.isDisabled) {
        // Nowhere to show a dialog, or nobody to answer it: nothing is converted.
        this.closePrompt(false);
        return;
      }
      this.promptToPlace = id;
      this.openPrompt = { detail, values: {}, errors: {}, id };
      this.listenToPrompt();
    });
  }

  /**
   * A command asks the user for arguments: `kmPrompt` first, which the host cancels to show its own; else the built-in dialog,
   * anchored at the selection. A prompt still open is replaced.
   */
  private showPrompt(request: PromptRequest) {
    this.closePrompt(false);
    const engine = this.ensureEngine();
    const id = ++this.promptCount;
    // The selection the prompt was opened on: what it applies to, whatever the user does meanwhile.
    const active = { id, request, settled: false, selection: engine.trackSelection() };
    this.activePrompt = active;
    const spec = buildToolbarSpec(this.activeType);
    const answered = () => !active.settled && this.activePrompt === active;
    const detail: PromptDetail = {
      command: request.command,
      label: this.labelText(spec.commands[request.command]?.label ?? request.command, request.command),
      fields: request.fields.map(field => ({
        name: field.name,
        label: this.labelText(field.label, field.name),
        kind: field.kind,
        required: !!field.required,
        value: field.value,
      })),
      editing: request.editing,
      ...(request.remove ? { removeLabel: this.labelText(request.remove.label, request.remove.command) } : {}),
      apply: values => {
        if (!answered()) return false;
        const { args, errors } = readPromptValues(request.fields, values);
        if (Object.keys(errors).length) return false;
        return this.finishPrompt(active, request.command, args);
      },
      ...(request.remove
        ? {
            remove: () => {
              if (!answered()) return false;
              return this.finishPrompt(active, (request.remove as { command: CommandId }).command);
            },
          }
        : {}),
      cancel: () => {
        if (answered()) this.closePrompt(true);
      },
    };
    const event = this.kmPrompt.emit(detail) as CustomEvent<PromptDetail> | undefined;
    // The host shows its own: the prompt stays active until it answers.
    if (event?.defaultPrevented) return;
    if (!engine.mounted) {
      // Nowhere to show a dialog (an editor out of the document): nothing asked.
      this.activePrompt = undefined;
      return;
    }
    this.promptToPlace = id;
    this.openPrompt = { detail, values: Object.fromEntries(detail.fields.map(field => [field.name, field.value])), errors: {}, id };
    this.listenToPrompt();
  }

  /** While the built-in dialog is open: a press outside closes it, and it follows the viewport (the keyboard, a resize). */
  private listenToPrompt() {
    document.addEventListener('pointerdown', this.promptOutsidePointerDown, true);
    window.visualViewport?.addEventListener('resize', this.placePrompt);
    window.visualViewport?.addEventListener('scroll', this.placePrompt);
    window.addEventListener('resize', this.placePrompt);
  }

  /** Runs the command of a prompt on the selection it was opened on, and ends it; `false` when that text is gone or the command cannot run. */
  private finishPrompt(active: NonNullable<KmEditor['activePrompt']>, command: CommandId, args?: CommandArgs): boolean {
    const done = !!active.selection && this.engine.execAt(active.selection, command, args);
    // Applied, or nothing left to apply to: either way the prompt is over, and the focus is the editor's again.
    this.closePrompt(true);
    return done;
  }

  /** The prompt is over (applied, cancelled, or the editor changed under it): the dialog goes, and the editor gets the focus back, with its selection. */
  private closePrompt(refocus: boolean) {
    const active = this.activePrompt;
    if (!active) return;
    active.settled = true;
    if (active.selection) this.engine?.releaseSelection(active.selection);
    // The confirmation of a conversion that was not confirmed (it was, when `apply()` resolved it first): nothing is converted.
    active.resolve?.(false);
    this.activePrompt = undefined;
    this.openPrompt = undefined;
    this.promptToPlace = undefined;
    document.removeEventListener('pointerdown', this.promptOutsidePointerDown, true);
    window.visualViewport?.removeEventListener('resize', this.placePrompt);
    window.visualViewport?.removeEventListener('scroll', this.placePrompt);
    window.removeEventListener('resize', this.placePrompt);
    if (refocus) this.engine?.focus();
  }

  /** A press outside the dialog closes it, without taking the focus from what was pressed. */
  private promptOutsidePointerDown = (event: Event) => {
    if (this.promptDialog && !this.promptDialog.contains(event.target as Node)) this.closePrompt(false);
  };

  /** The part of the page the user sees: the visual viewport, which the on-screen keyboard shrinks; the window without one. */
  private viewport(): Viewport {
    const visual = window.visualViewport;
    return visual
      ? { left: visual.offsetLeft, top: visual.offsetTop, width: visual.width, height: visual.height }
      : { left: 0, top: 0, width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
  }

  /** Puts the dialog near the selection, inside the viewport. */
  private placePrompt = () => {
    const dialog = this.promptDialog;
    if (!dialog || !this.openPrompt) return;
    const box: Box | undefined = this.engine?.selectionBox() ?? this.fallbackBox();
    const viewport = this.viewport();
    // Never taller than the viewport (the keyboard takes most of a phone): what does not fit scrolls.
    dialog.style.maxHeight = `${Math.max(0, Math.floor(viewport.height - 16))}px`;
    const { left, top, width } = placePrompt(box, viewport, { height: dialog.offsetHeight });
    dialog.style.left = `${Math.round(left)}px`;
    dialog.style.top = `${Math.round(top)}px`;
    dialog.style.width = `${Math.round(width)}px`;
    dialog.style.visibility = 'visible';
  };

  /** Where the dialog goes when the selection has no box (the editor is empty or not laid out): the element. */
  private fallbackBox(): Box {
    const { left, top, right, bottom } = this.hostContainer.getBoundingClientRect();
    return { left, top, right, bottom };
  }

  /** Once the dialog is drawn: it is placed, and its first field gets the focus (what a keyboard or a screen reader goes on from). */
  private settlePrompt() {
    if (this.promptToPlace === undefined || !this.promptDialog || this.promptToPlace !== this.openPrompt?.id) return;
    this.promptToPlace = undefined;
    this.placePrompt();
    // A form: its first field. A confirmation has none: Cancel, the safe answer, has the focus.
    const first = this.promptDialog.querySelector<HTMLInputElement>('input');
    if (first) {
      first.focus({ preventScroll: true });
      first.select();
    } else {
      this.promptDialog.querySelector<HTMLButtonElement>('.km-prompt__button--cancel')?.focus({ preventScroll: true });
    }
  }

  private promptKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // Escape closes the prompt, nothing else: neither the toolbar nor the page around hears it.
    event.preventDefault();
    event.stopPropagation();
    this.openPrompt?.detail.cancel();
  };

  private promptSubmit = (event: Event) => {
    event.preventDefault();
    const prompt = this.openPrompt;
    if (!prompt) return;
    const { errors } = readPromptValues(prompt.detail.fields, prompt.values);
    if (Object.keys(errors).length) {
      this.openPrompt = { ...prompt, errors };
      // The first field with an error has the focus: its message is read.
      const name = prompt.detail.fields.find(field => errors[field.name])?.name;
      requestAnimationFrame(() => this.promptDialog?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.focus());
      return;
    }
    if (!prompt.detail.apply(prompt.values)) this.openPrompt = { ...prompt, errors: {} };
  };

  private renderPrompt() {
    const prompt = this.openPrompt;
    if (!prompt) return null;
    const { detail, values, errors, id } = prompt;
    const base = `${this.rootId}-prompt-${id}`;
    const message = (key: 'required' | 'urlInvalid') => this.labelText(key, key);
    return (
      <form
        class="km-prompt"
        key={base}
        role="dialog"
        tabindex="-1"
        aria-label={detail.label}
        novalidate
        style={{ visibility: 'hidden' }}
        ref={element => (this.promptDialog = element)}
        onSubmit={this.promptSubmit}
        onKeyDown={this.promptKeyDown}
      >
        {detail.conversion && (
          <div class="km-prompt__conversion">
            <p class="km-prompt__message">{detail.conversion.message}</p>
            <ul class="km-prompt__losses">
              {detail.conversion.losses.map(loss => (
                <li class="km-prompt__loss" key={`${loss.kind}:${loss.name}:${loss.fallback ?? ''}`}>
                  <span class="km-prompt__count">{loss.count}</span> {loss.text}
                </li>
              ))}
            </ul>
          </div>
        )}
        {detail.fields.map(field => {
          const error = errors[field.name];
          return (
            <div class="km-prompt__field" key={field.name}>
              <label class="km-prompt__label" htmlFor={`${base}-${field.name}`}>
                {field.label}
              </label>
              <input
                class="km-prompt__input"
                id={`${base}-${field.name}`}
                name={field.name}
                type="text"
                inputMode={field.kind === 'url' ? 'url' : 'text'}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                value={values[field.name] ?? ''}
                aria-required={field.required ? 'true' : undefined}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? `${base}-${field.name}-error` : undefined}
                onInput={(event: Event) => {
                  const value = (event.target as HTMLInputElement).value;
                  // The message goes when the value is typed again.
                  this.openPrompt = {
                    ...prompt,
                    values: { ...this.openPrompt?.values, [field.name]: value },
                    errors: { ...this.openPrompt?.errors, [field.name]: undefined } as OpenPrompt['errors'],
                  };
                }}
              />
              {error && (
                <p class="km-prompt__error" id={`${base}-${field.name}-error`} role="alert">
                  {message(error)}
                </p>
              )}
            </div>
          );
        })}
        <div class="km-prompt__actions">
          {detail.remove && (
            <button type="button" class="km-prompt__button km-prompt__button--remove" onClick={() => detail.remove?.()}>
              {detail.removeLabel}
            </button>
          )}
          <button type="button" class="km-prompt__button km-prompt__button--cancel" onClick={() => detail.cancel()}>
            {this.labelText('cancel', 'Cancel')}
          </button>
          <button type="submit" class="km-prompt__button km-prompt__button--apply">
            {detail.conversion ? this.labelText('convert', 'Convert') : this.labelText('apply', 'Apply')}
          </button>
        </div>
      </form>
    );
  }

  //#endregion

  //#region PORT

  /** A component that holds editors (the block builder) asks what it needs of this one, synchronously (./port.ts). */
  @Listen('kmPort')
  portHandler(event: CustomEvent<{ port?: EditorPort }>) {
    if (event.target !== this.hostContainer) return;
    this.ensureEngine();
    const engine = this.richEngine as EditorEngine;
    event.detail.port = {
      caret: () => {
        const context = (this.sourceEngine ?? engine).caretContext();
        // The source is raw text: no key and no "/" is the host's there.
        return this.sourceEngine ? { ...context, atFreeEnd: false, atFreeStart: false, line: undefined, split: undefined } : context;
      },
      selection: () => (this.sourceEngine ?? engine).caretSelection,
      isStep: () => (this.sourceEngine ?? engine).isStepChange,
      join: value => (this.sourceEngine ? undefined : engine.joinWith(value)),
      split: () => (this.sourceEngine ? undefined : engine.splitContent()),
      write: text => engine.writeText(text),
      restore: (value, selection) => (this.sourceEngine ?? engine).restore(value, selection),
      carry: () => (this.sourceEngine ?? engine).carry(),
      takeOver: carried => (this.sourceEngine ?? engine).takeOver(carried),
      composing: () => (this.sourceEngine ?? engine).isComposing,
      type: text => (this.sourceEngine ?? engine).typeText(text),
      focus: at => {
        if (!this.isDisabled) (this.sourceEngine ?? engine).focus(at);
      },
      // The plugins run in the rich view only.
      pluginKey: event => !this.sourceEngine && engine.pluginKey(event),
      pluginExpanded: () => !this.sourceEngine && engine.pluginExpanded,
      setListAttributes: attributes => {
        this.hostList = attributes && { ...attributes };
        this.syncContent();
      },
    };
  }

  //#endregion

  //#region FOCUS AND ACCESSIBILITY

  /** Whether a node is in the editor or in one of its connected toolbars: together they are one focus session. */
  private isInSession(node: EventTarget | null): boolean {
    return node instanceof Node && (this.hostContainer.contains(node) || Array.from(this.toolbars).some(toolbar => toolbar.contains(node)));
  }

  /** The toolbars connected to the editor (`<km-toolbar>` tells it, with an internal event): the ones outside it have listeners for the focus. */
  private toolbars = new Set<HTMLElement>();
  private toolbarFocusIn = (event: FocusEvent) => this.focusInHandler(event);
  private toolbarFocusOut = (event: FocusEvent) => this.focusOutHandler(event);

  /** A `<km-toolbar>` connects to, or lets go of, this editor: the focus moving between them is not the user leaving. */
  @Listen('kmToolbarAttach')
  toolbarAttachHandler(event: CustomEvent<{ toolbar: HTMLElement; attached: boolean }>) {
    event.stopPropagation();
    const { toolbar, attached } = event.detail;
    const outside = !this.hostContainer.contains(toolbar);
    if (attached) {
      if (this.toolbars.has(toolbar)) return;
      this.toolbars.add(toolbar);
      if (outside) {
        toolbar.addEventListener('focusin', this.toolbarFocusIn);
        toolbar.addEventListener('focusout', this.toolbarFocusOut);
      }
    } else if (this.toolbars.delete(toolbar) && outside) {
      toolbar.removeEventListener('focusin', this.toolbarFocusIn);
      toolbar.removeEventListener('focusout', this.toolbarFocusOut);
    }
  }

  /**
   * The focus enters the editable element or a toolbar of the editor: a session of the focus starts, unless there is one (the
   * focus moves between them). The element itself delegates its focus to the editable element.
   */
  @Listen('focusin')
  focusInHandler(event: FocusEvent) {
    if (this.switching) return;
    if (event.target === this.hostContainer) {
      if (!this.isDisabled) this.ensureEngine().focus();
      return;
    }
    if (!this.isInSession(event.target) || this.focusSession) return;
    this.focusSession = { snapshot: this.ensureEngine().snapshot(), changed: false };
    // A label may have come since the last render.
    this.syncContent();
    this.kmFocus.emit();
  }

  /**
   * The focus leaves the editable element or a toolbar for something that is neither the editor nor one of its toolbars:
   * `kmChange` when the user changed the value since the session started, then `kmBlur`.
   */
  @Listen('focusout')
  focusOutHandler(event: FocusEvent) {
    if (this.switching || !this.isInSession(event.target)) return;
    // The focus goes to the element itself (a click on its padding), to the editable element or to a toolbar: the session goes on.
    if (this.isInSession(event.relatedTarget)) return;
    // A button of a toolbar that was removed (the toolbar was rebuilt) loses the focus without a related target, as a click on
    // the page does: the toolbar may give the focus to another button, so the session ends a frame later, if nobody did.
    if (!event.relatedTarget && event.target !== this.content) {
      requestAnimationFrame(() => {
        if (this.focusSession && !this.isInSession((this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement)) this.endFocusSession();
      });
      return;
    }
    this.endFocusSession();
  }

  /** The focus session ends: `kmChange` when the user changed the value since it started, then `kmBlur`. */
  private endFocusSession() {
    const session = this.focusSession;
    this.focusSession = undefined;
    // The focus left the editor, its toolbars and its prompt: a prompt of the built-in dialog goes with it.
    if (this.openPrompt) this.closePrompt(false);
    if (session?.changed && (session.carried || this.engine.differsFrom(session.snapshot))) this.kmChange.emit({ value: this.engine.getValue() });
    this.kmBlur.emit();
  }

  /**
   * A press on the element itself (its padding) would move the focus to it, and out of the editable element: the editable
   * element keeps it, or takes it.
   */
  @Listen('mousedown')
  hostMouseDownHandler(event: MouseEvent) {
    if (event.target !== this.hostContainer || this.isDisabled) return;
    event.preventDefault();
    this.ensureEngine().focus();
  }

  /** A click on the element itself, not on its content: its `<label>` was clicked, or its padding. The editable element takes the focus. */
  @Listen('click')
  hostClickHandler(event: MouseEvent) {
    if (event.target === this.hostContainer && !this.isDisabled) this.ensureEngine().focus();
  }

  /** Select all in a read-only editor selects its content only (the browser would select the page). */
  @Listen('keydown')
  keyDownHandler(event: KeyboardEvent) {
    const content = this.content;
    if (
      this.readonly &&
      !this.isDisabled &&
      event.target === content &&
      content &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'a'
    ) {
      event.preventDefault();
      content.ownerDocument.getSelection()?.selectAllChildren(content);
    }
  }

  /**
   * Gives the editable element what the properties decide: whether it can be edited, its placeholder, and its attributes:
   * the role, and the ARIA states and name. The element is the engine's: it is set through it.
   */
  private syncContent() {
    const engine = this.engine;
    const content = this.content;
    if (!engine || !content) return;
    const isDisabled = this.isDisabled;
    const isMissing = this.isValueMissing;
    // The id: what the toolbar's `aria-controls` points to.
    const attributes: Record<string, string> = { 'id': `${this.rootId}-content`, 'role': 'textbox', 'aria-multiline': 'true' };

    // The name: `label`, else the `<label>` elements (the ids of those that are not around the editor; the text of those that are).
    const labels = this.label ? [] : getLabels(this.internals);
    const around = labels.filter(label => label.contains(this.hostContainer));
    const labelIds = around.length ? undefined : getLabelIds(labels, this.rootId);
    const labelText = around
      .map(label => getLabelText(label, this.hostContainer))
      .filter(Boolean)
      .join(' ');
    if (this.label) attributes['aria-label'] = this.label;
    else if (labelIds) attributes['aria-labelledby'] = labelIds;
    else if (labelText) attributes['aria-label'] = labelText;

    // The source view is code, not prose: no spell checking, no capitalisation, no autocorrection of what is typed.
    if (this.isSource) Object.assign(attributes, { spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' });
    if (this.placeholder) attributes['aria-placeholder'] = this.placeholder;
    // Tab is a key of the type (screenplay): how the keyboard leaves the editor.
    if (engine.usesTab && !this.readonly && !isDisabled) attributes['aria-description'] = this.labelText('leaveEditorHint', 'leaveEditorHint');
    // The text type is loading: the content is shown in the type the editor has until it is there.
    if (this.isLoadingType) attributes['aria-busy'] = 'true';
    if (isDisabled) attributes['aria-disabled'] = 'true';
    else attributes.tabindex = '0';
    if (this.readonly && !isDisabled) attributes['aria-readonly'] = 'true';
    if (this.required && !isDisabled) attributes['aria-required'] = 'true';
    // Invalid but not shown yet: "false", as the browser would tell assistive technologies it is invalid from the start.
    if (isMissing) attributes['aria-invalid'] = this.isValidityShown ? 'true' : 'false';
    // A list of the block builder around it (its "/" menu): the combobox pattern, under what the plugins set (the engine).
    if (this.hostList && !this.isSource) {
      if (this.hostList.role && this.hostList.role !== attributes.role) delete attributes['aria-multiline'];
      Object.assign(attributes, this.hostList);
    }

    const text = JSON.stringify(attributes);
    if (text !== this.contentAttributes) {
      this.contentAttributes = text;
      engine.setAttributes(attributes);
    }
    engine.setEditable(!isDisabled && !this.readonly);
    engine.setPlaceholder(this.placeholder);
    engine.refreshCheckboxes();
    // A disabled editor cannot keep the focus.
    if (isDisabled && content.ownerDocument.activeElement === content) content.blur();
  }

  //#endregion

  render() {
    const type = this.activeType;
    const isDisabled = this.isDisabled;
    return (
      <Host
        class={{
          'km-editor': true,
          [type.className ?? `km-editor--${type.name}`]: true,
          '--disabled': isDisabled,
          '--readonly': !!this.readonly && !isDisabled,
          '--invalid': this.isValidityShown && this.isValueMissing,
          '--empty': this.isEmpty,
          '--loading': this.isLoadingType,
          'km-editor--source': this.isSource,
        }}
        // The element takes the focus (a script's `focus()`, a click on its padding) and gives it to the editable element.
        tabindex={isDisabled ? undefined : '-1'}
      >
        {this.toolbar && <km-toolbar editor={this.hostContainer}></km-toolbar>}
        {/* Stencil renders no child in the surface: the engine owns what is in it. */}
        <div class="km-editor__surface" ref={element => (this.surface = element)}></div>
        {this.renderPrompt()}
      </Host>
    );
  }
}

import { AttachInternals, Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, Watch, h } from '@stencil/core';
// The lists of blocks are ds-sortable of dot-stash (drag and drop, keyboard moves and their announcements), built with k-meleon.
import 'dot-stash/components/ds-sortable.js';
import type { ContentLoss, EditorErrorDetail, EditorLabels, PromptDetail, ValueChangeDetail } from '../../core';
import { createBlockModel, getBlockTypeRegistry } from '../../core/blocks';
import type { Block, BlockDocumentJson, BlockModel, BlockOperation, BlockTree, ContainerBlock } from '../../core/blocks';
import {
  checkValidity,
  getValidationMessage,
  getValidity,
  getValueMissingMessage,
  getWillValidate,
  reportValidity,
  resolveLabels,
  setCustomState,
  setFormValue,
  setValueMissing,
} from '../km-editor/form';
import { placePrompt } from '../km-editor/prompt';
import { STANDARD_LABELS, humanize, resolveText } from '../km-toolbar/labels';
import type { LabelTable } from '../km-toolbar/labels';
import { placeMenu } from '../km-toolbar/placement';
import { registerBuiltInBlockTypes } from './block-types';
import { BlockDocument } from './document';
import { caretEdge, restoreOrder } from './dom';
import { blockKeyStep, editorKeyAction, isToolbarShortcut, rovingIndex } from './keys';
import { builderText, excerpt, sortableLabels, typeLabel } from './labels';
import type { BlockBuilderLabelKey } from './labels';
import { blockRenderer } from './renderers';
import type { BlockRenderContext, BlockRenderResult } from './renderers';
import { blockInOrder, indexTree, insertableTypes, isFull, moveTargetsOf, neighbourOf, placeName, transformOptions } from './structure';
import type { Naming, TransformOption } from './structure';

/** The custom state of a builder whose invalid state the user should see (`:state(user-invalid)`). */
const USER_INVALID_STATE = 'user-invalid';

/** The class of an item of a list: the element of a block. */
const BLOCK_CLASS = 'km-block-builder__block';

/** Where the focus goes once the builder is drawn: a block, its editor, a button of its toolbar, or an inserter (`parent`: '' at the top level). */
type FocusTarget =
  | { kind: 'block'; id: string }
  | { kind: 'editor'; id: string; at?: 'start' | 'end' }
  | { kind: 'button'; id: string; action: string }
  | { kind: 'inserter'; parent: string }
  | { kind: 'element'; element: HTMLElement };

/** An entry of a menu: what it says, and what it does. */
interface MenuEntry {
  key: string;
  label: string;
  disabled?: boolean;
  run?: () => void;
}

/** The menu that is open: the control it belongs to (`owner`), its name and its entries. */
interface OpenMenu {
  owner: string;
  label: string;
  entries: MenuEntry[];
}

/** The confirmation of a transform that loses content, shown by the builder. */
interface OpenConfirm {
  detail: PromptDetail;
  id: string;
  number: number;
}

/** The detail of `orderChange` of ds-sortable. */
interface OrderChange {
  keys: string[];
  key: string;
  from: number;
  to: number;
}

/** Whether an event target is an element (`Element` is Stencil's decorator here). */
const isElement = (target: EventTarget | null): target is HTMLElement => !!target && (target as Node).nodeType === 1;

/** The model of a builder: the block types of the page, with the builder's own (`paragraph`) where the page has none. */
const builderModel = (): BlockModel => {
  const registry = getBlockTypeRegistry();
  registerBuiltInBlockTypes(registry);
  return createBlockModel({ registry });
};

/**
 * A block builder: a page as a list of blocks (paragraphs and other text blocks, each edited by its own `<km-editor>`, and the
 * blocks of the block types of the page), which the user adds, reorders (drag and drop, the keyboard, a toolbar), moves into and
 * out of containers ("Move to…"), duplicates, transforms and deletes. Its content is `value`, a string with each block between
 * comment delimiters (docs/blocks.md); `getDocument()` gives it as JSON. Each change by the user emits `kmInput`. It is a form
 * field: form-associated (`name`, `required`, `readonly`, `disabled`, a disabled `<fieldset>`, a form reset), and it submits its
 * `value`. Light DOM, as every component of dot-stash: the theme styles it from the page.
 */
@Component({
  tag: 'km-block-builder',
  styleUrl: 'km-block-builder.scss',
  shadow: false,
  formAssociated: true,
})
export class KmBlockBuilder {
  @Element() hostContainer: HTMLKmBlockBuilderElement;

  @AttachInternals({
    states: {
      /** The builder is invalid (`required` and empty) and the user should see it: after an `invalid` event or a change by the user, until a form reset. */
      'user-invalid': false,
    },
  })
  internals: ElementInternals;

  private readonly doc = new BlockDocument(builderModel());

  /**
   * The content: each block between comment delimiters (`<!-- km:paragraph -->…<!-- /km:paragraph -->`, docs/blocks.md); a
   * string without delimiters is one paragraph holding all of it. It is the string it was set to until the user changes the
   * blocks, then the blocks written in the canonical form of the format (written when read): loading a value never makes a form
   * dirty. Setting it replaces the blocks without `kmInput`; setting the value it already has does nothing. What could not be
   * read as it was (an attribute refused for its default) is reported with `kmError` (`content-dropped`). Default: the empty
   * string (no block).
   */
  @Prop()
  get value(): string {
    return this.doc.value;
  }
  set value(value: string) {
    const text = value === null || value === undefined ? '' : String(value);
    if (text !== this.doc.value) this.load(text);
  }

  /** The name of the field in the form data: the form data gets `value` under it (a builder without a name submits nothing). */
  @Prop({ reflect: true }) name: string;

  /**
   * The user can read the blocks, go through them, select and copy their text, but not change them: no toolbar, no "+", no drag,
   * and read-only editors. The value is submitted with the form. Code keeps its power (`value`, `setDocument()`).
   */
  @Prop({ reflect: true }) readonly: boolean;

  /** The user cannot change nor edit the blocks (disabled editors), and the value is not submitted. A disabled `<fieldset>` around it disables it too. */
  @Prop({ reflect: true }) disabled: boolean;

  /** The builder must have content for its form to be submitted (`valueMissing`): a block that is not an empty text block. */
  @Prop({ reflect: true }) required: boolean;

  /** The accessible name of the list of blocks. Default: the text `blockList` of `labels` ("Blocks"). */
  @Prop() label: string;

  /**
   * The texts of the builder, of its editors and of their toolbars, to translate them: an object or a JSON string. The keys of the
   * builder start with `block` (`blockMoveUp`: "Move up"; see the readme); the label of a block type is the text of its name
   * (`paragraph`); the other keys are those of `<km-editor>`. `k-meleon/labels/fr` has them all in French.
   */
  @Prop() labels: EditorLabels | string = {};

  /** The validity of the builder, as the `validity` of a native control (read-only; once the component is loaded). */
  @Prop() get validity(): ValidityState {
    return getValidity(this.internals);
  }

  /** The message of an invalid builder (read-only): `labels.valueMissing`, else the browser's own. */
  @Prop() get validationMessage(): string {
    return getValidationMessage(this.internals);
  }

  /** Whether the form validates the builder (read-only): not while it is disabled or `readonly`. */
  @Prop() get willValidate(): boolean {
    return getWillValidate(this.internals);
  }

  /** Drawn again after a change of the blocks (the tree is not a state: typing in a block does not draw the builder again). */
  @State() revision = 0;
  /** The block that has the focus, or had it last: it shows its toolbar. */
  @State() selectedId: string | undefined;
  /** The menu that is open, if any. */
  @State() menu: OpenMenu | undefined;
  /** The confirmation of a transform shown by the builder, if any. */
  @State() confirm: OpenConfirm | undefined;
  /** What the live region tells. */
  @State() announcement = '';
  /** Disabled by its form: a disabled `<fieldset>` around it. */
  @State() formDisabled = false;
  /** Whether the validity is shown: after an `invalid` event or a change by the user, until a form reset. */
  @State() isValidityShown = false;
  /** The button of the toolbar that is in the Tab order (the roving tabindex). */
  @State() toolbarStop: string | undefined;

  /** The value a form reset gives back: the one set before the first change by the user. */
  private defaultValue = '';
  /** The confirmation of a transform being asked (by the builder or by the host): dismissing it answers no. */
  private pendingPrompt: { number: number; dismiss: () => void } | undefined;
  /** Where the focus goes, during a `focusout` in the builder (see focusOutCaptureHandler). */
  private leavingTo: HTMLElement | null = null;
  /** An action changed the tree, and the builder is not drawn yet. */
  private drawPending = false;
  /** Whether the user changed the blocks since the load or the last reset. */
  private userEdited = false;
  /** Losses of a value read before the builder was loaded: reported once it is. */
  private pendingLosses: ContentLoss[] | undefined;
  private loaded = false;
  /** Where the focus goes once the builder is drawn. */
  private pendingFocus: FocusTarget | undefined;
  /** Whether the menu that was just opened is to be placed and focused. */
  private menuToPlace = false;
  /** The focus is in the builder: the tree and value when it came, and whether the user changed something since. */
  private focusSession: { tree: BlockTree; value: string; changed: boolean } | undefined;
  private confirmCount = 0;
  private confirmToPlace: number | undefined;
  private confirmDialog: HTMLElement | undefined;
  /** The texts, resolved once for each `labels`. */
  private resolved: { from: EditorLabels | string; labels: EditorLabels; sortable: ReturnType<typeof sortableLabels> } | undefined;

  /** Each change by the user (a block added, moved, transformed or deleted, a text typed): `detail.value` is the new value, written when read. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmInput: EventEmitter<ValueChangeDetail>;

  /** The focus left the builder with a value different from the one it had when the focus came (a change without the focus: at once). */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmChange: EventEmitter<ValueChangeDetail>;

  /** The focus came into the builder (a block, an editor, a toolbar). */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmFocus: EventEmitter<void>;

  /** The focus left the builder. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmBlur: EventEmitter<void>;

  /**
   * What the builder could not keep as it was: `content-dropped`, with the losses in `cause` (`ContentLoss[]`), when a value
   * or a document was read (an attribute refused for its default, blocks past a bound). The `kmError` of the editors of the
   * blocks bubble through the builder as they are (their `target` is the editor).
   */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmError: EventEmitter<EditorErrorDetail>;

  /**
   * A transform that loses content asks the user first: `detail.command` is `transform`, `detail.conversion` lists what is lost
   * (its `report` names the block types), `apply()` transforms, `cancel()` does not. Cancelable: without `preventDefault()` the
   * builder shows its own dialog; with it, the host shows its own and answers through `detail`, once. The `kmPrompt` of the
   * editors of the blocks (the link dialog) bubble through the builder as they are.
   */
  @Event({ bubbles: true, composed: true, cancelable: true }) kmPrompt: EventEmitter<PromptDetail>;

  //#region LIFECYCLE

  componentWillLoad() {
    this.updateFormState();
  }

  componentDidLoad() {
    this.loaded = true;
    const losses = this.pendingLosses;
    this.pendingLosses = undefined;
    if (losses) this.reportLosses(losses);
  }

  componentDidRender() {
    this.drawPending = false;
    this.syncNames();
    this.updateFormState();
    this.settleMenu();
    this.settleConfirm();
    this.settleFocus();
  }

  /**
   * The accessible name of each block is its `data-label`, which the render keeps up to date. Its list copies it to
   * `aria-label` when its content changes, not when an attribute does (a transform, other labels): the builder does it too.
   */
  private syncNames() {
    for (const item of Array.from(this.hostContainer.querySelectorAll<HTMLElement>(`.${BLOCK_CLASS}[data-label]`))) {
      const name = item.getAttribute('data-label') as string;
      if (item.getAttribute('aria-label') !== name && this.owns(item)) item.setAttribute('aria-label', name);
    }
  }

  disconnectedCallback() {
    document.removeEventListener('pointerdown', this.outsidePointerDown, true);
    this.focusSession = undefined;
    this.menu = undefined;
    this.pendingPrompt?.dismiss();
  }

  //#endregion

  //#region CONTENT

  /** Reads a value from code: the blocks it holds, kept with it until the user changes them. */
  private load(value: string) {
    const losses = this.doc.load(value);
    // A value from code before the first change of the user is the default one (as for km-editor).
    if (!this.userEdited) this.defaultValue = value;
    this.contentReplaced();
    this.reportLosses(losses);
  }

  /** The blocks were replaced from code: no menu, no confirmation, the selection where it still is. */
  private contentReplaced() {
    this.menu = undefined;
    this.pendingPrompt?.dismiss();
    if (this.selectedId && !indexTree(this.doc.tree).places.has(this.selectedId)) this.selectedId = undefined;
    this.revision++;
    // A value from code is the one the focus session compares with from now on.
    if (this.focusSession) this.focusSession = { tree: this.doc.tree, value: this.doc.value, changed: false };
    this.updateFormState();
  }

  private reportLosses(losses: ContentLoss[]) {
    if (!losses.length) return;
    if (!this.loaded) {
      this.pendingLosses = [...(this.pendingLosses ?? []), ...losses];
      return;
    }
    this.kmError.emit({
      code: 'content-dropped',
      message: `Content the block builder could not keep as it was: ${losses.map(loss => `${loss.count} ${loss.kind} "${loss.name}"`).join(', ')}.`,
      cause: losses,
    });
  }

  /**
   * Applies operations of the user: the tree changes (all or none), the focus goes where it is asked once the builder is drawn,
   * the change is told and emitted. `false` when the model refused them, or they changed nothing.
   */
  private act(operations: BlockOperation | readonly BlockOperation[], focus: FocusTarget | undefined, announcement?: string): boolean {
    const before = this.doc.tree;
    const result = this.doc.apply(operations);
    if (!result.ok) {
      console.warn(`[km-block-builder] ${result.error.message}`);
      return false;
    }
    if (result.tree === before) return false;
    this.menu = undefined;
    this.pendingFocus = focus;
    this.drawPending = true;
    this.revision++;
    if (announcement) this.announce(announcement);
    this.userChanged();
    return true;
  }

  /** The user changed the value: `kmInput`, then `kmChange` at once when the focus is not in the builder. */
  private userChanged() {
    this.userEdited = true;
    this.isValidityShown = true;
    this.updateFormState();
    const doc = this.doc;
    const tree = doc.tree;
    this.kmInput.emit({
      get value() {
        // The value of the tree of this change, written when read.
        return tree === doc.tree ? doc.value : doc.model.serialize(tree);
      },
    });
    if (this.focusSession) this.focusSession.changed = true;
    else this.kmChange.emit({ value: doc.value });
  }

  private announce(text: string) {
    this.announcement = this.announcement === text ? `${text}\u00a0` : text;
  }

  //#endregion

  //#region METHODS

  /** The content as JSON: `{ format: 'k-meleon/blocks', version: 1, blocks }` (docs/blocks.md, "The JSON form"), without ids. */
  @Method()
  async getDocument(): Promise<BlockDocumentJson> {
    return this.doc.toJSON();
  }

  /**
   * Replaces the content with a document of the JSON form (an object or its text), without `kmInput`: `value` is then the
   * document written in the string format. Resolves with what could not be kept as it was (also reported with `kmError`,
   * `content-dropped`); rejects with a `TypeError`, changing nothing, for what is not a document of this format and version.
   */
  @Method()
  async setDocument(document: BlockDocumentJson | string): Promise<ContentLoss[]> {
    const result = this.doc.loadJSON(document);
    if (result.ok === false) throw new TypeError(result.error);
    if (!this.userEdited) this.defaultValue = this.doc.value;
    this.contentReplaced();
    this.reportLosses(result.losses);
    return result.losses;
  }

  /** Focuses the selected block, else the first one (the editor of a text block), else the "+" at the end. */
  @Method()
  async setFocus(): Promise<void> {
    const { places, order } = indexTree(this.doc.tree);
    const id = this.selectedId && places.has(this.selectedId) ? this.selectedId : order[0];
    this.focusTarget(id === undefined ? { kind: 'inserter', parent: '' } : places.get(id)?.block.kind === 'text' ? { kind: 'editor', id } : { kind: 'block', id });
  }

  /** Whether the builder is valid; an invalid builder gets an `invalid` event. */
  @Method()
  async checkValidity(): Promise<boolean> {
    this.updateFormState();
    return checkValidity(this.internals);
  }

  /** As `checkValidity()`, and the browser shows the message of an invalid builder. */
  @Method()
  async reportValidity(): Promise<boolean> {
    this.updateFormState();
    return reportValidity(this.internals);
  }

  //#endregion

  //#region FORM

  private get isDisabled(): boolean {
    return !!(this.disabled || this.formDisabled);
  }

  /** The user cannot change the blocks. */
  private get isLocked(): boolean {
    return this.isDisabled || !!this.readonly;
  }

  @Watch('required')
  @Watch('readonly')
  @Watch('disabled')
  @Watch('formDisabled')
  @Watch('isValidityShown')
  formStateWatcher() {
    this.updateFormState();
    if (this.isLocked) {
      this.menu = undefined;
      // A prompt open (the builder's or the host's) is not the user's to answer any more, and a block picked up is put back.
      this.pendingPrompt?.dismiss();
      this.cancelPickUps();
    }
  }

  private updateFormState() {
    const value = this.doc.value;
    const isMissing = !!this.required && !this.isDisabled && !this.readonly && this.doc.isEmpty;
    setFormValue(this.internals, this.isDisabled ? null : value, value);
    const anchor = this.hostContainer.querySelector<HTMLElement>(`.${BLOCK_CLASS}, .km-block-builder__insert`);
    setValueMissing(this.internals, this.hostContainer, isMissing, this.labelTable().valueMissing || getValueMissingMessage(), anchor);
    setCustomState(this.internals, USER_INVALID_STATE, this.isValidityShown && isMissing);
    // Typing does not draw the builder again: the class follows here (the render sets it the same way).
    this.hostContainer.classList.toggle('--invalid', this.isValidityShown && isMissing);
  }

  formResetCallback() {
    this.userEdited = false;
    this.isValidityShown = false;
    this.doc.load(this.defaultValue);
    this.contentReplaced();
  }

  formStateRestoreCallback(state: unknown) {
    if (typeof state === 'string') {
      this.doc.load(state);
      this.contentReplaced();
    }
  }

  formDisabledCallback(isDisabled: boolean) {
    this.formDisabled = isDisabled;
  }

  @Listen('invalid')
  invalidHandler({ target }: { target: EventTarget | null }) {
    if (target === this.hostContainer) this.isValidityShown = true;
  }

  //#endregion

  //#region TEXTS

  /** The texts: `labels` read once for each value it takes. */
  private texts() {
    if (!this.resolved || this.resolved.from !== this.labels) {
      const labels = resolveLabels(this.labels);
      this.resolved = { from: this.labels, labels, sortable: sortableLabels(labels) };
    }
    return this.resolved;
  }

  private labelTable(): EditorLabels {
    return this.texts().labels;
  }

  private text(key: BlockBuilderLabelKey, values?: Readonly<Record<string, string | number>>): string {
    return builderText(this.labelTable(), key, values);
  }

  private typeName(name: string): string {
    return typeLabel(this.labelTable(), name, this.doc.model.registry.get(name));
  }

  private naming(): Naming {
    return {
      typeLabel: name => this.typeName(name),
      numbered: (type, index) => this.text('blockNumbered', { type, index }),
      inside: (block, parent) => this.text('blockIn', { block, parent }),
      topLevel: this.text('blockTopLevel'),
    };
  }

  /** The name of a block: its type, and the start of its text. */
  private blockName(block: Block): string {
    if (block.kind === 'opaque') return this.text('blockUnknown', { type: block.type });
    const type = this.typeName(block.type);
    const start = block.kind === 'text' ? excerpt(block.value) : '';
    return start ? this.text('blockWithText', { type, text: start }) : type;
  }

  /** A loss of a transform as a person reads it: `Heading · Level`, `Paragraph · Text type → plain`. */
  private lossText(loss: ContentLoss): string {
    const label = (key: string) => resolveText([key], [this.labelTable() as LabelTable, STANDARD_LABELS], humanize(key));
    const [name, attribute] = loss.name.split('.');
    const what = attribute ? `${label(name)} · ${label(attribute)}` : label(name);
    return loss.fallback ? `${what} → ${label(loss.fallback)}` : what;
  }

  //#endregion

  //#region FOCUS

  /** Whether an element is this builder's, not one of a builder in one of its blocks. */
  private owns(element: Element): boolean {
    return element.closest('km-block-builder') === this.hostContainer;
  }

  /** The element of a block of this builder. */
  private itemOf(id: string): HTMLElement | null {
    const item = this.hostContainer.querySelector<HTMLElement>(`.${BLOCK_CLASS}[data-key="${CSS.escape(id)}"]`);
    return item && this.owns(item) ? item : null;
  }

  /** The block an element is in: the id of the nearest block of this builder around it. */
  private blockOf(element: EventTarget | null): string | undefined {
    if (!isElement(element)) return undefined;
    const item = element.closest<HTMLElement>(`.${BLOCK_CLASS}`);
    return item && this.owns(item) ? (item.getAttribute('data-key') ?? undefined) : undefined;
  }

  /** The editor of a text block (the one of its body, not one of a block in it). */
  private editorOf(id: string): HTMLKmEditorElement | null {
    return this.itemOf(id)?.querySelector<HTMLKmEditorElement>(':scope > .km-block-builder__body > km-editor') ?? null;
  }

  /** Moves the focus now when the element is there, else once the builder is drawn. */
  private focusTarget(target: FocusTarget) {
    this.pendingFocus = target;
    // A change is waiting to be drawn: the focus goes where it says once it is (componentDidRender).
    if (!this.drawPending) this.settleFocus();
  }

  private settleFocus() {
    const target = this.pendingFocus;
    if (!target) return;
    if (target.kind === 'element') {
      this.pendingFocus = undefined;
      if (target.element.isConnected && this.owns(target.element)) target.element.focus();
      return;
    }
    if (target.kind === 'inserter') {
      const inserter = Array.from(this.hostContainer.querySelectorAll<HTMLElement>(`.km-block-builder__insert[data-parent="${CSS.escape(target.parent)}"]`)).find(element =>
        this.owns(element),
      );
      if (inserter) {
        this.pendingFocus = undefined;
        inserter.focus();
      }
      return;
    }
    const item = this.itemOf(target.id);
    if (!item) return;
    this.pendingFocus = undefined;
    if (target.kind === 'button') {
      // At an end, the focus goes from a move button to the other one (as the buttons of ds-sortable do).
      const other = target.action === 'moveUp' ? 'moveDown' : target.action === 'moveDown' ? 'moveUp' : undefined;
      for (const action of other ? [target.action, other] : [target.action]) {
        const button = item.querySelector<HTMLElement>(`:scope > .km-block-builder__toolbar [data-action="${action}"]`);
        if (button && button.getAttribute('aria-disabled') !== 'true') {
          this.toolbarStop = action;
          button.focus();
          return;
        }
      }
    }
    const editor = target.kind === 'editor' ? this.editorOf(target.id) : null;
    if (editor && !this.isDisabled) {
      // The editor may not be loaded yet (a new block): it takes the focus once it is.
      const at = target.kind === 'editor' ? target.at : undefined;
      void editor.componentOnReady().then(() => editor.setFocus(at ? { at } : undefined));
      return;
    }
    item.focus();
  }

  /** The focus enters the builder, or moves in it: the block it is in is selected; a session of the focus starts. */
  @Listen('focusin')
  focusInHandler(event: FocusEvent) {
    const id = this.blockOf(event.target);
    if (id !== undefined && id !== this.selectedId) {
      this.selectedId = id;
      this.toolbarStop = undefined;
    }
    if (!this.focusSession) {
      this.focusSession = { tree: this.doc.tree, value: this.doc.value, changed: false };
      this.kmFocus.emit();
    }
  }

  /**
   * Where the focus is going when it leaves an element of the builder: read by a drop that this focusout causes (the lists
   * hear it after this capture listener, and the focus is nowhere while they do).
   */
  @Listen('focusout', { capture: true })
  focusOutCaptureHandler(event: FocusEvent) {
    // Until the builder's own listener (below) hears the same event, after the lists.
    this.leavingTo = isElement(event.relatedTarget) ? event.relatedTarget : null;
  }

  /** The focus leaves the builder: `kmChange` when the user changed the value since it came, then `kmBlur`. */
  @Listen('focusout')
  focusOutHandler(event: FocusEvent) {
    this.leavingTo = null;
    const related = event.relatedTarget as Node | null;
    if (related && this.hostContainer.contains(related)) return;
    if (this.menu) this.closeMenu();
    // An element removed with the focus (a block deleted, the toolbar drawn again) or a block the list moved loses it without a
    // related target: the builder gives it back once it is drawn. Two frames later, the session ends if it did not.
    if (!related) {
      requestAnimationFrame(() => requestAnimationFrame(() => this.checkFocusLeft()));
      return;
    }
    this.endFocusSession();
  }

  private checkFocusLeft() {
    if (!this.focusSession || this.pendingFocus) return;
    const active = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
    if (!active || !this.hostContainer.contains(active)) this.endFocusSession();
  }

  private endFocusSession() {
    // The built-in confirmation does not stay open behind the focus (the host's own prompt is the host's).
    if (this.confirm) this.pendingPrompt?.dismiss();
    const session = this.focusSession;
    if (!session) return;
    this.focusSession = undefined;
    if (session.changed && session.tree !== this.doc.tree && session.value !== this.doc.value) this.kmChange.emit({ value: this.doc.value });
    this.kmBlur.emit();
  }

  //#endregion

  //#region EVENTS OF THE EDITORS AND LISTS

  /** Whether an event comes from inside the builder (an editor of one of its blocks), not from the builder itself. */
  private isInner(event: Event): boolean {
    const target = event.target;
    return target !== this.hostContainer && isElement(target) && this.owns(target);
  }

  /** The text of a block changed (the user typed in its editor): the tree follows, without drawing the builder again. */
  @Listen('kmInput')
  editorInputHandler(event: CustomEvent<ValueChangeDetail>) {
    if (!this.isInner(event)) return;
    event.stopPropagation();
    const editor = event.target as HTMLElement;
    const id = this.blockOf(editor);
    if (id === undefined || this.editorOf(id) !== editor) return;
    // The steps of typing in one block are one change of the history.
    const result = this.doc.apply({ op: 'setText', id, value: event.detail.value }, `text:${id}`);
    if (!result.ok) {
      console.warn(`[km-block-builder] ${result.error.message}`);
      return;
    }
    // The name of the block in its list follows its text (the list reads it when it tells a move).
    const block = indexTree(this.doc.tree).places.get(id)?.block;
    // Its accessible name too: the list sets it from data-label when its content changes, which was before this.
    const item = this.itemOf(id);
    if (block && item) {
      const name = this.blockName(block);
      item.setAttribute('data-label', name);
      item.setAttribute('aria-label', name);
    }
    this.userChanged();
  }

  /** The events of the editors that the builder emits as its own: they stop at the builder. */
  @Listen('kmChange')
  @Listen('kmFocus')
  @Listen('kmBlur')
  editorEventHandler(event: Event) {
    if (this.isInner(event)) event.stopPropagation();
  }

  /**
   * A list was put in a new order by the user (a drop, the keyboard): the block is moved in the tree. The list moved its items in
   * the DOM itself; they are put back in the order the builder drew last, so that Stencil's keyed diff, which takes the DOM to be
   * in the order it drew, moves them right (docs/adr/0008-block-builder.md, "Drag and drop").
   */
  private orderChangeHandler = (event: CustomEvent<OrderChange>) => {
    const list = event.currentTarget as HTMLElement;
    if (event.target !== list) return;
    event.stopPropagation();
    const parentId = list.getAttribute('data-parent') || null;
    const { places } = indexTree(this.doc.tree);
    const parent = parentId === null ? null : places.get(parentId)?.block;
    const siblings = parent ? (parent.kind === 'container' ? parent.children : []) : this.doc.tree.blocks;
    const { key, to } = event.detail;
    const focused = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
    const item = this.itemOf(key);
    // Where the focus goes after the drop. A drop with Space or Enter: the focus is still in the item, and stays on the block
    // (or its editor). A drop because the focus left the item (Tab, Alt+F10, a click elsewhere: the list drops it on
    // `focusout`, while the focus is nowhere): it goes where it was going, an element of the builder given back once the
    // builder is drawn (the move takes its block out of the page for a moment), or outside the builder, where it is left alone.
    const hasFocus = !!(focused && item?.contains(focused));
    const inEditor = hasFocus && focused !== item;
    const leavingTo = this.leavingTo;
    const target: FocusTarget | undefined = hasFocus
      ? inEditor
        ? { kind: 'editor', id: key }
        : { kind: 'block', id: key }
      : leavingTo && this.hostContainer.contains(leavingTo)
        ? { kind: 'element', element: leavingTo }
        : undefined;
    // Back to the order Stencil drew: the move is then the builder's, through the tree.
    restoreOrder(
      list,
      siblings.map(block => block.id),
    );
    const moved = !this.isLocked && places.has(key) && this.act({ op: 'move', id: key, parent: parentId, index: to }, target);
    if (!moved && hasFocus && focused?.isConnected) focused.focus();
  };

  /** Keys of the blocks and of their editors (see the readme, "Keyboard"). */
  @Listen('keydown')
  keyDownHandler(event: KeyboardEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !this.owns(target)) return;
    // ProseMirror prevents the default of Escape in its content, for nothing of its own: it is still the builder's.
    if (event.defaultPrevented && !(event.key === 'Escape' && target.classList.contains('km-editor__content'))) return;
    const id = this.blockOf(target);
    if (id === undefined) return;
    if (isToolbarShortcut(event) && !this.isLocked) {
      event.preventDefault();
      // A block picked up is dropped first (the focus leaves it): the toolbar is then the one of the place it is dropped at.
      if (target.classList.contains('--grabbed')) target.blur();
      this.focusTarget({ kind: 'button', id, action: this.toolbarStop ?? 'moveUp' });
      return;
    }
    if (target.classList.contains(BLOCK_CLASS)) {
      // A block picked up: the keys are its list's (in a row, Up and Down are not, and must not move the focus off it).
      if (target.classList.contains('--grabbed')) return;
      const step = blockKeyStep(event);
      if (step === undefined) return;
      event.preventDefault();
      const next = blockInOrder(this.doc.tree, id, step);
      if (next !== undefined) this.focusTarget({ kind: 'block', id: next });
      return;
    }
    if (target.classList.contains('km-editor__content') && this.editorOf(id)?.contains(target)) {
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const action = editorKeyAction(event, vertical ? caretEdge(target) : { top: false, bottom: false });
      if (action === undefined) return;
      if (action === 'block') {
        this.focusTarget({ kind: 'block', id });
        return;
      }
      const next = blockInOrder(this.doc.tree, id, action);
      if (next === undefined) return;
      event.preventDefault();
      const block = indexTree(this.doc.tree).places.get(next)?.block;
      this.focusTarget(block?.kind === 'text' ? { kind: 'editor', id: next, at: action < 0 ? 'end' : 'start' } : { kind: 'block', id: next });
    }
  }

  /**
   * A builder the user cannot change: Space and Enter on a block, and a click without a pointer (a game pad), do not pick it up.
   * Listened to before the lists hear them.
   */
  @Listen('keydown', { capture: true })
  lockedKeyDownHandler(event: KeyboardEvent) {
    if (this.isLocked && (event.key === ' ' || event.key === 'Enter') && this.isOwnItem(event.target)) event.stopPropagation();
  }

  @Listen('click', { capture: true })
  lockedClickHandler(event: MouseEvent) {
    if (this.isLocked && event.detail === 0 && this.isOwnItem(event.target)) event.stopPropagation();
  }

  /**
   * Puts back the blocks picked up with the keyboard in the lists of the builder (a lock while one is: its list would go on
   * moving it in the page, apart from the tree). Escape on the block is how ds-sortable cancels a pick-up; a drag of the
   * pointer stops with `drag` turned off.
   */
  private cancelPickUps() {
    for (const item of Array.from(this.hostContainer.querySelectorAll<HTMLElement>(`.${BLOCK_CLASS}.--grabbed`))) {
      if (this.owns(item)) item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }
  }

  private isOwnItem(target: EventTarget | null): boolean {
    return target instanceof HTMLElement && target.classList.contains(BLOCK_CLASS) && this.owns(target);
  }

  //#endregion

  //#region ACTIONS

  private placeOf(id: string) {
    return indexTree(this.doc.tree).places.get(id);
  }

  private moveBy(id: string, step: -1 | 1) {
    const place = this.placeOf(id);
    if (!place) return;
    const siblings = place.parent ? place.parent.children : this.doc.tree.blocks;
    const index = place.index + step;
    if (index < 0 || index >= siblings.length) return;
    this.act(
      { op: 'move', id, parent: place.parent?.id ?? null, index },
      { kind: 'button', id, action: step < 0 ? 'moveUp' : 'moveDown' },
      this.text(step < 0 ? 'blockMovedUp' : 'blockMovedDown', { label: this.blockName(place.block), index: index + 1, count: siblings.length }),
    );
  }

  private moveTo(id: string, parent: string | null, index: number, target: string) {
    const place = this.placeOf(id);
    if (place) this.act({ op: 'move', id, parent, index }, { kind: 'block', id }, this.text('blockMoved', { label: this.blockName(place.block), target }));
  }

  private duplicate(id: string) {
    const place = this.placeOf(id);
    if (!place || !this.act({ op: 'duplicate', id }, undefined, this.text('blockDuplicated', { label: this.blockName(place.block) }))) return;
    // The copy is right after the block.
    const parent = place.parent ? this.placeOf(place.parent.id)?.block : null;
    const siblings = parent?.kind === 'container' ? parent.children : this.doc.tree.blocks;
    const copy = siblings[place.index + 1];
    if (copy) this.pendingFocus = { kind: 'block', id: copy.id };
  }

  private remove(id: string) {
    const place = this.placeOf(id);
    if (!place) return;
    const neighbour = neighbourOf(this.doc.tree, id);
    this.act(
      { op: 'remove', id },
      neighbour === undefined ? { kind: 'inserter', parent: place.parent?.id ?? '' } : { kind: 'block', id: neighbour },
      this.text('blockDeleted', { label: this.blockName(place.block) }),
    );
  }

  private insert(type: string, parent: string | null, index: number) {
    const created = this.doc.model.createBlock(type);
    if (!created.ok) {
      console.warn(`[km-block-builder] ${created.error.message}`);
      return;
    }
    const { block } = created;
    this.act(
      { op: 'insert', parent, index, block },
      block.kind === 'text' ? { kind: 'editor', id: block.id, at: 'start' } : { kind: 'block', id: block.id },
      this.text('blockAdded', { label: this.typeName(type) }),
    );
  }

  private async transform(id: string, option: TransformOption) {
    const place = this.placeOf(id);
    if (!place) return;
    this.menu = undefined;
    const label = this.blockName(place.block);
    if (option.losses.length) {
      const answer = await this.confirmTransform(place.block, option);
      if (!answer.confirmed) {
        if (answer.refocus) this.focusTarget({ kind: 'block', id });
        return;
      }
    }
    // Locked while the user was asked: nothing is theirs to change any more (locking also dismisses the prompt).
    if (this.isLocked) return;
    // The content may have changed while the user was asked: the block is converted again, from what is there now.
    const block = this.placeOf(id)?.block;
    const converted = block ? this.doc.model.convert(block, option.type) : undefined;
    if (converted?.ok) this.act({ op: 'replace', id, block: converted.block }, { kind: 'block', id }, this.text('blockTransformed', { label, type: this.typeName(option.type) }));
  }

  /**
   * Asks the user to confirm a transform that loses content: `kmPrompt` first, which the host cancels to show its own; else the
   * built-in dialog. Resolves `confirmed` when the user confirms; else whether the focus goes back to the block (`refocus`: not
   * when the prompt was dismissed by a press or the focus elsewhere, or by locking the builder).
   */
  private confirmTransform(block: Block, option: TransformOption): Promise<{ confirmed: boolean; refocus: boolean }> {
    return new Promise(resolve => {
      this.pendingPrompt?.dismiss();
      const number = ++this.confirmCount;
      let settled = false;
      const settle = (confirmed: boolean, refocus: boolean) => {
        if (settled) return false;
        settled = true;
        if (this.pendingPrompt?.number === number) this.pendingPrompt = undefined;
        if (this.confirm?.number === number) {
          this.confirm = undefined;
          document.removeEventListener('pointerdown', this.confirmOutsidePointerDown, true);
        }
        resolve({ confirmed, refocus });
        return true;
      };
      const type = this.typeName(option.type);
      const detail: PromptDetail = {
        command: 'transform',
        label: this.text('blockTransformTo', { type }),
        fields: [],
        editing: false,
        conversion: {
          report: { from: block.type, to: option.type, lossless: false, losses: option.losses, applied: false },
          message: this.text('blockTransformLoss', { type }),
          losses: option.losses.map(loss => ({ ...loss, text: this.lossText(loss) })),
        },
        apply: () => settle(true, false),
        cancel: () => {
          settle(false, true);
        },
      };
      this.pendingPrompt = { number, dismiss: () => settle(false, false) };
      const event = this.kmPrompt.emit(detail) as CustomEvent<PromptDetail> | undefined;
      // The host shows its own: it answers through the detail.
      if (event?.defaultPrevented || settled) return;
      this.confirmToPlace = number;
      this.confirm = { detail, id: block.id, number };
      document.addEventListener('pointerdown', this.confirmOutsidePointerDown, true);
    });
  }

  /** A press outside the built-in confirmation dismisses it, without taking the focus from what was pressed. */
  private confirmOutsidePointerDown = (event: Event) => {
    if (this.confirm && !this.confirmDialog?.contains(event.target as Node)) this.pendingPrompt?.dismiss();
  };

  //#endregion

  //#region MENUS

  private openMenu(owner: string, label: string, entries: MenuEntry[]) {
    if (this.menu?.owner === owner) {
      this.closeMenu(true);
      return;
    }
    this.menu = { owner, label, entries };
    this.menuToPlace = true;
    document.addEventListener('pointerdown', this.outsidePointerDown, true);
  }

  /** Closes the menu; the focus goes back to its button when asked. */
  private closeMenu(focusButton = false) {
    const owner = this.menu?.owner;
    this.menu = undefined;
    document.removeEventListener('pointerdown', this.outsidePointerDown, true);
    if (focusButton && owner) this.menuButton(owner)?.focus();
  }

  private menuButton(owner: string): HTMLElement | null {
    return this.hostContainer.querySelector<HTMLElement>(`[data-menu-owner="${CSS.escape(owner)}"]`);
  }

  /** A press outside the menu and its button closes the menu. */
  private outsidePointerDown = (event: Event) => {
    const wrapper = this.menu ? this.menuButton(this.menu.owner)?.parentElement : null;
    if (!wrapper?.contains(event.target as Node)) this.closeMenu();
  };

  /** Once a menu is drawn: where it opens (below its button, or above), and the focus on its first entry. */
  private settleMenu() {
    if (!this.menuToPlace) return;
    this.menuToPlace = false;
    const menu = this.hostContainer.querySelector<HTMLElement>('.km-block-builder__menu');
    if (!menu?.parentElement) return;
    const anchor = menu.parentElement.getBoundingClientRect();
    const placement = placeMenu(anchor, window.visualViewport?.height ?? window.innerHeight, menu.scrollHeight);
    menu.style.maxHeight = `${placement.maxHeight}px`;
    menu.classList.toggle('km-block-builder__menu--above', placement.side === 'above');
    (menu.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? menu.querySelector<HTMLElement>('[role="menuitem"]'))?.focus();
  }

  private menuKeyDown = (event: KeyboardEvent) => {
    const menu = event.currentTarget as HTMLElement;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (event.key === 'Escape') {
      // The menu closes, nothing else: the page around does not hear the key.
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      this.closeMenu(true);
      return;
    }
    const next = rovingIndex(event, items.indexOf(event.target as HTMLElement), items.length, 'column');
    // The arrow keys of a menu are its own: neither the toolbar nor the blocks hear them.
    if (next !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      items[next]?.focus();
    }
  };

  /** The entries of the inserter of a place: the block types that fit there, or a line that says none does. */
  private insertEntries(parent: string | null, index: number): MenuEntry[] {
    const types = insertableTypes(this.doc.model, this.doc.tree, parent, index);
    if (!types.length) return [{ key: 'none', label: this.text('blockInsertNone'), disabled: true }];
    return types.map(type => ({ key: type, label: this.typeName(type), run: () => this.insert(type, parent, index) }));
  }

  private moveEntries(id: string): MenuEntry[] {
    const targets = moveTargetsOf(this.doc.model, this.doc.tree, id, this.naming());
    if (!targets.length) return [{ key: 'none', label: this.text('blockNoTarget'), disabled: true }];
    return targets.map(target => ({ key: target.parent ?? '', label: target.label, run: () => this.moveTo(id, target.parent, target.index, target.label) }));
  }

  private transformEntries(id: string, options: TransformOption[]): MenuEntry[] {
    if (!options.length) return [{ key: 'none', label: this.text('blockNoTransform'), disabled: true }];
    return options.map(option => ({ key: option.type, label: this.typeName(option.type), run: () => void this.transform(id, option) }));
  }

  //#endregion

  //#region CONFIRMATION

  /** Once the confirmation is drawn: it is placed near its block, inside the viewport, and its Cancel button gets the focus. */
  private settleConfirm() {
    const dialog = this.confirmDialog;
    if (this.confirmToPlace === undefined || !dialog || this.confirmToPlace !== this.confirm?.number) return;
    this.confirmToPlace = undefined;
    const box = this.itemOf(this.confirm.id)?.getBoundingClientRect();
    const visual = window.visualViewport;
    const viewport = visual
      ? { left: visual.offsetLeft, top: visual.offsetTop, width: visual.width, height: visual.height }
      : { left: 0, top: 0, width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
    const { left, top, width } = placePrompt(box && { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, viewport, { height: dialog.offsetHeight });
    dialog.style.left = `${Math.round(left)}px`;
    dialog.style.top = `${Math.round(top)}px`;
    dialog.style.width = `${Math.round(width)}px`;
    dialog.style.visibility = 'visible';
    dialog.querySelector<HTMLElement>('.km-prompt__button--cancel')?.focus({ preventScroll: true });
  }

  private renderConfirm() {
    const confirm = this.confirm;
    const conversion = confirm?.detail.conversion;
    if (!confirm || !conversion) return null;
    const { detail, number } = confirm;
    return (
      <form
        class="km-prompt km-block-builder__confirm"
        key={`confirm-${number}`}
        role="dialog"
        tabindex="-1"
        aria-label={detail.label}
        novalidate
        style={{ visibility: 'hidden' }}
        ref={element => (this.confirmDialog = element)}
        onSubmit={(event: Event) => {
          // The builder's own: not a submission of a form around the builder.
          event.preventDefault();
          event.stopPropagation();
          detail.apply({});
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          detail.cancel();
        }}
      >
        <div class="km-prompt__conversion">
          <p class="km-prompt__message">{conversion.message}</p>
          <ul class="km-prompt__losses">
            {conversion.losses.map(loss => (
              <li class="km-prompt__loss" key={`${loss.kind}:${loss.name}:${loss.fallback ?? ''}`}>
                <span class="km-prompt__count">{loss.count}</span> {loss.text}
              </li>
            ))}
          </ul>
        </div>
        <div class="km-prompt__actions">
          <button type="button" class="km-prompt__button km-prompt__button--cancel" onClick={() => detail.cancel()}>
            {resolveText(['cancel'], [this.labelTable() as LabelTable, STANDARD_LABELS], 'Cancel')}
          </button>
          <button type="submit" class="km-prompt__button km-prompt__button--apply">
            {this.text('blockTransformConfirm')}
          </button>
        </div>
      </form>
    );
  }

  //#endregion

  //#region RENDER

  private renderIcon(name: string) {
    return <span class={`km-block-builder__icon km-block-builder__icon--${name}`} aria-hidden="true"></span>;
  }

  /** The menu of a control, when it is the one open. */
  private renderMenu(owner: string) {
    const menu = this.menu;
    if (!menu || menu.owner !== owner) return null;
    return (
      <ul class="km-block-builder__menu" key="menu" role="menu" aria-label={menu.label} onKeyDown={this.menuKeyDown}>
        {menu.entries.map(entry => (
          <li key={entry.key} role="none">
            <button
              type="button"
              class="km-block-builder__menu-item"
              role="menuitem"
              tabindex="-1"
              aria-disabled={entry.disabled ? 'true' : undefined}
              onClick={() => {
                if (!entry.disabled) entry.run?.();
              }}
            >
              {entry.label}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  /** The "+" at the end of a list: it opens the menu of the block types that fit there. */
  private renderInserter(parent: ContainerBlock | null, count: number) {
    const parentKey = parent?.id ?? '';
    const owner = `insert:${parentKey}`;
    const full = isFull(this.doc.model, parent);
    const label = parent ? this.text('blockInsertIn', { label: placeName(this.doc.tree, parent.id, this.naming()) }) : this.text('blockInsert');
    return (
      <div class="km-block-builder__inserter" key={`inserter-${parentKey}`}>
        <button
          type="button"
          class="km-block-builder__insert"
          data-parent={parentKey}
          data-menu-owner={owner}
          aria-label={parent ? label : undefined}
          title={label}
          aria-haspopup="menu"
          aria-expanded={this.menu?.owner === owner ? 'true' : 'false'}
          aria-disabled={full ? 'true' : undefined}
          onClick={() => {
            if (!full) this.openMenu(owner, label, this.insertEntries(parent?.id ?? null, count));
          }}
        >
          {this.renderIcon('plus')}
          {!parent && <span class="km-block-builder__insert-label">{label}</span>}
        </button>
        {this.renderMenu(owner)}
      </div>
    );
  }

  /** A button of the block toolbar (a roving tabindex: one of them is in the Tab order). */
  private renderButton(action: string, label: string, icon: string, disabled: boolean, onClick: () => void, menuOwner?: string) {
    return (
      <button
        type="button"
        class="km-block-builder__button"
        key={action}
        data-action={action}
        data-menu-owner={menuOwner}
        tabindex={(this.toolbarStop ?? 'moveUp') === action ? '0' : '-1'}
        title={label}
        aria-label={label}
        aria-disabled={disabled ? 'true' : undefined}
        aria-haspopup={menuOwner ? 'menu' : undefined}
        aria-expanded={menuOwner ? (this.menu?.owner === menuOwner ? 'true' : 'false') : undefined}
        onFocus={() => (this.toolbarStop = action)}
        onClick={() => {
          if (!disabled) onClick();
        }}
      >
        {this.renderIcon(icon)}
        {menuOwner && this.renderIcon('angle-down')}
      </button>
    );
  }

  private toolbarKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('km-block-builder__button')) return;
    const toolbar = event.currentTarget as HTMLElement;
    const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>('.km-block-builder__button'));
    const id = this.blockOf(toolbar);
    if (event.key === 'Escape' && id !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      this.focusTarget({ kind: 'block', id });
      return;
    }
    if (event.key === 'ArrowDown' && target.getAttribute('aria-haspopup') === 'menu') {
      event.preventDefault();
      event.stopPropagation();
      if (target.getAttribute('aria-expanded') !== 'true') target.click();
      return;
    }
    const next = rovingIndex(event, buttons.indexOf(target), buttons.length, 'row', getComputedStyle(toolbar).direction === 'rtl');
    if (next === undefined) {
      // Up and Down are the keys of the blocks, not of the toolbar.
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus();
  };

  private renderToolbar(block: Block, parent: ContainerBlock | null, index: number, count: number) {
    const id = block.id;
    const parentId = parent?.id ?? null;
    const targets = this.doc.model.moveTargets(this.doc.tree, id);
    const options = block.kind === 'opaque' ? [] : transformOptions(this.doc.model, this.doc.tree, id);
    const menuButton = (action: string, labelKey: BlockBuilderLabelKey, icon: string, disabled: boolean, entries: () => MenuEntry[]) => {
      const owner = `${action}:${id}`;
      const label = this.text(labelKey);
      return (
        <div class="km-block-builder__menu-wrapper" key={`${action}-wrapper`}>
          {this.renderButton(action, label, icon, disabled, () => this.openMenu(owner, label, entries()), owner)}
          {this.renderMenu(owner)}
        </div>
      );
    };
    return (
      <div class="km-block-builder__toolbar" key="toolbar" role="toolbar" aria-label={this.text('blockToolbar')} onKeyDown={this.toolbarKeyDown}>
        {this.renderButton('moveUp', this.text('blockMoveUp'), 'angle-up', index === 0, () => this.moveBy(id, -1))}
        {this.renderButton('moveDown', this.text('blockMoveDown'), 'angle-down', index === count - 1, () => this.moveBy(id, 1))}
        {menuButton('moveTo', 'blockMoveTo', 'right-big', !targets.length, () => this.moveEntries(id))}
        {block.kind !== 'opaque' && menuButton('transform', 'blockTransform', 'arrows-cw', !options.length, () => this.transformEntries(id, options))}
        {this.renderButton('duplicate', this.text('blockDuplicate'), 'docs', false, () => this.duplicate(id))}
        {this.renderButton('delete', this.text('blockDelete'), 'trash', false, () => this.remove(id))}
        {menuButton('insertAfter', 'blockInsertAfter', 'plus', false, () => this.insertEntries(parentId, index + 1))}
      </div>
    );
  }

  private renderContext<B extends Block>(block: B, label: string): BlockRenderContext<B> {
    return {
      block,
      type: this.doc.model.registry.get(block.type),
      label,
      readonly: this.isLocked,
      text: (key, fallback) => resolveText([key], [this.labelTable() as LabelTable], fallback),
    };
  }

  private renderBody(block: Block, label: string): BlockRenderResult | BlockRenderResult[] {
    switch (block.kind) {
      case 'text':
        return (
          <km-editor
            key="editor"
            class="km-block-builder__editor"
            type={block.textType}
            value={block.value}
            label={label}
            readonly={!!this.readonly}
            disabled={this.isDisabled}
            labels={this.labels}
          ></km-editor>
        );
      case 'leaf':
        return (
          blockRenderer(block.type)?.leaf?.(this.renderContext(block, label)) ?? (
            <span class="km-block-builder__label" key="label">
              {label}
            </span>
          )
        );
      case 'container': {
        const list = (
          <div class="km-block-builder__children" key="children">
            {this.renderList(block, block.children)}
          </div>
        );
        const body = blockRenderer(block.type)?.container?.(this.renderContext(block, label), list) ?? list;
        return [
          <span class="km-block-builder__label" key="label">
            {label}
          </span>,
          body,
        ];
      }
      case 'opaque':
        // The source is text, never markup: a value is untrusted input (ADR 0007, "Notes for later tasks").
        return (
          <div class="km-block-builder__opaque" key="opaque">
            <p class="km-block-builder__opaque-title">{this.text('blockUnknown', { type: block.type })}</p>
            <p class="km-block-builder__opaque-hint">{this.text('blockUnknownHint')}</p>
            <pre class="km-block-builder__source">{block.source}</pre>
          </div>
        );
    }
  }

  private renderBlock(block: Block, parent: ContainerBlock | null, index: number, count: number) {
    const locked = this.isLocked;
    const name = this.blockName(block);
    const label = block.kind === 'opaque' ? name : this.typeName(block.type);
    const selected = this.selectedId === block.id;
    const extra = blockRenderer(block.type)?.classes?.(this.renderContext(block, label)) ?? [];
    const insertOwner = `before:${block.id}`;
    const insertLabel = this.text('blockInsertBefore', { label: name });
    return (
      <div
        key={block.id}
        class={{ [BLOCK_CLASS]: true, [`--${block.kind}`]: true, '--selected': selected, ...Object.fromEntries(extra.map(name => [name, true])) }}
        data-key={block.id}
        data-type={block.type}
        data-label={name}
        tabindex="0"
      >
        {!locked && (
          <div class="km-block-builder__insert-before" key="insert-before">
            <button
              type="button"
              class="km-block-builder__insert-button"
              tabindex="-1"
              data-menu-owner={insertOwner}
              aria-label={insertLabel}
              title={insertLabel}
              aria-haspopup="menu"
              aria-expanded={this.menu?.owner === insertOwner ? 'true' : 'false'}
              onClick={() => this.openMenu(insertOwner, insertLabel, this.insertEntries(parent?.id ?? null, index))}
            >
              {this.renderIcon('plus')}
            </button>
            {this.renderMenu(insertOwner)}
          </div>
        )}
        {!locked && <span class="km-block-builder__handle" key="handle" data-sortable-handle aria-hidden="true" title={this.text('blockHandle')}></span>}
        {selected && !locked && this.renderToolbar(block, parent, index, count)}
        <div class="km-block-builder__body" key="body">
          {this.renderBody(block, label)}
        </div>
      </div>
    );
  }

  /** The list of the blocks of a parent (`null`: the top level), and the "+" at its end. */
  private renderList(parent: ContainerBlock | null, blocks: readonly Block[]) {
    const locked = this.isLocked;
    const parentKey = parent?.id ?? '';
    const orientation = (parent && blockRenderer(parent.type)?.orientation) || 'vertical';
    const label = parent ? placeName(this.doc.tree, parent.id, this.naming()) : this.label || this.text('blockList');
    return [
      <ds-sortable
        key={`list-${parentKey}`}
        class={{ 'km-block-builder__list': true, [`km-block-builder__list--${orientation}`]: true }}
        data-parent={parentKey}
        drag={!locked}
        orientation={orientation}
        label={label}
        labels={this.texts().sortable}
        onOrderChange={this.orderChangeHandler}
      >
        {blocks.map((block, index) => this.renderBlock(block, parent, index, blocks.length))}
      </ds-sortable>,
      !locked && this.renderInserter(parent, blocks.length),
    ];
  }

  render() {
    const tree = this.doc.tree;
    const isDisabled = this.isDisabled;
    return (
      <Host
        class={{
          'km-block-builder': true,
          '--disabled': isDisabled,
          '--readonly': !!this.readonly && !isDisabled,
          '--empty': !tree.blocks.length,
          '--invalid': this.isValidityShown && !!this.required && !isDisabled && !this.readonly && this.doc.isEmpty,
        }}
      >
        {this.renderList(null, tree.blocks)}
        <div class="km-block-builder__status" key="status" aria-live="polite" aria-atomic="true">
          {this.announcement}
        </div>
        {this.renderConfirm()}
      </Host>
    );
  }

  //#endregion
}

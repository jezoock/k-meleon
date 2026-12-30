import { AttachInternals, Component, Element, Event, EventEmitter, Host, Listen, Method, Prop, State, Watch, h } from '@stencil/core';
// The lists of blocks are ds-sortable of dot-stash (drag and drop, keyboard moves and their announcements), built with k-meleon;
// the "/" menu is ds-suggestions, the list of an editable combobox, which the autocompletion of the editors uses too.
import 'dot-stash/components/ds-sortable.js';
import type { ContentLoss, EditorErrorDetail, EditorLabels, EditorPlugin, Entity, PromptDetail, ValueChangeDetail } from '../../core';
import { createBlockModel, getBlockTypeRegistry, registerBaseBlockTypes } from '../../core/blocks';
import type { Block, BlockDocumentJson, BlockModel, BlockOperation, BlockTree, BlockType, ContainerBlock, TextBlock } from '../../core/blocks';
import { PAGE_BLOCKS_EVENT } from '../../core/internal';
import type { PageBlocksDetail } from '../../core/internal';
import { isBaseBlockType } from '../../core/blocks/define';
import { onBlockTypeRegistered } from '../../core/blocks/registry';
import type { AttrSpec } from '../../core/schema';
import { getDefaultRegistry } from '../../default-registry';
import type { CaretContext, CaretSelection } from '../../engine';
import {
  checkValidity,
  getValidationMessage,
  getValidity,
  getValueMissingMessage,
  getWillValidate,
  reportValidity,
  resolveLabels,
  setCustomError,
  setCustomState,
  setFormValue,
  setValueMissing,
} from '../km-editor/form';
import { PLUGIN_EXPANDED_EVENT, portOf } from '../km-editor/port';
import { placePrompt } from '../km-editor/prompt';
import { STANDARD_LABELS, humanize, resolveText } from '../km-toolbar/labels';
import type { LabelTable } from '../km-toolbar/labels';
import { placeMenu } from '../km-toolbar/placement';
import { formatShortcut, isApplePlatform, toAriaKeyShortcut } from '../km-toolbar/shortcuts';
import { backspacePlan, createFrom, enterPlan } from './across';
import { behaviorOf } from './behaviors';
import { columnCountOperations, columnsOf, removeColumnOperations } from './columns';
import { BlockDocument } from './document';
import type { HistoryEntry, HistoryFocus } from './document';
import { caretEdge, restoreOrder } from './dom';
import { entitiesOfBlocks } from './entities';
import { blockKeyStep, editorKeyAction, historyKey, isPlainKey, isShiftOnly, isToolbarShortcut, rovingIndex } from './keys';
import { builderText, excerpt, sortableLabels, typeLabel, valueLabel } from './labels';
import type { BlockBuilderLabelKey } from './labels';
import { pageBlocksOf } from './page';
import { blockRenderer } from './renderers';
import type { BlockFileActions, BlockRenderContext, BlockRenderer, BlockRenderResult } from './renderers';
import { readSetting, settingFields } from './settings';
import type { SettingField } from './settings';
import { renderSettingsPanel } from './settings-panel';
import { foldedMatch } from '../../core/fold';
import { filterSlash, slashQuery, slashTypes } from './slash';
import { blockInOrder, indexTree, insertableTypes, isFull, moveTargetsOf, neighbourOf, offeredTypes, parseNames, placeName, transformOptions } from './structure';
import type { BlockPlace, Naming, Offered, TransformOption } from './structure';
import { drawnTree, leavingOf } from './stand-in';
import type { StandIn } from './stand-in';
import { Uploads, isImageFile, uploadedAttrs } from './upload';
import type { BlockUpload } from './upload';

/** The keys that write nothing on their own: they are not the first key of a text. */
const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'];

/** The custom state of a builder whose invalid state the user should see (`:state(user-invalid)`). */
const USER_INVALID_STATE = 'user-invalid';

/** The class of an item of a list: the element of a block. */
const BLOCK_CLASS = 'km-block-builder__block';

/** The width of a builder from which the settings of a block are a panel beside the blocks, not a sheet. */
const SIDE_PANEL_WIDTH = 640;

/** The width of a builder under which columns are one under the other (and moved with Up and Down). */
const STACK_WIDTH = 480;

let nextId = 0;

/** The field of the settings of `columns` that says how many columns it has: not an attribute. */
const COLUMN_COUNT = '@columns';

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

/** The menu that is open: the control it belongs to (`owner`), its name and its entries, and what makes them. */
interface OpenMenu {
  owner: string;
  label: string;
  entries: MenuEntry[];
  make(): MenuEntry[];
}

/** The confirmation of a transform that loses content, shown by the builder. */
interface OpenConfirm {
  detail: PromptDetail;
  id: string;
  number: number;
}

/** How many uploads are pending now. */
export interface BlockUploadDetail {
  pendingUploads: number;
}

/** What canUndo and canRedo say now. */
export interface BlockHistoryDetail {
  canUndo: boolean;
  canRedo: boolean;
}

/** An entry of the "/" menu: a block type, and whether its block takes the place of the block of the "/". */
interface SlashEntry {
  type: string;
  label: string;
  replace: boolean;
}

/** An option of the "/" menu, as ds-suggestions shows it: its entry is given back when it is chosen. */
interface SlashOption {
  id: string;
  label: string;
  highlight: [number, number][];
  entry: SlashEntry;
}

/** The "/" menu of a text block: what it offers, the text after "/", and the options that text keeps. */
interface SlashMenu {
  id: string;
  query: string;
  entries: readonly SlashEntry[];
  options: readonly SlashOption[];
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

/** The model of a builder: the block types of the page, with the base types where the page has none of their names. */
const builderModel = (): BlockModel => {
  const registry = getBlockTypeRegistry();
  registerBaseBlockTypes(registry);
  return createBlockModel({ registry });
};

/** Whether an element is a field of the builder or of an editor's prompt, whose keys (Mod-z) are its own. */
const isTextField = (element: Element): boolean => element.localName === 'textarea' || (element.localName === 'input' && (element as HTMLInputElement).type !== 'checkbox');

/**
 * A block builder: a page as a list of blocks (paragraphs and other text blocks, each edited by its own `<km-editor>`, and the
 * blocks of the block types of the page and the base ones: headings, lists, quotes, code, images, separators, columns), which the user adds, reorders (drag and drop, the keyboard, a toolbar), moves into and
 * out of containers ("Move to…"), duplicates, transforms and deletes; "/" in an empty block chooses its type, a panel holds the
 * settings of a block, and one history undoes and redoes every change. Its content is `value`, a string with each block between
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
  private readonly uid = `km-block-builder-${++nextId}`;
  private readonly apple = isApplePlatform();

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

  /**
   * The plugins of the host (`EditorPlugin`, docs/guides/plugins.md), given to the editor of every text block, those in
   * containers and those added later included: `builder.plugins = [mentions]`. As `<km-editor>.plugins`: a property only (no
   * attribute), before the plugins of the block's text type; a new array of the same plugin objects, in the same order, changes
   * nothing. One plugin object serves every block: what it keeps of an editor belongs in its `setup()`. Experimental in 0.5.0.
   * @experimental
   */
  @Prop() plugins: readonly EditorPlugin[] = [];

  /**
   * The block types the builder offers in "+", "/" and "Transform to…": a list of names, or the names separated by spaces
   * (`allowed-blocks="paragraph heading image"`). The types that only go in one of them come with it (`list-item` with `list`,
   * `column` with `columns`). Default: every registered type. The blocks a value already has are kept and edited whatever
   * their type.
   */
  @Prop() allowedBlocks?: readonly string[] | string;

  /**
   * The upload of the host, for the files the user picks, drops or pastes into an image: it stores the file and resolves
   * with the URL it is served at (or `{ url, alt, width, height }`); `signal` is aborted when the upload is cancelled or no
   * longer wanted. Only a URL `isSafeUrl()` accepts is kept, never a `data:` or `blob:` one. Without it, an image takes a
   * URL only.
   */
  @Prop() upload?: BlockUpload;

  /**
   * How many uploads of images are pending (read-only; `kmUploadChange` says when it changes). While one is, the builder is
   * invalid (`validity.customError`), so that a form is not submitted without the picture.
   */
  @Prop() get pendingUploads(): number {
    return this.uploads.pending;
  }

  /** Whether there is a change to undo (read-only; `kmHistoryChange` says when it changes). */
  @Prop() get canUndo(): boolean {
    return this.doc.canUndo;
  }

  /** Whether there is an undone change to redo (read-only). */
  @Prop() get canRedo(): boolean {
    return this.doc.canRedo;
  }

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
  /** `canUndo` and `canRedo`, as text: the history buttons are drawn again when it changes. */
  @State() historyState = 'false,false';
  /** The history button that is in the Tab order. */
  @State() historyStop: 'undo' | 'redo' = 'undo';
  /** A touch screen: the tools are docked at the bottom while the focus is in the builder. */
  @State() touch = false;
  /** The builder is wide enough for the settings panel beside the blocks. */
  @State() wide = false;
  /** The builder is narrow: columns are one under the other. */
  @State() narrow = false;
  /** The focus is in the builder. */
  @State() inSession = false;
  /** The "/" menu, if open. */
  @State() slash: SlashMenu | undefined;
  /** Whether the settings panel is open. */
  @State() settingsOpen = false;
  /** What is wrong with the fields of the settings panel, by block id and attribute. */
  @State() settingsErrors: Readonly<Record<string, string>> = {};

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
  /** How many focus moves wait for their element to be shown. */
  private focusWaiting = 0;
  /** The button a toolbar is being drawn for. */
  private toolbarAwaited: FocusTarget | undefined;
  /** Whether the menu that was just opened is to be placed and focused. */
  private menuToPlace = false;
  /** The focus is in the builder: the tree and value when it came, and whether the user changed something since. */
  private focusSession: { tree: BlockTree; value: string; changed: boolean } | undefined;
  private confirmCount = 0;
  private confirmToPlace: number | undefined;
  private confirmDialog: HTMLElement | undefined;
  /** The texts, resolved once for each `labels`. */
  private resolved: { from: EditorLabels | string; labels: EditorLabels; sortable: ReturnType<typeof sortableLabels> } | undefined;
  /** The last selection known in each editor, by block id: where an undo puts the caret back. */
  private selections = new Map<string, CaretSelection>();
  /** The editor that takes the keys of a new block until that block has its own (stand-in.ts). */
  private standIn: StandIn | undefined;
  /** The tree as drawn last: the one of the document, and a block a stand-in keeps on the page. */
  private drawn: BlockTree;
  /** The editors to bring in step with the tree once it is drawn: those of the blocks that are not the ones of `before`. */
  private pendingSync: { before: BlockTree; focus?: HistoryFocus } | undefined;
  /** The block whose "/" the user closed the menu of (Escape): it stays text. */
  private slashDismissed: string | undefined;
  /** The editor whose editable element has the ARIA attributes of the "/" menu (set through its port, as its plugins' are). */
  private slashOwner: HTMLElement | undefined;
  /** The list of the "/" menu, while it is drawn. */
  private slashList: HTMLDsSuggestionsElement | undefined;
  /** The id of the active option of the "/" menu (`activeChange`), for the `aria-activedescendant` of its editor. */
  private slashActive: string | null = null;
  /** The options of the "/" menu changed: its first option is made the active one once drawn (the best match). */
  private slashFirst = false;
  /** The block whose text type is being converted by its editor. */
  private converting: string | undefined;
  /** Where the settings panel takes the focus once it is drawn: a field, or its first (`''`). */
  private focusSettings: string | undefined;
  /** The uploads of images, by block: no part of the tree nor of its history. */
  private readonly uploads = new Uploads(() => {
    this.drawPending = true;
    this.revision++;
    // At once, not once drawn: a form submitted right now must find the builder as it is.
    this.syncUploads();
  });
  /** The count of pending uploads last told. */
  private toldUploads = 0;
  /** A submission was refused while an upload was pending: the invalid state shows until it ends. */
  private pendingRefused = false;
  /** The button of the body of a block that had the focus when the builder started to draw, and its block. */
  private heldAction: { element: Element; id: string } | undefined;
  /** The image block the file field is picking for. */
  private picking: string | undefined;
  /** How many undos and redos were made: the fields of the settings panel are drawn anew after each. */
  private epoch = 0;
  private pointerQuery: MediaQueryList | undefined;
  private resizeObserver: ResizeObserver | undefined;
  private stopListeningToTypes: (() => void) | undefined;
  private dockListening = false;
  /** Places the docked tools again when their height changes: the formatting toolbar draws after the builder. */
  private dockObserver: ResizeObserver | undefined;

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

  /** `pendingUploads` changed: an upload started, ended or was cancelled. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmUploadChange: EventEmitter<BlockUploadDetail>;

  /** `canUndo` or `canRedo` changed. */
  @Event({ bubbles: true, composed: true, cancelable: false }) kmHistoryChange: EventEmitter<BlockHistoryDetail>;

  //#region LIFECYCLE

  connectedCallback() {
    if (typeof matchMedia === 'function') {
      this.pointerQuery = matchMedia('(pointer: coarse)');
      this.pointerQuery.addEventListener?.('change', this.measure);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.measure());
      this.resizeObserver.observe(this.hostContainer);
    }
    this.measure();
    this.stopListeningToTypes = onBlockTypeRegistered(() => this.blockTypesChanged());
    // A type may have been registered while it was not listening: after a value was set on it, before it was in the page.
    this.blockTypesChanged();
  }

  /**
   * A type was registered (`registerBlockType()`): the blocks of it the value has are read again while the user has not
   * changed anything, the menu that is open offers it, and the builder is drawn again.
   */
  private blockTypesChanged() {
    const losses = this.doc.revive();
    if (losses) {
      if (this.focusSession) this.focusSession = { tree: this.doc.tree, value: this.doc.value, changed: false };
      this.updateFormState();
      this.reportLosses(losses);
    }
    if (this.menu) this.menu = { ...this.menu, entries: this.menu.make() };
    if (this.slash) this.slash = this.slashMenu(this.slash.id, this.slash.query, this.slashEntries(this.slash.id));
    this.revision++;
  }

  private measure = () => {
    this.touch = !!this.pointerQuery?.matches;
    const width = this.hostContainer.getBoundingClientRect().width;
    if (width > 0) {
      this.wide = width >= SIDE_PANEL_WIDTH;
      this.narrow = width < STACK_WIDTH;
    }
  };

  componentWillLoad() {
    this.updateFormState();
  }

  componentDidLoad() {
    this.loaded = true;
    const losses = this.pendingLosses;
    this.pendingLosses = undefined;
    if (losses) this.reportLosses(losses);
  }

  componentWillRender() {
    const active = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
    const id = active?.classList.contains('km-block-builder__action') ? this.blockOf(active) : undefined;
    // Kept until componentDidRender: Stencil may draw again before it calls it (it waits for the editors), the button gone.
    if (active && id !== undefined) this.heldAction = { element: active, id };
  }

  componentDidRender() {
    this.drawPending = false;
    this.syncNames();
    this.updateFormState();
    this.settleEditors();
    this.settleFormat();
    this.settleDock();
    this.settleMenu();
    this.settleConfirm();
    this.settleSettings();
    this.keepActionFocus();
    this.settleFocus();
    this.settleSlash();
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
    this.endStandIn();
    document.removeEventListener('pointerdown', this.outsidePointerDown, true);
    this.pointerQuery?.removeEventListener?.('change', this.measure);
    this.resizeObserver?.disconnect();
    this.stopListeningToTypes?.();
    this.listenDock(false);
    this.focusSession = undefined;
    this.inSession = false;
    this.menu = undefined;
    this.slash = undefined;
    this.pendingPrompt?.dismiss();
    this.uploads.clear();
  }

  /**
   * A button of a block that had the focus and went with this render ("Upload an image" as the upload starts, "Cancel
   * upload" as it fails or the builder is locked): the focus goes to the button in its place, else to the block. Without it
   * the focus would be nowhere, and the keyboard back at the top of the page.
   */
  private keepActionFocus() {
    const held = this.heldAction;
    this.heldAction = undefined;
    // What the change itself says of the focus comes first.
    if (!held || held.element.isConnected || this.pendingFocus) return;
    const active = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
    if (active && active !== document.body) return;
    const item = this.itemOf(held.id);
    if (!item) return;
    const next = ['cancel', 'retry', 'upload', 'source']
      .map(name => item.querySelector<HTMLElement>(`:scope > .km-block-builder__body [data-image-action="${name}"]`))
      .find(button => button !== null);
    this.pendingFocus = next ? { kind: 'element', element: next } : { kind: 'block', id: held.id };
  }

  @Watch('allowedBlocks')
  allowedBlocksWatcher() {
    this.menu = undefined;
    this.closeSlash();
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
    this.endStandIn();
    this.menu = undefined;
    this.closeSlash();
    this.slashDismissed = undefined;
    this.selections.clear();
    this.pendingSync = undefined;
    this.settingsErrors = {};
    this.epoch++;
    this.pendingPrompt?.dismiss();
    this.abortUploads();
    if (this.selectedId && !indexTree(this.doc.tree).places.has(this.selectedId)) this.selectedId = undefined;
    this.revision++;
    // A value from code is the one the focus session compares with from now on.
    if (this.focusSession) this.focusSession = { tree: this.doc.tree, value: this.doc.value, changed: false };
    this.updateFormState();
    this.syncHistory();
  }

  /** `kmHistoryChange` when what can be undone or redone changed. */
  private syncHistory() {
    const state = `${this.doc.canUndo},${this.doc.canRedo}`;
    if (state === this.historyState) return;
    this.historyState = state;
    if (this.loaded) this.kmHistoryChange.emit({ canUndo: this.doc.canUndo, canRedo: this.doc.canRedo });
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
  private act(
    operations: BlockOperation | readonly BlockOperation[],
    focus: FocusTarget | undefined,
    announcement?: string,
    history: { undo?: HistoryFocus; redo?: HistoryFocus; rejoin?: string } = {},
    // A change the user did not just make (the answer of an upload): what is open and where the focus is are left as they are.
    quiet = false,
  ): boolean {
    // Another change than typing: the editor that stands in for a new block gets its own content back first.
    if (!quiet) this.endStandIn();
    const before = this.doc.tree;
    const target = this.historyFocusOf(focus);
    const result = this.doc.apply(operations, undefined, { undo: history.undo ?? target, redo: history.redo ?? target, rejoin: history.rejoin });
    if (!result.ok) {
      console.warn(`[km-block-builder] ${result.error.message}`);
      return false;
    }
    if (result.tree === before) return false;
    if (!quiet) {
      this.menu = undefined;
      this.closeSlash();
    }
    this.pendingSync ??= { before };
    this.pendingSync.focus = history.redo;
    if (!quiet || focus) this.pendingFocus = focus;
    this.pruneUploads();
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
    this.syncHistory();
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

  //#region HISTORY

  private historyFocusOf(target: FocusTarget | undefined): HistoryFocus | undefined {
    if (!target || target.kind === 'element') return undefined;
    if (target.kind === 'inserter') return target;
    if (target.kind === 'button') return { kind: 'block', id: target.id };
    return { kind: target.kind, id: target.id };
  }

  /**
   * Undoes or redoes one change. `focus`: `move` takes the focus to the block concerned (a key, a click), `keep` leaves it where
   * it is (a history button used with the keyboard), `session` moves it only when it is in the builder (a method).
   */
  private travel(direction: 'undo' | 'redo', focus: 'move' | 'keep' | 'session'): boolean {
    // While an editor converts its text (its confirmation may be open), the history does not move under it.
    if (this.converting !== undefined) return false;
    this.endStandIn();
    const before = this.doc.tree;
    const entry = direction === 'undo' ? this.doc.undo() : this.doc.redo();
    if (!entry) return false;
    this.pendingPrompt?.dismiss();
    this.menu = undefined;
    this.closeSlash();
    this.slashDismissed = undefined;
    this.settingsErrors = {};
    this.epoch++;
    const target = entry[direction];
    const { places } = indexTree(this.doc.tree);
    const id = target && target.kind !== 'inserter' && places.has(target.id) ? target.id : undefined;
    // The name of the block concerned, as it is after the step, or as it was when the step takes it away.
    const block = target && target.kind !== 'inserter' ? (places.get(target.id)?.block ?? indexTree(before).places.get(target.id)?.block) : undefined;
    const tree = block && places.has(block.id) ? this.doc.tree : before;
    this.pendingSync = { before: this.pendingSync?.before ?? before, focus: target };
    if (id !== undefined) this.selectedId = id;
    else if (this.selectedId !== undefined && !places.has(this.selectedId)) this.selectedId = undefined;
    if (target && (focus === 'move' || (focus === 'session' && this.focusSession))) this.pendingFocus = target;
    // An answer that came after this step would be a new change: it would drop what was undone, with no way back to it.
    const aborted = this.uploads.abortPending();
    this.pruneUploads();
    this.drawPending = true;
    this.revision++;
    const key = direction === 'undo' ? 'blockUndone' : 'blockRedone';
    const told = block ? this.text(key, { label: this.blockName(block, tree) }) : this.text(direction === 'undo' ? 'blockUndoneAll' : 'blockRedoneAll');
    this.announce(aborted ? `${told} ${this.text('blockUploadCancelled')}` : told);
    this.userChanged();
    return true;
  }

  /**
   * Once drawn after a change: the editors of the text blocks that changed get the text of their block (Stencil sets `value` only
   * when it differs from what it set last, and typing sets nothing), and the editor the history goes back to, its selection.
   */
  private settleEditors() {
    const sync = this.pendingSync;
    if (!sync) return;
    this.pendingSync = undefined;
    const old = indexTree(sync.before).places;
    for (const { block } of indexTree(this.doc.tree).places.values()) {
      if (block.kind !== 'text' || old.get(block.id)?.block === block) continue;
      const editor = this.editorOf(block.id);
      if (!editor) continue;
      const selection = sync.focus?.kind === 'editor' && sync.focus.id === block.id ? sync.focus.selection : undefined;
      void editor.componentOnReady().then(() => {
        if (indexTree(this.doc.tree).places.get(block.id)?.block === block) portOf(editor)?.restore(block.value, selection);
      });
    }
  }

  //#endregion

  //#region METHODS

  /**
   * Undoes the last change of the blocks (a run of typing is one change); `false` when there is none. It emits `kmInput`, as
   * the change it takes back did, and works while the builder is `readonly` or disabled, as for `<km-editor>`.
   */
  @Method()
  async undo(): Promise<boolean> {
    return this.travel('undo', 'session');
  }

  /** Redoes the last change undone; `false` when there is none. */
  @Method()
  async redo(): Promise<boolean> {
    return this.travel('redo', 'session');
  }

  /** The content as JSON: `{ format: 'k-meleon/blocks', version: 1, blocks }` (docs/blocks.md, "The JSON form"), without ids. */
  @Method()
  async getDocument(): Promise<BlockDocumentJson> {
    return this.doc.toJSON();
  }

  /**
   * The linked entities of the whole page (`entity` atoms: the mentions an autocompletion inserted), in the order of the blocks
   * and of the text: `{ kind, id, label }`, as `<km-editor>.getEntities()`. Read from the value of each text block in its text
   * type (loaded if it is not yet), not from the editors. A block of a type the page does not have is not read, nor is one
   * whose text type cannot be loaded. Experimental in 0.5.0.
   * @experimental
   */
  @Method()
  async getEntities(): Promise<Entity[]> {
    return entitiesOfBlocks(this.doc.tree, getDefaultRegistry());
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
      this.endStandIn();
      this.menu = undefined;
      this.closeSlash();
      this.settingsOpen = false;
      this.abortUploads();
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
    // A value without the picture that is on its way is not the one the user means to submit.
    if (this.uploads.pending && !this.isLocked) setCustomError(this.internals, this.hostContainer, this.text('blockUploadPending'), anchor);
    else setValueMissing(this.internals, this.hostContainer, isMissing, this.labelTable().valueMissing || getValueMissingMessage(), anchor);
    const shown = this.showsInvalid();
    setCustomState(this.internals, USER_INVALID_STATE, shown);
    // Typing does not draw the builder again: the class follows here (the render sets it the same way).
    this.hostContainer.classList.toggle('--invalid', shown);
  }

  /** Whether the user should see that the builder is invalid: not for a pending upload until it stops a submission. */
  private showsInvalid(): boolean {
    if (this.isLocked) return false;
    return (this.isValidityShown && !!this.required && this.doc.isEmpty) || (this.pendingRefused && this.uploads.pending > 0);
  }

  formResetCallback() {
    this.userEdited = false;
    this.isValidityShown = false;
    this.pendingRefused = false;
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
    if (target !== this.hostContainer) return;
    this.isValidityShown = true;
    if (this.uploads.pending) {
      this.pendingRefused = true;
      this.updateFormState();
    }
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

  /** The block types the menus offer (`allowedBlocks`). */
  private offered(): Offered {
    return offeredTypes(this.doc.model, parseNames(this.allowedBlocks));
  }

  private typeOf(block: Block): BlockType | undefined {
    return this.doc.model.registry.get(block.type);
  }

  /** Whether the type of this name is the base one, not a type of the page under the same name. */
  private isBase(name: string): boolean {
    return isBaseBlockType(this.doc.model.registry.get(name));
  }

  private rendererFor(block: Block): BlockRenderer | undefined {
    return blockRenderer(block.type, this.typeOf(block));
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

  /** The name of a block: its type, and the start of its text; a column, its number among the columns. */
  private blockName(block: Block, tree: BlockTree = this.doc.tree): string {
    if (block.kind === 'opaque') return this.text('blockUnknown', { type: block.type });
    const type = this.typeName(block.type);
    const place = block.type === 'column' ? indexTree(tree).places.get(block.id) : undefined;
    const columns = place && this.columnOf(place);
    if (columns) {
      const all = columnsOf(columns);
      return this.text('blockColumnNumbered', { type, index: all.findIndex(column => column.id === block.id) + 1, count: all.length });
    }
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
    // An editor that stands in for a new block, and took its content, is that block's.
    if (this.standIn?.own && this.standIn.editor.contains(element)) return this.standIn.block;
    const item = element.closest<HTMLElement>(`.${BLOCK_CLASS}`);
    return item && this.owns(item) ? (item.getAttribute('data-key') ?? undefined) : undefined;
  }

  /** The editor that holds the text of a block: its own, or the one that stands in for it. */
  private editorOf(id: string): HTMLKmEditorElement | null {
    const standIn = this.standIn;
    if (standIn?.own && (id === standIn.block || id === standIn.home)) return id === standIn.block ? standIn.editor : null;
    return this.drawnEditorOf(id);
  }

  /** The editor a text block is drawn with (the one of its body, not one of a block in it). */
  private drawnEditorOf(id: string): HTMLKmEditorElement | null {
    return this.itemOf(id)?.querySelector<HTMLKmEditorElement>(':scope > .km-block-builder__body > km-editor') ?? null;
  }

  /** The toolbar of a block: on the block, or docked with the other tools on a touch screen. */
  private toolbarOf(id: string): HTMLElement | null {
    const toolbar = this.hostContainer.querySelector<HTMLElement>(`.km-block-builder__toolbar[data-block="${CSS.escape(id)}"]`);
    return toolbar && this.owns(toolbar) ? toolbar : null;
  }

  /** Into the toolbar of a block, on its stop: a toolbar keeps the focus on an unavailable button. */
  private focusToolbar(id: string) {
    const button = this.toolbarOf(id)?.querySelector<HTMLElement>(`[data-action="${this.toolbarStop ?? 'moveUp'}"]`);
    if (button) button.focus();
    else this.focusTarget({ kind: 'button', id, action: this.toolbarStop ?? 'moveUp' });
  }

  /** Moves the focus now when the element is there, else once the builder is drawn. */
  private focusTarget(target: FocusTarget) {
    if (!(target.kind === 'editor' && target.id === this.standIn?.block)) this.endStandIn();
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
    if (this.standIn && this.isDisabled) this.endStandIn();
    // Only the selected block has a toolbar, drawn a frame after it is selected: asked for a block just made (Alt+F10 right
    // after Enter), the builder draws it first. Once: a block that gets no toolbar takes the focus itself.
    if (target.kind === 'button' && this.toolbarAwaited !== target && !this.toolbarOf(target.id) && !this.touch && !this.isLocked) {
      this.toolbarAwaited = target;
      this.selectedId = target.id;
      this.revision++;
      return;
    }
    // The new block whose keys an editor takes: the content and the caret go with the focus.
    if (target.kind === 'editor' && this.standIn?.block === target.id) {
      this.handOver(this.standIn, target.at);
      return;
    }
    this.pendingFocus = undefined;
    if (target.kind === 'button') {
      // At an end, the focus goes from a move button to the other one (as the buttons of ds-sortable do).
      const other = target.action === 'moveUp' ? 'moveDown' : target.action === 'moveDown' ? 'moveUp' : undefined;
      for (const action of other ? [target.action, other] : [target.action]) {
        const button = this.toolbarOf(target.id)?.querySelector<HTMLElement>(`[data-action="${action}"]`);
        if (button && button.getAttribute('aria-disabled') !== 'true') {
          this.toolbarStop = action;
          button.focus();
          return;
        }
      }
    }
    const editor = target.kind === 'editor' ? this.editorOf(target.id) : null;
    if (editor && !this.isDisabled) {
      this.selectedId = target.id;
      // The editor may not be loaded yet (a new block): it takes the focus once it is.
      const at = target.kind === 'editor' ? target.at : undefined;
      this.focusWaiting++;
      void editor.componentOnReady().then(() =>
        this.whenShown(editor, () => {
          this.focusWaiting--;
          void editor.setFocus(at ? { at } : undefined);
        }),
      );
      return;
    }
    this.focusWaiting++;
    this.whenShown(item, () => {
      this.focusWaiting--;
      item.focus();
    });
  }

  /**
   * Runs once an element can take the focus: a list just drawn (a new list, quote or columns) is hidden until ds-sortable is
   * ready, a few frames later.
   */
  private whenShown(element: Element, run: () => void, frames = 60) {
    if (frames && element.isConnected && getComputedStyle(element).visibility === 'hidden') requestAnimationFrame(() => this.whenShown(element, run, frames - 1));
    else run();
  }

  /**
   * Enter took the caret to a new block, whose editor comes later: the editor that has the focus stands in for it
   * (stand-in.ts), and takes its content at the first key (`takeKeys()`).
   */
  private standInFor(editor: HTMLKmEditorElement, home: string, block: string, before: BlockTree) {
    this.standIn = { editor, home, block, leaving: leavingOf(before, this.doc.tree, home) };
  }

  /** The first key for the new block: the editor that stands in shows its content, with the caret there (at its start). */
  private takeKeys(selection: CaretSelection = { anchor: 0, head: 0 }) {
    const standIn = this.standIn;
    if (!standIn || standIn.own) return;
    const port = portOf(standIn.editor);
    const block = this.placeOf(standIn.block)?.block;
    if (!port || block?.kind !== 'text') return;
    standIn.own = port.carry();
    this.setLines(standIn.editor, standIn.block);
    port.restore(block.value, selection);
    // Where an undo of what is typed next puts the caret.
    this.selections.set(block.id, port.selection());
  }

  /** The editor of the new block can be there: once it can take the focus, it gets what was typed, the caret and the focus. */
  private handOver(standIn: StandIn, at: 'start' | 'end' | undefined) {
    const editor = this.drawnEditorOf(standIn.block);
    if (!editor) return;
    this.pendingFocus = undefined;
    this.selectedId = standIn.block;
    this.focusWaiting++;
    const run = () => {
      // Moving the focus would break a composition of an input method: once it ends.
      if (this.standIn === standIn && portOf(standIn.editor)?.composing()) {
        requestAnimationFrame(run);
        return;
      }
      this.focusWaiting--;
      if (this.standIn !== standIn) return;
      const port = portOf(editor);
      const carried = standIn.own && portOf(standIn.editor)?.carry();
      if (carried) port?.takeOver(carried);
      this.endStandIn();
      port?.focus(carried ? undefined : at);
    };
    void editor.componentOnReady().then(() => this.whenShown(editor, run));
  }

  /** The editor that stands in gets its own content back; what was typed is in the tree, for the editor of its block. */
  private endStandIn() {
    const standIn = this.standIn;
    if (!standIn) return;
    this.standIn = undefined;
    if (standIn.leaving || this.slash) this.revision++;
    if (!standIn.own) return;
    this.setLines(standIn.editor, standIn.home);
    const port = portOf(standIn.editor);
    port?.takeOver(standIn.own);
    const home = this.placeOf(standIn.home)?.block;
    if (home?.kind === 'text') port?.restore(home.value);
    const editor = this.drawnEditorOf(standIn.block);
    void editor?.componentOnReady().then(() => {
      const block = this.placeOf(standIn.block)?.block;
      if (block?.kind === 'text') portOf(editor)?.restore(block.value);
    });
  }

  /** The user points elsewhere, or the focus goes elsewhere, before the new block is drawn: it does not take the focus back. */
  private leaveStandIn() {
    if (this.pendingFocus?.kind === 'editor' && this.pendingFocus.id === this.standIn?.block) this.pendingFocus = undefined;
    this.endStandIn();
  }

  /**
   * The user points at a text, or at what a block holds, before the new block is drawn: the focus stays there. A control of a
   * toolbar does not take the focus and leaves it to the new block; a focus that does move says so (`focusin`, `focusout`).
   */
  @Listen('pointerdown', { capture: true })
  standInPointerHandler(event: PointerEvent) {
    const target = event.target;
    if (!isElement(target) || target.closest('km-toolbar, .km-block-builder__toolbar')) return;
    if (target.closest('.km-block-builder__body, .km-editor__content')) this.leaveStandIn();
  }

  /** An input method that starts without a key event: before it writes. */
  @Listen('compositionstart', { capture: true })
  standInCompositionHandler(event: CompositionEvent) {
    if (this.standIn?.editor.contains(event.target as Node)) this.takeKeys();
  }

  /** The focus enters the builder, or moves in it: the block it is in is selected; a session of the focus starts. */
  @Listen('focusin')
  focusInHandler(event: FocusEvent) {
    if (this.standIn && !this.standIn.editor.contains(event.target as Node)) this.leaveStandIn();
    const id = this.blockOf(event.target);
    if (id !== undefined && id !== this.selectedId) {
      this.selectedId = id;
      this.toolbarStop = undefined;
    }
    if (id !== undefined && isElement(event.target) && event.target.classList.contains('km-editor__content')) {
      const editor = this.editorOf(id);
      const selection = editor?.contains(event.target) ? portOf(editor)?.selection() : undefined;
      if (selection) this.selections.set(id, selection);
    }
    // The "/" menu is the one of its editor: the focus elsewhere closes it.
    if (this.slash && !(id === this.slash.id && isElement(event.target) && event.target.classList.contains('km-editor__content'))) this.closeSlash();
    if (!this.focusSession) {
      this.focusSession = { tree: this.doc.tree, value: this.doc.value, changed: false };
      this.inSession = true;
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
    if (related) this.leaveStandIn();
    if (this.menu) this.closeMenu();
    this.closeSlash();
    // An element removed with the focus (a block deleted, the toolbar drawn again) or a block the list moved loses it without a
    // related target: the builder gives it back once it is drawn. Two frames later, the session ends if it did not.
    if (!related) {
      requestAnimationFrame(() => requestAnimationFrame(() => this.checkFocusLeft()));
      return;
    }
    this.endFocusSession();
  }

  private checkFocusLeft() {
    if (!this.focusSession || this.pendingFocus || this.focusWaiting) return;
    const active = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
    if (!active || !this.hostContainer.contains(active)) this.endFocusSession();
  }

  private endFocusSession() {
    // The built-in confirmation does not stay open behind the focus (the host's own prompt is the host's).
    if (this.confirm) this.pendingPrompt?.dismiss();
    const session = this.focusSession;
    if (!session) return;
    this.focusSession = undefined;
    this.inSession = false;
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
    const editor = event.target as HTMLKmEditorElement;
    const id = this.blockOf(editor);
    if (id === undefined || this.editorOf(id) !== editor || this.converting === id) return;
    const previous = indexTree(this.doc.tree).places.get(id)?.block;
    if (previous?.kind !== 'text') return;
    const port = portOf(editor);
    const selection = port?.selection();
    const before = this.selections.get(id);
    // A run of typing is one step of the history: it ends where the user moved the caret, or typed over a selection.
    const last = this.doc.history.at(-1)?.redo;
    const typed = last?.kind === 'editor' && last.id === id ? last.selection : undefined;
    if (before && (before.anchor !== before.head || (typed && (typed.anchor !== before.anchor || typed.head !== before.head)))) this.doc.seal();
    const value = event.detail.value;
    // A command, a paste, a cut or a drop is a step of its own: what is typed next does not join it either.
    const merge = port?.isStep() ? undefined : `text:${id}`;
    const result = this.doc.apply({ op: 'setText', id, value }, merge, { undo: { kind: 'editor', id, selection: before }, redo: { kind: 'editor', id, selection } });
    if (!result.ok) {
      console.warn(`[km-block-builder] ${result.error.message}`);
      return;
    }
    if (selection) this.selections.set(id, selection);
    // Typed before the builder drew: its caret is where it is, not where the change before would put it back.
    if (this.pendingSync?.focus?.kind === 'editor' && this.pendingSync.focus.id === id) this.pendingSync.focus = { kind: 'editor', id };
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
    this.followSlash(id, port?.caret().line, previous.value.length < value.length);
  }

  /** The selection of an editor moved: where an undo of what is typed next puts it back. */
  @Listen('kmSelectionChange')
  editorSelectionHandler(event: CustomEvent<{ selection: CaretSelection }>) {
    if (!this.isInner(event)) return;
    const id = this.blockOf(event.target);
    if (id === undefined || this.editorOf(id) !== event.target) return;
    const { anchor, head } = event.detail.selection;
    this.selections.set(id, { anchor, head });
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
    const moved = !this.isLocked && places.has(key) && this.act({ op: 'move', id: key, parent: parentId, index: to }, target, undefined, this.both({ kind: 'block', id: key }));
    if (!moved && hasFocus && focused?.isConnected) focused.focus();
  };

  /**
   * The keys the builder takes before the editors and the toolbars hear them: its history (Mod-z, Mod-Shift-z, Mod-y), Alt+F10
   * from an editor, the "/" menu, and Enter and Backspace across blocks.
   */
  @Listen('keydown', { capture: true })
  firstKeyDownHandler(event: KeyboardEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !this.owns(target)) return;
    if (this.standIn?.editor.contains(target) && !MODIFIER_KEYS.includes(event.key)) this.takeKeys();
    const history = historyKey(event, this.apple);
    if (history) {
      // A text field has its own history; a builder that cannot be changed takes nothing.
      if (this.isLocked || isTextField(target) || target.classList.contains('--grabbed')) return;
      // Always taken, also with nothing left: the editor must not undo what the history of the builder put there.
      event.preventDefault();
      event.stopPropagation();
      this.travel(history, target.hasAttribute('data-history') ? 'keep' : 'move');
      return;
    }
    const id = this.blockOf(target);
    if (isToolbarShortcut(event) && !this.isLocked) {
      // From a toolbar of the builder to the other: the block toolbar, the formatting toolbar.
      const format = this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__bar > km-toolbar');
      if (format?.contains(target) && this.selectedId !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        this.focusToolbar(this.selectedId);
        return;
      }
      if (target.closest('.km-block-builder__toolbar')) {
        const button = format?.querySelector<HTMLElement>('[data-km-item][tabindex="0"]');
        if (button && !format?.hasAttribute('hidden')) {
          event.preventDefault();
          event.stopPropagation();
          button.focus();
        }
        return;
      }
    }
    if (id === undefined || !target.classList.contains('km-editor__content') || !this.editorOf(id)?.contains(target)) return;
    if (isToolbarShortcut(event) && !this.isLocked) {
      // Before the formatting toolbar, which would take it: the toolbar of the block first.
      event.preventDefault();
      event.stopPropagation();
      this.focusToolbar(id);
      return;
    }
    if (this.isLocked || event.isComposing || event.keyCode === 229) return;
    if (this.slash?.id === id && this.slashKey(event)) return;
    // A list a plugin of the editor shows (an autocompletion) takes its keys before the builder takes them across blocks, here
    // and in the bubbling phase: Enter chooses in it (no split), Escape closes it (the block keeps the focus), the arrows move in
    // it (not to the next block). The editor asks its plugins at once; a key one takes goes no further.
    const port = portOf(this.editorOf(id) as HTMLElement);
    if (port?.pluginKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // A heading holds one line: Shift-Enter does there what Enter does.
    const takes = isPlainKey(event) ? event.key === 'Enter' || event.key === 'Backspace' : event.key === 'Enter' && isShiftOnly(event) && this.isSingleLine(id);
    if (takes && this.across(id, event.key as 'Enter' | 'Backspace')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /**
   * What the keys of the history and across blocks say without a key event: "Undo" of a context menu, and Enter and Backspace of
   * an on-screen keyboard that sends no key.
   */
  @Listen('beforeinput', { capture: true })
  beforeInputHandler(event: InputEvent) {
    const target = event.target;
    if (this.isLocked || !(target instanceof HTMLElement) || !target.classList.contains('km-editor__content') || !this.owns(target)) return;
    // Text that comes without a key (dictation, a suggestion of an on-screen keyboard).
    if (this.standIn?.editor.contains(target) && !this.standIn.own) {
      this.takeKeys();
      // The browser may have chosen where the text goes before the content changed (WebKit): the editor types it.
      if (event.inputType === 'insertText' && event.data && event.cancelable) {
        event.preventDefault();
        portOf(this.standIn.editor)?.type(event.data);
        return;
      }
    }
    let taken = false;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      this.travel(event.inputType === 'historyUndo' ? 'undo' : 'redo', 'move');
      taken = true;
    } else if (!event.isComposing && ['insertParagraph', 'insertLineBreak', 'deleteContentBackward'].includes(event.inputType)) {
      const id = this.blockOf(target);
      // Enter of an on-screen keyboard that sends no key, while a plugin shows a list: the editor's, which tells it to its plugins.
      const editor = id === undefined ? undefined : this.editorOf(id);
      if (event.inputType !== 'deleteContentBackward' && editor && portOf(editor)?.pluginExpanded()) return;
      // A line break is the editor's, but for a block of one line, where it is Enter.
      taken =
        id !== undefined &&
        !!this.editorOf(id)?.contains(target) &&
        (event.inputType !== 'insertLineBreak' || this.isSingleLine(id)) &&
        this.across(id, event.inputType === 'deleteContentBackward' ? 'Backspace' : 'Enter');
    }
    if (taken) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /** Tells the editor that holds the text of a block whether it is one line, for what is pasted or dropped there. */
  private setLines(editor: HTMLKmEditorElement, id: string) {
    if (this.isSingleLine(id)) editor.setAttribute('data-km-lines', 'one');
    else editor.removeAttribute('data-km-lines');
  }

  /** Whether the text of a block is one line (a heading). */
  private isSingleLine(id: string): boolean {
    const block = this.placeOf(id)?.block;
    return !!block && !!behaviorOf(this.typeOf(block)).singleLine;
  }

  /** Enter or Backspace in the editor of a text block: `true` when the builder took it (at an end of the block, or a split). */
  private across(id: string, key: 'Enter' | 'Backspace'): boolean {
    const editor = this.editorOf(id);
    const caret = editor ? portOf(editor)?.caret() : undefined;
    if (!editor || !caret) return false;
    // The editor that stands in for this block, when the block has none yet: the keys go on in it (stand-in.ts).
    const standing = this.standIn?.own && this.standIn.block === id ? this.standIn : undefined;
    const home = standing?.home ?? id;
    const before = this.doc.tree;
    const here: HistoryFocus = { kind: 'editor', id, selection: caret.selection };
    if (key === 'Enter') {
      const plan = enterPlan(
        this.doc.model,
        this.doc.tree,
        id,
        caret,
        this.offered(),
        () => portOf(editor)?.split(),
        text => portOf(editor)?.write(text),
      );
      if (plan === 'nothing') return true;
      if (!plan) return false;
      const block = indexTree(this.doc.tree).places.get(id)?.block as TextBlock;
      const told = plan.splits ? this.text('blockSplit', { label: this.blockName(block) }) : this.text('blockAdded', { label: this.typeName(plan.block.type) });
      // An empty block put before: the caret is where it was, after an undo and a redo too.
      const target: FocusTarget = plan.stays ? { kind: 'editor', id } : { kind: 'editor', id: plan.block.id, at: 'start' };
      const split = this.act(plan.operation, target, told, {
        undo: here,
        redo: plan.stays ? here : { kind: 'editor', id: plan.block.id },
        rejoin: plan.stays ? id : plan.splits ? plan.block.id : undefined,
      });
      if (!split) return false;
      // The editor shows the first part at once, not once drawn.
      const first = indexTree(this.doc.tree).places.get(id)?.block;
      if (plan.splits && !standing && first?.kind === 'text') portOf(editor)?.restore(first.value, { anchor: Number.MAX_SAFE_INTEGER, head: Number.MAX_SAFE_INTEGER });
      // The block that takes the caret: the keys typed before its editor is there are for it, so this editor stands in.
      const next = plan.stays ? (standing ? block : undefined) : (plan.block as TextBlock);
      if (next && next.textType === block.textType && this.placeOf(next.id)) {
        this.standInFor(standing?.editor ?? editor, home, next.id, before);
        if (standing) {
          this.standIn.leaving ??= standing.leaving;
          this.takeKeys();
        }
      }
      return true;
    }
    // Backspace in the editor that stands in, when the builder takes it (else it stays the editor's): the editor has its own
    // content back before anything is done with it.
    if (standing) {
      if (!caret.atFreeStart || !(this.splitToRejoin(id) || this.backspacePlanOf(editor, id, caret))) return false;
      this.endStandIn();
    }
    const done = this.backspace(editor, id, caret, here);
    if (done) this.followCaret(editor, home, before);
    return done;
  }

  /**
   * After a Backspace, or a block chosen in the "/" menu, the focus goes at once where the caret goes, not once drawn: the
   * editor the key was pressed in may go with the render, and the keys typed until then with it. A text that has no editor yet
   * (the paragraph that takes the place of a list, the block chosen) has this one stand in for it. `home` is the block the
   * editor is drawn in.
   */
  private followCaret(editor: HTMLKmEditorElement, home: string, before: BlockTree) {
    const target = this.pendingFocus;
    if (target?.kind !== 'editor') return;
    const block = this.placeOf(target.id)?.block;
    if (block?.kind !== 'text') return;
    const redo = this.pendingSync?.focus;
    const selection = redo?.kind === 'editor' && redo.id === block.id ? redo.selection : undefined;
    const end = { anchor: Number.MAX_SAFE_INTEGER, head: Number.MAX_SAFE_INTEGER };
    const there = this.drawnEditorOf(block.id);
    const port = there?.querySelector('.km-editor__content') ? portOf(there) : undefined;
    const start = { anchor: 0, head: 0 };
    if (port) {
      this.pendingFocus = undefined;
      // The caret where the change puts it, else at the end or the start the target says.
      port.restore(block.value, selection ?? (target.at === 'start' ? start : end));
      port.focus();
      return;
    }
    // Only an editor of the same text type can write what goes there.
    const own = indexTree(before).places.get(home)?.block;
    if (own?.kind !== 'text' || own.textType !== block.textType) return;
    this.standInFor(editor, home, block.id, before);
    this.takeKeys(selection ?? (target.at === 'start' ? start : end));
  }

  private backspacePlanOf(editor: HTMLKmEditorElement, id: string, caret: CaretContext) {
    return backspacePlan(this.doc.model, this.doc.tree, id, caret, this.offered(), text => portOf(editor)?.write(text));
  }

  /** Backspace at the start of a text block: `true` when the builder took it. */
  private backspace(editor: HTMLKmEditorElement, id: string, caret: CaretContext, here: HistoryFocus): boolean {
    if (caret.atFreeStart && this.rejoin(id)) return true;
    const plan = this.backspacePlanOf(editor, id, caret);
    if (!plan) return false;
    // The end of the block before, or the start of the one after.
    const toward = ({ previous, next }: { previous?: Block; next?: Block }): FocusTarget => {
      const block = (previous ?? next) as Block;
      return block.kind === 'text' ? { kind: 'editor', id: block.id, at: previous ? 'end' : 'start' } : { kind: 'block', id: block.id };
    };
    if (plan.kind === 'move') {
      this.focusTarget(toward(plan));
      return true;
    }
    const block = indexTree(this.doc.tree).places.get(id)?.block as Block;
    if (plan.kind === 'unwrap') {
      const container = indexTree(this.doc.tree).places.get(id)?.parent as ContainerBlock;
      const label = this.text('blockTransformed', { label: this.blockName(container), type: this.typeName(plan.block.type) });
      this.act(plan.operation, { kind: 'editor', id: plan.block.id, at: 'start' }, label, { undo: here, redo: { kind: 'editor', id: plan.block.id } });
      return true;
    }
    if (plan.kind === 'delete') {
      const target = toward(plan);
      this.act(plan.operation, target, this.text('blockDeleted', { label: this.blockName(block) }), { undo: here });
      return true;
    }
    this.join(plan.block, plan.into, here);
    return true;
  }

  /** The split that Backspace at the start of a block would take back: the last change, when it is one that gave the block. */
  private splitToRejoin(id: string): HistoryEntry | undefined {
    const last = this.doc.history.at(-1);
    return last?.rejoin === id && last.tree === this.doc.tree && last.undo?.kind === 'editor' ? last : undefined;
  }

  /**
   * Backspace right after a split, at the start of the part the caret went to: the split is taken back, as a change of its own,
   * so that the text is exactly what it was, with the spaces and line breaks the two parts could not keep. `false` when the
   * last change is not such a split.
   */
  private rejoin(id: string): boolean {
    const last = this.splitToRejoin(id);
    if (last?.undo?.kind !== 'editor') return false;
    const block = this.placeOf(id)?.block as Block;
    return this.act(last.inverse, { kind: 'editor', id: last.undo.id }, this.text('blockJoined', { label: this.blockName(block) }), { undo: last.redo, redo: last.undo });
  }

  /** Joins the text of a block to the one before it, when its editor can hold both as they are; else only the focus moves. */
  private join(block: TextBlock, into: TextBlock, here: HistoryFocus) {
    const editor = this.editorOf(into.id);
    const joined = editor ? portOf(editor)?.join(block.value) : undefined;
    if (!joined) {
      this.focusTarget({ kind: 'editor', id: into.id, at: 'end' });
      return;
    }
    const redo: HistoryFocus = { kind: 'editor', id: into.id, selection: joined.selection };
    this.act(
      [
        { op: 'setText', id: into.id, value: joined.value },
        { op: 'remove', id: block.id },
      ],
      { kind: 'editor', id: into.id },
      this.text('blockJoined', { label: this.blockName(block) }),
      { undo: here, redo },
    );
  }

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
    if (target.classList.contains('km-block-builder__action') && event.key === 'Escape') {
      event.preventDefault();
      this.focusTarget({ kind: 'block', id });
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

  /** The same place for the focus after an undo and after a redo. */
  private both(focus: HistoryFocus): { undo: HistoryFocus; redo: HistoryFocus } {
    return { undo: focus, redo: focus };
  }

  /**
   * Where a step before or after goes, for a block of `parent`: up or down, or towards a side of the screen in a row (columns
   * side by side, the other way round from right to left).
   */
  private wayOf(parent: ContainerBlock | null, step: -1 | 1): 'Up' | 'Down' | 'Left' | 'Right' {
    if (!parent || this.narrow || this.rendererFor(parent)?.orientation !== 'horizontal') return step < 0 ? 'Up' : 'Down';
    return step < 0 === (getComputedStyle(this.hostContainer).direction !== 'rtl') ? 'Left' : 'Right';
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
      this.text(`blockMoved${this.wayOf(place.parent, step)}`, { label: this.blockName(place.block), index: index + 1, count: siblings.length }),
    );
  }

  private moveTo(id: string, parent: string | null, index: number, target: string) {
    const place = this.placeOf(id);
    if (place) this.act({ op: 'move', id, parent, index }, { kind: 'block', id }, this.text('blockMoved', { label: this.blockName(place.block), target }));
  }

  private duplicate(id: string) {
    const place = this.placeOf(id);
    if (!place || !this.act({ op: 'duplicate', id }, undefined, this.text('blockDuplicated', { label: this.blockName(place.block) }), this.both({ kind: 'block', id }))) return;
    // The copy is right after the block.
    const parent = place.parent ? this.placeOf(place.parent.id)?.block : null;
    const siblings = parent?.kind === 'container' ? parent.children : this.doc.tree.blocks;
    const copy = siblings[place.index + 1];
    if (!copy) return;
    this.pendingFocus = { kind: 'block', id: copy.id };
    const entry = this.doc.history.at(-1);
    if (entry) entry.redo = this.pendingFocus;
  }

  /** The `columns` block a block is a column of, when both are the base ones: its columns go and keep their blocks. */
  private columnOf(place: BlockPlace): ContainerBlock | undefined {
    const { block, parent } = place;
    return block.type === 'column' && parent?.type === 'columns' && this.isBase('column') && this.isBase('columns') ? parent : undefined;
  }

  /**
   * What "Delete" does to a block: the operations, and the column its content moves to when it is a column (which goes, its
   * blocks stay). `undefined` when there is nothing it can do.
   */
  private removalOf(id: string): { operations: BlockOperation[]; into?: string } | undefined {
    const place = this.placeOf(id);
    if (!place) return undefined;
    const columns = this.columnOf(place);
    return columns ? removeColumnOperations(columns, id) : { operations: [{ op: 'remove', id }] };
  }

  private remove(id: string) {
    const place = this.placeOf(id);
    const removal = this.removalOf(id);
    if (!place || !removal) return;
    const neighbour = removal.into ?? neighbourOf(this.doc.tree, id);
    this.act(
      removal.operations,
      neighbour === undefined ? { kind: 'inserter', parent: place.parent?.id ?? '' } : { kind: 'block', id: neighbour },
      this.text('blockDeleted', { label: this.blockName(place.block) }),
      { undo: { kind: 'block', id } },
    );
  }

  /**
   * Where the focus goes on a new block: its editor, the first text in it for a list, a quote or a container of the page,
   * else the block (what is typed there would be lost).
   */
  private focusOfNew(block: Block): FocusTarget {
    let text: Block | undefined = block;
    while (text?.kind === 'container' && (behaviorOf(this.typeOf(text)).focusInside || !isBaseBlockType(this.typeOf(text)))) text = text.children[0];
    return text?.kind === 'text' ? { kind: 'editor', id: text.id, at: 'start' } : { kind: 'block', id: block.id };
  }

  private setColumnCount(id: string, count: number) {
    const block = this.placeOf(id)?.block;
    if (block?.kind !== 'container' || this.isLocked) return;
    const operations = columnCountOperations(this.doc.model, block, count);
    if (operations) this.act(operations, undefined, this.text('blockColumnsChanged', { label: this.blockName(block), count }), this.both({ kind: 'block', id }));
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
      this.focusOfNew(block),
      this.text('blockAdded', { label: this.typeName(type) }),
      // Undone: back to the block the user was on, else to the "+" of the list.
      { undo: this.selectedId !== undefined && this.placeOf(this.selectedId) ? { kind: 'block', id: this.selectedId } : { kind: 'inserter', parent: parent ?? '' } },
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

  private openMenu(owner: string, label: string, make: () => MenuEntry[]) {
    if (this.menu?.owner === owner) {
      this.closeMenu(true);
      return;
    }
    this.menu = { owner, label, entries: make(), make };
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
    const bar = menu.closest<HTMLElement>('.km-block-builder__bar.--docked');
    if (bar) {
      // In the docked tools, which scroll sideways: fixed above them, as wide as the screen, so that nothing cuts it.
      const top = bar.getBoundingClientRect().top;
      menu.style.insetBlockEnd = `${Math.max(0, window.innerHeight - top)}px`;
      menu.style.maxHeight = `${Math.max(120, top - (window.visualViewport?.offsetTop ?? 0) - 8)}px`;
      menu.classList.add('km-block-builder__menu--docked');
    } else {
      const anchor = menu.parentElement.getBoundingClientRect();
      const placement = placeMenu(anchor, window.visualViewport?.height ?? window.innerHeight, menu.scrollHeight);
      menu.style.maxHeight = `${placement.maxHeight}px`;
      menu.classList.toggle('km-block-builder__menu--above', placement.side === 'above');
    }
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
    const types = insertableTypes(this.doc.model, this.doc.tree, parent, index, this.offered());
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

  //#region SLASH MENU

  /** The entries of the "/" menu that the text typed after "/" keeps. */
  private slashOptions(): readonly SlashOption[] {
    return this.slash?.options ?? [];
  }

  /** The "/" menu of a block for a filter: the options it keeps, with the part of their label that matches it. */
  private slashMenu(id: string, query: string, entries: readonly SlashEntry[]): SlashMenu {
    const options = filterSlash(entries, query).map(entry => {
      const match = foldedMatch(entry.label, query);
      return { id: `${this.uid}-slash-${entry.type}`, label: entry.label, highlight: match ? [match] : [], entry };
    });
    this.slashFirst = true;
    return { id, query, entries, options };
  }

  /**
   * After the text of a block changed: the "/" menu opens when "/" is typed in an empty block, follows the filter, and closes
   * when the text is no longer one that starts with "/". Not while a plugin of the editor shows a list of its own (an
   * autocompletion): one list at a time is the editor's.
   */
  private followSlash(id: string, line: string | undefined, grew: boolean) {
    const query = slashQuery(line);
    if (query === undefined) {
      if (this.slash?.id === id) this.closeSlash();
      if (this.slashDismissed === id) this.slashDismissed = undefined;
      return;
    }
    let menu = this.slash?.id === id ? this.slash : undefined;
    if (!menu) {
      // Not in code: "/" is content there, and Enter is never taken.
      const block = this.placeOf(id)?.block;
      if (!block || behaviorOf(this.typeOf(block)).keepsEnter) return;
      // Only "/" itself, typed: not a text that is left starting with "/" once something is deleted.
      if (query !== '' || !grew || this.slashDismissed === id) return;
      const editor = this.editorOf(id);
      if (editor && portOf(editor)?.pluginExpanded()) return;
      menu = { id, query, entries: this.slashEntries(id), options: [] };
    }
    if (menu.query !== query || !menu.options.length) this.slash = this.slashMenu(id, query, menu.entries);
  }

  private slashEntries(id: string): SlashEntry[] {
    return slashTypes(this.doc.model, this.doc.tree, id, this.offered()).map(entry => ({ ...entry, label: this.typeName(entry.type) }));
  }

  private closeSlash() {
    if (!this.slash) return;
    this.slash = undefined;
    this.slashActive = null;
    this.syncSlashOwner(undefined);
  }

  /** A plugin of the editor of a text block reads the page (`characterNames()`): the text blocks of its text type. */
  @Listen(PAGE_BLOCKS_EVENT)
  pageBlocksHandler(event: CustomEvent<PageBlocksDetail>) {
    if (!this.isInner(event)) return;
    const id = this.blockOf(event.target);
    if (id === undefined || this.editorOf(id) !== event.target) return;
    event.stopPropagation();
    event.detail.page = pageBlocksOf(this.doc.tree, id, event.detail.textType, getDefaultRegistry());
  }

  /** A plugin of an editor opened a list (an autocompletion): the "/" menu of its block closes. */
  @Listen(PLUGIN_EXPANDED_EVENT)
  pluginExpandedHandler(event: CustomEvent<{ expanded: boolean }>) {
    if (!this.isInner(event)) return;
    event.stopPropagation();
    const id = this.blockOf(event.target);
    if (event.detail.expanded && id !== undefined && this.slash?.id === id) this.closeSlash();
  }

  /**
   * The keys of the "/" menu, while it shows options: `true` when it took the key. The list takes them (ds-suggestions: the
   * arrows, Page Up and Page Down, Enter, Tab, Escape); Up on the first option and Down on the last go round, as in the
   * other menus of the builder. Before the list is loaded, Enter and Tab choose the first option, Escape closes.
   */
  private slashKey(event: KeyboardEvent): boolean {
    const menu = this.slash as SlashMenu;
    const options = menu.options;
    const list = this.slashList;
    if (!options.length || !isPlainKey(event)) return false;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (!list?.handleKey) {
      if (event.key === 'Enter' || event.key === 'Tab') this.chooseSlash(options[0].entry);
      else if (event.key === 'Escape') this.dismissSlash();
      else if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
      return stop();
    }
    // The list is drawn a frame after the text changes: a key typed sooner ("/sep" and Tab at once) would go to the options of
    // the filter before. They are given to it at once, the first one active, as after any new filter.
    if (list.options !== (options as unknown)) {
      list.options = options as unknown as HTMLDsSuggestionsElement['options'];
      if (this.slashFirst) {
        this.slashFirst = false;
        list.active = 0;
      }
    }
    if (event.key === 'ArrowUp' && list.active <= 0) {
      void list.last();
      return stop();
    }
    if (event.key === 'ArrowDown' && list.active === options.length - 1) {
      void list.first();
      return stop();
    }
    if (!list.handleKey(event)) return false;
    event.stopPropagation();
    return true;
  }

  /** Escape: the menu closes, and the text stays text until it is no longer one that starts with "/". */
  private dismissSlash() {
    if (this.slash) this.slashDismissed = this.slash.id;
    this.closeSlash();
  }

  /** A type chosen: its block takes the place of the block of the "/", or goes after it (the "/" and its filter then go). */
  private chooseSlash(entry: SlashEntry) {
    const id = this.slash?.id;
    const editor = id === undefined ? null : this.editorOf(id);
    const home = this.standIn?.own && this.standIn.block === id ? this.standIn.home : id;
    const before = this.doc.tree;
    this.closeSlash();
    const place = id === undefined ? undefined : this.placeOf(id);
    if (!place || place.block.kind !== 'text' || this.isLocked) return;
    const block = createFrom(this.doc.model, entry.type, place.block.textType);
    if (!block) return;
    const operations: BlockOperation[] = entry.replace
      ? [{ op: 'replace', id: place.block.id, block }]
      : [
          { op: 'setText', id: place.block.id, value: '' },
          { op: 'insert', parent: place.parent?.id ?? null, index: place.index + 1, block },
        ];
    const done = this.act(operations, this.focusOfNew(block), this.text('blockAdded', { label: entry.label }), {
      undo: { kind: 'editor', id: place.block.id, selection: this.selections.get(place.block.id) },
    });
    if (done && editor) this.followCaret(editor, home as string, before);
  }

  /**
   * The editable element of the menu's block gets the attributes of the combobox pattern while the menu shows options. They are
   * set through the editor (its port), under those its plugins set: a list of a plugin that opens keeps its own, and the menu
   * closing takes away only the menu's.
   */
  private syncSlashOwner(owner: HTMLElement | undefined, list?: HTMLDsSuggestionsElement) {
    if (this.slashOwner && this.slashOwner !== owner) portOf(this.slashOwner)?.setListAttributes(undefined);
    this.slashOwner = owner;
    if (!owner || !list) return;
    const attributes: Record<string, string> = { 'role': 'combobox', 'aria-expanded': 'true', 'aria-haspopup': 'listbox', 'aria-autocomplete': 'list' };
    // The id of the listbox is known once the list is loaded (with the first menu).
    if (list.listId) attributes['aria-controls'] = list.listId;
    if (list.listId && this.slashActive) attributes['aria-activedescendant'] = this.slashActive;
    portOf(owner)?.setListAttributes(attributes);
  }

  /** The editable element of the menu points to its active option (`aria-activedescendant`), as the list tells it. */
  private slashActiveHandler = (event: CustomEvent<{ id: string | null }>) => {
    this.slashActive = event.detail.id;
    if (this.slashOwner) this.syncSlashOwner(this.slashOwner, this.slashList);
  };

  private slashSelectedHandler = (event: CustomEvent<{ option: SlashOption }>) => {
    event.stopPropagation();
    this.chooseSlash(event.detail.option.entry);
  };

  private slashDismissHandler = (event: Event) => {
    event.stopPropagation();
    this.dismissSlash();
  };

  /**
   * Once drawn: the editable element of the menu's block is its combobox, the first option is active after a new filter, and
   * the list is as high as the room under its block (or over it, where there is more), above the tools docked at the bottom.
   */
  private settleSlash() {
    const options = this.slashOptions();
    const item = this.slash && options.length ? this.itemOf(this.slash.id) : null;
    const list = item?.querySelector<HTMLDsSuggestionsElement>(':scope > .km-block-builder__body > .km-block-builder__slash') ?? undefined;
    this.slashList = list;
    const owner = (this.slash && list ? this.editorOf(this.slash.id) : undefined) ?? undefined;
    this.syncSlashOwner(owner, list);
    if (!owner || !list || !this.slash) return;
    if (this.slashFirst) {
      this.slashFirst = false;
      void list.componentOnReady?.().then(() => list.isConnected && list.first());
    }
    void list.componentOnReady?.().then(() => {
      if (this.slashOwner === owner && list.isConnected) this.syncSlashOwner(owner, list);
    });
    const anchor = (list.parentElement as HTMLElement).getBoundingClientRect();
    const docked = this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__bar.--docked');
    const visual = window.visualViewport;
    const bottom = docked ? docked.getBoundingClientRect().top : visual ? visual.offsetTop + visual.height : window.innerHeight;
    // The height of all the options: the listbox scrolls inside the element, which its frame (border, padding) adds to.
    const listbox = list.querySelector<HTMLElement>('.ds-suggestions__list');
    const natural = listbox ? listbox.scrollHeight + list.offsetHeight - listbox.clientHeight : list.scrollHeight;
    const placement = placeMenu(anchor, bottom, natural);
    list.style.setProperty('--ds-suggestions-max-height', `${placement.maxHeight}px`);
    list.classList.toggle('km-block-builder__slash--above', placement.side === 'above');
  }

  private renderSlash(block: Block) {
    const menu = this.slash;
    if (!menu || menu.id !== block.id) return null;
    const options = this.slashOptions();
    if (!options.length) return null;
    return (
      <ds-suggestions
        class="km-block-builder__slash"
        key="slash"
        open
        tab-chooses
        label={this.text('blockSlash')}
        labels={this.slashLabels()}
        options={options as unknown as HTMLDsSuggestionsElement['options']}
        onActiveChange={this.slashActiveHandler}
        onOptionSelected={this.slashSelectedHandler as unknown as (event: CustomEvent) => void}
        onSuggestionsDismiss={this.slashDismissHandler}
      ></ds-suggestions>
    );
  }

  /** The texts of the list of the "/" menu: the number of options it tells (its live region), the builder's text. */
  private slashLabels(): { count: string } {
    const count = this.text('blockSlashCount');
    if (this.slashLabelCache?.count !== count) this.slashLabelCache = { count };
    return this.slashLabelCache;
  }

  private slashLabelCache: { count: string } | undefined;

  //#endregion

  //#region SETTINGS

  /** The text types a text block may have, when it has a choice. */
  private textTypesOf(block: TextBlock): string[] {
    const allowed = this.doc.model.registry.get(block.type)?.text?.types ?? getDefaultRegistry().names();
    const names = allowed.includes(block.textType) ? allowed.slice() : [block.textType, ...allowed];
    return names.length > 1 ? names : [];
  }

  private hasSettings(block: Block): boolean {
    if (block.kind === 'opaque') return false;
    if (this.columnChoices(block).length) return true;
    return !!Object.keys(this.doc.model.registry.get(block.type)?.attrs ?? {}).length || (block.kind === 'text' && !!this.textTypesOf(block).length);
  }

  /** The numbers of columns a `columns` block may be given; empty for another block. */
  private columnChoices(block: Block): number[] {
    if (block.type !== 'columns' || block.kind !== 'container' || !this.isBase('columns') || !this.isBase('column')) return [];
    const container = this.doc.model.registry.get(block.type)?.container;
    const current = columnsOf(block).length;
    if (!current) return [];
    const min = Math.max(1, container?.min ?? 1);
    const max = Math.min(container?.max ?? 4, 12);
    return [...new Set([...Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i), current])].sort((a, b) => a - b);
  }

  /** The text of a key, which the block types and their attributes give: the host's, the standard one, else the key made a word. */
  private word(keys: readonly string[], fallback: string): string {
    return resolveText(keys, [this.labelTable() as LabelTable, STANDARD_LABELS], fallback);
  }

  private toggleSettings() {
    if (this.settingsOpen) {
      this.closeSettings(false);
      return;
    }
    this.openSettings('');
  }

  private openSettings(field: string) {
    this.menu = undefined;
    this.settingsOpen = true;
    this.focusSettings = field;
    this.drawPending = true;
  }

  /** Closes the panel; the focus goes back to its button when asked. */
  private closeSettings(focusButton: boolean) {
    this.settingsOpen = false;
    this.settingsErrors = {};
    if (focusButton && this.selectedId !== undefined) this.focusTarget({ kind: 'button', id: this.selectedId, action: 'settings' });
  }

  private settleSettings() {
    if (!this.settingsOpen) return;
    const panel = this.settingsPanel;
    if (!panel) return;
    const field = this.focusSettings;
    if (field !== undefined) {
      this.focusSettings = undefined;
      const wanted = field ? panel.querySelector<HTMLElement>(`[data-setting="${CSS.escape(field)}"]`) : null;
      (wanted ?? panel.querySelector<HTMLElement>('[data-setting]') ?? panel.querySelector<HTMLElement>('button'))?.focus();
    }
    this.positionSheet();
  }

  private get settingsPanel(): HTMLElement | null {
    return this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__settings');
  }

  /** The sheet of the settings, at the bottom of the visual viewport, above the docked tools: what a keyboard leaves visible. */
  private positionSheet() {
    const panel = this.settingsPanel;
    if (!panel) return;
    if (!panel.classList.contains('km-block-builder__settings--sheet')) {
      for (const property of ['max-height', 'left', 'top', 'bottom', 'width']) panel.style.removeProperty(property);
      return;
    }
    const visual = window.visualViewport;
    const dock = this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__bar.--docked');
    const bottom = (visual ? visual.offsetTop + visual.height : window.innerHeight) - (dock?.offsetHeight ?? 0);
    panel.style.maxHeight = `${Math.round((visual?.height ?? window.innerHeight) * 0.6)}px`;
    panel.style.left = `${visual?.offsetLeft ?? 0}px`;
    panel.style.width = `${visual?.width ?? document.documentElement.clientWidth}px`;
    panel.style.bottom = 'auto';
    panel.style.top = `${Math.round(bottom - panel.offsetHeight)}px`;
  }

  private commitSetting(id: string, name: string, spec: AttrSpec, input: string | boolean) {
    const block = this.placeOf(id)?.block;
    if (!block || block.kind === 'opaque' || this.isLocked) return;
    const key = `${id}:${name}`;
    const read = readSetting(spec, input);
    let error = read.ok === false ? read.error : undefined;
    if (read.ok && JSON.stringify(block.attrs[name]) !== JSON.stringify(read.value)) {
      const changed = this.act({ op: 'setAttrs', id, attrs: { [name]: read.value } }, undefined, undefined, this.both({ kind: 'block', id }));
      if (!changed) error = 'blockSettingInvalid';
    }
    const errors = { ...this.settingsErrors };
    delete errors[key];
    if (error) {
      errors[key] =
        error === 'blockSettingInvalid' ? this.text('blockSettingInvalid') : this.word([error], error === 'required' ? 'This field is required.' : 'This URL is not allowed.');
      this.announce(errors[key]);
    }
    this.settingsErrors = errors;
  }

  /** Another text type for a text block: its editor converts the text, asking first when content would be lost. */
  private async changeTextType(id: string, textType: string, select: HTMLSelectElement) {
    const block = this.placeOf(id)?.block;
    const editor = this.editorOf(id);
    if (!editor || block?.kind !== 'text' || block.textType === textType || this.isLocked || this.converting !== undefined) return;
    const label = this.blockName(block);
    let applied = false;
    this.converting = id;
    try {
      await editor.componentOnReady();
      applied = (await editor.convertTo(textType, { confirm: true })).applied;
    } catch (error) {
      console.warn('[km-block-builder] The text type could not be changed.', error);
    } finally {
      this.converting = undefined;
    }
    if (applied && !this.isLocked) {
      this.act(
        { op: 'setText', id, textType, value: editor.value },
        { kind: 'element', element: select },
        this.text('blockTransformed', { label, type: this.word([textType], getDefaultRegistry().get(textType)?.label ?? humanize(textType)) }),
        this.both({ kind: 'block', id }),
      );
    } else if (select.isConnected) {
      select.value = block.textType;
      this.focusTarget({ kind: 'element', element: select });
    }
  }

  private renderSettings() {
    if (!this.settingsOpen || this.isLocked) return null;
    const block = this.selectedId === undefined ? undefined : this.placeOf(this.selectedId)?.block;
    if (!block) return null;
    const type = block.kind === 'opaque' ? undefined : this.doc.model.registry.get(block.type);
    const fields = block.kind === 'opaque' ? [] : settingFields(type, block.attrs);
    const textTypes = block.kind === 'text' ? this.textTypesOf(block) : [];
    const epoch = this.epoch;
    const counts = this.columnChoices(block);
    const count = counts.length ? columnsOf(block as ContainerBlock).length : 0;
    const countField = counts.length
      ? [
          {
            name: COLUMN_COUNT,
            kind: 'select' as const,
            spec: { type: 'number' as const, values: counts },
            text: String(counts.indexOf(count)),
            checked: false,
            choices: counts,
            required: true,
            label: this.text('blockColumnCount'),
            choiceLabels: counts.map(String),
          },
        ]
      : [];
    return renderSettingsPanel({
      key: `${this.uid}-${block.id}-${this.epoch}`,
      layout: this.wide && !this.touch ? 'side' : 'sheet',
      title: this.text('blockSettingsOf', { label: this.blockName(block) }),
      closeLabel: this.text('blockSettingsClose'),
      noneLabel: this.text('blockSettingsNone'),
      fields: [
        ...countField,
        ...fields.map(field => ({
          ...field,
          label: this.word([`${block.type}.${field.name}`, field.name], humanize(field.name)),
          choiceLabels: field.choices?.map(choice => valueLabel(this.labelTable(), block.type, field.name, choice)),
          error: this.settingsErrors[`${block.id}:${field.name}`],
        })),
      ],
      textType:
        block.kind === 'text' && textTypes.length
          ? {
              label: this.text('blockTextType'),
              value: block.textType,
              options: textTypes.map(name => ({ value: name, label: this.word([name], getDefaultRegistry().get(name)?.label ?? humanize(name)) })),
            }
          : undefined,
      onCommit: (field: SettingField, input) => {
        // A field drawn before an undo or a redo may still say it changed as it goes: what it holds is not committed anew.
        if (epoch !== this.epoch) return;
        if (field.name === COLUMN_COUNT) this.setColumnCount(block.id, counts[Number(input)]);
        else this.commitSetting(block.id, field.name, field.spec, input);
      },
      onTextType: (value, select) => void this.changeTextType(block.id, value, select),
      onClose: () => this.closeSettings(true),
    });
  }

  //#endregion

  //#region UPLOADS

  /** A change of the tree may take away what an upload was for: the block, or the image it replaces. */
  private pruneUploads() {
    const { places } = indexTree(this.doc.tree);
    const cancelled = this.uploads.keep(id => {
      const block = places.get(id)?.block;
      return block?.kind === 'leaf' ? block.attrs.src : null;
    });
    // What the change tells of itself, when it does, is said instead.
    if (cancelled) this.announce(this.text('blockUploadCancelled'));
  }

  /** Every upload is cancelled, and the user told when one was pending. */
  private abortUploads() {
    if (this.uploads.clear()) this.announce(this.text('blockUploadCancelled'));
  }

  /** The form state and `kmUploadChange` follow the number of pending uploads. */
  private syncUploads() {
    const pendingUploads = this.uploads.pending;
    if (pendingUploads === this.toldUploads) return;
    this.toldUploads = pendingUploads;
    if (!pendingUploads) this.pendingRefused = false;
    this.updateFormState();
    this.kmUploadChange.emit({ pendingUploads });
  }

  /** Gives a file to the upload of the host, for an image block. */
  private startUpload(id: string, file: File) {
    const block = this.placeOf(id)?.block;
    if (!this.upload || this.isLocked || block?.kind !== 'leaf') return;
    this.uploads.start(
      id,
      file,
      block.attrs.src,
      this.upload,
      result => this.finishUpload(id, file, result),
      () => this.announce(this.text('blockUploadFailed', { name: file.name })),
    );
    this.announce(this.text('blockUploading', { name: file.name }));
  }

  /** The answer of the upload of the host: one change of the history. `false` when its URL is refused. */
  private finishUpload(id: string, file: File, result: unknown): boolean {
    const block = this.placeOf(id)?.block;
    if (this.isLocked || block?.kind !== 'leaf') return true;
    const attrs = uploadedAttrs(result, this.doc.model.registry.get(block.type), block.attrs);
    if (!attrs) {
      this.announce(this.text('blockUploadRefused', { name: file.name }));
      return false;
    }
    // Typing before the answer is not the same step as typing after it.
    this.doc.seal();
    this.act({ op: 'setAttrs', id, attrs }, this.holdsFocus(id), this.text('blockUploaded', { name: file.name }), this.both({ kind: 'block', id }), true);
    return true;
  }

  /** The focus is on a button of the body of a block, which the next render may take away: it goes to the block. */
  private holdsFocus(id: string): FocusTarget | undefined {
    const active = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
    return active?.classList.contains('km-block-builder__action') && this.blockOf(active) === id ? { kind: 'block', id } : undefined;
  }

  private fileActions(block: Block): BlockFileActions {
    const id = block.id;
    return {
      canUpload: !!this.upload,
      upload: this.uploads.get(id),
      selected: this.selectedId === id,
      editSetting: name => {
        this.selectedId = id;
        this.openSettings(name);
      },
      choose: () => {
        const input = this.hostContainer.querySelector<HTMLInputElement>(':scope > .km-block-builder__file');
        if (!input) return;
        this.picking = id;
        input.value = '';
        input.click();
      },
      retry: () => {
        const file = this.uploads.get(id)?.file;
        if (file) this.startUpload(id, file);
      },
      cancel: () => {
        // "Dismiss", on one that failed, cancels nothing.
        const pending = this.uploads.get(id)?.status === 'pending';
        this.uploads.cancel(id);
        if (pending) this.announce(this.text('blockUploadCancelled'));
      },
    };
  }

  private fileChangeHandler = (event: Event) => {
    // The builder's own field: its events are not those of the builder.
    event.stopPropagation();
    const file = (event.target as HTMLInputElement).files?.[0];
    // `accept` is a hint of the dialog, which a user may override: the same check as for a drop and a paste.
    if (file && isImageFile(file) && this.picking !== undefined) this.startUpload(this.picking, file);
    this.picking = undefined;
  };

  /** Whether files the user brings are the builder's to take: there is an upload, and images. */
  private get takesFiles(): boolean {
    return !!this.upload && !this.isLocked;
  }

  /**
   * Puts image files into blocks: the first one in the image block they are brought to, when it has no image; the others (or
   * all) in new image blocks after the block they are brought to, at the nearest place that takes one. `false` when nowhere
   * takes them.
   */
  private addImages(files: readonly File[], at: string | undefined): boolean {
    const target = at === undefined ? undefined : this.placeOf(at);
    const images = this.isBase('image');
    const fill =
      images && target?.block.kind === 'leaf' && target.block.type === 'image' && !target.block.attrs.src && !this.uploads.get(target.block.id) ? target.block.id : undefined;
    const rest = fill === undefined ? files : files.slice(1);
    const operations: BlockOperation[] = [];
    const added: string[] = [];
    if (rest.length && images && this.offered()('image')) {
      let place = target;
      let spot: { parent: string | null; index: number } | undefined;
      while (!spot) {
        const parent = place?.parent?.id ?? null;
        const index = place ? place.index + 1 : this.doc.tree.blocks.length;
        if (insertableTypes(this.doc.model, this.doc.tree, parent, index).includes('image')) spot = { parent, index };
        else if (!place) break;
        else place = place.parent ? this.placeOf(place.parent.id) : undefined;
      }
      for (let i = 0; spot && i < rest.length; i++) {
        const created = this.doc.model.createBlock('image');
        if (!created.ok) break;
        operations.push({ op: 'insert', parent: spot.parent, index: spot.index + i, block: created.block });
        added.push(created.block.id);
      }
    }
    // All of them, or those there is room for (a container that is full takes none).
    while (operations.length && !this.doc.model.apply(this.doc.tree, operations).ok) {
      operations.pop();
      added.pop();
    }
    if (operations.length) this.act(operations, { kind: 'block', id: added[0] }, this.text('blockAdded', { label: this.typeName('image') }));
    const targets = fill === undefined ? added : [fill, ...added];
    targets.forEach((id, i) => this.startUpload(id, files[i]));
    // A file brought and not taken is not lost without a word.
    if (targets.length < files.length) this.announce(this.text('blockImageNotAllowed'));
    return targets.length > 0;
  }

  // Not passive (Stencil's default for these events): their default is prevented.
  @Listen('dragover', { capture: true, passive: false })
  fileDragOverHandler(event: DragEvent) {
    if (this.takesFiles && event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }

  @Listen('drop', { capture: true, passive: false })
  fileDropHandler(event: DragEvent) {
    if (!this.takesFiles) return;
    const files = Array.from(event.dataTransfer?.files ?? []).filter(isImageFile);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    this.addImages(files, this.blockOf(event.target));
  }

  /** A paste in the editor that stands in for a new block: it has its content first. */
  @Listen('paste', { capture: true })
  standInPasteHandler({ target }: ClipboardEvent) {
    if (isElement(target) && this.standIn?.editor.contains(target)) this.takeKeys();
  }

  @Listen('paste', { capture: true })
  filePasteHandler(event: ClipboardEvent) {
    if (!this.takesFiles || !isElement(event.target) || !this.owns(event.target) || isTextField(event.target)) return;
    const data = event.clipboardData;
    const files = Array.from(data?.files ?? []).filter(isImageFile);
    // A copy that also has text (from a page, a document) is pasted as text by the editor.
    if (!files.length || (event.target.isContentEditable && (data?.types.includes('text/plain') || data?.types.includes('text/html')))) return;
    if (!this.addImages(files, this.blockOf(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
  }

  //#endregion

  //#region TOOLS

  /** The editor of the selected text block, for the formatting toolbar. */
  private settleFormat() {
    const toolbar = this.hostContainer.querySelector<HTMLKmToolbarElement>(':scope > .km-block-builder__bar > km-toolbar');
    if (!toolbar) return;
    const block = this.selectedId === undefined || this.isLocked ? undefined : this.placeOf(this.selectedId)?.block;
    const editor = block?.kind === 'text' ? (this.editorOf(block.id) ?? undefined) : undefined;
    // Set on the element, not through the state of the builder: it would draw the lists again, a frame after the selection,
    // while a block may be dragged.
    if (toolbar.editor !== editor) toolbar.editor = editor;
  }

  /** On a touch screen, while the focus is in the builder: the tools are fixed at the bottom of the visual viewport. */
  private get isDocked(): boolean {
    return this.touch && this.inSession && !this.isLocked;
  }

  private settleDock() {
    this.listenDock(this.isDocked || (this.settingsOpen && (this.touch || !this.wide)));
    this.positionDock();
  }

  private observeDock(bar: HTMLElement | null) {
    this.dockObserver?.disconnect();
    if (!bar || typeof ResizeObserver === 'undefined') return;
    // Deferred to a frame: placing the tools changes the room below the blocks, which would loop within one.
    this.dockObserver ??= new ResizeObserver(() => requestAnimationFrame(this.positionTools));
    this.dockObserver.observe(bar);
  }

  private listenDock(listen: boolean) {
    if (listen === this.dockListening) return;
    this.dockListening = listen;
    const change = listen ? 'addEventListener' : 'removeEventListener';
    window.visualViewport?.[change]('resize', this.positionTools);
    window.visualViewport?.[change]('scroll', this.positionTools);
    window[change]('resize', this.positionTools);
    this.observeDock(listen ? this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__bar') : null);
  }

  private positionTools = () => {
    this.positionDock();
    this.positionSheet();
  };

  private positionDock() {
    const bar = this.hostContainer.querySelector<HTMLElement>(':scope > .km-block-builder__bar');
    if (!bar || !this.isDocked) {
      this.hostContainer.style.removeProperty('padding-block-end');
      this.hostContainer.style.removeProperty('--km-block-builder-dock-height');
      for (const property of ['left', 'top', 'width']) bar?.style.removeProperty(property);
      return;
    }
    const visual = window.visualViewport;
    const bottom = visual ? visual.offsetTop + visual.height : window.innerHeight;
    bar.style.left = `${visual?.offsetLeft ?? 0}px`;
    bar.style.width = `${visual?.width ?? document.documentElement.clientWidth}px`;
    bar.style.top = `${Math.round(bottom - bar.offsetHeight)}px`;
    // Room below the last block, so that it can be scrolled above the tools, which the caret is kept above too.
    this.hostContainer.style.paddingBlockEnd = `${bar.offsetHeight}px`;
    this.hostContainer.style.setProperty('--km-block-builder-dock-height', `${bar.offsetHeight}px`);
  }

  private historyKeyDown = (event: KeyboardEvent) => {
    const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-history]'));
    const next = rovingIndex(event, buttons.indexOf(event.target as HTMLElement), buttons.length, 'row', getComputedStyle(this.hostContainer).direction === 'rtl');
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  private renderHistoryButton(direction: 'undo' | 'redo') {
    const label = this.text(direction === 'undo' ? 'blockUndo' : 'blockRedo');
    const chord = direction === 'undo' ? 'Mod-z' : 'Mod-Shift-z';
    const disabled = !(direction === 'undo' ? this.doc.canUndo : this.doc.canRedo);
    return (
      <button
        type="button"
        class="km-block-builder__button"
        key={direction}
        data-history={direction}
        tabindex={this.historyStop === direction ? '0' : '-1'}
        title={`${label} (${formatShortcut(chord, this.apple)})`}
        aria-label={label}
        aria-keyshortcuts={toAriaKeyShortcut(chord, this.apple) || undefined}
        aria-disabled={disabled ? 'true' : undefined}
        onFocus={() => (this.historyStop = direction)}
        onClick={event => {
          // Used with the keyboard, the button keeps the focus; a pointer takes the focus to the block concerned.
          const focused = (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
          this.travel(direction, focused === event.currentTarget ? 'keep' : 'move');
        }}
      >
        {this.renderIcon(direction)}
      </button>
    );
  }

  /** The tools of the builder: its history, the formatting toolbar of the selected block; on a touch screen, the block toolbar too. */
  private renderBar() {
    if (this.isLocked) return null;
    const place = this.touch && this.selectedId !== undefined ? this.placeOf(this.selectedId) : undefined;
    const siblings = place ? (place.parent ? place.parent.children : this.doc.tree.blocks) : [];
    return (
      <div
        class={{ 'km-block-builder__bar': true, '--docked': this.isDocked }}
        key="bar"
        // Docked at the bottom of the screen: what floats next to the text (a suggestion list) stays above it.
        data-km-docked={this.isDocked ? '' : undefined}
        // A press on a tool keeps the focus, and the selection, where it is.
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        // What a tool does is a change of the history of its own, not more of the typing before it.
        onPointerDown={() => this.doc.seal()}
        onKeyDown={() => this.doc.seal()}
      >
        {place && this.renderToolbar(place.block, place.parent, place.index, siblings.length)}
        <div class="km-block-builder__history" key="history" role="toolbar" aria-label={this.text('blockHistory')} onKeyDown={this.historyKeyDown}>
          {this.renderHistoryButton('undo')}
          {this.renderHistoryButton('redo')}
        </div>
        <km-toolbar class="km-block-builder__format" key="format" labels={this.labels}></km-toolbar>
      </div>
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
    const label = parent ? this.text('blockInsertIn', { label: placeName(this.drawn, parent.id, this.naming()) }) : this.text('blockInsert');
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
            if (!full) this.openMenu(owner, label, () => this.insertEntries(parent?.id ?? null, count));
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
  private renderButton(
    action: string,
    label: string,
    icon: string,
    disabled: boolean,
    onClick: () => void,
    { menuOwner, chevron = 'angle-down', refused }: { menuOwner?: string; chevron?: string; refused?: () => void } = {},
  ) {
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
          else refused?.();
        }}
      >
        {this.renderIcon(icon)}
        {menuOwner && this.renderIcon(chevron)}
      </button>
    );
  }

  private toolbarKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('km-block-builder__button')) return;
    const toolbar = event.currentTarget as HTMLElement;
    const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>('.km-block-builder__button'));
    const id = toolbar.getAttribute('data-block');
    if (event.key === 'Escape' && id !== null) {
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
    const options = block.kind === 'opaque' ? [] : transformOptions(this.doc.model, this.doc.tree, id, this.offered());
    const menuButton = (action: string, labelKey: BlockBuilderLabelKey, icon: string, disabled: boolean, entries: () => MenuEntry[], chevron?: string) => {
      const owner = `${action}:${id}`;
      const label = this.text(labelKey);
      return (
        <div class="km-block-builder__menu-wrapper" key={`${action}-wrapper`}>
          {this.renderButton(action, label, icon, disabled, () => this.openMenu(owner, label, entries), { menuOwner: owner, chevron })}
          {this.renderMenu(owner)}
        </div>
      );
    };
    const moveButton = (action: 'moveUp' | 'moveDown', step: -1 | 1, disabled: boolean) => {
      const way = this.wayOf(parent, step);
      const icon = way === 'Up' ? 'angle-up' : way === 'Down' ? 'angle-down' : way === 'Left' ? 'angle-left' : 'angle-right';
      return this.renderButton(action, this.text(`blockMove${way}`), icon, disabled, () => this.moveBy(id, step));
    };
    // What the rules would refuse is unavailable, and says why when it is asked: one operation tried, nothing changed.
    const name = this.blockName(block);
    const refusal = (key: BlockBuilderLabelKey) => () => this.announce(this.text(key, { label: name }));
    const removal = this.removalOf(id);
    const canDelete = !!removal && this.doc.model.apply(this.doc.tree, removal.operations).ok;
    const canDuplicate = this.doc.model.apply(this.doc.tree, { op: 'duplicate', id }).ok;
    return (
      <div class="km-block-builder__toolbar" key="toolbar" data-block={id} role="toolbar" aria-label={this.text('blockToolbar')} onKeyDown={this.toolbarKeyDown}>
        {moveButton('moveUp', -1, index === 0)}
        {moveButton('moveDown', 1, index === count - 1)}
        {menuButton('moveTo', 'blockMoveTo', 'right-big', !targets.length, () => this.moveEntries(id))}
        {block.kind !== 'opaque' && menuButton('transform', 'blockTransform', 'arrows-cw', !options.length, () => this.transformEntries(id, options))}
        {this.renderButton('duplicate', this.text('blockDuplicate'), 'docs', !canDuplicate, () => this.duplicate(id), { refused: refusal('blockDuplicateRefused') })}
        {this.renderButton('delete', this.text('blockDelete'), 'trash', !canDelete, () => this.remove(id), { refused: refusal('blockDeleteRefused') })}
        {menuButton('insertBefore', 'blockInsertPrevious', 'plus', false, () => this.insertEntries(parentId, index), 'angle-up')}
        {menuButton('insertAfter', 'blockInsertAfter', 'plus', false, () => this.insertEntries(parentId, index + 1))}
        <button
          type="button"
          class="km-block-builder__button"
          key="settings"
          data-action="settings"
          tabindex={(this.toolbarStop ?? 'moveUp') === 'settings' ? '0' : '-1'}
          title={this.text('blockSettings')}
          aria-label={this.text('blockSettings')}
          aria-haspopup="dialog"
          aria-expanded={this.settingsOpen ? 'true' : 'false'}
          aria-disabled={this.hasSettings(block) || this.settingsOpen ? undefined : 'true'}
          onFocus={() => (this.toolbarStop = 'settings')}
          onClick={() => {
            if (this.hasSettings(block) || this.settingsOpen) this.toggleSettings();
          }}
        >
          {this.renderIcon('sliders')}
        </button>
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

  /** The value of the editor of a block: the one of the new block it stands in for, once it took its content. */
  private shownValue(block: TextBlock): string {
    const standIn = this.standIn;
    const shown = standIn?.own && standIn.home === block.id ? this.placeOf(standIn.block)?.block : undefined;
    return shown?.kind === 'text' ? shown.value : block.value;
  }

  private renderBody(block: Block, label: string): BlockRenderResult | BlockRenderResult[] {
    switch (block.kind) {
      case 'text':
        return [
          <km-editor
            key="editor"
            {...this.rendererFor(block)?.editorAttributes}
            class="km-block-builder__editor"
            type={block.textType}
            value={this.shownValue(block)}
            label={label}
            readonly={!!this.readonly}
            disabled={this.isDisabled}
            labels={this.labels}
            plugins={this.plugins}
            // The history is the builder's: the toolbars of the editor have no undo and redo of their own.
            data-km-history="host"
            // A heading takes what is pasted or dropped as one line.
            data-km-lines={this.isSingleLine(this.standIn?.own && this.standIn.home === block.id ? this.standIn.block : block.id) ? 'one' : undefined}
          ></km-editor>,
          this.renderSlash(block),
        ];
      case 'leaf':
        return (
          this.rendererFor(block)?.leaf?.({ ...this.renderContext(block, label), file: this.fileActions(block) }) ?? (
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
        const renderer = this.rendererFor(block);
        const body = renderer?.container?.(this.renderContext(block, label), list) ?? list;
        return [
          !renderer?.hideLabel && (
            <span class="km-block-builder__label" key="label">
              {label}
            </span>
          ),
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
    const name = this.blockName(block, this.drawn);
    const label = block.kind === 'opaque' ? name : this.typeName(block.type);
    const selected = this.selectedId === block.id;
    const extra = this.rendererFor(block)?.classes?.(this.renderContext(block, label)) ?? [];
    const insertOwner = `before:${block.id}`;
    const insertLabel = this.text('blockInsertBefore', { label: name });
    return (
      <div
        key={block.id}
        class={{
          [BLOCK_CLASS]: true,
          [`--${block.kind}`]: true,
          '--selected': selected,
          // Out of sight, still on the page: its editor has the focus, and stands in for the new block.
          '--leaving': this.standIn?.leaving?.block.id === block.id,
          ...Object.fromEntries(extra.map(name => [name, true])),
        }}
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
              onClick={() => this.openMenu(insertOwner, insertLabel, () => this.insertEntries(parent?.id ?? null, index))}
            >
              {this.renderIcon('plus')}
            </button>
            {this.renderMenu(insertOwner)}
          </div>
        )}
        {!locked && <span class="km-block-builder__handle" key="handle" data-sortable-handle aria-hidden="true" title={this.text('blockHandle')}></span>}
        {selected && !locked && !this.touch && this.renderToolbar(block, parent, index, count)}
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
    // Side by side only where there is room.
    const orientation = (parent && !this.narrow && this.rendererFor(parent)?.orientation) || 'vertical';
    const label = parent ? placeName(this.drawn, parent.id, this.naming()) : this.label || this.text('blockList');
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
    const tree = (this.drawn = drawnTree(this.doc.model, this.doc.tree, this.standIn?.leaving));
    const isDisabled = this.isDisabled;
    return (
      <Host
        class={{
          'km-block-builder': true,
          '--disabled': isDisabled,
          '--readonly': !!this.readonly && !isDisabled,
          '--empty': !tree.blocks.length,
          '--invalid': this.showsInvalid(),
          '--touch': this.touch,
          '--settings-side': this.settingsOpen && !this.isLocked && this.selectedId !== undefined && this.wide && !this.touch,
        }}
      >
        {this.renderBar()}
        {this.renderList(null, tree.blocks)}
        <div class="km-block-builder__status" key="status" aria-live="polite" aria-atomic="true">
          {this.announcement}
        </div>
        {this.renderConfirm()}
        {this.renderSettings()}
        {!!this.upload && !this.isLocked && (
          <input
            class="km-block-builder__file"
            key="file"
            type="file"
            accept="image/*"
            hidden
            tabindex="-1"
            onInput={(event: Event) => event.stopPropagation()}
            onChange={this.fileChangeHandler}
          />
        )}
      </Host>
    );
  }

  //#endregion
}

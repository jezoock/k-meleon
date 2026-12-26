import { Component, Element, Host, Listen, Prop, State, Watch, h } from '@stencil/core';
import type { CommandId, CommandState, EditorLabels, ToolbarSpec } from '../../core';
import { resolveLabels } from '../km-editor/form';
import { STANDARD_LABELS, resolveText } from './labels';
import { buildToolbar, commandsOf, isButtonDisabled } from './model';
import type { ToolbarButtonModel, ToolbarItemModel, ToolbarMenuModel } from './model';
import { placeMenu } from './placement';
import { isApplePlatform } from './shortcuts';

/**
 * The events of the editor that change what the buttons show: a new text type rebuilds them, the others refresh them.
 * `kmToolbarRefresh` is an internal signal (not part of the API): the content changed, also from code that emits nothing.
 */
const REFRESH_EVENTS = ['kmSelectionChange', 'kmInput', 'kmFocus', 'kmBlur', 'kmModeChange', 'kmToolbarRefresh'] as const;

/** The attributes of the editor whose changes show in the buttons: `readonly`, `disabled` (by its form too: its class), `mode`. */
const EDITOR_ATTRIBUTES = ['class', 'readonly', 'disabled', 'mode'];

/** The commands a component that keeps the history of its editors (`data-km-history="host"`: the block builder) has itself. */
const HOST_HISTORY = new Set<CommandId>(['undo', 'redo']);

/** Under this width (CSS pixels) a toolbar in `auto` layout is a mobile one. */
const DEFAULT_MOBILE_WIDTH = 480;

let nextId = 0;

/**
 * The toolbar of an editor, generated from the `toolbar` of its active text type, with its commands and key bindings
 * (WAI-ARIA toolbar pattern). Connect it with `for="<id of the editor>"` or the `editor` property, or let the editor render it
 * (`<km-editor toolbar>`). It follows the editor: its text type (the buttons are built again), its selection and content (a toggle
 * button is pressed where its command is on, a button is unavailable where its command cannot run), and `readonly`, `disabled`
 * and `mode` (a command that keeps the content, such as print, stays available in a read-only editor and in the source view). A click runs the command and leaves the focus and selection in the editor; one Tab stop, the arrow keys, Home and
 * End move between the buttons; Alt+F10 in the editor moves the focus to the toolbar, Escape in the toolbar gives it back.
 * Light DOM, as every component of dot-stash: the theme styles it from the page; the icons are the ones of dot-stash.
 */
@Component({
  tag: 'km-toolbar',
  styleUrl: 'km-toolbar.scss',
  shadow: false,
})
export class KmToolbar {
  @Element() hostContainer: HTMLKmToolbarElement;

  /** The id of the `<km-editor>` to connect to, in the same document or shadow root; it can be added to the page after the toolbar. */
  @Prop() for: string;

  /** The editor to connect to, as an element (it comes before `for`). */
  @Prop() editor: HTMLKmEditorElement | undefined;

  /**
   * `auto` (default): a mobile toolbar on a touch screen (`(pointer: coarse)`) or when it is narrower than `mobile-width`;
   * `desktop` or `mobile` force one. The mobile toolbar is one row that scrolls sideways, with touch targets of 44 × 44 pixels
   * and menus that fit the viewport (`km-toolbar--mobile`).
   */
  @Prop() layout: 'auto' | 'desktop' | 'mobile' = 'auto';

  /** The width in CSS pixels under which an `auto` toolbar is a mobile one. Default 480. */
  @Prop() mobileWidth: number = DEFAULT_MOBILE_WIDTH;

  /**
   * Where the toolbar sits while the user types. `none` (default): in the flow of the page. `keyboard`: on a touch screen
   * (`(pointer: coarse)`), while the editor, its toolbar or its prompt has the focus, the toolbar is fixed to the bottom of the
   * visual viewport, just above the on-screen keyboard (it follows `window.visualViewport`), and the space it left in the page is
   * kept, so that nothing moves; when the focus leaves, it goes back to its place. Without `window.visualViewport` it is fixed to
   * the bottom of the window.
   */
  @Prop({ reflect: true }) dock: 'none' | 'keyboard' = 'none';

  /** The accessible name of the toolbar. Default: the text `toolbar` of `labels` ("Text formatting"). */
  @Prop() label: string;

  /**
   * The texts of the toolbar, as an object or a JSON string: the label keys of the buttons and groups of the text type
   * (`{"bold": "Gras", "formatting": "Mise en forme"}`) and `toolbar`, over the `labels` of the editor, then the English texts
   * of the text type and of the standard vocabulary.
   */
  @Prop() labels: EditorLabels | string = {};

  /** What the active text type of the editor says: its buttons. */
  @State() spec: ToolbarSpec | undefined;
  /** The state of each command of the buttons at the selection. */
  @State() states: Record<CommandId, CommandState> = {};
  /** The editor cannot be edited by the user: `readonly` or `disabled`. */
  @State() locked = false;
  /** The editor is disabled (its `disabled`, or its form's): not even what keeps the content is available. */
  @State() inactive = false;
  @State() mode: 'rich' | 'source' = 'rich';
  /** A touch screen, or a toolbar narrower than `mobileWidth`. */
  @State() autoMobile = false;
  /** The key of the button that is in the Tab order (the roving tabindex). */
  @State() roving: string | undefined;
  /** The key of the menu that is open. */
  @State() openMenu: string | undefined;

  private readonly menuId = `km-toolbar-menu-${++nextId}`;
  private readonly apple = isApplePlatform();
  private current: HTMLKmEditorElement | undefined;
  private rootObserver: MutationObserver | undefined;
  private editorObserver: MutationObserver | undefined;
  private resizeObserver: ResizeObserver | undefined;
  private pointerQuery: MediaQueryList | undefined;
  private specRequest = 0;
  private stateRequest = 0;
  private scheduled = false;
  /** Where the focus goes once the menu that was just opened is drawn. */
  private pendingMenuFocus: 'first' | 'last' | 'active' | undefined;
  private typeahead = { text: '', time: 0 };

  //#region CONNECTION

  connectedCallback() {
    this.measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.measure());
      this.resizeObserver.observe(this.hostContainer);
    }
    if (typeof matchMedia === 'function') {
      this.pointerQuery = matchMedia('(pointer: coarse)');
      this.pointerQuery.addEventListener?.('change', this.measure);
    }
    this.resolveEditor();
  }

  disconnectedCallback() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.pointerQuery?.removeEventListener?.('change', this.measure);
    this.pointerQuery = undefined;
    this.rootObserver?.disconnect();
    this.rootObserver = undefined;
    document.removeEventListener('pointerdown', this.outsidePointerDown, true);
    this.attach(undefined);
    this.setDocked(false);
  }

  @Watch('mobileWidth')
  mobileWidthWatcher() {
    this.measure();
  }

  @Watch('for')
  @Watch('editor')
  connectionWatcher() {
    this.resolveEditor();
  }

  /** The editor of `editor`, or the element `for` names; the page is watched for it while it is by name (late, or replaced). */
  private resolveEditor() {
    if (!this.hostContainer.isConnected) return;
    const byName = !this.editor && !!this.for;
    if (byName && typeof MutationObserver !== 'undefined') {
      if (!this.rootObserver) {
        this.rootObserver = new MutationObserver(() => this.resolveEditor());
        this.rootObserver.observe(this.hostContainer.getRootNode(), { childList: true, subtree: true, attributes: true, attributeFilter: ['id'] });
      }
    } else {
      this.rootObserver?.disconnect();
      this.rootObserver = undefined;
    }
    const root = this.hostContainer.getRootNode() as Document | ShadowRoot;
    const found = this.editor ?? (byName ? root.getElementById?.(this.for) : null);
    this.attach((found as HTMLKmEditorElement | null) ?? undefined);
  }

  /** Follows an editor (or none): the one before is let go. */
  private attach(editor: HTMLKmEditorElement | undefined) {
    if (editor === this.current) return;
    const previous = this.current;
    this.announce(previous, false);
    if (previous) {
      previous.removeEventListener('kmTypeChange', this.typeChanged);
      previous.removeEventListener('keydown', this.editorKeyDown);
      previous.removeEventListener('kmFocus', this.focusChanged);
      previous.removeEventListener('kmBlur', this.focusChanged);
      this.focused = false;
      REFRESH_EVENTS.forEach(name => previous.removeEventListener(name, this.refreshSoon));
      this.editorObserver?.disconnect();
      this.editorObserver = undefined;
    }
    this.current = editor;
    this.specRequest++;
    this.stateRequest++;
    this.openMenu = undefined;
    this.spec = undefined;
    this.states = {};
    if (!editor) {
      this.syncDock();
      return;
    }
    editor.addEventListener('kmTypeChange', this.typeChanged);
    editor.addEventListener('keydown', this.editorKeyDown);
    editor.addEventListener('kmFocus', this.focusChanged);
    editor.addEventListener('kmBlur', this.focusChanged);
    REFRESH_EVENTS.forEach(name => editor.addEventListener(name, this.refreshSoon));
    if (typeof MutationObserver !== 'undefined') {
      this.editorObserver = new MutationObserver(this.refreshSoon);
      this.editorObserver.observe(editor, { attributes: true, attributeFilter: EDITOR_ATTRIBUTES });
    }
    this.readFlags();
    this.focused = !!editor.ownerDocument.activeElement && editor.contains(editor.ownerDocument.activeElement);
    void this.loadSpec(editor);
  }

  /** The editor has its text type, once the element is defined and loaded. */
  private async loadSpec(editor: HTMLKmEditorElement) {
    const request = ++this.specRequest;
    try {
      if (editor.localName.includes('-')) await customElements.whenDefined(editor.localName);
      await (editor as { componentOnReady?: () => Promise<unknown> }).componentOnReady?.();
      if (request !== this.specRequest || editor !== this.current) return;
      // The editor counts the focus in this toolbar as its own.
      this.announce(editor, true);
      if (typeof editor.getToolbar !== 'function') {
        console.warn('[km-toolbar] The element it is connected to is not a km-editor (it has no getToolbar()).');
        return;
      }
      const spec = await editor.getToolbar();
      if (request !== this.specRequest || editor !== this.current) return;
      this.spec = spec;
    } catch (error) {
      if (request === this.specRequest) console.warn('[km-toolbar] The toolbar of the editor could not be read.', error);
      return;
    }
    await this.loadStates();
  }

  private announced: HTMLElement | undefined;

  /** Tells the editor that this toolbar is connected to it (or no longer): the focus moving between them is one session of the focus. */
  private announce(editor: HTMLElement | undefined, attached: boolean) {
    if (!editor || (attached ? this.announced === editor : this.announced !== editor)) return;
    this.announced = attached ? editor : undefined;
    editor.dispatchEvent(new CustomEvent('kmToolbarAttach', { detail: { toolbar: this.hostContainer, attached } }));
  }

  private typeChanged = (event: Event) => {
    if (event.target === this.current && this.current) void this.loadSpec(this.current);
  };

  /** The selection, the content or the state of the editor changed: the buttons are refreshed once, whatever the number of changes. */
  private refreshSoon = () => {
    if (this.scheduled || !this.current) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.readFlags();
      void this.loadStates();
    });
  };

  private readFlags() {
    const editor = this.current;
    if (!editor) return;
    let disabledByForm = false;
    try {
      disabledByForm = editor.matches(':disabled');
    } catch {
      // A browser without the pseudo-class for custom elements: the `disabled` property only.
    }
    this.inactive = !!(editor.disabled || disabledByForm);
    this.locked = !!editor.readonly || this.inactive;
    this.mode = (editor as { mode?: string }).mode === 'source' ? 'source' : 'rich';
  }

  /** The state of every command of the buttons: one call. */
  private async loadStates() {
    const editor = this.current;
    if (!editor || !this.spec) return;
    const request = ++this.stateRequest;
    try {
      const states = await editor.getCommandStates(commandsOf(this.items));
      if (request === this.stateRequest && editor === this.current) this.states = states;
    } catch (error) {
      if (request === this.stateRequest) console.warn('[km-toolbar] The state of the commands could not be read.', error);
    }
  }

  //#endregion

  //#region LAYOUT

  /** Whether the toolbar is a mobile one: forced by `layout`, else on a touch screen or when it is narrow. */
  private get isMobile(): boolean {
    return this.layout === 'mobile' || (this.layout !== 'desktop' && this.autoMobile);
  }

  private measure = () => {
    const width = this.hostContainer.getBoundingClientRect().width;
    const coarse = !!this.pointerQuery?.matches;
    // A toolbar that is not shown has no width: it keeps what it was.
    this.autoMobile = coarse || (width > 0 ? width < (this.mobileWidth || DEFAULT_MOBILE_WIDTH) : this.autoMobile);
    this.syncDock();
    // A docked toolbar is not as wide as the flow it left: its height may change, and the space it keeps with it.
    if (this.docked) this.scheduleDock();
  };

  //#endregion

  //#region DOCK

  /** Whether the editor, its toolbar or its prompt has the focus (the focus session of the editor). */
  private focused = false;
  /** Whether the toolbar is fixed above the keyboard now. */
  private docked = false;
  /** Keeps the place of a docked toolbar in the flow. */
  private spacer: HTMLElement | undefined;
  private dockFrame = 0;

  @Watch('dock')
  dockWatcher() {
    this.syncDock();
  }

  /** The editor got or lost the focus (its session counts the toolbar and the prompt). */
  private focusChanged = (event: Event) => {
    if (event.target !== this.current) return;
    this.focused = event.type === 'kmFocus';
    this.syncDock();
  };

  /** Docks the toolbar when it should be, and puts it back when it should not. */
  private syncDock() {
    const wanted = this.dock === 'keyboard' && this.focused && !!this.pointerQuery?.matches && !!this.current && this.hostContainer.isConnected && !this.hostContainer.hidden;
    this.setDocked(wanted);
  }

  /** Fixes the toolbar to the bottom of the visual viewport, or puts it back in the flow without moving anything around it. */
  private setDocked(docked: boolean) {
    if (docked === this.docked) return;
    this.docked = docked;
    const host = this.hostContainer;
    const visual = window.visualViewport;
    if (docked) {
      // The space it takes in the flow stays, as a box of its own, while it is fixed.
      const spacer = document.createElement('div');
      spacer.className = 'km-toolbar__spacer';
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.blockSize = `${host.getBoundingClientRect().height}px`;
      host.parentNode?.insertBefore(spacer, host);
      this.spacer = spacer;
      host.classList.add('km-toolbar--docked');
      // What floats next to the text of the editor (a suggestion list) stays above it.
      host.setAttribute('data-km-docked', '');
      this.positionDock();
      visual?.addEventListener('resize', this.scheduleDock);
      visual?.addEventListener('scroll', this.scheduleDock);
      window.addEventListener('resize', this.scheduleDock);
    } else {
      visual?.removeEventListener('resize', this.scheduleDock);
      visual?.removeEventListener('scroll', this.scheduleDock);
      window.removeEventListener('resize', this.scheduleDock);
      cancelAnimationFrame(this.dockFrame);
      host.classList.remove('km-toolbar--docked');
      host.removeAttribute('data-km-docked');
      host.style.removeProperty('left');
      host.style.removeProperty('top');
      host.style.removeProperty('width');
      host.style.removeProperty('transform');
      this.spacer?.remove();
      this.spacer = undefined;
    }
  }

  private scheduleDock = () => {
    cancelAnimationFrame(this.dockFrame);
    this.dockFrame = requestAnimationFrame(() => this.positionDock());
  };

  /** The bottom of the visual viewport, in the coordinates of the window: what the keyboard leaves visible. */
  private positionDock() {
    if (!this.docked) return;
    const host = this.hostContainer;
    const visual = window.visualViewport;
    const bottom = visual ? visual.offsetTop + visual.height : window.innerHeight;
    host.style.left = `${visual ? visual.offsetLeft : 0}px`;
    host.style.top = '0px';
    host.style.width = `${visual ? visual.width : document.documentElement.clientWidth || window.innerWidth}px`;
    host.style.transform = `translateY(${bottom - host.offsetHeight}px)`;
    if (this.spacer) this.spacer.style.blockSize = `${host.offsetHeight}px`;
  }

  /** The bottom of what the user sees: the visual viewport, or the window. */
  private visibleBottom(): number {
    const visual = window.visualViewport;
    return visual ? visual.offsetTop + visual.height : window.innerHeight;
  }

  //#endregion

  //#region ITEMS

  /** The labels, by priority: the toolbar's, the editor's, the text type's, the standard vocabulary's. */
  private get labelTables() {
    return [resolveLabels(this.labels), resolveLabels(this.current?.labels), this.spec?.labels, STANDARD_LABELS];
  }

  private get items(): ToolbarItemModel[] {
    const omit = this.current?.getAttribute('data-km-history') === 'host' ? HOST_HISTORY : undefined;
    return this.spec ? buildToolbar(this.spec, { labels: this.labelTables, apple: this.apple, omit }) : [];
  }

  private isDisabled(button: ToolbarButtonModel): boolean {
    return isButtonDisabled(button.command, this.states[button.command], { locked: this.locked, disabled: this.inactive, mode: this.mode }, button.keepsContent);
  }

  /** The keys of the buttons the user can move between, in the order of the page. */
  private keysOf(items: readonly ToolbarItemModel[]): { key: string; disabled: boolean }[] {
    return items.flatMap(item => {
      if (item.kind === 'button') return [{ key: item.key, disabled: this.isDisabled(item) }];
      if (item.kind === 'group') return item.items.map(button => ({ key: button.key, disabled: this.isDisabled(button) }));
      if (item.kind === 'menu') return [{ key: item.key, disabled: this.isMenuDisabled(item) }];
      return [];
    });
  }

  private isMenuDisabled(menu: ToolbarMenuModel): boolean {
    return menu.items.every(button => this.isDisabled(button));
  }

  /** The button in the Tab order: the last one that had the focus, else the first available one. */
  private tabStop(items: readonly ToolbarItemModel[]): string | undefined {
    const keys = this.keysOf(items);
    return keys.find(({ key }) => key === this.roving)?.key ?? (keys.find(({ disabled }) => !disabled) ?? keys[0])?.key;
  }

  //#endregion

  //#region COMMANDS

  private async run(command: CommandId, fromMenu = false) {
    const editor = this.current;
    if (!editor) return;
    try {
      // As the user: a command that asks for arguments (a link) opens its prompt.
      await (typeof editor.runCommand === 'function' ? editor.runCommand(command) : editor.exec(command));
    } catch (error) {
      console.warn(`[km-toolbar] The command "${command}" could not run.`, error);
    }
    if (fromMenu) await editor.setFocus();
    this.refreshSoon();
  }

  private buttonClicked(event: MouseEvent, button: ToolbarButtonModel) {
    event.preventDefault();
    if (this.isDisabled(button)) return;
    void this.run(button.command);
  }

  //#endregion

  //#region KEYBOARD AND FOCUS

  /** The buttons of the toolbar (not those of a menu), in the order of the page. */
  private get buttons(): HTMLElement[] {
    return Array.from(this.hostContainer.querySelectorAll<HTMLElement>('[data-km-item]'));
  }

  private focusButton(button: HTMLElement | undefined) {
    if (!button) return;
    this.roving = button.dataset.kmItem;
    button.focus();
  }

  /** Moves the focus to the next (or previous) button that is available; the disabled ones are skipped, but stay focusable. */
  private move(from: HTMLElement, step: 1 | -1) {
    const buttons = this.buttons;
    const available = buttons.filter(button => button === from || button.getAttribute('aria-disabled') !== 'true');
    if (available.length < 2) return;
    const index = available.indexOf(from);
    this.focusButton(available[(index + step + available.length) % available.length]);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('[role="menu"]')) {
      this.menuKeyDown(event, target);
      return;
    }
    const button = target.closest<HTMLElement>('[data-km-item]');
    if (!button || event.ctrlKey || event.metaKey || event.altKey) return;
    const rtl = getComputedStyle(this.hostContainer).direction === 'rtl';
    const isMenuButton = button.getAttribute('aria-haspopup') === 'menu';
    switch (event.key) {
      case 'ArrowRight':
        this.move(button, rtl ? -1 : 1);
        break;
      case 'ArrowLeft':
        this.move(button, rtl ? 1 : -1);
        break;
      case 'Home': {
        const available = this.buttons.filter(candidate => candidate.getAttribute('aria-disabled') !== 'true');
        this.focusButton(available[0] ?? button);
        break;
      }
      case 'End': {
        const available = this.buttons.filter(candidate => candidate.getAttribute('aria-disabled') !== 'true');
        this.focusButton(available[available.length - 1] ?? button);
        break;
      }
      case 'ArrowDown':
      case 'ArrowUp':
        if (!isMenuButton) return;
        this.open(button.dataset.kmItem as string, event.key === 'ArrowDown' ? 'first' : 'last');
        break;
      case 'Escape':
        if (this.openMenu) this.openMenu = undefined;
        else void this.current?.setFocus();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  /** Whether the focus was in the toolbar before this render: a rebuild that removes the button that has it must not lose the focus. */
  private hadFocus = false;

  componentWillRender() {
    this.hadFocus = this.hostContainer.contains(this.activeElement());
  }

  /** The focused element of the toolbar's root (the document, or the shadow root of an application that holds it). */
  private activeElement(): Element | null {
    return (this.hostContainer.getRootNode() as Document | ShadowRoot).activeElement;
  }

  /** The focus leaves the toolbar: its open menu closes. */
  @Listen('focusout')
  focusOutHandler(event: FocusEvent) {
    if (this.openMenu && !this.hostContainer.contains(event.relatedTarget as Node | null)) this.closeMenu();
  }

  /** Alt+F10 in the editor: the focus goes to the toolbar. */
  private editorKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'F10' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (this.hostContainer.contains(event.target as Node)) return;
    const stop = this.hostContainer.querySelector<HTMLElement>('[data-km-item][tabindex="0"]') ?? this.buttons[0];
    if (!stop) return;
    event.preventDefault();
    this.focusButton(stop);
  };

  //#endregion

  //#region MENUS

  private open(key: string, focus: 'first' | 'last' | 'active') {
    this.pendingMenuFocus = focus;
    this.openMenu = key;
    document.addEventListener('pointerdown', this.outsidePointerDown, true);
  }

  /** Closes the open menu; the focus goes back to its button when it was in the menu. */
  private closeMenu(focusButton = false) {
    const key = this.openMenu;
    this.openMenu = undefined;
    document.removeEventListener('pointerdown', this.outsidePointerDown, true);
    if (focusButton && key) this.focusButton(this.hostContainer.querySelector<HTMLElement>(`[data-km-item="${key}"]`) ?? undefined);
  }

  private outsidePointerDown = (event: Event) => {
    if (!this.hostContainer.contains(event.target as Node)) this.closeMenu();
  };

  private menuButtonClicked(event: MouseEvent, menu: ToolbarMenuModel) {
    event.preventDefault();
    if (this.openMenu === menu.key) this.closeMenu();
    else if (!this.isMenuDisabled(menu)) this.open(menu.key, 'active');
  }

  private menuItems(): HTMLElement[] {
    return Array.from(this.hostContainer.querySelectorAll<HTMLElement>('.km-toolbar__menu [role^="menuitem"]')).filter(item => item.getAttribute('aria-disabled') !== 'true');
  }

  private menuKeyDown(event: KeyboardEvent, target: HTMLElement) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const items = this.menuItems();
    const index = items.indexOf(target);
    const focus = (item: HTMLElement | undefined) => item?.focus();
    switch (event.key) {
      case 'ArrowDown':
        focus(items[(index + 1) % items.length]);
        break;
      case 'ArrowUp':
        focus(items[(index - 1 + items.length) % items.length]);
        break;
      case 'Home':
        focus(items[0]);
        break;
      case 'End':
        focus(items[items.length - 1]);
        break;
      case 'Escape':
        // The menu closes, nothing else: the page around does not see the key.
        event.stopPropagation();
        this.closeMenu(true);
        break;
      case 'Tab':
        // The focus leaves the menu: it goes on from the button, to the next element of the page.
        this.closeMenu(true);
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
        break;
      default: {
        if (event.key.length !== 1 || event.key === ' ') return;
        const now = Date.now();
        this.typeahead = { text: (now - this.typeahead.time < 700 ? this.typeahead.text : '') + event.key.toLowerCase(), time: now };
        const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
        focus(ordered.find(item => item.textContent?.trim().toLowerCase().startsWith(this.typeahead.text)));
        break;
      }
    }
    event.preventDefault();
  }

  /** Once a menu is drawn: where it opens, and the focus in it. */
  componentDidRender() {
    // The items may have come, or gone: a toolbar without buttons is not docked.
    this.syncDock();
    // The button that had the focus is gone (a change of text type): the focus goes to the tab stop, not to the body.
    const active = this.activeElement();
    if (this.hadFocus && (!active || active === document.body)) {
      this.hadFocus = false;
      this.hostContainer.querySelector<HTMLElement>('[data-km-item][tabindex="0"]')?.focus();
    }
    const menu = this.openMenu ? this.hostContainer.querySelector<HTMLElement>('.km-toolbar__menu') : null;
    if (!menu) {
      this.pendingMenuFocus = undefined;
      return;
    }
    const pending = this.pendingMenuFocus;
    if (!pending) return;
    this.pendingMenuFocus = undefined;
    const anchor = (menu.parentElement as HTMLElement).getBoundingClientRect();
    const placement = placeMenu(anchor, this.visibleBottom(), menu.scrollHeight);
    menu.style.maxHeight = `${placement.maxHeight}px`;
    if (this.isMobile) {
      // A fixed menu is not cut by the row that scrolls: it sits against the button, as wide as the viewport.
      menu.style.insetBlockStart = placement.side === 'below' ? `${anchor.bottom}px` : 'auto';
      menu.style.insetBlockEnd = placement.side === 'below' ? 'auto' : `${window.innerHeight - anchor.top}px`;
    } else if (placement.side === 'above') {
      menu.classList.add('km-toolbar__menu--above');
    }
    const items = this.menuItems();
    const checked = items.find(item => item.getAttribute('aria-checked') === 'true');
    (pending === 'first' ? items[0] : pending === 'last' ? items[items.length - 1] : (checked ?? items[0]))?.focus();
  }

  //#endregion

  //#region RENDER

  private renderIcon(name: string | undefined) {
    return name ? <span class={`km-toolbar__icon km-toolbar__icon--${name}`} aria-hidden="true"></span> : null;
  }

  private renderButton(button: ToolbarButtonModel, tabStop: string | undefined) {
    const state = this.states[button.command];
    const disabled = this.isDisabled(button);
    return (
      <button
        key={button.key}
        type="button"
        class="km-toolbar__button"
        data-km-item={button.key}
        data-command={button.command}
        tabindex={button.key === tabStop ? 0 : -1}
        title={button.title}
        aria-pressed={state?.toggle ? (state.active ? 'true' : 'false') : undefined}
        aria-disabled={disabled ? 'true' : undefined}
        aria-keyshortcuts={button.keyShortcuts}
        onClick={event => this.buttonClicked(event, button)}
        onFocus={() => (this.roving = button.key)}
      >
        {this.renderIcon(button.icon)}
        <span class={{ 'km-toolbar__label': true, 'km-toolbar__label--hidden': !!button.icon }}>{button.label}</span>
      </button>
    );
  }

  private renderMenu(menu: ToolbarMenuModel, tabStop: string | undefined) {
    const isOpen = this.openMenu === menu.key;
    const disabled = this.isMenuDisabled(menu);
    const active = menu.items.find(button => this.states[button.command]?.active);
    const showText = !!active || !menu.icon;
    const text = active?.label ?? menu.label;
    return (
      <div class="km-toolbar__menu-wrapper" key={menu.key}>
        <button
          type="button"
          class="km-toolbar__button km-toolbar__menu-button"
          data-km-item={menu.key}
          tabindex={menu.key === tabStop ? 0 : -1}
          title={menu.label}
          aria-label={active ? `${menu.label}: ${active.label}` : menu.label}
          aria-haspopup="menu"
          aria-expanded={isOpen ? 'true' : 'false'}
          aria-controls={isOpen ? this.menuId : undefined}
          aria-disabled={disabled ? 'true' : undefined}
          onClick={event => this.menuButtonClicked(event, menu)}
          onFocus={() => (this.roving = menu.key)}
        >
          {this.renderIcon(active?.icon ?? menu.icon)}
          <span class={{ 'km-toolbar__label': true, 'km-toolbar__label--hidden': !showText }}>{text}</span>
          <span class="km-toolbar__icon km-toolbar__icon--angle-down km-toolbar__chevron" aria-hidden="true"></span>
        </button>
        {isOpen && (
          <ul class="km-toolbar__menu" id={this.menuId} role="menu" aria-label={menu.label}>
            {menu.items.map(button => {
              const state = this.states[button.command];
              const disabled = this.isDisabled(button);
              return (
                <li role="none">
                  <button
                    type="button"
                    class="km-toolbar__menu-item"
                    role={state?.toggle ? 'menuitemradio' : 'menuitem'}
                    data-command={button.command}
                    tabindex="-1"
                    aria-checked={state?.toggle ? (state.active ? 'true' : 'false') : undefined}
                    aria-disabled={disabled ? 'true' : undefined}
                    aria-keyshortcuts={button.keyShortcuts}
                    onClick={event => {
                      event.preventDefault();
                      if (disabled) return;
                      // The focus goes to the editor before the menu goes: the item that has it is not removed from under it.
                      void this.run(button.command, true).then(() => this.closeMenu());
                    }}
                  >
                    {this.renderIcon(button.icon)}
                    <span class="km-toolbar__menu-label">{button.label}</span>
                    {button.shortcut && (
                      <span class="km-toolbar__shortcut" aria-hidden="true">
                        {button.shortcut}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  render() {
    const items = this.items;
    const mobile = this.isMobile;
    const tabStop = this.tabStop(items);
    const content = this.current?.querySelector<HTMLElement>('.km-editor__content');
    const name = this.label || resolveText(['toolbar'], this.labelTables, STANDARD_LABELS.toolbar as string);
    return (
      <Host
        class={{ 'km-toolbar': true, 'km-toolbar--mobile': mobile }}
        role="toolbar"
        aria-label={name}
        aria-controls={content?.id || undefined}
        hidden={!items.length}
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        onKeyDown={this.onKeyDown}
      >
        {items.map(item => {
          switch (item.kind) {
            case 'separator':
              return <div class="km-toolbar__separator" key={item.key} role="separator" aria-orientation="vertical"></div>;
            case 'group':
              return (
                <div class="km-toolbar__group" key={item.key} role="group" aria-label={item.label}>
                  {item.items.map(button => this.renderButton(button, tabStop))}
                </div>
              );
            case 'menu':
              return this.renderMenu(item, tabStop);
            default:
              return this.renderButton(item, tabStop);
          }
        })}
      </Host>
    );
  }

  //#endregion
}

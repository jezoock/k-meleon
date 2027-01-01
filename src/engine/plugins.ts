// The plugins of an editor while they are active (docs/adr/0006-plugins-and-entities.md, docs/guides/plugins.md). A plugin
// becomes active when the editor shows its rich view (it is mounted), and stops when the view goes: the setup runs then, its
// disposer now. Everything a setup registers through its context (listeners, key handlers, decorations, elements of the overlay
// layer) is the runtime's to remove when the plugin stops, whatever its disposer does, so a plugin cannot leak into the next
// view. A plugin that throws, in its setup, a listener or a key handler, is reported on the console and left out of what it
// threw in: the editor and the other plugins go on.
//
// Order: the host's plugins, then the type's. Key handlers (`onKey`) run before every key binding, the host's first and,
// within each, the latest added first; then the bindings of the plugins (host, type), of the type, of the core.

import type { Node } from 'prosemirror-model';
import { keydownHandler } from 'prosemirror-keymap';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import { Decoration as PmDecoration, DecorationSet } from 'prosemirror-view';
import type { EditorView } from 'prosemirror-view';
import type { Decoration, Dispose, EditableAttributes, EditorContext, EditorPlugin, EditorUpdate, KeyChord, PluginContext, Rect } from '../core';
import { toEngineChord } from './keymap';
import { applyOperations } from './operations';
import { editableAttributeProblem } from './plugin-check';

/** The class of the overlay layer, in the element the view is mounted in. */
export const OVERLAY_CLASS = 'km-editor__overlay';

/** What the runtime needs of its editor. */
export interface PluginHost {
  readonly view: EditorView | undefined;
  readonly state: EditorState;
  /** Whether the user can edit: key handlers run only then. */
  readonly editable: boolean;
  /** A context of the editor: its reads, and its edits as the user's (`apply()`, `exec()`). */
  context(): EditorContext;
  /** Applies a transaction that changes neither the content nor the selection (decorations): no listener hears of it, no history. */
  applyQuietly(tr: Transaction): void;
  /** The attributes the plugins set on the editable element changed (`attributes()`): the view takes them. */
  attributesChanged(): void;
}

/** A plugin to start, and whether the host gave it (else its text type). */
export interface PluginEntry {
  plugin: EditorPlugin;
  host: boolean;
}

/** The decorations of the plugins, as one set: each decoration knows the plugin it is of (`spec.owner`). */
const decorationsKey = new PluginKey<DecorationSet>('km-plugin-decorations');

type DecorationMeta = { kind: 'set'; owner: number; decorations: PmDecoration[] } | { kind: 'clear' } | { kind: 'carry'; set: DecorationSet };

/** The most updates the edits of one plugin's listeners may make in a row: past it, the plugin edits at every update, and stops. */
const MAX_UPDATES_IN_A_ROW = 64;

const isThenable = (value: unknown): value is PromiseLike<unknown> => !!value && typeof (value as { then?: unknown }).then === 'function';

interface KeyHandler {
  owner: ActivePlugin;
  /** Whether a key event is the chord (prosemirror-keymap's matching: `Mod`, `Shift` with a character, other layouts). */
  matches: (view: EditorView, event: KeyboardEvent) => boolean;
  handler: (event: KeyboardEvent) => boolean;
  /** The order it was added in: the latest first. */
  order: number;
}

/** A plugin that is running: what it registered, to remove when it stops. */
interface ActivePlugin {
  id: number;
  name: string;
  host: boolean;
  /** Until the plugin stops: then its context does nothing more. */
  alive: boolean;
  listeners: Set<(update: EditorUpdate) => void>;
  elements: Set<HTMLElement>;
  /** The attributes it sets on the editable element (`setAttributes()`). */
  attributes: Readonly<Record<string, string>>;
  dispose?: Dispose | void;
}

let ownerCount = 0;
let keyCount = 0;

// Whether a name is one of an attribute is the browser's to say, not a regular expression of ours: the DOM standard widened the
// names in 2025, and the browsers do not all follow at once. So a name is set on an element that is in no document, as the view
// would set it, and the answer is kept: decorations are made again at each change, with the same few names.
const attributeNames = new Map<string, boolean>();
/** Enough for any plugin; past it (names made up from data), the answers are asked again. */
const MAX_ATTRIBUTE_NAMES = 500;

const isAttributeName = (name: string): boolean => {
  let valid = attributeNames.get(name);
  if (valid === undefined) {
    try {
      document.createElement('span').setAttribute(name, '');
      valid = true;
    } catch {
      valid = false;
    }
    if (attributeNames.size >= MAX_ATTRIBUTE_NAMES) attributeNames.clear();
    attributeNames.set(name, valid);
  }
  return valid;
};

/** Reports an error of a plugin: on the console, as nothing above it can catch it. */
const report = (name: string, where: string, error: unknown) => console.error(`k-meleon: the plugin "${name}" failed in ${where}.`, error);

/** Calls a function of a plugin, reporting what it throws (or rejects, for a listener that is asynchronous); `fallback` then. */
const guarded = <T>(owner: { name: string }, where: string, run: () => T, fallback: T): T => {
  try {
    const result = run();
    if (result && typeof (result as { then?: unknown }).then === 'function') (result as unknown as Promise<unknown>).then(undefined, error => report(owner.name, where, error));
    return result;
  } catch (error) {
    report(owner.name, where, error);
    return fallback;
  }
};

/** Whether a value is a DOM node (of any window): what a widget may render. */
const isNode = (value: unknown): value is globalThis.Node => !!value && typeof (value as { nodeType?: unknown }).nodeType === 'number';

/** Whether the browser has popovers: the overlay layer is then in the top layer, over everything and clipped by nothing. */
const hasPopover = (element: HTMLElement): boolean => typeof (element as { showPopover?: unknown }).showPopover === 'function';

/**
 * The plugins of one editor: their contexts, listeners, key handlers, decorations and overlay layer. `plugin` is the ProseMirror
 * plugin the editor puts first among its own (before its key bindings).
 */
export class PluginRuntime {
  private active: ActivePlugin[] = [];
  /** The key handlers, in the order they run. */
  private keys: KeyHandler[] = [];
  private overlay: HTMLElement | undefined;
  /** Updates that came while the listeners heard another one, and the plugin whose listener made each: heard in order. */
  private readonly pending: { update: EditorUpdate; cause?: ActivePlugin }[] = [];
  private notifying = false;
  /** The plugin whose listener is running, to know whose edit an update is. */
  private listening: ActivePlugin | undefined;
  /** Whether setups or disposers are running: a change of the plugins they make waits until they are done (`busy`). */
  private changing = false;
  /** Watches the overlay layer, to raise it over what the page showed since (`raise()`). */
  private observer: MutationObserver | undefined;
  private focusTarget: HTMLElement | undefined;
  private readonly onFocus = () => this.raise();
  /** A popover or a dialog of the page that opened (`toggle` does not bubble: heard in the capture phase). */
  private readonly onToggle = (event: Event) => {
    if (event.target !== this.overlay && (event as Event & { newState?: string }).newState === 'open') this.raise();
  };

  readonly plugin: Plugin;

  constructor(private readonly host: PluginHost) {
    this.plugin = new Plugin<DecorationSet>({
      key: decorationsKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => {
          // Mapped through the edit: an empty set (most editors) costs nothing, a few decorations little, in any document.
          let next = tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
          const meta = tr.getMeta(decorationsKey) as DecorationMeta | undefined;
          if (meta?.kind === 'clear') next = DecorationSet.empty;
          else if (meta?.kind === 'carry') next = meta.set;
          else if (meta?.kind === 'set') next = next.remove(next.find(undefined, undefined, spec => spec.owner === meta.owner)).add(tr.doc, meta.decorations);
          return next;
        },
      },
      props: {
        decorations: state => decorationsKey.getState(state),
        handleKeyDown: (view, event) => this.keyDown(view, event),
      },
    });
  }

  /**
   * The attributes the running plugins set on the editable element, over the editor's own: for each one, the value of the first
   * plugin that sets it (the host's plugins first).
   */
  attributes(): Record<string, string> {
    const attributes: Record<string, string> = {};
    for (const owner of this.active) if (owner.alive) for (const [name, value] of Object.entries(owner.attributes)) if (!(name in attributes)) attributes[name] = value;
    return attributes;
  }

  /** Whether a plugin shows a list of the editable element now (`aria-expanded="true"`): the block builder keeps its "/" menu closed then. */
  get expanded(): boolean {
    return this.attributes()['aria-expanded'] === 'true';
  }

  /**
   * A key down in the editable element, given by the host before the view hears it (the block builder, which takes Enter, Escape and
   * the arrows for itself in the capture phase): the key handlers of the plugins, as for a key the view hears. `true` when one
   * took it: the host then stops the key.
   */
  handleKey(event: KeyboardEvent): boolean {
    const view = this.host.view;
    if (!view || this.offered.has(event)) return false;
    const taken = this.keyDown(view, event);
    this.offered.add(event);
    return taken;
  }

  /** The key events the host gave first (`handleKey()`). */
  private readonly offered = new WeakSet<KeyboardEvent>();

  /** Whether a running plugin handles keys (`onKey()`). */
  get hasKeys(): boolean {
    return this.keys.length > 0;
  }

  /** Whether plugins are running (between `start()` and `stop()`). */
  get running(): boolean {
    return this.active.length > 0;
  }

  /**
   * Whether setups or disposers are running (`start()`, `stop()`): the editor then waits for them to be done before it changes
   * the plugins, so that a setup that sets `plugins` does not start plugins inside the start of others.
   */
  get busy(): boolean {
    return this.changing;
  }

  /** Runs the setups of plugins, in order. */
  start(entries: readonly PluginEntry[]): void {
    this.stop();
    this.changing = true;
    try {
      for (const { plugin, host } of entries) {
        const owner: ActivePlugin = { id: ++ownerCount, name: plugin.name, host, alive: true, listeners: new Set(), elements: new Set(), attributes: {} };
        this.active.push(owner);
        if (typeof plugin.setup === 'function') this.setUp(owner, plugin.setup);
      }
    } finally {
      this.changing = false;
    }
  }

  /** Runs a setup. One that throws, or whose promise (any thenable) rejects (an `async` setup), is reported and stopped. */
  private setUp(owner: ActivePlugin, setup: NonNullable<EditorPlugin['setup']>) {
    let result: unknown;
    let thenable: boolean;
    try {
      result = setup(this.contextOf(owner));
      // Inside the `try`: a `then` getter that throws is an error of the setup.
      thenable = isThenable(result);
    } catch (error) {
      report(owner.name, 'its setup', error);
      // What it registered before it threw goes.
      this.end(owner, false);
      return;
    }
    if (!thenable) {
      owner.dispose = result as Dispose | void;
      return;
    }
    // An `async` setup: its disposer comes later, and runs at once if the plugin stopped meanwhile. A thenable of its own is taken
    // as `await` takes it: one whose `then()` throws is a rejection, not an error of the editor.
    Promise.resolve(result).then(
      dispose => {
        if (typeof dispose !== 'function') return;
        if (owner.alive) owner.dispose = dispose as Dispose;
        else guarded(owner, 'its disposer', dispose as Dispose, undefined);
      },
      error => {
        report(owner.name, 'its setup', error);
        this.end(owner, false);
      },
    );
  }

  /** Runs the disposers, last plugin first, and removes what each plugin registered, the overlay layer with them. */
  stop(): void {
    const active = this.active;
    this.active = [];
    const was = this.changing;
    this.changing = true;
    try {
      for (const owner of [...active].reverse()) this.end(owner, true);
    } finally {
      this.changing = was;
    }
    this.keys = [];
    this.pending.length = 0;
    this.observer?.disconnect();
    this.observer = undefined;
    this.focusTarget?.removeEventListener('focusin', this.onFocus);
    this.focusTarget?.ownerDocument.removeEventListener('toggle', this.onToggle, true);
    this.focusTarget = undefined;
    this.overlay?.remove();
    this.overlay = undefined;
    if (decorationsKey.getState(this.host.state) !== DecorationSet.empty)
      this.host.applyQuietly(this.host.state.tr.setMeta(decorationsKey, { kind: 'clear' } satisfies DecorationMeta));
  }

  /**
   * The decorations of a state, to carry into a new state of the same document (`setValue()` with the value the editor has):
   * a transaction that puts them back, or `undefined` when there are none.
   */
  carryDecorations(from: EditorState, to: EditorState): Transaction | undefined {
    const set = decorationsKey.getState(from);
    if (!set || set === DecorationSet.empty || !from.doc.eq(to.doc)) return undefined;
    const decorations = set.find();
    return to.tr.setMeta(decorationsKey, { kind: 'carry', set: DecorationSet.create(to.doc, decorations) } satisfies DecorationMeta);
  }

  /** Stops one plugin: its disposer (`dispose`), then what it registered. */
  private end(owner: ActivePlugin, dispose: boolean) {
    if (!owner.alive) return;
    if (dispose && typeof owner.dispose === 'function') guarded(owner, 'its disposer', owner.dispose, undefined);
    owner.alive = false;
    owner.listeners.clear();
    this.keys = this.keys.filter(key => key.owner !== owner);
    for (const element of owner.elements) element.remove();
    owner.elements.clear();
    this.hideEmptyOverlay();
    if (Object.keys(owner.attributes).length) {
      owner.attributes = {};
      this.host.attributesChanged();
    }
    const state = this.host.state;
    const set = decorationsKey.getState(state);
    if (set && set.find(undefined, undefined, spec => spec.owner === owner.id).length)
      this.host.applyQuietly(state.tr.setMeta(decorationsKey, { kind: 'set', owner: owner.id, decorations: [] } satisfies DecorationMeta));
  }

  /** Tells the listeners of an update: once per transaction, in order, an update made by a listener after the one it heard. */
  notify(update: EditorUpdate): void {
    if (!this.running) return;
    this.pending.push({ update, cause: this.listening });
    if (this.notifying) return;
    this.notifying = true;
    // How many updates in a row each plugin's listeners made: one that edits at every update would never let the queue empty.
    const made = new Map<ActivePlugin, number>();
    try {
      while (this.pending.length) {
        const { update: next, cause } = this.pending.shift() as { update: EditorUpdate; cause?: ActivePlugin };
        if (cause?.alive) {
          const count = (made.get(cause) ?? 0) + 1;
          made.set(cause, count);
          if (count > MAX_UPDATES_IN_A_ROW) {
            report(cause.name, 'a listener of onUpdate()', new Error(`its listeners edited at each of ${MAX_UPDATES_IN_A_ROW} updates in a row: the plugin is stopped`));
            this.end(cause, true);
          }
        }
        for (const owner of [...this.active])
          for (const listener of [...owner.listeners]) {
            if (!owner.alive) break;
            this.listening = owner;
            try {
              // A copy for each listener, its member that is not enumerable included (CHANGED_TEXTBLOCK).
              guarded(owner, 'a listener of onUpdate()', () => listener(Object.defineProperties({}, Object.getOwnPropertyDescriptors(next)) as EditorUpdate), undefined);
            } finally {
              this.listening = undefined;
            }
          }
      }
    } finally {
      this.notifying = false;
      this.listening = undefined;
    }
  }

  /** A key down in the view: the handlers of the plugins, in order, until one takes it. Not while the user cannot edit. */
  private keyDown(view: EditorView, event: KeyboardEvent): boolean {
    // A key the host gave first (`handleKey()`), which no handler took: the view's turn passes, so that no handler runs twice.
    if (this.offered.has(event)) return false;
    if (!this.host.editable || !this.keys.length) return false;
    for (const key of [...this.keys]) {
      if (!key.owner.alive || !key.matches(view, event)) continue;
      if (guarded(key.owner, `a key handler of onKey()`, () => key.handler(event) === true, false)) return true;
    }
    return false;
  }

  /** The decorations of a plugin as the engine's, for a document; the ones that do not fit in it are left out. */
  private decorationsOf(owner: ActivePlugin, decorations: readonly Decoration[], doc: Node): PmDecoration[] {
    const size = doc.content.size;
    const inDoc = (position: unknown): position is number => typeof position === 'number' && Number.isInteger(position) && position >= 0 && position <= size;
    // The attributes of a decoration are those of the DOM: the engine takes `nodeName` as an element to wrap the range in, which
    // is no part of the contract. Nor is a name the DOM does not take (`a b`), which would make the view throw. Both are left
    // out, and told once for a call, however many decorations have them.
    let wraps = false;
    const invalid = new Set<string>();
    const attrsOf = (decoration: { class?: string; attrs?: Readonly<Record<string, string>> }) => {
      const { nodeName, ...attrs }: Record<string, string> = { ...(decoration.attrs ?? {}) };
      if (nodeName !== undefined) wraps = true;
      for (const name of Object.keys(attrs)) {
        if (isAttributeName(name)) continue;
        invalid.add(name);
        delete attrs[name];
      }
      if (decoration.class) attrs.class = attrs.class ? `${attrs.class} ${decoration.class}` : decoration.class;
      return attrs;
    };
    const result: PmDecoration[] = [];
    for (const decoration of decorations ?? []) {
      const spec = { owner: owner.id };
      if (decoration?.kind === 'inline') {
        if (inDoc(decoration.from) && inDoc(decoration.to) && decoration.from < decoration.to)
          result.push(PmDecoration.inline(decoration.from, decoration.to, attrsOf(decoration), spec));
      } else if (decoration?.kind === 'block') {
        if (!inDoc(decoration.at)) continue;
        // The innermost block around the position; between blocks (in the document, a list, a quote), the one after it.
        const $at = doc.resolve(decoration.at);
        const after = $at.nodeAfter;
        const between = !$at.parent.inlineContent && !!after && !after.isInline;
        const [from, node] = between || $at.depth === 0 ? [decoration.at, after] : [$at.before(), $at.parent];
        if (node && !node.isInline) result.push(PmDecoration.node(from, from + node.nodeSize, attrsOf(decoration), spec));
      } else if (decoration?.kind === 'widget') {
        if (!inDoc(decoration.at) || typeof decoration.render !== 'function') continue;
        const render = decoration.render;
        // A widget that cannot be drawn is an empty element: the view goes on.
        const toDOM = (view: EditorView) => {
          const element: unknown = guarded(owner, 'the render of a widget', render, null);
          if (isNode(element)) return element;
          if (element !== null) report(owner.name, 'the render of a widget', new TypeError('it gave no element'));
          return view.dom.ownerDocument.createElement('span');
        };
        result.push(PmDecoration.widget(decoration.at, toDOM, { ...spec, side: decoration.side === -1 ? -1 : 1 }));
      }
    }
    if (wraps) report(owner.name, 'setDecorations()', new TypeError('"nodeName" is not an attribute of the DOM: left out'));
    if (invalid.size)
      report(owner.name, 'setDecorations()', new TypeError(`not a name of an attribute of the DOM, left out: ${[...invalid].map(name => JSON.stringify(name)).join(', ')}`));
    return result;
  }

  /** The overlay layer, made when first needed: in the element the view is in, and, where the browser has popovers, in the top layer. */
  private layer(): HTMLElement | undefined {
    const view = this.host.view;
    const place = view?.dom.parentNode;
    if (!view || !place) return undefined;
    if (!this.overlay || this.overlay.parentNode !== place) {
      this.overlay?.remove();
      const overlay = view.dom.ownerDocument.createElement('div');
      overlay.className = OVERLAY_CLASS;
      if (hasPopover(overlay)) overlay.setAttribute('popover', 'manual');
      else overlay.hidden = true;
      place.appendChild(overlay);
      this.overlay = overlay;
      // The top layer stacks in the order things were shown: a dialog or a popover the page opens after the layer covers it.
      // So the layer is raised again when what it holds changes (a list shown, moved, filled), when the content gets the focus
      // (back in a dialog opened again), and when a popover or a dialog of the page opens (where the browser tells it).
      this.observer?.disconnect();
      const Observer = view.dom.ownerDocument.defaultView?.MutationObserver;
      if (hasPopover(overlay) && Observer) {
        this.observer = new Observer(() => this.raise());
        this.observer.observe(overlay, { subtree: true, childList: true, attributes: true, characterData: true });
      }
      this.focusTarget?.removeEventListener('focusin', this.onFocus);
      this.focusTarget?.ownerDocument.removeEventListener('toggle', this.onToggle, true);
      this.focusTarget = view.dom as HTMLElement;
      this.focusTarget.addEventListener('focusin', this.onFocus);
      this.focusTarget.ownerDocument.addEventListener('toggle', this.onToggle, true);
    }
    return this.overlay;
  }

  /**
   * Shows the overlay layer over everything the page shows now: in the top layer, again, where the browser has popovers (hidden
   * then shown, which puts it last there). Not while the focus is in it: hiding a popover moves the focus out of it.
   */
  private raise() {
    const overlay = this.overlay;
    if (!overlay?.childElementCount) return;
    if (!hasPopover(overlay)) {
      overlay.hidden = false;
      return;
    }
    if (overlay.contains(overlay.ownerDocument.activeElement)) return;
    try {
      if (overlay.matches(':popover-open')) overlay.hidePopover();
      overlay.showPopover();
    } catch {
      // Not in a document (yet): it shows when an element is mounted again.
    }
  }

  private hideEmptyOverlay() {
    const overlay = this.overlay;
    if (!overlay || overlay.childElementCount) return;
    if (!hasPopover(overlay)) overlay.hidden = true;
    else if (overlay.matches(':popover-open')) overlay.hidePopover();
  }

  /** The context of a plugin: the editor's, and what is the runtime's. Once the plugin has stopped, it changes nothing. */
  private contextOf(owner: ActivePlugin): PluginContext {
    const base = this.host.context();
    const host = this.host;
    const noop: Dispose = () => undefined;
    return {
      get host() {
        return base.host;
      },
      textType: base.textType,
      mode: base.mode,
      get readOnly() {
        return base.readOnly;
      },
      get selection() {
        return base.selection;
      },
      getDocument: () => base.getDocument(),
      textBefore: max => base.textBefore(max),
      textBetween: (from, to) => base.textBetween(from, to),
      is: query => base.is(query),
      apply: operations => owner.alive && base.apply(operations),
      exec: (command, args) => owner.alive && base.exec(command, args),
      canExec: (command, args) => base.canExec(command, args),
      onUpdate: listener => {
        if (!owner.alive || typeof listener !== 'function') return noop;
        // Each registration its own: the same function twice is two listeners.
        const own = (update: EditorUpdate) => listener(update);
        owner.listeners.add(own);
        return () => void owner.listeners.delete(own);
      },
      setDecorations: decorations => {
        if (!owner.alive) return;
        const state = host.state;
        const set = decorationsKey.getState(state);
        const made = this.decorationsOf(owner, decorations, state.doc);
        // Nothing before, nothing now: no transaction.
        if (!made.length && !set?.find(undefined, undefined, spec => spec.owner === owner.id).length) return;
        host.applyQuietly(state.tr.setMeta(decorationsKey, { kind: 'set', owner: owner.id, decorations: made } satisfies DecorationMeta));
      },
      onKey: (chord: KeyChord, handler) => {
        if (!owner.alive || typeof handler !== 'function') return noop;
        let engineChord: string;
        try {
          engineChord = toEngineChord(chord);
        } catch (error) {
          report(owner.name, `onKey("${chord}")`, error);
          return noop;
        }
        const key: KeyHandler = { owner, handler, order: ++keyCount, matches: keydownHandler({ [engineChord]: () => true }) as KeyHandler['matches'] };
        // The host's plugins first; within each, the latest first.
        this.keys = [...this.keys, key].sort((a, b) => Number(b.owner.host) - Number(a.owner.host) || b.order - a.order);
        return () => void (this.keys = this.keys.filter(other => other !== key));
      },
      coordsAt: position => {
        const view = host.view;
        const zero: Rect = { left: 0, top: 0, right: 0, bottom: 0 };
        if (!view || !owner.alive) return zero;
        const size = host.state.doc.content.size;
        const at = Math.min(Math.max(0, Math.floor(Number(position) || 0)), size);
        try {
          const { left, top, right, bottom } = view.coordsAtPos(at);
          return { left, top, right, bottom };
        } catch {
          return zero;
        }
      },
      canApply: operations => {
        if (!owner.alive) return false;
        try {
          return applyOperations(host.state.tr, operations);
        } catch {
          return false;
        }
      },
      setAttributes: (attributes: EditableAttributes) => {
        if (!owner.alive) return;
        const next: Record<string, string> = {};
        for (const [name, value] of Object.entries(attributes && typeof attributes === 'object' ? attributes : {})) {
          const problem = editableAttributeProblem(name, value);
          if (problem) report(owner.name, 'setAttributes()', new TypeError(`${problem}: left out`));
          else if (typeof value === 'string') next[name] = value;
        }
        const before = owner.attributes;
        if (Object.keys(next).length === Object.keys(before).length && Object.entries(next).every(([name, value]) => before[name] === value)) return;
        owner.attributes = next;
        host.attributesChanged();
      },
      mount: element => {
        const overlay = owner.alive && element instanceof HTMLElement ? this.layer() : undefined;
        if (!overlay) return noop;
        overlay.appendChild(element);
        owner.elements.add(element);
        this.raise();
        return () => {
          if (!owner.elements.delete(element)) return;
          element.remove();
          this.hideEmptyOverlay();
        };
      },
    };
  }
}

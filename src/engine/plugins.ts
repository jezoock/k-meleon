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
import type { Decoration, Dispose, EditorContext, EditorPlugin, EditorUpdate, KeyChord, PluginContext, Rect } from '../core';
import { toEngineChord } from './keymap';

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
}

/** A plugin to start, and whether the host gave it (else its text type). */
export interface PluginEntry {
  plugin: EditorPlugin;
  host: boolean;
}

/** The decorations of the plugins, as one set: each decoration knows the plugin it is of (`spec.owner`). */
const decorationsKey = new PluginKey<DecorationSet>('km-plugin-decorations');

type DecorationMeta = { kind: 'set'; owner: number; decorations: PmDecoration[] } | { kind: 'clear' };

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
  dispose?: Dispose | void;
}

let ownerCount = 0;
let keyCount = 0;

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
  /** Updates that came while the listeners heard another one: each listener hears them in order. */
  private readonly pending: EditorUpdate[] = [];
  private notifying = false;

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

  /** Whether plugins are running (between `start()` and `stop()`). */
  get running(): boolean {
    return this.active.length > 0;
  }

  /** Runs the setups of plugins, in order. */
  start(entries: readonly PluginEntry[]): void {
    this.stop();
    for (const { plugin, host } of entries) {
      const owner: ActivePlugin = { id: ++ownerCount, name: plugin.name, host, alive: true, listeners: new Set(), elements: new Set() };
      this.active.push(owner);
      if (!plugin.setup) continue;
      const context = this.contextOf(owner);
      let failed = false;
      try {
        owner.dispose = plugin.setup(context);
      } catch (error) {
        report(owner.name, 'its setup', error);
        failed = true;
      }
      // A setup that threw is stopped: what it registered before goes.
      if (failed) this.end(owner, false);
    }
  }

  /** Runs the disposers, last plugin first, and removes what each plugin registered, the overlay layer with them. */
  stop(): void {
    const active = this.active;
    this.active = [];
    for (const owner of [...active].reverse()) this.end(owner, true);
    this.keys = [];
    this.pending.length = 0;
    this.overlay?.remove();
    this.overlay = undefined;
    if (decorationsKey.getState(this.host.state) !== DecorationSet.empty)
      this.host.applyQuietly(this.host.state.tr.setMeta(decorationsKey, { kind: 'clear' } satisfies DecorationMeta));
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
    const state = this.host.state;
    const set = decorationsKey.getState(state);
    if (set && set.find(undefined, undefined, spec => spec.owner === owner.id).length)
      this.host.applyQuietly(state.tr.setMeta(decorationsKey, { kind: 'set', owner: owner.id, decorations: [] } satisfies DecorationMeta));
  }

  /** Tells the listeners of an update: once per transaction, in order, an update made by a listener after the one it heard. */
  notify(update: EditorUpdate): void {
    if (!this.running) return;
    this.pending.push(update);
    if (this.notifying) return;
    this.notifying = true;
    try {
      while (this.pending.length) {
        const next = this.pending.shift() as EditorUpdate;
        for (const owner of [...this.active])
          for (const listener of [...owner.listeners]) if (owner.alive) guarded(owner, 'a listener of onUpdate()', () => listener({ ...next }), undefined);
      }
    } finally {
      this.notifying = false;
    }
  }

  /** A key down in the view: the handlers of the plugins, in order, until one takes it. Not while the user cannot edit. */
  private keyDown(view: EditorView, event: KeyboardEvent): boolean {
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
    const attrsOf = (decoration: { class?: string; attrs?: Readonly<Record<string, string>> }) => ({
      ...(decoration.attrs ?? {}),
      ...(decoration.class ? { class: decoration.attrs?.class ? `${decoration.attrs.class} ${decoration.class}` : decoration.class } : {}),
    });
    const result: PmDecoration[] = [];
    for (const decoration of decorations ?? []) {
      const spec = { owner: owner.id };
      if (decoration?.kind === 'inline') {
        if (inDoc(decoration.from) && inDoc(decoration.to) && decoration.from < decoration.to)
          result.push(PmDecoration.inline(decoration.from, decoration.to, attrsOf(decoration), spec));
      } else if (decoration?.kind === 'block') {
        if (!inDoc(decoration.at)) continue;
        // The innermost block around the position; between blocks, the one after it.
        const $at = doc.resolve(decoration.at);
        const after = $at.nodeAfter;
        const [from, node] = $at.depth > 0 ? [$at.before(), $at.parent] : [decoration.at, after];
        if (node && !node.isInline) result.push(PmDecoration.node(from, from + node.nodeSize, attrsOf(decoration), spec));
      } else if (decoration?.kind === 'widget') {
        if (!inDoc(decoration.at) || typeof decoration.render !== 'function') continue;
        const render = decoration.render;
        // A widget that cannot be drawn is an empty element: the view goes on.
        const toDOM = (view: EditorView) => guarded(owner, 'the render of a widget', render, null) ?? view.dom.ownerDocument.createElement('span');
        result.push(PmDecoration.widget(decoration.at, toDOM, { ...spec, side: decoration.side === -1 ? -1 : 1 }));
      }
    }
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
    }
    return this.overlay;
  }

  private showOverlay(overlay: HTMLElement) {
    if (!hasPopover(overlay)) {
      overlay.hidden = false;
      return;
    }
    try {
      if (!overlay.matches(':popover-open')) overlay.showPopover();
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
      mount: element => {
        const overlay = owner.alive && element instanceof HTMLElement ? this.layer() : undefined;
        if (!overlay) return noop;
        overlay.appendChild(element);
        owner.elements.add(element);
        this.showOverlay(overlay);
        return () => {
          if (!owner.elements.delete(element)) return;
          element.remove();
          this.hideEmptyOverlay();
        };
      },
    };
  }
}

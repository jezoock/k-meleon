// `createAutocomplete()`: an `EditorPlugin` that suggests, while the user types a trigger (`@lé`), what to insert in its place
// (an entity, `[@Léa](km:user/42)` in Markdown). It uses the public plugin contract only (src/core/plugin.ts): the text
// before the caret (`textBefore()`), the updates, decorations for the query, key handlers, the overlay layer for the list,
// the ARIA attributes of the combobox pattern on the editable element, and `apply()` for the choice: one undo step of its own,
// in the history of the editor or of the block builder around it. The list is `<ds-suggestions>` of dot-stash, which the
// editor defines in both builds, in the custom elements build when the plugin first mounts one
// (src/components/km-editor/suggestion-list.ts): until it is defined, the list keeps what it is told and the keys are taken
// here. docs/adr/0011-autocomplete.md.
//
// The list opens on typing only: an edit of the user before the caret, from the trigger on (a character typed or deleted, the
// text of an input method or a dead key), that leaves a trigger with its query before the caret. A move of the caret keeps it
// open while it stays in the query, and closes it when it leaves; an edit that is no typing (a paste, a drop, undo, redo, a
// forward Delete, a change of the value) closes it, as `EditorUpdate.input` and the text before the caret tell. Escape closes
// it until the query changes or the trigger is typed again. An entity trigger opens only where the text type takes an entity
// (`canApply()`): the list of a plain editor would choose nothing.

import type {
  AutocompleteMatch,
  AutocompleteOptions,
  Dispose,
  EditableAttributes,
  EditorPlugin,
  EditorUpdate,
  KmNode,
  PluginContext,
  ProviderContext,
  Rect,
  Suggestion,
} from '../core';
import { autocompleteLabels } from './labels';
import { Search, type SearchState } from './search';
import { stillMatching, type SuggestionOption } from './suggestions';
import { compileTrigger, describeTrigger, matchTrigger, type CompiledTrigger } from './triggers';

const LIST_TAG = 'ds-suggestions';
/** The class of the list, which the theme styles (scss/themes/default/_autocomplete.scss). */
export const LIST_CLASS = 'km-autocomplete';
/** The class of the trigger and its query in the text, while the list is open. */
export const QUERY_CLASS = 'km-autocomplete-query';
/** The keys an open list takes; the others stay with the editor (Home, End, the characters). */
const LIST_KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter', 'Tab', 'Escape'] as const;
/** What, right after a choice, needs no space before it: a space, or a punctuation mark. */
const NO_SPACE_BEFORE = /^[\s\p{P}]/u;
/** The nodes a choice may end with to get a space after it: text, and the entity. A block (a heading, a rule) gets none. */
const INLINE_ENDS = new Set(['text', 'entity']);

/** A trigger before the caret, in the positions of the document. */
interface Found {
  trigger: CompiledTrigger;
  query: string;
  from: number;
  to: number;
}

/** The part of ds-suggestions the plugin uses (the global type of dot-stash, `HTMLDsSuggestionsElement`, without its JSX). */
type SuggestionList = HTMLElement & {
  options: unknown;
  open: boolean;
  loading: boolean;
  showEmpty: boolean;
  tabChooses: boolean;
  label: string;
  labels: unknown;
  readonly listId?: string;
  readonly handleKey?: (event: KeyboardEvent) => boolean;
  /** The methods are there once the element is defined. */
  first?(): Promise<void>;
  place?(anchor: (() => Rect | null | undefined) | null, options?: { bottom?: () => number | undefined }): Promise<void>;
  componentOnReady?(): Promise<unknown>;
};

/** What the plugin sets on the list, apart from what an element has anyway (`dir`, `hidden`). */
type ListSettings = Partial<Pick<SuggestionList, 'label' | 'labels' | 'tabChooses' | 'showEmpty' | 'loading' | 'options' | 'open'>>;

/** The ids of the elements of each editor's list: unique in the page. */
let lists = 0;

/** The top of a bar docked at the bottom of the screen (`data-km-docked`: the toolbar, the bar of the block builder), above which the list stays. */
const dockedTop = (document: Document): number | undefined => {
  let top: number | undefined;
  for (const bar of Array.from(document.querySelectorAll<HTMLElement>('[data-km-docked]'))) {
    const rect = bar.getBoundingClientRect();
    if (rect.height > 0 && (top === undefined || rect.top < top)) top = rect.top;
  }
  return top;
};

const sameMatch = (a: Found | undefined, b: Found | undefined): boolean => !!a && !!b && a.trigger === b.trigger && a.from === b.from;

/**
 * The context a provider gets (`DataProvider.connect()`): an object of the members of `ProviderContext` only, bound to the
 * plugin's. A narrower type would not be enough: what decorates, takes keys or edits would act in the name of the
 * autocompletion (take away the underline of its query or the role of its combobox).
 */
const providerContext = (context: PluginContext): ProviderContext => ({
  // Read when asked, as in the context of the plugin.
  get host() {
    return context.host;
  },
  textType: context.textType,
  mode: context.mode,
  get readOnly() {
    return context.readOnly;
  },
  get selection() {
    return context.selection;
  },
  getDocument: () => context.getDocument(),
  textBefore: max => context.textBefore(max),
  textBetween: (from, to) => context.textBetween(from, to),
  is: query => context.is(query),
  canExec: (command, args) => context.canExec(command, args),
  canApply: operations => context.canApply(operations),
  coordsAt: position => context.coordsAt(position),
  onUpdate: listener => context.onUpdate(listener),
});

/**
 * The autocompletion of one editor: started by the setup of the plugin, stopped by its disposer, which takes away everything
 * it set up (the list, its listeners, a pending search, the attributes and decorations, which the editor also removes).
 */
class Autocompletion {
  private readonly search: Search;
  private readonly idPrefix = `km-autocomplete-${++lists}`;
  /** How far back the triggers read. */
  private readonly window: number;
  private list: SuggestionList | undefined;
  /** What the list was told: given again once it is defined, as its constructor then writes the defaults over it. */
  private readonly settings: ListSettings = {};
  private unmount: Dispose | undefined;
  /** The trigger the list is open for. */
  private match: Found | undefined;
  /** A trigger closed with Escape (or right after a choice): it stays closed while its query is the same. */
  private dismissed: { trigger: CompiledTrigger; from: number; query: string } | undefined;
  /** The text before the caret, and the caret, at the last update: what tells typing from another edit. */
  private last: { text: string; head: number };
  private options: readonly SuggestionOption[] = [];
  private answered = false;
  private activeId: string | null = null;
  private readonly disposers: Dispose[] = [];
  private stopped = false;
  /** While a choice is applied: the update it makes is no typing, whatever text it leaves before the caret. */
  private choosing = false;
  /** The triggers, each with the provider of this editor. */
  private readonly triggers: readonly CompiledTrigger[];
  /** Whether the text type of the editor has the textblock of a `block` trigger, by its name, once asked. */
  private readonly hasBlock = new Map<string, boolean>();

  constructor(
    private readonly context: PluginContext,
    triggers: readonly CompiledTrigger[],
    /** What the plugin told on the console, in any of its editors. */
    private readonly reported: Set<string>,
  ) {
    // Before this listens to updates: a provider that keeps what it read from the editor drops it before it is asked.
    this.triggers = triggers.map(trigger => this.connect(trigger));
    this.window = Math.max(...triggers.map(trigger => trigger.window));
    this.search = new Search(this.idPrefix, state => this.searched(state), reported);
    this.last = this.textAtCaret();
    this.disposers.push(context.onUpdate(update => this.updated(update)));
    for (const key of LIST_KEYS) this.disposers.push(context.onKey(key, event => this.key(event)));
    const host = context.host;
    host.addEventListener('focusout', this.focusOut);
    // Read-only or disabled while the list is open: the user cannot edit, nothing is suggested. What is observed is the text
    // ceasing to be editable, not the `readonly` attribute of the editor: that one may change first (Stencil delays the rest
    // of a render while a child of the editor, the list itself, is drawing), when `context.readOnly` is still `false`.
    const observer = new MutationObserver(() => context.readOnly && this.close());
    observer.observe(host, { attributes: true, attributeFilter: ['contenteditable'], subtree: true });
    this.disposers.push(() => {
      host.removeEventListener('focusout', this.focusOut);
      observer.disconnect();
    });
  }

  readonly dispose = (): void => {
    if (this.stopped) return;
    this.stopped = true;
    this.search.cancel();
    this.match = undefined;
    for (const dispose of this.disposers.splice(0)) dispose();
    if (this.list) {
      this.list.removeEventListener('optionSelected', this.selected);
      this.list.removeEventListener('activeChange', this.activeChanged);
      this.list.removeEventListener('suggestionsDismiss', this.dismissedByList);
      this.list.open = false;
      void this.list.place?.(null);
    }
    this.unmount?.();
    this.list = this.unmount = undefined;
  };

  /**
   * A trigger with the provider of this editor, where its provider reads the editor (`DataProvider.connect()`). Where that
   * fails, the provider itself is searched, and the console says so once for the plugin.
   */
  private connect(trigger: CompiledTrigger): CompiledTrigger {
    if (typeof trigger.provider.connect !== 'function') return trigger;
    const what = `k-meleon: the connect() of the provider of the autocompletion for ${describeTrigger(trigger)}`;
    try {
      const provider = trigger.provider.connect(providerContext(this.context));
      if (typeof provider?.search === 'function') return { ...trigger, provider };
      this.reportOnce(`connect-${trigger.index}`, `${what} returned no provider.`);
    } catch (error) {
      this.reportOnce(`connect-${trigger.index}`, `${what} threw.`, 'error', error);
    }
    return trigger;
  }

  //#region THE TEXT

  private textAtCaret(): { text: string; head: number } {
    return { text: this.context.textBefore(this.window), head: this.context.selection.head };
  }

  /** The trigger before the caret, if one matches there: the one that starts nearest to the caret, then the first. */
  private find(text: string): Found | undefined {
    const { selection, readOnly } = this.context;
    if (!selection.empty || selection.code || readOnly) return undefined;
    const atStart = text.length < this.window;
    let best: Found | undefined;
    for (const trigger of this.triggers) {
      const own = text.length > trigger.window ? text.slice(text.length - trigger.window) : text;
      const found = matchTrigger(trigger, own, selection.block.type, own.length === text.length ? atStart : false);
      if (!found) continue;
      const from = selection.head - (own.length - found.start);
      if (!best || from > best.from) best = { trigger, query: found.query, from, to: selection.head };
    }
    return best;
  }

  /**
   * Where the text before the caret changed since the last update, in positions of the document: `undefined` when it did not
   * (a move of the caret, a forward Delete, an edit after the caret). Both texts end at the caret, at most `window` long; an
   * edit before what they hold is told as a change at their start.
   */
  private changeStart(text: string, head: number): number | undefined {
    const { text: before, head: was } = this.last;
    const from = Math.max(was - before.length, head - text.length);
    const a = before.slice(from - (was - before.length));
    const b = text.slice(from - (head - text.length));
    const length = Math.min(a.length, b.length);
    let same = 0;
    while (same < length && a.charCodeAt(same) === b.charCodeAt(same)) same++;
    return same === a.length && same === b.length && was === head ? undefined : from + same;
  }

  /**
   * Whether an edit is typing for a trigger: an edit of the user, neither a paste, a drop, a cut nor undo or redo, that changed
   * the text before the caret from the start of the trigger on (an input method that replaces its text counts).
   */
  private isTyping(update: EditorUpdate, text: string, head: number, found: Found): boolean {
    if (update.origin !== 'user' || (update.input !== undefined && update.input !== 'composition')) return false;
    const start = this.changeStart(text, head);
    return start !== undefined && start >= found.from;
  }

  private updated(update: EditorUpdate): void {
    if (this.stopped) return;
    const current = this.textAtCaret();
    // The edit of a choice: `choose()` closed the list, and says what stays closed.
    if (this.choosing) {
      this.last = current;
      return;
    }
    const found = this.find(current.text);
    if (!found && update.docChanged && update.origin === 'user') this.tellMissingBlocks();
    const typing = !!found && update.docChanged && this.isTyping(update, current.text, current.head, found);
    this.last = current;
    if (!found) {
      this.dismissed = undefined;
      this.close();
      return;
    }
    // A paste, undo, redo, a forward Delete, a new value: not typing.
    if (update.docChanged && !typing) return this.close();
    // A move of the caret keeps the list open in the query it is in, and opens none.
    if (!update.docChanged && !sameMatch(found, this.match)) return this.close();
    if (!this.match && !update.docChanged) return;
    const dismissed = this.dismissed;
    if (dismissed && dismissed.trigger === found.trigger && dismissed.from === found.from && dismissed.query === found.query) return this.close();
    this.dismissed = undefined;
    if (!sameMatch(found, this.match) && !this.takesChoice(found)) return this.close();
    this.show(found);
  }

  /**
   * A `block` trigger in an editor whose text type has no such textblock (`character` outside a screenplay) can never open: the
   * console says so, once for the plugin, when the user writes there.
   */
  private tellMissingBlocks(): void {
    for (const trigger of this.triggers) {
      const block = trigger.block;
      if (block === undefined || this.reported.has(`no-block-${trigger.index}`)) continue;
      let has = this.hasBlock.get(block);
      if (has === undefined) {
        // Whether the schema takes one at the start of the document; nothing is changed.
        has = this.context.selection.block.type === block || this.context.canApply([{ op: 'replace', from: 0, to: 0, content: [{ type: block }] }]);
        this.hasBlock.set(block, has);
      }
      if (!has)
        this.reportOnce(
          `no-block-${trigger.index}`,
          `k-meleon: the autocompletion of ${describeTrigger(trigger)} does not open in the text type "${this.context.textType}", which has no such textblock.`,
          'warn',
        );
    }
  }

  /** Whether the editor takes what the trigger inserts there: an entity, in a text type (or a textblock) that has one. */
  private takesChoice(found: Found): boolean {
    const { trigger } = found;
    if (trigger.insert !== 'entity') return true;
    const probe: KmNode = { type: 'entity', attrs: { kind: trigger.entityKind!, id: 'probe', label: 'probe' } };
    if (this.context.canApply([{ op: 'replace', from: found.from, to: found.to, content: [probe] }])) return true;
    this.reportOnce(
      `no-entity-${trigger.index}`,
      `k-meleon: the autocompletion of ${describeTrigger(trigger)} inserts entities, which the text type "${this.context.textType}" does not take here: it does not open. Use a type with entities (markdown, html), or insert: 'text'.`,
      'warn',
    );
    return false;
  }

  //#endregion

  //#region THE LIST

  /** Opens the list for a trigger, or follows its query. */
  private show(found: Found): void {
    const list = this.listFor();
    const opening = !sameMatch(found, this.match);
    const changed = opening || found.query !== this.match?.query;
    this.match = found;
    this.context.setDecorations([{ kind: 'inline', from: found.from, to: found.to, class: QUERY_CLASS }]);
    if (opening) {
      const { trigger } = found;
      const labels = autocompleteLabels(this.context.host);
      list.dir = getComputedStyle(this.context.host).direction === 'rtl' ? 'rtl' : 'ltr';
      this.options = [];
      this.answered = false;
      this.tell({
        label: trigger.label ?? labels.autocompleteList,
        labels: { loading: labels.autocompleteLoading, empty: labels.autocompleteEmpty, count: { one: labels.autocompleteCountOne, other: labels.autocompleteCount } },
        tabChooses: trigger.tabChooses,
        showEmpty: false,
        loading: false,
        options: this.options,
        open: true,
      });
    }
    if (changed && !opening && this.options.length) {
      // Until the answer for the new query comes, the list keeps only the suggestions of the last one that hold it, so that Enter
      // never inserts one for another query (`@a`, then `@zzz`: not "alice"). A synchronous or cached answer replaces them at once.
      this.options = stillMatching(this.options, found.query);
      this.tell({ options: this.options });
      this.answered = false;
    }
    if (changed) this.search.run(found.trigger, found.query, opening);
    this.syncAttributes();
  }

  /** The answer of a provider, or its waiting. */
  private searched(state: SearchState): void {
    const list = this.list;
    const match = this.match;
    if (!list || !match || state.trigger !== match.trigger || state.query !== match.query) return;
    if (state.options) {
      this.options = state.options;
      this.answered = true;
      this.tell({ options: this.options, showEmpty: state.trigger.showEmpty, loading: false });
      // The best match first, again, whatever was active before.
      if (state.options.length) void list.first?.();
    } else this.tell({ loading: state.loading });
    this.syncAttributes();
  }

  /** Closes the list (it stays in the overlay, closed, for the next time). */
  private close(): void {
    this.search.cancel();
    if (!this.match) return;
    this.match = undefined;
    this.options = [];
    this.activeId = null;
    this.tell({ open: false, loading: false });
    this.context.setDecorations([]);
    this.syncAttributes();
  }

  /** Escape: closed until the query changes, or the trigger is typed again. */
  private dismiss(): void {
    const match = this.match;
    if (match) this.dismissed = { trigger: match.trigger, from: match.from, query: match.query };
    this.close();
  }

  /** Whether the list shows something: options, or a text (loading, no result). */
  private get shown(): boolean {
    const list = this.list;
    return !!this.match && !!list && (this.options.length > 0 || list.loading || (list.showEmpty && this.answered));
  }

  /** The combobox attributes of the editable element while the list shows something; the editor's own else. */
  private syncAttributes(): void {
    if (this.stopped) return;
    const listId = this.list?.listId;
    const attributes: EditableAttributes =
      this.shown && listId
        ? {
            'role': 'combobox',
            'aria-expanded': 'true',
            'aria-autocomplete': 'list',
            'aria-haspopup': 'listbox',
            'aria-controls': listId,
            'aria-activedescendant': this.options.length ? this.activeId : null,
          }
        : {};
    this.context.setAttributes(attributes);
  }

  /** Sets properties of the list, which keeps them until it is defined. */
  private tell(settings: ListSettings): void {
    if (!this.list) return;
    Object.assign(this.settings, settings);
    Object.assign(this.list, settings);
  }

  /** The list, created the first time one opens, in the overlay layer of the editor. */
  private listFor(): SuggestionList {
    if (this.list) return this.list;
    const document = this.context.host.ownerDocument;
    const registry = (document.defaultView ?? window).customElements;
    const defined = !!registry.get(LIST_TAG);
    const list = document.createElement(LIST_TAG) as SuggestionList;
    list.classList.add(LIST_CLASS);
    list.addEventListener('optionSelected', this.selected);
    list.addEventListener('activeChange', this.activeChanged);
    list.addEventListener('suggestionsDismiss', this.dismissedByList);
    // Not defined yet (the custom elements build loads it when it is mounted): it shows no box until then.
    list.hidden = !defined;
    this.list = list;
    this.unmount = this.context.mount(list);
    if (defined) this.placeList(list);
    else void registry.whenDefined(LIST_TAG).then(() => this.listDefined(registry, list));
    return list;
  }

  /** The list is defined now: it gets what it was told, and its place. */
  private listDefined(registry: CustomElementRegistry, list: SuggestionList): void {
    if (this.stopped || this.list !== list) return;
    // Out of the page (the editor left it), `define()` did not upgrade it.
    registry.upgrade(list);
    list.hidden = false;
    this.placeList(list);
    Object.assign(list, this.settings);
    this.syncAttributes();
  }

  private placeList(list: SuggestionList): void {
    const document = this.context.host.ownerDocument;
    void list.place?.(() => this.anchor(), { bottom: () => dockedTop(document) });
    // The id of the listbox is known once the list is loaded (the lazy build loads it at its first opening).
    void list.componentOnReady?.().then(() => this.syncAttributes());
  }

  /** Where the list goes: under the start of the trigger (or above it, where there is more room). */
  private anchor(): Rect | undefined {
    return this.match && !this.stopped ? this.context.coordsAt(this.match.from) : undefined;
  }

  private readonly selected = (event: Event): void => {
    event.stopPropagation();
    const option = (event as CustomEvent<{ option: SuggestionOption }>).detail?.option;
    if (option?.suggestion) this.choose(option);
  };

  private readonly activeChanged = (event: Event): void => {
    event.stopPropagation();
    this.activeId = (event as CustomEvent<{ id: string | null }>).detail?.id ?? null;
    this.syncAttributes();
  };

  private readonly dismissedByList = (event: Event): void => {
    event.stopPropagation();
    this.dismiss();
  };

  /** The focus left the editor (not for the list: a press in it keeps the focus in the text). */
  private readonly focusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget;
    if (next instanceof Node && (this.list?.contains(next) || this.context.host.contains(next))) {
      // Within the editor: only the text keeps the list (a button of the toolbar does not).
      if (!(next instanceof HTMLElement) || !next.isContentEditable) this.close();
      return;
    }
    this.close();
  };

  //#endregion

  //#region KEYS

  /** A key of the list, while it shows something: the list takes it, or the editor has it. */
  private key(event: KeyboardEvent): boolean {
    const list = this.list;
    if (!list || !this.shown) return false;
    // The list takes them once it is loaded and placed (it takes none before it has its place, a frame after it opens).
    if (list.handleKey && list.classList.contains('--placed')) return list.handleKey(event);
    // Not loaded yet (both builds load its code at the first opening), or not placed yet: Enter (and Tab) choose the first
    // option, Escape closes, the arrows wait; nothing reaches the editor, which would split the paragraph or move the caret.
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
    const first = this.options.find(option => !option.disabled);
    if (event.key === 'Escape') this.dismiss();
    else if (event.key === 'Enter' || (event.key === 'Tab' && list.tabChooses)) {
      if (!first) return false;
      this.choose(first);
    } else if (event.key === 'Tab') return false;
    event.preventDefault();
    return true;
  }

  //#endregion

  //#region CHOOSING

  /** Inserts what a suggestion gives in place of the trigger and its query, as one undo step. */
  private choose(option: SuggestionOption): void {
    const match = this.match;
    if (!match || option.disabled || this.stopped) return;
    const { trigger } = match;
    const suggestion: Suggestion = option.suggestion;
    const context = this.context;
    let to = match.to;
    // The closing of a pair right after the caret is replaced too (`[[Pro|]]` → `[[Projet]]`, not `[[Projet]]]]`).
    if (trigger.close && context.textBetween(to, to + trigger.close.length) === trigger.close) to += trigger.close.length;
    const matched: AutocompleteMatch = { trigger: trigger.source, query: match.query, from: match.from, to };
    let content: string | KmNode[] | undefined;
    const text = trigger.keepTrigger ? `${trigger.open}${suggestion.label}${trigger.close}` : suggestion.label;
    if (trigger.insert === 'entity') content = [{ type: 'entity', attrs: { kind: trigger.entityKind!, id: suggestion.id, label: text } }];
    else if (trigger.insert === 'text') content = text;
    else {
      try {
        const given = trigger.insert(suggestion, matched);
        content = typeof given === 'string' ? given : Array.isArray(given) ? [...given] : undefined;
      } catch (error) {
        console.error('k-meleon: the insert() of an autocompletion threw; nothing was inserted.', error);
      }
    }
    this.close();
    if (content === undefined || content.length === 0) return;
    // A space after it, unless one follows already, or a punctuation mark; none after a block (a heading, a rule).
    const inline = typeof content === 'string' || INLINE_ENDS.has(content[content.length - 1]?.type);
    if (trigger.space && inline && !NO_SPACE_BEFORE.test(context.textBetween(to, to + 1))) {
      content = typeof content === 'string' ? `${content} ` : [...content, { type: 'text', text: ' ' }];
    }
    // Its update is no typing: what it leaves before the caret does not open the list again (`dismissed`, below).
    this.choosing = true;
    let applied: boolean;
    try {
      applied = context.apply([{ op: 'replace', from: match.from, to, content }]);
    } finally {
      this.choosing = false;
    }
    if (!applied) {
      const what = typeof content === 'string' ? 'a text' : content.map(node => node.type).join(', ');
      this.reportOnce(
        `insert-${trigger.index}`,
        `k-meleon: the editor (text type "${context.textType}") refused what the autocompletion of ${describeTrigger(trigger)} inserts (${what}) at its trigger: nothing was inserted.`,
      );
      return;
    }
    // What the choice left before the caret may be a trigger again (a text inserted in a `block` trigger): it is not reopened.
    const again = this.find(context.textBefore(this.window));
    this.dismissed = again ? { trigger: again.trigger, from: again.from, query: again.query } : undefined;
    this.last = this.textAtCaret();
    try {
      trigger.source.onChoose?.(suggestion, matched);
    } catch (error) {
      console.error('k-meleon: the onChoose() of an autocompletion threw.', error);
    }
  }

  //#endregion

  private reportOnce(key: string, message: string, level: 'error' | 'warn' = 'error', ...details: unknown[]): void {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    console[level](message, ...details);
  }
}

/**
 * Creates the autocompletion plugin: give it to `<km-editor>.plugins` (or to `TextType.plugins`). Throws a `TypeError` for
 * options it cannot run (docs/guides/autocomplete.md).
 */
export const createAutocomplete = (options: AutocompleteOptions): EditorPlugin => {
  if (!options || typeof options !== 'object') throw new TypeError('createAutocomplete(): options must be an object');
  if (!Array.isArray(options.triggers) || options.triggers.length === 0) throw new TypeError('createAutocomplete(): options.triggers must be a list of triggers');
  const name = options.name ?? 'autocomplete';
  if (typeof name !== 'string' || !name) throw new TypeError('createAutocomplete(): options.name must be a non-empty string');
  const triggers = options.triggers.map(compileTrigger);
  // One plugin may be that of many editors (the blocks of a builder): each thing is told once for all of them.
  const reported = new Set<string>();
  return {
    name,
    setup: context => new Autocompletion(context, triggers, reported).dispose,
  };
};

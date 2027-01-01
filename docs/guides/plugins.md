# Editor plugins

A plugin adds to `<km-editor>` what a text type cannot say as data: code that watches the text at the caret, decorates it, takes keys and shows an element next to the caret. Autocompletion (V4: mentions, tags) is the first use: `createAutocomplete()` of `k-meleon/autocomplete` is a plugin, written on this contract only ([Autocompletion](autocomplete.md)). A plugin never sees the editing engine: it works through a `PluginContext` ([ADR 0006](../adr/0006-plugins-and-entities.md)).

From 0.6.0, `EditorPlugin`, `PluginContext`, `Decoration`, `EditorUpdate`, `EditorInput`, `EditableAttribute`, `EditableAttributes`, `Rect` and `Dispose` (types of `k-meleon`) follow the [stability policy](../stability.md); some [may grow](#what-may-grow) in a minor release.

## Attaching plugins

```js
import { mentions } from './mentions.js';

const editor = document.querySelector('km-editor');
editor.plugins = [mentions];
```

- `plugins` is a property only (no attribute). Other plugin objects (added, removed, replaced or in another order) stop the plugins running and start those given. The same plugin objects in the same order change nothing, in a new array or the same one: they keep running, so a host that builds a new array at each render (or hands one list to many editors) does not restart them. Changes made inside an array are not seen: assign one. The property is a `readonly EditorPlugin[]`, so that a list that is read-only already (`textType.plugins`) is assigned as it is, and TypeScript refuses a `push()` into the list it gives back.
- A text type can bring plugins too (`TextType.plugins`, see [Writing a text type](custom-text-types.md)). The host's come first, then the type's. A plugin is refused and reported on the console (`k-meleon: the plugin "…" was refused: …`), and none of it applies, when it has no `name`, has the name of one before it, or holds data the editor cannot use: a chord that is none (`Ctlr-x`), a binding that names no command, an input rule without `match` or whose pattern does not compile, a command without `run`, a `setup` that is not a function. The other plugins run, and those that were running keep running.
- Plugins run in the rich view only: not in the source view, and not while the editor is out of the page.
- `<km-block-builder>.plugins` gives plugins to the editor of every text block, under the same rules, before those of the block's text type ([In the block builder](autocomplete.md#in-the-block-builder-plugins)). A plugin's `setup()` runs once per editor, and a refused plugin is reported once, not once a block. The edits of plugins go into the builder's history. The builder gives each key to the `onKey()` handlers of that editor before its own (Enter and Backspace at the ends of a block, Escape, the arrows across blocks, its "/" menu): a handler that takes Enter or Escape for an open list keeps the block whole and the caret in it. While a plugin's list is open (`aria-expanded="true"` set with `setAttributes()`), the builder opens no "/" menu, and closes the one that was open. **A handler takes a key only while the plugin shows something that the key is for**, and returns `false` otherwise: a plugin that takes Enter with nothing open stops the split of a block (and Backspace the join, Escape the way out of the editor, the arrows the way to the next block).

## The smallest plugin

```ts
import type { EditorPlugin } from 'k-meleon';

// Mod+Enter submits the form of the editor.
export const submitOnModEnter: EditorPlugin = {
  name: 'submit-on-mod-enter',
  setup(context) {
    context.onKey('Mod-Enter', () => {
      context.host.closest('form')?.requestSubmit();
      return true;
    });
  },
};
```

What a setup registers through its context (listeners, key handlers, decorations, mounted elements) is removed by the editor when the plugin stops, whatever the plugin does. The setup may return a disposer for the rest: a timer, a pending request, a listener on `window`.

## Lifecycle

`setup(context)` runs when the plugin becomes active, its disposer when it stops. A plugin is active while the rich view of the editor is in the page with a text type or `plugins` that have it. So it stops and starts again when:

- the editor leaves the page and comes back (a move in the DOM, a framework that remounts it);
- the user or the host switches to the source view and back;
- the text type changes (a type plugin stops for good if the new type does not have it);
- `plugins` is given other plugins.

A setup may be `async`, or return any thenable (`Dispose | void | PromiseLike<Dispose | void>`): a promise that rejects is reported and stops the plugin, and the disposer it resolves with runs when the plugin stops, or at once if it stopped meanwhile. A setup or a disposer that sets `plugins` is followed once the setups (or disposers) running are done, never in the middle of them.

A context belongs to one activation: once the plugin stopped, its `apply()` and `exec()` do nothing and return `false`, `setDecorations()` and `mount()` do nothing. Do not keep it past the disposer.

## The context

`PluginContext` is the `EditorContext` of commands (`host`, `textType`, `mode`, `readOnly`, `selection`, `getDocument()`, `textBefore()`, `textBetween()`, `is()`, `apply()`, `exec()`, `canExec()`) and seven members:

| Member                        | What it does                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onUpdate(listener)`          | Calls `listener({ docChanged, selectionChanged, origin, input })` after each edit or move of the selection, once, with `origin` `'user'` (typing, paste, a command, a plugin's own `apply()`) or `'api'` (`value`, `setValue()`, `setDocument()`), and, for some edits of the user, what made them (below). A change of decorations is no update. |
| `setDecorations(decorations)` | Replaces this plugin's decorations: `inline` (classes or attributes on a range), `block` (on the innermost block around a position; between two blocks, in the document, a list or a quote, on the one after it) and `widget` (an element at a position). They follow later edits until replaced. Positions outside the document are left out.    |
| `onKey(chord, handler)`       | Handles a key before every key binding: `handler(event)` returns `true` when it took it. Chords are those of key bindings (`Enter`, `ArrowDown`, `Mod-Space`).                                                                                                                                                                                    |
| `coordsAt(position)`          | The rectangle of a position, in viewport coordinates, to place an element next to the text. A position outside the document is clamped.                                                                                                                                                                                                           |
| `mount(element)`              | Shows an element in the overlay layer of the editor (below).                                                                                                                                                                                                                                                                                      |
| `setAttributes(attributes)`   | Sets ARIA attributes of the combobox pattern on the editable element (below), over the editor's own; `{}` gives them back.                                                                                                                                                                                                                        |
| `canApply(operations)`        | Whether `apply(operations)` would apply now, changing nothing: what the schema of the text type takes at a place (an entity where the type has none does not).                                                                                                                                                                                    |

Each returns a `Dispose` (but `setDecorations()`, `coordsAt()`, `setAttributes()` and `canApply()`), to remove what it added earlier than the stop.

**The attributes of a decoration** (`attrs` of an `inline` or `block` one) are attributes of the DOM: `class` is added to the classes of the element (with the decoration's own `class`), and the other keys are set as attributes. `nodeName` is no attribute: it is left out and reported on the console, once for a call, so that a decoration never wraps what it covers in another element. A key the browser does not take as the name of an attribute (`'a b'`, `''`) is left out and reported the same way; the other attributes and the decoration stay. The browser decides (`setAttribute()`), as browsers do not all accept the same unusual names yet, so keep to names such as `data-…`.

**Edits.** `apply(operations)` and `exec(command)` are the user's edits: one undo step, `kmInput` and `kmChange`, an update with origin `'user'`, and, in a block builder, an entry of its history. They run in a read-only editor too, as commands from code do: check `context.readOnly` before opening a list or editing.

**What made an edit.** `input` is `'paste'`, `'drop'`, `'cut'`, `'history'` (undo, redo) or `'composition'` (an input method, a dead key), where the editor knows it; it is left out for typing, deleting, a command and an edit of a plugin. A plugin that reacts to typing only (an autocompletion) tells it from the rest by it and by the text before the caret: a forward Delete leaves that text as it was.

**Reading the text.** `textBefore(max)` gives the text of the block before the caret, with each inline atom as U+FFFC, so that `selection.head - text.length` is where it starts. `selection.code` says whether the caret is in code (a code block, inline code), where a list should not open. `getDocument()` builds the whole document: do not call it on every key in a large one.

**The attributes of the editable element.** A list of suggestions keeps the focus in the text, which points to it: the [editable combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) pattern. `setAttributes()` sets those attributes, and only those: `role` (`combobox` only, which replaces `textbox` and takes `aria-multiline` away while it is set), `aria-expanded` (`true`, `false`), `aria-autocomplete` (`list`, `inline`, `both`, `none`), `aria-haspopup` (`listbox`, `menu`, `dialog`, `grid`, `tree`, `true`, `false`), and `aria-controls`, `aria-activedescendant` and `aria-describedby`, ids. Another name or value is left out and reported. A value of `null` removes the plugin's attribute; `{}` removes them all, as the plugin stopping does, and the editor's own come back. Where two plugins set one attribute, the first wins (the host's first).

## What may grow

The editor gives some shapes to a plugin and implements others. They may gain members in a minor release, so write for that:

- **A plugin** treats an input or an origin it does not know as something else: `EditorInput` and the `origin` of an `EditorUpdate` may gain values, so no `switch` over them is exhaustive (give it a `default`).
- **A host** implements `PluginContext`, `EditorUpdate` and `SelectionInfo` (and the `ProviderContext` of an [autocompletion](autocomplete.md#providers)) in its tests only: the editor implements them, and a new member breaks a mock, not an application.

## Keys

The order, for a key the editor gets:

1. The `onKey()` handlers, of the host's plugins first, then the type's; within a plugin, the latest added first. The first that returns `true` takes the key; one that throws is reported and passed.
2. The key bindings (`keymap`) of the plugins (host, then type), then of the text type, then of the core.
3. The browser.

A browser may send a key to the handlers right after a composition (an input method, Safari): a handler returns `false` for `event.isComposing`, as the autocompletion does.

Key handlers do not run while the editor is `readonly` or `disabled`. A suggestion list takes a key only while it shows something and returns `false` otherwise, so that Enter and the arrows work as usual then. In a block of `<km-block-builder>`, the builder asks the handlers first (above).

## The overlay layer

`mount(element)` puts the element in a layer of the editor, `.km-editor__overlay`, next to its editable element. The layer covers the viewport (`position: fixed; inset: 0`) and, where the browser has popovers (all current browsers), is in the top layer (`popover="manual"`), so that no `overflow: hidden`, scrolling container or stacking context of the page clips or covers it. Elsewhere it is a fixed layer with `z-index: var(--km-editor-overlay-z-index, 1000)`. It is shown while it holds elements.

The top layer stacks in the order things are shown, so a modal `<dialog>` or a popover the page opens later would cover the layer. The editor raises it again (hides and shows it, which puts it last) when what it holds changes (an element mounted, shown, moved or filled), when the editable element gets the focus, and when a dialog or a popover of the page opens. It does not while the focus is inside the layer, as hiding a popover moves the focus out of it: a list of options that keeps the focus in the editor, as a combobox does, never meets that case.

The layer lets the pointer through; its children take it. Each child is `position: absolute` in viewport coordinates: place it with `coordsAt()`, and again on scroll or resize if it stays open. The layer is inside the `<km-editor>` element, so it inherits its color and font.

## Input rules, commands and key bindings

A plugin can carry data as a text type does: `commands`, `keymap` and `inputRules`. Its input rules run before the type's (the host's plugins first). A command of a host plugin whose id the text type (or one of its plugins) already has, or a host plugin before it, is refused with a console error; the plugin's other parts still apply.

## Errors

A plugin that throws, in its setup, a listener, a key handler, the render of a widget or its disposer, is reported on the console (`k-meleon: the plugin "…" failed in …`), and the editor and the other plugins go on. A setup that throws is stopped: what it registered before the error is removed. A rejected promise of an async listener is reported the same way, and one of an async setup stops the plugin too. A widget whose `render()` gives no element is drawn as an empty `<span>`, and reported.

## Performance

Listeners run after every update, keys included: keep them cheap and asynchronous work cancellable (`AbortController`). `textBefore(100)` is cheap; `getDocument()` is not. Decorations are mapped through edits, not rebuilt: replace them when they change, not on every update.

A listener may edit (`apply()`), and its edit is an update the listeners hear in turn. A plugin whose listeners edit at each of 64 updates in a row would never let the editor rest: it is reported and stopped.

**Decorations and values from code.** A `setValue()` or `setDocument()` that gives the document the editor has keeps the decorations, and is no update. One that changes the document replaces the content, and the decorations go with it: the update (`docChanged`, origin `'api'`) is the plugin's cue to set them again.

## Entities

An autocompletion inserts a linked entity, the standard `entity` atom (`kind`, `id`, `label`):

```js
context.apply([
  {
    op: 'replace',
    from,
    to: context.selection.head,
    content: [
      { type: 'entity', attrs: { kind: 'user', id: '42', label: '@Léa' } },
      { type: 'text', text: ' ' },
    ],
  },
]);
```

The text types write it in their syntax: `[@Léa](km:user/42)` in Markdown ([The Markdown text type](../types/markdown.md#linked-entities)), `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML ([The HTML text type](../types/html.md#linked-entities)); the others write the label. `editor.getEntities()` lists those of the content, and `readEntities(type, value)` of `k-meleon` those of a stored value, on a server too. The theme shows them with `.km-entity` (`--km-content-entity-color`, `--km-content-entity-background`, `--km-content-entity-radius`).

A `kind` is 1 to 32 characters of `a-z`, `0-9` and `-`, starting with a letter; an `id` 1 to 256 characters, without control characters (U+0000 to U+001F, U+007F); a `label` 1 to 256 characters on one line (a label read over several lines, as a formatter or prose wrapping leaves it, is made one line: each line end and the white space around it become one space, a tab a space, other control characters are removed, and it is trimmed). An entity that does not fit is written as its label.

## An example

`src/autocomplete/` is the autocompletion of `k-meleon/autocomplete`, a plugin on this contract (but `characterNames()`, which reads the page of a block builder and what an edit changed through [internal seams](../adr/0011-autocomplete.md)): it watches the text before the caret (`textBefore()`) at each update, asks a provider (aborting the previous request), marks the query with an inline decoration, shows `<ds-suggestions>` of dot-stash in the overlay layer next to `coordsAt()`, makes the text a combobox with `setAttributes()`, gives the arrows, Enter, Tab and Escape to the list with `onKey()` while it shows something, and inserts an entity with `apply()`. Its use is in [Autocompletion](autocomplete.md), its design in [ADR 0011](../adr/0011-autocomplete.md).

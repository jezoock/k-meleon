# Editor plugins

A plugin adds to `<km-editor>` what a text type cannot say as data: code that watches the text at the caret, decorates it, takes keys and shows an element next to the caret. Autocompletion (V4: mentions, tags) is the first use. A plugin never sees the editing engine: it works through a `PluginContext` ([ADR 0006](../adr/0006-plugins-and-entities.md)).

**Experimental in 0.5.0.** `EditorPlugin`, `PluginContext`, `Decoration`, `EditorUpdate`, `Rect` and `Dispose` (types of `k-meleon`) may change in a minor release while V4 is built. Pin the minor version if you write one.

## Attaching plugins

```js
import { mentions } from './mentions.js';

const editor = document.querySelector('km-editor');
editor.plugins = [mentions];
```

- `plugins` is a property only (no attribute). Setting another array stops the plugins and starts those of the new one; setting the same array again does nothing, and changes made inside an array are not seen: assign a new one.
- A text type can bring plugins too (`TextType.plugins`, see [Writing a text type](custom-text-types.md)). The host's come first, then the type's. A plugin without a `name`, or with the name of one before it, is refused and reported on the console (`k-meleon: the plugin "…" was refused …`): none of it applies.
- Plugins run in the rich view only: not in the source view, and not while the editor is out of the page.
- `<km-block-builder>` has no `plugins` of its own in 0.5.0. A plugin set on the editor of one of its text blocks runs, and its edits go into the builder's history, but the builder takes Enter and Backspace at the ends of a block, and Escape, before that editor's plugins: a suggestion list there needs the builder's help, which V4 brings.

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
- `plugins` is set to another array.

A context belongs to one activation: once the plugin stopped, its `apply()` and `exec()` do nothing and return `false`, `setDecorations()` and `mount()` do nothing. Do not keep it past the disposer.

## The context

`PluginContext` is the `EditorContext` of commands (`host`, `textType`, `mode`, `readOnly`, `selection`, `getDocument()`, `textBefore()`, `textBetween()`, `is()`, `apply()`, `exec()`, `canExec()`) and five members:

| Member                        | What it does                                                                                                                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onUpdate(listener)`          | Calls `listener({ docChanged, selectionChanged, origin })` after each edit or move of the selection, once, with `origin` `'user'` (typing, paste, a command, a plugin's own `apply()`) or `'api'` (`value`, `setValue()`, `setDocument()`). A change of decorations is no update. |
| `setDecorations(decorations)` | Replaces this plugin's decorations: `inline` (classes or attributes on a range), `block` (on the innermost block around a position) and `widget` (an element at a position). They follow later edits until replaced. Positions outside the document are left out.                 |
| `onKey(chord, handler)`       | Handles a key before every key binding: `handler(event)` returns `true` when it took it. Chords are those of key bindings (`Enter`, `ArrowDown`, `Mod-Space`).                                                                                                                    |
| `coordsAt(position)`          | The rectangle of a position, in viewport coordinates, to place an element next to the text. A position outside the document is clamped.                                                                                                                                           |
| `mount(element)`              | Shows an element in the overlay layer of the editor (below).                                                                                                                                                                                                                      |

Each returns a `Dispose` (but `setDecorations()` and `coordsAt()`), to remove what it added earlier than the stop.

**Edits.** `apply(operations)` and `exec(command)` are the user's edits: one undo step, `kmInput` and `kmChange`, an update with origin `'user'`, and, in a block builder, an entry of its history. They run in a read-only editor too, as commands from code do: check `context.readOnly` before opening a list or editing.

**Reading the text.** `textBefore(max)` gives the text of the block before the caret, with each inline atom as U+FFFC, so that `selection.head - text.length` is where it starts. `getDocument()` builds the whole document: do not call it on every key in a large one.

## Keys

The order, for a key the editor gets:

1. The `onKey()` handlers, of the host's plugins first, then the type's; within a plugin, the latest added first. The first that returns `true` takes the key; one that throws is reported and passed.
2. The key bindings (`keymap`) of the plugins (host, then type), then of the text type, then of the core.
3. The browser.

Key handlers do not run while the editor is `readonly` or `disabled`. A suggestion list registers its handlers when it opens and returns `false` while it is closed, so that Enter and the arrows work as usual then.

## The overlay layer

`mount(element)` puts the element in a layer of the editor, `.km-editor__overlay`, next to its editable element. The layer covers the viewport (`position: fixed; inset: 0`) and, where the browser has popovers (all current browsers), is in the top layer (`popover="manual"`), so that no `overflow: hidden`, scrolling container or stacking context of the page clips or covers it. Elsewhere it is a fixed layer with `z-index: var(--km-editor-overlay-z-index, 1000)`. It is shown while it holds elements.

The layer lets the pointer through; its children take it. Each child is `position: absolute` in viewport coordinates: place it with `coordsAt()`, and again on scroll or resize if it stays open. The layer is inside the `<km-editor>` element, so it inherits its color and font.

## Input rules, commands and key bindings

A plugin can carry data as a text type does: `commands`, `keymap` and `inputRules`. Its input rules run before the type's (the host's plugins first). A command of a host plugin whose id the text type (or one of its plugins) already has, or a host plugin before it, is refused with a console error; the plugin's other parts still apply.

## Errors

A plugin that throws, in its setup, a listener, a key handler, the render of a widget or its disposer, is reported on the console (`k-meleon: the plugin "…" failed in …`), and the editor and the other plugins go on. A setup that throws is stopped: what it registered before the error is removed. A rejected promise of an async listener or setup is reported the same way.

## Performance

Listeners run after every update, keys included: keep them cheap and asynchronous work cancellable (`AbortController`). `textBefore(100)` is cheap; `getDocument()` is not. Decorations are mapped through edits, not rebuilt: replace them when they change, not on every update.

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

A `kind` is 1 to 32 characters of `a-z`, `0-9` and `-`, starting with a letter; an `id` 1 to 256 characters; a `label` 1 to 256 characters on one line. An entity that does not fit is written as its label.

## An example

`test/fixtures/plugins/mention-autocomplete.ts` is a complete, small autocompletion: it watches `@…` before the caret, queries a provider (cancelling the previous query), marks the query with an inline decoration, shows a list in the overlay layer at `coordsAt()`, takes ArrowUp, ArrowDown, Enter and Escape while it is open, and inserts an entity. The real one, with an ARIA combobox and its placement on phones, comes with V4 (KM-41, KM-42).

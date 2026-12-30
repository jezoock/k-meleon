# 0006. Editor plugins and linked entities

- Status: Accepted, amended by KM-40 (see [Amendments](#amendments-km-40)): the plugin and entity shapes were experimental in 0.5.0, the autocompletion ones until KM-41; all stable since 0.6.0 ([0012](0012-stable-plugin-and-autocomplete-apis.md))
- Date: 2026-12-15
- Task: KM-02 (requirement 7)

## Context

Some behaviour cannot be data: V4 autocompletion watches the text at the caret, queries data sources, shows a list next to the caret and inserts a reference to a record that must survive serialization in every text type. Screenplay extras and code tooling may need code too. This must work without access to the engine (0001), and in any text type.

## Decision

- **`EditorPlugin`** (`src/core/plugin.ts`): a `name`, commands, key bindings and input rules as data, and an optional `setup(context)` that returns a disposer. A plugin is given by a text type (`TextType.plugins`, active while the type is) or by the host application (KM-40 decides how it is attached to an editor). The setup runs when the plugin becomes active, the disposer when it stops.
- **`PluginContext`** extends `EditorContext` with what such plugins need, and nothing more: `onUpdate()` (document or selection changed, by the user or by code), `setDecorations()` (inline classes, block classes, widgets; mapped through edits), `onKey()` (handlers before the key bindings, latest first), `coordsAt()` (to place a floating element), `mount()` (an element in the editor's overlay layer).
- **Linked entities are a standard atom**, `entity`, with `kind` (`user`, `tag`), `id` (a string) and `label` (the text shown). Each type writes it in its syntax with ordinary rules, so the id survives a round trip: `[@Léa](user:42)` in Markdown (a template whose `kind` pattern lists the declared kinds, so `[site](https://…)` stays a link), `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML. A type without a rule for it writes its `text` (the label), and conversion reports the loss.
- **Autocompletion** (`src/core/autocomplete.ts`, experimental): triggers (`@`, `#`, `[[`), a `DataProvider` whose `search()` is synchronous or asynchronous with an `AbortSignal`, `Suggestion`s (`id`, `label`…), insertion as an entity or as text; `CreateAutocomplete` returns an `EditorPlugin`. The sketch in `test/fixtures/plugins/mention-autocomplete.ts` showed that the plugin contract is enough for it; `createAutocomplete()` of `k-meleon/autocomplete` replaced it ([ADR 0011](0011-autocomplete.md)).

## Consequences

- Autocompletion and other plugins work with any text type that has the atoms they insert.
- The contexts are the only door to the editor for code; extending them is a contract change, reviewed as such.
- The suggestion list is k-meleon UI (KM-41: an ARIA combobox), mounted by the plugin, styled by the theme.

## Alternatives

- **Entities as links or marks** (`link` with a `user:42` href): no change to the schema, but the id is lost in types without links, and a mark can be split or partially removed, an atom cannot.
- **Plugins with engine access**: the power of the engine, at the cost of 0001.

## Amendments (KM-40)

KM-40 runs the plugins in the editor, lets the host give its own, and writes the entity atom in the text types. Two choices of the record changed, the rest is settled.

1. **The Markdown form of an entity is `[@Léa](km:user/42)`**, one scheme, `km:`, for every kind (`km:<kind>/<id>`), where the record had `[@Léa](user:42)`. A scheme per kind clashed with real ones (a kind named `mailto`, `tel` or `https` would turn links into entities) and needed the type to list its kinds; with one scheme, any kind of the host reads without changing the type. Outside k-meleon, `km:` is an unknown scheme: a Markdown renderer shows the label as a link with that scheme, which most sanitizers reduce to its text; in k-meleon, a `km:` URL is never a link (`isSafeUrl()` refuses it).
2. **The limits of an entity** (`src/core/entity.ts`): a `kind` matches `[a-z][a-z0-9-]{0,31}`, an `id` is 1 to 256 UTF-16 code units and a `label` 1 to 256 on one line, neither with a lone surrogate nor, since KM-42, a control character (HTML's parser drops a NUL that Markdown keeps as `%00`: an id with one is no entity, and a label is read without them, a tab as a space, so that every type reads the same entity). Every reader (Markdown, HTML, a paste, a document from code) first makes a label read over several lines one line: each line end and the white space around it become one space, and it is trimmed, as HTML formatters and prose wrapping leave labels wrapped. A tag atom's mapped attributes are checked before its text is read, and an entity's text is read up to 1,024 characters, so that nested spans read in linear time. Markdown percent-encodes the id (every character but `A-Za-z0-9-._~`, as UTF-8; a new `percentEncoded` field of template atom rules), so that any id reads back; the label is plain text (`[**@Léa**](km:user/42)` has the label `**@Léa**`), with `[`, `]` and `\` escaped. HTML writes `<span data-km-entity="user" data-id="42">@Léa</span>` and reads only that span, with its two attributes and its text.
3. **What does not fit is not an entity.** In Markdown, `[@Léa](km:User/42)` (a kind in capitals, an empty or malformed id, a label or id too long) is read as a link to a URL that is not safe: its text, without a link, as any unsafe link is; an id with a space is not a link destination, so the source stays as typed. In HTML, a span without both attributes, or with values that do not fit, is its content. A document given with an entity that does not fit (`setDocument()`) has its label instead, and so does a value written from one.
4. **Plugins of the host are public and experimental**: `editor.plugins = [plugin]` on `<km-editor>` (a property), before the type's plugins. A plugin without a name, or with the name of one before it (the host's first), is refused with a console error, and none of it applies. A command of a host plugin whose id the type has is refused, the type's being kept. The plugin types of `k-meleon` are marked `@experimental`. A plugin whose data the editor cannot use (a chord that is none, an input rule without `match` or whose pattern does not compile, a command without `run`) is refused the same way, checked before the plugins running stop, which keep running. The same plugin objects in a new array change nothing (the block builder hands one list to many editors).
5. **The lifecycle**: a plugin is active while the rich view is mounted (connected, not in the source view, a type that has it or `plugins` that hold it); the setup runs then, the disposer when it stops. The runtime (`src/engine/plugins.ts`) removes what a setup registered through its context (listeners, key handlers, decorations, elements) whatever the disposer does, and a stopped context does nothing. A setup or a disposer that sets `plugins` is followed once the setups or disposers running are done. A value from code that gives the same document keeps the decorations, one that changes it clears them, and the update (`docChanged`, origin `api`) tells the plugins to set them again.
6. **Order**: `onKey()` handlers before every key binding, the host's plugins first and, within a plugin, the latest first; then the bindings of the plugins (host, type), of the type, of the core. Input rules of the plugins (host, type) before the type's.
7. **Read-only**: key handlers do not run while the editor is `readonly` or `disabled`; listeners do, and `apply()` and `exec()` work, as commands from code do (a plugin checks `readOnly`).
8. **Isolation**: what a plugin throws (or rejects) in its setup, a listener, a key handler, the render of a widget or its disposer is reported on the console with its name; the editor and the other plugins go on, and a setup that threw is stopped. An `async` setup that rejects stops its plugin, and the disposer it resolves with runs when the plugin stops. A plugin whose listeners edit at each of 64 updates in a row is stopped.
9. **Edits are the user's**: `apply()` and `exec()` of a plugin are one undo step, emit `kmInput`, are updates of origin `user`, and in a block builder go into its history.
10. **The overlay layer** is `.km-editor__overlay`, in the element the editable element is in: fixed over the viewport, in the top layer (`popover="manual"`) where the browser has popovers, else at `--km-editor-overlay-z-index` (1000). It takes no pointer, its children do, placed with the viewport coordinates of `coordsAt()`. As the top layer stacks in the order things are shown, the layer is raised again (hidden, then shown) when what it holds changes, when the content gets the focus and when a dialog or a popover of the page opens, but not while the focus is inside it.
11. **Reading entities**: `getEntities()` of `<km-editor>`, and `readEntities(type, value)` of `k-meleon` for a stored value, in Node too. Static HTML writes an entity as a span with the class `km-entity`, which the theme styles.

The alternatives weighed:

- **`[@Léa](user:42)`**, the record's form: no scheme to learn, but the clashes and the list of kinds above.
- **A Markdown extension** (`@[Léa](user/42)`, `{@user:42 Léa}`): shorter, but other renderers show the syntax as it is, where a link shows the label.
- **A `plugins` attribute or a registry of plugins by name**: an attribute cannot hold code, and a registry adds names to keep in step for no gain over a property.
- **The overlay in the editor's own stacking context** (`position: absolute` in the surface): simpler, but clipped by any `overflow: hidden` or scrolling container around the editor.
- **Key handlers that also run in a read-only editor**: a list could not open there anyway, and Enter or the arrows would be taken from the user's reading.

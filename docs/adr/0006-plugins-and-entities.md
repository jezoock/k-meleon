# 0006. Editor plugins and linked entities

- Status: Accepted (the autocompletion shapes are experimental until KM-40)
- Date: 2026-12-15
- Task: KM-02 (requirement 7)

## Context

Some behaviour cannot be data: V4 autocompletion watches the text at the caret, queries data sources, shows a list next to the caret and inserts a reference to a record that must survive serialization in every text type. Screenplay extras and code tooling may need code too. This must work without access to the engine (0001), and in any text type.

## Decision

- **`EditorPlugin`** (`src/core/plugin.ts`): a `name`, commands, key bindings and input rules as data, and an optional `setup(context)` that returns a disposer. A plugin is given by a text type (`TextType.plugins`, active while the type is) or by the host application (KM-40 decides how it is attached to an editor). The setup runs when the plugin becomes active, the disposer when it stops.
- **`PluginContext`** extends `EditorContext` with what such plugins need, and nothing more: `onUpdate()` (document or selection changed, by the user or by code), `setDecorations()` (inline classes, block classes, widgets; mapped through edits), `onKey()` (handlers before the key bindings, latest first), `coordsAt()` (to place a floating element), `mount()` (an element in the editor's overlay layer).
- **Linked entities are a standard atom**, `entity`, with `kind` (`user`, `tag`), `id` (a string) and `label` (the text shown). Each type writes it in its syntax with ordinary rules, so the id survives a round trip: `[@Léa](user:42)` in Markdown (a template whose `kind` pattern lists the declared kinds, so `[site](https://…)` stays a link), `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML. A type without a rule for it writes its `text` (the label), and conversion reports the loss.
- **Autocompletion** (`src/core/autocomplete.ts`, experimental): triggers (`@`, `#`, `[[`), a `DataProvider` whose `search()` is synchronous or asynchronous with an `AbortSignal`, `Suggestion`s (`id`, `label`…), insertion as an entity or as text; `CreateAutocomplete` returns an `EditorPlugin`. The sketch in `test/fixtures/plugins/mention-autocomplete.ts` shows that the plugin contract is enough for it.

## Consequences

- Autocompletion and other plugins work with any text type that has the atoms they insert.
- The contexts are the only door to the editor for code; extending them is a contract change, reviewed as such.
- The suggestion list is k-meleon UI (KM-41: an ARIA combobox), mounted by the plugin, styled by the theme.

## Alternatives

- **Entities as links or marks** (`link` with a `user:42` href): no change to the schema, but the id is lost in types without links, and a mark can be split or partially removed, an atom cannot.
- **Plugins with engine access**: the power of the engine, at the cost of 0001.

# 0002. One JSON document model; `value` is a string; rich and source views

- Status: Accepted
- Date: 2026-12-15
- Task: KM-02 (roadmap D2, D3)

## Context

`<km-editor>` is a form field: integrators expect a `value` string, like a `<textarea>`, which they store and submit. But an editor of structured text needs a structured model, and conversion between text types needs one model they all share. Users also want to see and edit the source (Markdown, HTML).

## Decision

- **One model** for every text type: `KmDocument` (`src/core/document.ts`), JSON with nodes (`type`, `attrs`, `content`), text nodes (`text`, `marks`) and marks (`type`, `attrs`). Which nodes are blocks or inline atoms is said by the type's schema, not by the JSON. Node and mark names are camelCase; names of the standard vocabulary (`src/core/vocabulary.ts`) have a shared meaning across types.
- **`value` is a string** in the syntax of the active type (D3). `getDocument()`/`setDocument()` give and take the JSON.
- The value is **serialized when read** (`value`, `getValue()`, `detail.value` of `kmInput`), cached per document version: typing does not pay for a serialization nobody reads.
- **Events**: `kmInput` after each user change, `kmChange` when the user commits (focus leaves with a value different from the one at focus), as `input` and `change`. Changes from code emit nothing unless `emit: true`. Also `kmSelectionChange`, `kmFocus`, `kmBlur`, `kmTypeChange`, `kmModeChange`, `kmError` (`src/core/editor.ts`).
- **Rich view by default, source view on demand** (D2): `mode="rich" | "source"`, and the `toggle-source` command. The source view edits the value as plain text; switching serializes or parses.
- **Conversion** is explicit: `convertTo(type)` maps the document into the target schema and returns a `ConversionReport` (what was lost, how many, what it became); `{ dryRun: true }` only reports. Unknown blocks become the target's default block (text kept), unknown marks are dropped, unknown atoms become their plain text.
- **The default type is `plain`** (the roadmap's "plain text first"): an editor without `type` shows Markdown symbols as text.
- **Methods are asynchronous** (a Stencil rule), and wait for the type to be loaded. `setFocus()` replaces `focus()`, a reserved element member.

## Refinements (KM-14)

How the source view and `convertTo()` were built, where the decision left room.

- **The source view is a second engine**, not a `<textarea>`: an internal text type of one code block (no marks, no syntax) on the same editing engine, so composition, placeholder, `readonly`/`disabled`, the form value, focus events and `kmInput`/`kmChange` need no second implementation. Its value is the text as typed, never normalised; its history is its own; going back parses the source (never throws) and applies it with `setValue()` and `addToHistory`, one undo step, only when the text differs from what the rich view would write (a toggle alone changes nothing). The caret is carried by the type itself (KM-24, `src/engine/caret.ts`): a sentinel character put at the caret is read or written with the content, which gives the exact place; inside markup, where it would change the reading, the text before the caret is matched against the source.
- **`TextType.sourceView`** (default `true`): `false` says the rich view is its source. `plain` sets it: `toggle-source` is unavailable (`canExec()` is `false`, `exec()` resolves `false`) and `mode="source"` goes back to `rich`.
- **A change of `type` in the source view** stays in it when the new type has one (the text read in the new syntax, a new history), else goes back to the rich view with `kmModeChange`.
- **`convertTo(type, options)`**: `{ dryRun }` reports and changes nothing; applying changes `type` and `value`, emits `kmTypeChange` (with the report), then `kmInput` (and `kmChange` by the usual focus rules) when the value changed, unless `{ emit: false }`; the history restarts and the caret goes to the start (a document of another schema cannot be undone into). A target that is unknown or fails to load rejects with a `ConversionError` and touches nothing (a call has a caller to answer; `kmError` is for what the editor does on its own, as setting `type`). Attributes the target does not declare are losses too (`kind: 'attr'`).
- **`{ confirm: true }`** asks first when the report is not lossless: the dialog of KM-17's prompts (`kmPrompt` with `command: 'convert'` and `detail.conversion`), which the host replaces with `preventDefault()`; Cancel converts nothing. There is no toolbar control to pick a target type: that is the host's menu.

## Refinements (KM-26)

- **Soft line breaks** are part of the document: the standard vocabulary has an inline atom `softBreak`, additive, which only a schema that declares it holds (`markdown`; `plain` and `screenplay` are unchanged). It is not a newline in a text node, because a line end of the text is already what separates blocks (the engine splits text that has one, and `plain` writes one block per line), and because it has a meaning of its own that text cannot carry: a space wherever the source is rendered. So a schema without it takes it as a space (`fitDocument()`, the engine), and `prepareConversion()` turns it into a space, or a line end for a target of `text/plain`, without counting a loss.

- **Loose lists** are part of the document: `bulletList` and `orderedList` of the standard vocabulary have an additive `tight` attribute (default `true`, so a list without it is as before), `false` for CommonMark's loose lists. It says how the source is laid out, not what it holds: `prepareConversion()` drops it for a type that does not declare it without counting a loss.

- **Task list items** are part of the document: `listItem` of the standard vocabulary has an additive `checked` attribute, `true` or `false` for a task (a checkbox), `null` (the default) for a plain item. It is content: a conversion to a type that has list items without it drops it and counts the loss (`attr` `listItem.checked`).

## Consequences

- A value survives a round trip in content, not byte for byte: `__a__` reads as bold and is written `**a**` (see the decided questions).
- Storing JSON is possible (`getDocument()`), but the string is the contract of forms.
- Parsing never fails on content: text that no rule matches becomes text of the default block. A codec that throws emits `kmError` (`parse-failed`) and the value is shown as plain text.

## Alternatives

- **`value` as JSON**: lossless and cheap, but unusable as a form value and unlike every other field.
- **One model per text type**: simpler types, but no conversion and no shared commands or toolbar.
- **Eager serialization on each change**: simpler, but its cost grows with the document on every keystroke.

## Decided questions

Decided by the owner on 2026-12-15, as recommended.

1. **Round-trip normalization.** Should `value` give back exactly the string it was set to until the user edits? Decision: yes. Keep the original string while the document is unchanged, so loading a form does not make it dirty; once edited, the value is written in the canonical form of the syntax (first form of each rule). Implemented in KM-03.
2. **Setting `type` on a live editor.** Decision: setting `type` reads the current `value` in the new syntax (so `type` and `value` attributes work in any order, and a Markdown string mistakenly shown as `plain` can be "switched" to Markdown); `convertTo()` converts the content. The contract documents this; the alternative was that setting `type` converts.
3. **Undo across a view switch.** Decision: the source view has its own history while it is open; going back to the rich view applies the whole source edit as one undo step of the rich history.

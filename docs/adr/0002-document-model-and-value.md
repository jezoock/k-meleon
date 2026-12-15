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

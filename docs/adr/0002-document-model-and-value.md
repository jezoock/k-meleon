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

## Refinements: the selected text as a value

An application may send the selected text to something slow (a translator, a spell checker), and put the answer in the place of the same text a minute later. `value` is the whole document: replacing it loses the caret, and what the user typed meanwhile.

- **`getSelectedValue()`** gives `{ value, empty, id }`: what is selected, written by the writer of the type, as a copy is. A part of a line (a paragraph, a heading, a list item) is its text, without the mark of its block, since the text goes back in that block. Several blocks are blocks, without the blocks around all of them (a quote), but the items of a list keep their list. In a code block and in the source view it is the raw text. RTF has no value but a whole document, so a part of a line is one too.
- **The value is one that changes nothing when it is put back.** It is tried on the document when it is read. A syntax drops the spaces at the ends of a line and empty lines: where the value of the whole selection would not come back, those ends are left out of it, and stay in the document. So a word selected with the space after it can be replaced with a word. The tests check it for every pair of positions of small documents of every type, and random ones of long documents; what a type cannot do is documented with it ([screenplay](../types/screenplay.md#the-selected-text-as-a-value)).
- **`replaceSelection(value, { selection, select })`** reads the value as `setValue()` does (same reader, URL policy and limits). One line of text goes in the line that is there, which keeps its block. Several blocks, or a block of another kind, go in as blocks, at the depth where they go on with those that are there: items join the list, the first and last lines join the text around where they are of its kind, and a block covered from end to end gives its place. An empty value deletes the whole selection, its spaces included.
- **It is a change by the user**, as `exec()`: one undo step, `kmInput` (then `kmChange` by the usual rules), allowed from code in a `readonly` or `disabled` editor, no focus taken, a scroll to a selection that moved only in the focused editor. The host does not know the value that results, so it hears of it, as for `convertTo()`. As for every change from code, capitals are not automatic. A replacement that changes nothing is no undo step and emits nothing.
- **Later.** Two designs were compared:
  - _The selection is given back with the value and checked_: positions and text, compared at the replacement. It keeps nothing in the editor. But any edit before the text moves it: it is then lost, or it has to be searched for, and the same words elsewhere are replaced by mistake.
  - _A range that follows the edits_, as the prompts of commands already have: it finds the text wherever it went. Alone, it would also replace a text that the user edited, and it is an object to release.

  The decision takes the range, and the check: `id` names a range that the editor maps through each edit, with the content it had. The replacement is done where the range is now, if it still holds that same content (text, marks and blocks), else it is `false` and nothing changes. The id is a string, so that the object can be stored, sent to a worker or a native shell, or made reactive. There is nothing to release: an editor knows the last 1,000 selections that were read, an older one is no longer there. A selection that is given but not known (`undefined` too) is never taken for the current one.

- **Views.** A selection belongs to the view it was read in: in the other one the answer is `false`. Back in its view it is found again, unless the source was edited (the content is then a new one), or the type changed. The history of the text does not bring it back: once replaced or deleted, the text is read again after an undo.
- **`setValue(value, { keepSelection: true })`** (and `setDocument()`) keeps the caret at the same place of the text: before the first difference and after the last one it is exact; between them, the text around the caret is looked for, as for the caret from one view to the other. Selections read before are no longer there after a new value.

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

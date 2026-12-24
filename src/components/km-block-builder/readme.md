# km-block-builder



<!-- Auto Generated Below -->


## Overview

A block builder: a page as a list of blocks (paragraphs and other text blocks, each edited by its own `<km-editor>`, and the
blocks of the block types of the page), which the user adds, reorders (drag and drop, the keyboard, a toolbar), moves into and
out of containers ("Move to…"), duplicates, transforms and deletes. Its content is `value`, a string with each block between
comment delimiters (docs/blocks.md); `getDocument()` gives it as JSON. Each change by the user emits `kmInput`. It is a form
field: form-associated (`name`, `required`, `readonly`, `disabled`, a disabled `<fieldset>`, a form reset), and it submits its
`value`. Light DOM, as every component of dot-stash: the theme styles it from the page.

## Properties

| Property            | Attribute            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Type                     | Default     |
| ------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | ----------- |
| `disabled`          | `disabled`           | The user cannot change nor edit the blocks (disabled editors), and the value is not submitted. A disabled `<fieldset>` around it disables it too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `boolean`                | `undefined` |
| `label`             | `label`              | The accessible name of the list of blocks. Default: the text `blockList` of `labels` ("Blocks").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `string`                 | `undefined` |
| `labels`            | `labels`             | The texts of the builder, of its editors and of their toolbars, to translate them: an object or a JSON string. The keys of the builder start with `block` (`blockMoveUp`: "Move up"; see the readme); the label of a block type is the text of its name (`paragraph`); the other keys are those of `<km-editor>`. `k-meleon/labels/fr` has them all in French.                                                                                                                                                                                                                                                                                   | `EditorLabels \| string` | `{}`        |
| `name`              | `name`               | The name of the field in the form data: the form data gets `value` under it (a builder without a name submits nothing).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `string`                 | `undefined` |
| `readonly`          | `readonly`           | The user can read the blocks, go through them, select and copy their text, but not change them: no toolbar, no "+", no drag, and read-only editors. The value is submitted with the form. Code keeps its power (`value`, `setDocument()`).                                                                                                                                                                                                                                                                                                                                                                                                       | `boolean`                | `undefined` |
| `required`          | `required`           | The builder must have content for its form to be submitted (`valueMissing`): a block that is not an empty text block.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `boolean`                | `undefined` |
| `validationMessage` | `validation-message` | The message of an invalid builder (read-only): `labels.valueMissing`, else the browser's own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `string`                 | `undefined` |
| `validity`          | --                   | The validity of the builder, as the `validity` of a native control (read-only; once the component is loaded).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `ValidityState`          | `undefined` |
| `value`             | `value`              | The content: each block between comment delimiters (`<!-- km:paragraph -->…<!-- /km:paragraph -->`, docs/blocks.md); a string without delimiters is one paragraph holding all of it. It is the string it was set to until the user changes the blocks, then the blocks written in the canonical form of the format (written when read): loading a value never makes a form dirty. Setting it replaces the blocks without `kmInput`; setting the value it already has does nothing. What could not be read as it was (an attribute refused for its default) is reported with `kmError` (`content-dropped`). Default: the empty string (no block). | `string`                 | `undefined` |
| `willValidate`      | `will-validate`      | Whether the form validates the builder (read-only): not while it is disabled or `readonly`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `boolean`                | `undefined` |


## Events

| Event      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Type                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `kmBlur`   | The focus left the builder.                                                                                                                                                                                                                                                                                                                                                                                                                                     | `CustomEvent<void>`              |
| `kmChange` | The focus left the builder with a value different from the one it had when the focus came (a change without the focus: at once).                                                                                                                                                                                                                                                                                                                                | `CustomEvent<ValueChangeDetail>` |
| `kmError`  | What the builder could not keep as it was: `content-dropped`, with the losses in `cause` (`ContentLoss[]`), when a value or a document was read (an attribute refused for its default, blocks past a bound). The `kmError` of the editors of the blocks bubble through the builder as they are (their `target` is the editor).                                                                                                                                  | `CustomEvent<EditorErrorDetail>` |
| `kmFocus`  | The focus came into the builder (a block, an editor, a toolbar).                                                                                                                                                                                                                                                                                                                                                                                                | `CustomEvent<void>`              |
| `kmInput`  | Each change by the user (a block added, moved, transformed or deleted, a text typed): `detail.value` is the new value, written when read.                                                                                                                                                                                                                                                                                                                       | `CustomEvent<ValueChangeDetail>` |
| `kmPrompt` | A transform that loses content asks the user first: `detail.command` is `transform`, `detail.conversion` lists what is lost (its `report` names the block types), `apply()` transforms, `cancel()` does not. Cancelable: without `preventDefault()` the builder shows its own dialog; with it, the host shows its own and answers through `detail`, once. The `kmPrompt` of the editors of the blocks (the link dialog) bubble through the builder as they are. | `CustomEvent<PromptDetail>`      |


## Methods

### `checkValidity() => Promise<boolean>`

Whether the builder is valid; an invalid builder gets an `invalid` event.

#### Returns

Type: `Promise<boolean>`



### `getDocument() => Promise<BlockDocumentJson>`

The content as JSON: `{ format: 'k-meleon/blocks', version: 1, blocks }` (docs/blocks.md, "The JSON form"), without ids.

#### Returns

Type: `Promise<BlockDocumentJson>`



### `reportValidity() => Promise<boolean>`

As `checkValidity()`, and the browser shows the message of an invalid builder.

#### Returns

Type: `Promise<boolean>`



### `setDocument(document: BlockDocumentJson | string) => Promise<ContentLoss[]>`

Replaces the content with a document of the JSON form (an object or its text), without `kmInput`: `value` is then the
document written in the string format. Resolves with what could not be kept as it was (also reported with `kmError`,
`content-dropped`); rejects with a `TypeError`, changing nothing, for what is not a document of this format and version.

#### Parameters

| Name       | Type                          | Description |
| ---------- | ----------------------------- | ----------- |
| `document` | `string \| BlockDocumentJson` |             |

#### Returns

Type: `Promise<ContentLoss[]>`



### `setFocus() => Promise<void>`

Focuses the selected block, else the first one (the editor of a text block), else the "+" at the end.

#### Returns

Type: `Promise<void>`




## Custom States

| State                  | Initial Value | Description                                                                                                                                     |
| ---------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `:state(user-invalid)` | `false`       | The builder is invalid (`required` and empty) and the user should see it: after an `invalid` event or a change by the user, until a form reset. |


## Dependencies

### Depends on

- [km-editor](../km-editor)
- ds-sortable

### Graph
```mermaid
graph TD;
  km-block-builder --> km-editor
  km-block-builder --> ds-sortable
  km-editor --> km-toolbar
  style km-block-builder fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*

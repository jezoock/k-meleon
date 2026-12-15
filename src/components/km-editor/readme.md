# km-editor

## Usage

```html
<km-editor value="Hello"></km-editor>

<script type="module">
  const editor = document.querySelector('km-editor');
  editor.addEventListener('kmInput', event => console.log(event.detail.value));
  await editor.setValue('First line\nSecond line');
</script>
```

- **Content**: `value` is a string in the syntax of the text type. This version has one type, `plain` (the default): the text, one paragraph per line (`\n` between them; `\r\n` and `\r` are read as `\n`). `value` gives back the string it was set to until the content changes, then the content written in the canonical form (`\n`). `getDocument()` and `setDocument()` give and take the content as JSON (`KmDocument`).
- **Changes**: each change by the user (typing, pasting, a command, undo) emits `kmInput`, whose `detail.value` is written when it is read. A change from code (`value`, `setValue()`, `setDocument()`) emits nothing and starts the undo history again, unless its options say otherwise (`{ emit: true }`, `{ addToHistory: true }`); setting `value` to the value it already has does nothing, so a host can write back the value of each `kmInput`.
- **Commands**: `exec()` runs a command, `canExec()` tells whether it can run: `undo`, `redo`, `select-all`; `undo()` and `redo()` are shortcuts. A command of this version that is not supported yet (`toggle-source`) rejects.
- **Paste**: rich content (HTML) pastes as its text.
- **Type**: `type` names the text type; a name other than `plain` emits `kmError` (`type-unknown`) and the editor stays plain text (the registry of text types comes later).
- **Moving it**: the element can be moved in the document (removed and added again): it keeps its content, selection and history.

## Keyboard

| Key                | Does               |
| ------------------ | ------------------ |
| Enter, Shift+Enter | a new line         |
| Backspace, Delete  | delete, join lines |
| Mod+Z              | undo               |
| Mod+Shift+Z, Mod+Y | redo               |
| Mod+A              | select all         |

Mod is Cmd on Apple platforms, Ctrl elsewhere.

## Styling

- **Classes**: `km-editor` on `<km-editor>`, and `km-editor--<type>` (`km-editor--plain`); `km-editor__surface`, the element the editable element is in; `km-editor__content`, the editable element (`contenteditable`), created by the editing engine: style it, but do not change its content or attributes.
- **Structure** (`km-editor.scss`): a block box; the editable element keeps spaces and line ends as typed (`white-space: break-spaces`), and plain text has no space between its paragraphs.
- **Custom properties**: `--km-editor-min-height` (default `1lh`), the height of an empty editor; `--km-editor-selected-node-outline` (default `2px solid Highlight`), the outline of a selected element of the content (an image, in the text types that have them).

<!-- Auto Generated Below -->


## Overview

A text editor, for plain text and, as plugins, other kinds of text (text types). Its content is `value`, a string in
the syntax of its text type (`plain`: the text, one paragraph per line); `getDocument()` gives it as JSON.
Each change by the user emits `kmInput`; a change from code (`value`, `setValue()`, `setDocument()`) does not, and starts
the undo history again, unless its options say otherwise.
Light DOM, as every component of dot-stash: the theme styles it from the page. The editable element
(`.km-editor__content`) belongs to the editing engine: do not change its content.

## Properties

| Property | Attribute | Description                                                                                                                                                                                                                                                                                                                                                                                                                       | Type     | Default     |
| -------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------- |
| `type`   | `type`    | The name of the text type. Default `plain`, the only type of this version: any other name emits `kmError` (`type-unknown`), and the editor stays plain text.                                                                                                                                                                                                                                                                      | `string` | `'plain'`   |
| `value`  | `value`   | The content, in the syntax of the text type: for `plain`, the text, one paragraph per line. It is the string it was set to until the content changes, then the content written in the canonical form of the syntax (written when read). Setting it replaces the content without `kmInput` and starts the undo history again (`setValue()` has options); setting the value it already has does nothing. Default: the empty string. | `string` | `undefined` |


## Events

| Event     | Description                                                                                                       | Type                             |
| --------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `kmError` | Something failed without an exception to catch: an unknown text type, content the type does not allow.            | `CustomEvent<EditorErrorDetail>` |
| `kmInput` | After each change of the content by the user (typing, pasting, a command, undo): `detail.value` is the new value. | `CustomEvent<ValueChangeDetail>` |


## Methods

### `canExec(command: CommandId, args?: CommandArgs) => Promise<boolean>`

Whether a command can run now.

#### Parameters

| Name      | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `command` | `string`                               |             |
| `args`    | `{ readonly [x: string]: JsonValue; }` |             |

#### Returns

Type: `Promise<boolean>`



### `exec(command: CommandId, args?: CommandArgs) => Promise<boolean>`

Runs a command: one of the core (`undo`, `redo`, `select-all`) or of the text type, as the user would (it emits
`kmInput`). `false` when it cannot run now, or is unknown. Rejects for a command this version does not support yet
(`toggle-source`).

#### Parameters

| Name      | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `command` | `string`                               |             |
| `args`    | `{ readonly [x: string]: JsonValue; }` |             |

#### Returns

Type: `Promise<boolean>`



### `getDocument() => Promise<KmDocument>`

The content as a JSON document (a copy).

#### Returns

Type: `Promise<KmDocument>`



### `getValue() => Promise<string>`

The value, in the syntax of the text type (as `value`).

#### Returns

Type: `Promise<string>`



### `redo() => Promise<boolean>`

Redoes the last undone change; `false` when there is none.

#### Returns

Type: `Promise<boolean>`



### `setDocument(document: KmDocument, options?: SetContentOptions) => Promise<void>`

Replaces the content with a JSON document, with the options of `setValue()`. What the schema of the text type does not
allow is dropped (a mark) or kept as text (a block, an atom), and `kmError` (`content-dropped`) lists it.

#### Parameters

| Name       | Type                | Description |
| ---------- | ------------------- | ----------- |
| `document` | `KmDocument`        |             |
| `options`  | `SetContentOptions` |             |

#### Returns

Type: `Promise<void>`



### `setFocus(options?: { at?: "start" | "end"; }) => Promise<void>`

Focuses the editable element; `at` puts the caret at the start or the end of the content.

#### Parameters

| Name      | Type                         | Description |
| --------- | ---------------------------- | ----------- |
| `options` | `{ at?: "start" \| "end"; }` |             |

#### Returns

Type: `Promise<void>`



### `setValue(value: string, options?: SetContentOptions) => Promise<void>`

Replaces the content with a value in the syntax of the text type. By default it emits nothing and starts the undo
history again; `{ emit: true }` emits `kmInput`, `{ addToHistory: true }` makes it one undo step.

#### Parameters

| Name      | Type                | Description |
| --------- | ------------------- | ----------- |
| `value`   | `string`            |             |
| `options` | `SetContentOptions` |             |

#### Returns

Type: `Promise<void>`



### `undo() => Promise<boolean>`

Undoes the last change; `false` when there is none.

#### Returns

Type: `Promise<boolean>`




----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*

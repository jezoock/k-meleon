# km-block-builder

A page as a list of blocks, in the manner of WordPress Gutenberg: paragraphs and other text blocks, each edited by its own `<km-editor>`, the [base blocks](#the-base-blocks) (headings, lists, quotes, code, images, separators, columns) and the blocks of the block types the page registers. The user adds, reorders, nests, duplicates, transforms and deletes them. The value is a string with each block between comment delimiters: [The block format](../../../docs/blocks.md). The decisions are in [ADR 0007](../../../docs/adr/0007-block-model.md) (the model) and [ADR 0008](../../../docs/adr/0008-block-builder.md) (the component) and [ADR 0009](../../../docs/adr/0009-base-blocks.md) (the base blocks).

## Usage

```html
<km-block-builder name="page" label="Page"></km-block-builder>

<script type="module">
  const builder = document.querySelector('km-block-builder');
  builder.value = '<!-- km:heading -->\nTitle\n<!-- /km:heading -->\n<!-- km:paragraph -->\nText\n<!-- /km:paragraph -->';
  builder.addEventListener('kmInput', event => console.log(event.detail.value));
</script>
```

- **Blocks**: a text block is a `<km-editor>` of the block's text type (`type`) with its text (`value`); a container (a list, a quote, columns, a column) is a nested list of its blocks, with a "+" at its end; a leaf is the separator, the image, or, for a type of the page, the label of its type; a block of a type the page has not registered is an "Unknown block" box, which shows its source as text (never as HTML) and which can be moved, duplicated and deleted, not edited.
- **Block types**: the builder reads the registry of the page (`getBlockTypeRegistry()` of `k-meleon/blocks`), the one every bundle of the package shares. It registers each [base type](#the-base-blocks) whose name the registry does not have; a page that registers its own type of one of these names, before or after, gets it, drawn and handled as any type of the page (nothing of the base block of that name). Register the types before setting a value: a value read before its type is registered keeps those blocks as unknown ones. The text types of the text blocks are those of the editors ([Text types](../km-editor/readme.md#text-types)).
- **Content**: `value` is the string. It gives back the string it was set to, verbatim, until the first change of the blocks, then the blocks written in the canonical form (ADR 0007, "The value contract"). Setting `value` to the value it has does nothing. `getDocument()` gives the JSON form (`{ format: 'k-meleon/blocks', version: 1, blocks }`); `setDocument(json)` takes it, as an object or as text, and resolves what it could not keep; a document that is not one of the format rejects with a `TypeError`, and nothing changes.
- **What is dropped**: a value or a document whose parts break the rules of their types (an attribute out of its values, a URL that is not safe) is read with those parts dropped or set to their defaults; `kmError` (`code: 'content-dropped'`, `cause`: the losses, as `ContentLoss[]`) says so, once the builder is loaded for a value given before.
- **Changes**: every change of the user (typing in a block, and each action below) is an operation of the model (`apply()`), and emits `kmInput`, whose `detail.value` is written when it is read. A change from code (`value`, `setDocument()`, a form reset) emits nothing. [Undo and redo](#undo-and-redo) take back the changes.
- **Events**: `kmInput`, `kmChange` (the focus leaves the builder with another value), `kmFocus` and `kmBlur` (the focus enters and leaves the builder: moving between its blocks, editors, toolbars and menus emits nothing), `kmHistoryChange`, `kmError`, and `kmPrompt` (the confirmation of a transform that loses content, below). The editors of the blocks keep their `kmInput`, `kmChange`, `kmFocus` and `kmBlur` to the builder; their `kmError`, `kmPrompt` (a link, an image…), `kmSelectionChange`, `kmModeChange` and `kmTypeChange` reach the page, with the editor as their target. The types of the events are `KmBlockBuilderCustomEvent<Detail>` of the package root.
- **States**: `readonly` (the blocks are read and reached, the editors are read-only, nothing is added, moved or removed: no "+", no handle, no toolbar, no settings), `disabled`, `required`; see [Forms](#forms).

## The base blocks

| Block       | What it is                                                              | Settings                                              |
| ----------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `paragraph` | a text of any text type, `plain` by default                             | text type                                             |
| `heading`   | a title                                                                 | `level` 1 to 6, text type                             |
| `list`      | items (`list-item`, one text each), bulleted or numbered; no nesting    | `ordered`, `start`                                    |
| `quote`     | paragraphs, headings, lists and code                                    | `citation`                                            |
| `code`      | plain text; Enter is always content                                     | `language`                                            |
| `image`     | a picture by its URL, with a caption                                    | `src`, `alt`, `caption`, `width`, `height`            |
| `separator` | a rule                                                                  |                                                       |
| `columns`   | 2 to 4 `column`s of any block but columns; they wrap, and stack in a builder under 480 px | the number of columns                              |

Changing the number of columns loses no block: a new column is empty, and the blocks of a column that goes (by the setting, or "Delete" on the column) move into the column beside it. A column is named by its place ("Column 1 of 3").

**`allowedBlocks`** bounds what the builder offers ("+", "/", "Transform to…", Enter, dropped images): a list, or the names in the attribute, `<km-block-builder allowed-blocks="paragraph heading list image">`. `list-item` comes with `list`, `column` with `columns`. The blocks a value has are kept and edited whatever their type. Without the attribute (the property `undefined`) every type is offered; an empty list (`allowed-blocks=""`, `[]`) offers none.

## Block types of your own

`registerBlockType()` of `k-meleon/blocks` adds one, with a namespaced name. Its `render` gives it an inert `preview`, `classes` on the element of its block and the `orientation` of its blocks, as data; its attributes are edited in the settings, and its label and theirs translated by `labels` ([Writing a block type](../../../docs/guides/block-types.md)). A new container takes the focus in its first text, and Enter in its empty last block leaves it when it keeps another block. The values of an enumeration are listed in the settings with their `labels` (`<type>.<attribute>.<value>`, else `<attribute>.<value>`), else as they are.

## Images and uploads

Without an upload, an image takes a URL ("Add an image address", or its settings): `http`, `https` or relative, as `isSafeUrl()` accepts; `data:` and `blob:` are refused. A host that stores files gives the builder its upload:

```js
builder.upload = async (file, { signal }) => {
  const response = await fetch('/images', { method: 'POST', body: file, signal });
  if (!response.ok) throw new Error('refused');
  return (await response.json()).url; // or { url, alt, width, height }
};
```

The image then has "Upload an image" (and "Replace the image" once it has one, on the selected block), and image files dropped or pasted onto the builder go to it, into the empty image they are brought to or into new image blocks. While it runs the block says so, with "Cancel upload" (`signal` is aborted); a rejection shows "Try again" and "Dismiss". Only a URL that passes the check is kept; another one is refused and said so. The value changes when the answer comes (one step of the history); an upload whose block is gone or given another image, whose builder is locked or given another value, or that is pending at an undo or a redo (else its answer would drop what was undone), is aborted and its answer ignored.

While an upload is pending, the builder is **invalid** (`validity.customError`, the message `labels.blockUploadPending`), so that its form is not submitted without the picture; `pendingUploads` is how many are, and `kmUploadChange` (`detail.pendingUploads`) says when that changes. Success, failure and cancellation are announced, and the focus goes from a button that is gone to the one in its place, else to the block. A file that finds no place for an image is announced too ("Images cannot be added here").

The server must check what it stores: `file.type` is what the client says, and SVG is an `image/*` ([Integrating](../../../docs/integration.md#the-block-builder)).

## Actions

| Action                  | Where                                                            | Does                                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a block             | the "+" at the end of each list; "+" in the margin above a block (mouse, pen); "Add a block before", "Add a block after" in the toolbar; ["/"](#the--menu) in an empty block; Enter at the end of a text block | a menu of the block types that may go there (by the rules of the types: parents, groups, `max`); a new text block gets the focus in its editor, another one the focus itself |
| Drag                    | the handle at the start of each block (pointer, touch)           | reorders the blocks of its list (one container); dropped, a `move`                                                                                                          |
| Move up, Move down      | the toolbar; Space or Enter on a block, then the arrows (ds-sortable) | one place within its list; for columns side by side, "Move left" and "Move right"                                                                                          |
| Move to…                | the toolbar                                                      | a menu of the places the block may go to, by name ("Top level", "Column 2 of Columns 1"); the block goes at the end of that place                                         |
| Transform to…           | the toolbar (not for unknown blocks)                             | a menu of the types of the same kind it can become (`convert()` of the model); a transform that loses content asks first                                                 |
| Duplicate               | the toolbar                                                      | a copy after the block, which gets the focus                                                                                                                              |
| Delete                  | the toolbar; Backspace at the start of an empty text block       | the focus goes to the next block, else the one before, else the container, else the "+" (Backspace: to the end of the block before, or at the top to the start of the next)                                          |
| Settings                | the toolbar                                                      | the [settings panel](#settings) of the block                                                                                                                                |
| Undo, redo              | the buttons above the blocks; Mod-z, Mod-Shift-z, Mod-y          | [Undo and redo](#undo-and-redo)                                                                                                                                             |

A change the rules refuse (deleting the only item of a list, or one of the two last columns; duplicating one of four) changes nothing: its button is `aria-disabled` and, pressed, says why. "Transform to…" does not offer a type that would keep nothing of the block (an image as a separator). The toolbar is that of the selected block: the block that has the focus, or holds it. **Transforming** a block that would lose content (another text type, attributes the other type does not have) asks first, as `convertTo({ confirm: true })` of the editor does: `kmPrompt` (cancelable; `detail.command` is `'transform'`, `detail.conversion` has the report, with the block type names as `from` and `to`, the message and each loss with its text) is emitted first, and a host that cancels it shows its own dialog and answers with `detail.apply()` or `detail.cancel()`; else the builder shows its own confirmation (`.km-prompt`, as the editor's), whose Cancel button has the focus, and which a press elsewhere or the focus leaving the builder dismisses. Locking the builder (`readonly`, `disabled`) dismisses either: an answer after that changes nothing.

## Undo and redo

The builder has **one history** for the whole page: typing, the commands of the formatting toolbar, additions, moves, transforms, settings, deletions. Mod-z, Mod-Shift-z and Mod-y (Command on Apple platforms), the two buttons above the blocks and the `undo()` and `redo()` methods go through it, in the order the changes were made; the editors of the blocks have no history of their own here (their `exec('undo')` does nothing). A run of typing in a block is one change, which ends at a pause (500 ms), when the caret moves or at another change; a command of the toolbar, a paste, a cut and a drop are changes of their own. A block deleted, or moved into a column, comes back with its text. The focus goes to the block concerned (a button used with the keyboard keeps it), and the live region says what was undone. `canUndo` and `canRedo` say whether there is something to take back (`kmHistoryChange`). The history keeps the last 500 changes (fewer when the texts they hold pass 5 million characters); a content set by code starts a new one.

## Enter and Backspace across blocks

- **Lists, quotes, code**: Enter at the end of a list item makes the next item; on the empty last item of a list, or the empty last paragraph of a quote, it leaves it (a paragraph after). In code, Enter is never taken.
- **Splitting**: Enter in the middle of a text block splits it in two blocks of the same type, text type and attributes (a heading gives two headings, a list item two items), the caret at the start of the second; at the very start it puts an empty block before and leaves the caret in the text. One change of the history. Where the builder does not offer the type, or the rules take no other block there, Enter stays as it was. So it does when a part would not read back from its text type as it is (rare: the syntax cannot write it): a paragraph then gets a line break, and a heading does nothing, without a message.
- **Keys typed right after Enter** go to the block that takes the caret, however long the builder takes to draw it: until its editor can have the focus, the editor Enter was pressed in stands in for it, so that an input method and an on-screen keyboard work as usual. So do the keys after a Backspace that moves to another block, and after Enter chooses a block in the "/" menu. Not where the new block has another text type (code chosen in the menu on a Markdown page): what is typed before it is drawn does not reach it.
- **A quote with a citation**: where Enter or Backspace takes the quote away (its only paragraph, empty), the citation stays, as a paragraph after the empty one. One change of the history, with no question asked: nothing is lost, and undo gives the quote back. Where no paragraph may take the citation, the quote is kept.
- **Backspace right after a split**, at the start of the second part (or of the text, after an empty block was put before it), takes the split back, with the exact text and the caret, as one more change of the history.
- **Headings** hold one line: at its end Enter makes the block after, in its middle it splits the heading, and Shift-Enter does the same. Lines pasted or dropped into one, as text or as HTML, are joined by spaces, as plain text.
- **Without the paragraph** (`allowedBlocks`, or rules that refuse it there), Enter and Backspace make the first text type offered that may go there; with none, Enter does nothing in a heading and at the end of a list. Backspace in the only, empty item of a list (or block of a quote) turns it into a paragraph, as in a container of your page whose attributes are all their defaults (one with a title or a tone is kept); items join only their own kind, and code never joins.
- **Enter** at the end of a text block makes a new paragraph after it, of the same text type, and elsewhere splits it, when the type does nothing of its own with Enter there: plain text, and a paragraph or a heading of Markdown, HTML or RTF. In a list, a quote, a table or code of a text, in a screenplay, in code types and in a type that binds Enter, it stays the type's. **Shift-Enter** stays in the block.
- **Backspace** at the start of an empty text block deletes it and goes to the end of the block before. At the very top of the page, where there is none before, an empty first block of a container (a list, a quote, a column, a container of your page) is deleted too, the caret at the start of the block after; where the container must keep it (its `min`), only the focus moves there. At the start of a text block with text, its text goes on in the block just before it in the same list, at the end of its last line, when both have the same text type, the block that goes has no attribute but its defaults (or those of the block before, of its type), and the value reads back as the two contents; else only the focus goes there. Code never joins.

## The "/" menu

"/" typed in an empty text block opens the list of the block types that may take its place (else go after it), filtered by what is typed after "/" (their label or name, accents aside; the part that matches is in bold). Up and Down choose (from the last to the first, and back), Page Up and Page Down ten at a time, Enter or Tab (or a click, a tap) add the block, which gets the focus; Escape closes the list and keeps the text; a filter that matches nothing hides it. The list is `<ds-suggestions>` of dot-stash (`.km-block-builder__slash`), under the block, or over it when there is more room there; it tells how many blocks it offers ("8 blocks to add."). It does not open while an autocompletion of the block shows its list, and closes when one opens.

## Settings

"Block settings" in the toolbar of a block opens a panel of its attributes, a field for each from its `AttrSpec` (`values`: a list; `boolean`: a box; `number`; `format: 'url'`, checked with `isSafeUrl`; `json`), and, for a text block whose type allows several, its text type (converted by its editor, which asks first when content would be lost). A field is applied when it changes (Enter, or leaving it) as one change of the history; a value the type refuses is shown with why, and not applied. The panel is a column beside the blocks on a builder of 640 px or more, a sheet at the bottom of the screen on a narrower one or a touch screen; it follows the selected block; Escape or its close button close it. Labels are those of the attribute in `labels` (`alt`, or `heading.level` for one type), else its name.

## Plugins and entities

`builder.plugins = [...]` (a property, experimental in 0.5.0) gives the editor of every text block the host's [plugins](../../../docs/guides/plugins.md): the blocks there, those added later, those in containers; before the plugins of the block's text type. The same rules as `<km-editor>.plugins`: assign a new array to change them; the same objects in the same order change nothing. One plugin object serves every block, and what it cannot do in a block is told once, not once a block. The character names of the autocompletion (`characterNames()`) are those of every screenplay block of the page. An [autocompletion](../../../docs/guides/autocomplete.md#in-the-block-builder-plugins) is one:

```js
builder.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: staticSource(people) }] })];
```

Its keys go before the builder's ([Keyboard](#keyboard)), and a choice is one step of the builder's history. Entities need a text type that has them (`markdown`, `html`): the default type of a paragraph, `plain`, has none.

`await builder.getEntities()` lists the linked entities of the whole page, in order (`{ kind, id, label }`), read from the value: blocks not drawn yet included, blocks of unknown types not.

## Toolbars

One formatting toolbar (`<km-toolbar>`), above the blocks, is connected to the editor of the selected text block; it shows that type's commands, without undo and redo (the builder's). It and the history buttons stay in sight while the page scrolls.

## Phones

With a coarse pointer (`(pointer: coarse)`), a block in a container is indented a little only, and its handle shows above it once it is selected; while the focus is in the builder, its tools (the toolbar of the block, undo, redo, the formatting toolbar) are fixed at the bottom of the screen, above the on-screen keyboard, and the builder has room below its last block for them; their rows scroll sideways. Targets are at least 44 px (`--km-block-builder-touch-size`); columns are one under the other. The "+" in the margin above a block is left out: "Add a block before" is in the toolbar.

## Keyboard

Each block is a tab stop (its element, with `role="listitem"`), and so is each editor of a text block: Tab goes from a block to its toolbar (one stop, the last button used), then into its editor, then to the next block.

| Key                              | On              | Does                                                                                                   |
| -------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| Up, Down                         | a block         | the block before, after, in reading order (a container, then the blocks in it)                         |
| Home, End                        | a block         | the first, the last block                                                                              |
| Space or Enter, arrows, Space or Enter | a block   | picks the block up, moves it in its list, drops it (Escape puts it back; Tab drops it where it is)      |
| Up on the first line, Down on the last line | an editor | the end of the previous block's editor, the start of the next one's (or the block, without an editor) |
| Escape                           | an editor       | the block                                                                                              |
| Alt+F10                          | a block, an editor | the toolbar of the block; again there, the formatting toolbar (and back)                              |
| Mod-z; Mod-Shift-z, Mod-y        | anywhere in it  | undo; redo (not in the fields of the settings, which have their own)                                    |
| Enter at the end, Backspace at the start | an editor | [Enter and Backspace across blocks](#enter-and-backspace-across-blocks)                                 |
| "/" in an empty block            | an editor       | [the "/" menu](#the--menu)                                                                              |
| Up, Down, Page Up, Page Down, Enter, Tab, Escape | an editor with a list open | the list of a plugin of the editor (an [autocompletion](../../../docs/guides/autocomplete.md)) first: Enter chooses in it (no new block), Escape closes it (the caret stays), the arrows move in it |
| Escape                           | the settings    | closes them, back to their button                                                                       |
| Left, Right, Home, End           | the toolbar     | the buttons (a roving tabindex; from right to left in a right-to-left page)                            |
| Down, Enter, Space               | a menu button   | opens its menu                                                                                         |
| Up, Down, Home, End, Enter, Escape, Tab | a menu   | the entries, choose one, close it (Escape and Tab give the focus back to its button)                  |
| Escape                           | the toolbar     | the block                                                                                              |

The keys of the editors are theirs ([Keyboard](../km-editor/readme.md#keyboard)) except those above. The key handlers of the plugins of an editor (`onKey()`, [Editor plugins](../../../docs/guides/plugins.md)) get every key before the builder's keys of an editor, but its history and its "/" menu: one that takes a key keeps it from the builder. A type whose Tab is its own (screenplay) is left with Escape, which goes to the block.

## Forms

`<km-block-builder>` is a form-associated custom element, as `<km-editor>` ([Forms](../km-editor/readme.md#forms)): `name`, the submitted value (`value`, the string; a builder without a `name`, or disabled, submits nothing; the editors of its blocks submit nothing of their own), `required` (invalid with no block, or only text blocks whose text is blank; invalid also, `required` or not, while an [upload](#images-and-uploads) is pending: `validity.valueMissing`, the message of the browser or `labels.valueMissing`, `checkValidity()`, `reportValidity()`; the invalid state shown with `--invalid`, `:state(user-invalid)` once the user should see it), a form reset (the value before the first change of the user), a state restored by the browser, `disabled` (the attribute or a disabled `<fieldset>`: the editors are disabled, the blocks cannot be changed) and `readonly` (submitted; not validated).

## Accessibility

| Part               | Role                     | Name                                                                    |
| ------------------ | ------------------------ | ----------------------------------------------------------------------- |
| A list of blocks   | `list` (ds-sortable)     | `label` (or "Blocks") at the top level; the place's name in a container ("Column 2 of Columns 1") |
| A block            | `listitem`, focusable    | its type and the start of its text ("Paragraph: Hello"); described by the instructions of its list (the keys above) |
| An editor          | `textbox`                | the label of its block's type                                           |
| The history        | `toolbar`                | "History": "Undo", "Redo", one tab stop, `aria-disabled` with nothing to do |
| The formatting toolbar | `toolbar` (km-toolbar) | "Text formatting" |
| The block toolbar  | `toolbar`                | "Block tools"; buttons with names, `aria-disabled` when they cannot act, `aria-haspopup="menu"` and `aria-expanded` for menus |
| The "/" menu       | `listbox`, `option`      | "Blocks to add"; the editor is a `combobox` while it shows |
| The settings       | `dialog` (not modal)     | "Settings of <block>"; each field labelled, a refused value `aria-invalid` with its reason (`role="alert"`) |
| A menu             | `menu`, `menuitem`       | the name of its button                                                  |
| The confirmation   | `dialog`                 | "Transform to <type>"                                                   |

- **Announcements**: a polite live region (`.km-block-builder__status`) tells what was undone or redone, how an upload goes, what was refused, and what the toolbar, the menus, Enter and Backspace did ("Paragraph: Hello moved to Column 2 of Columns 1.", "… deleted.", "… duplicated.", "Heading added.", "… transformed to Heading."); the lists tell the moves of the keyboard and of the pointer (ds-sortable: picked up, moved to position 2 of 3, dropped).
- **Focus**: never lost by an action: a move keeps it on the block or on the button used, a duplicate gives it to the copy, a delete to the neighbour (else the "+"), a transform to the block, an insertion to the new block (its editor for a text block), a cancelled menu or confirmation back to where it was. A block picked up with the keyboard is dropped where it is when the focus leaves it (Tab, Alt+F10, a click elsewhere), and the focus stays where it went.
- **Handles** are for pointers only (`aria-hidden`): the keyboard moves blocks with Space and the arrows, or the toolbar.

## Styling

- **Classes**: `km-block-builder` on the element, and the states `--readonly`, `--disabled`, `--empty` (no block), `--invalid`, `--touch` (a coarse pointer), `--settings-side`. Each block is `.km-block-builder__block` with `--text`, `--container`, `--leaf` or `--opaque`, and `--selected`; `data-type` is its type, `data-key` its id. The parts: `__list` (`--vertical`, `--horizontal`), `__handle`, `__insert-before`, `__toolbar`, `__button`, `__body`, `__editor`, `__label`, `__children`, `__inserter`, `__insert`, `__menu`, `__menu-item`, `__slash` (a `ds-suggestions`), `__slash--above`, `__bar` (`--docked`), `__history`, `__format`, `__settings` (`--side`, `--sheet`), `__field`, `__input`, `__field-error`, `__opaque`, `__source`, `__confirm`, `__status`.
- **Theme**: `k-meleon/dist/css/k-meleon.css` sets the properties below from the roles of the theme (`--km-color-*`), light and dark; without it, the builder falls back to system colors. Override one with a rule on `km-block-builder` (the theme declares them with no specificity).
- **Custom properties**: the lists and blocks: `--km-block-builder-gap`, `--km-block-builder-block-padding-block`, `--km-block-builder-block-padding-inline` (the start leaves room for the handle), `--km-block-builder-block-border-color`, `--km-block-builder-block-hover-border-color`, `--km-block-builder-selected-border-color`, `--km-block-builder-block-radius`, `--km-block-builder-grabbed-background`, `--km-block-builder-grabbed-border-color`, `--km-block-builder-focus-outline`, `--km-block-builder-focus-outline-offset`, `--km-block-builder-muted-color` (the handle, labels, hints), `--km-block-builder-disabled-opacity`; the toolbar and buttons: `--km-block-builder-toolbar-background`, `--km-block-builder-toolbar-color`, `--km-block-builder-toolbar-radius`, `--km-block-builder-toolbar-shadow`, `--km-block-builder-border-color`, `--km-block-builder-button-size`, `--km-block-builder-button-color`, `--km-block-builder-button-background`, `--km-block-builder-button-hover-background`, `--km-block-builder-button-radius`; the menus: `--km-block-builder-menu-background`, `--km-block-builder-menu-color`, `--km-block-builder-menu-radius`, `--km-block-builder-menu-shadow`, `--km-block-builder-menu-min-width`, `--km-block-builder-menu-z-index`; the tools above the blocks: `--km-block-builder-bar-background`, `--km-block-builder-bar-space` (the room between them and the first block), `--km-block-builder-bar-z-index`; the settings: `--km-block-builder-settings-width`, `--km-block-builder-input-background`, `--km-block-builder-error-color`, `--km-block-builder-sheet-z-index`; phones: `--km-block-builder-touch-size`, `--km-block-builder-dock-z-index`; the base blocks: `--km-block-builder-heading-<level>-size`, `--km-block-builder-item-min-height`, `--km-block-builder-item-padding` (the editor of a list item), `--km-block-builder-nested-indent`, `--km-block-builder-nested-container-indent` (a touch screen), `--km-block-builder-code-background`, `--km-block-builder-quote-border-color`, `--km-block-builder-separator-color`, `--km-block-builder-column-min-width`; unknown blocks: `--km-block-builder-opaque-background`, `--km-block-builder-opaque-border-color`, `--km-block-builder-source-font-family`, `--km-block-builder-source-max-height`. The confirmation is a `.km-prompt` ([Styling](../km-editor/readme.md#styling)).
- The lists are `ds-sortable`: the builder sets their `--ds-sortable-*` properties from its own.

## Texts

The `labels` property (an object, or JSON in the attribute) gives the texts of the builder and of the editors of its blocks: the builder's keys start with `block` (`blockList`, `blockMoveTo`, `blockDeleted`…: see `src/components/km-block-builder/labels.ts`, with their placeholders), the labels of the block types are their names (`paragraph`, `heading`, over the `label` of the type), and the rest are the editors' keys. `k-meleon/labels/fr` has all of them in French.

## Performance

Blocks are keyed by id in each list: an operation draws the builder again, and Stencil keeps the element of every block, its editor (its content, its selection, its undo history) included, moving the elements of a reorder within a list; typing changes the tree without drawing anything. A block moved to another list ("Move to…" across containers) is drawn anew there: its editor is a new one, with the block's text; the builder's history covers it all. Measured in headless Chromium on a development machine (`km-block-builder.perf.browser.ts`, which logs them):

| Text blocks | Drawn, every editor ready | A move drawn | A step of typing | Undo of typing, of a move |
| ----------- | ------------------------- | ------------ | ---------------- | ------------------------- |
| 200         | about 0.2 s               | about 20 ms  | under 1 ms       | about 20 ms               |
| 1,000       | about 0.4 to 1.3 s        | about 50 ms  | about 1 ms       | about 30 ms               |

A page of 1,000 blocks opens in about a second or less, each block with a live editor; drawing only the blocks on screen (virtualization) is left for later, should pages that long be common.

<!-- Auto Generated Below -->


## Overview

A block builder: a page as a list of blocks (paragraphs and other text blocks, each edited by its own `<km-editor>`, and the
blocks of the block types of the page and the base ones: headings, lists, quotes, code, images, separators, columns), which the user adds, reorders (drag and drop, the keyboard, a toolbar), moves into and
out of containers ("Move to…"), duplicates, transforms and deletes; "/" in an empty block chooses its type, a panel holds the
settings of a block, and one history undoes and redoes every change. Its content is `value`, a string with each block between
comment delimiters (docs/blocks.md); `getDocument()` gives it as JSON. Each change by the user emits `kmInput`. It is a form
field: form-associated (`name`, `required`, `readonly`, `disabled`, a disabled `<fieldset>`, a form reset), and it submits its
`value`. Light DOM, as every component of dot-stash: the theme styles it from the page.

## Properties

| Property            | Attribute            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Type                                                                      | Default     |
| ------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ----------- |
| `allowedBlocks`     | `allowed-blocks`     | The block types the builder offers in "+", "/" and "Transform to…": a list of names, or the names separated by spaces (`allowed-blocks="paragraph heading image"`). The types that only go in one of them come with it (`list-item` with `list`, `column` with `columns`). Default: every registered type. The blocks a value already has are kept and edited whatever their type.                                                                                                                                                                                                                                                               | `readonly string[] \| string`                                             | `undefined` |
| `canRedo`           | `can-redo`           | Whether there is an undone change to redo (read-only).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `boolean`                                                                 | `undefined` |
| `canUndo`           | `can-undo`           | Whether there is a change to undo (read-only; `kmHistoryChange` says when it changes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `boolean`                                                                 | `undefined` |
| `disabled`          | `disabled`           | The user cannot change nor edit the blocks (disabled editors), and the value is not submitted. A disabled `<fieldset>` around it disables it too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `boolean`                                                                 | `undefined` |
| `label`             | `label`              | The accessible name of the list of blocks. Default: the text `blockList` of `labels` ("Blocks").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `string`                                                                  | `undefined` |
| `labels`            | `labels`             | The texts of the builder, of its editors and of their toolbars, to translate them: an object or a JSON string. The keys of the builder start with `block` (`blockMoveUp`: "Move up"; see the readme); the label of a block type is the text of its name (`paragraph`); the other keys are those of `<km-editor>`. `k-meleon/labels/fr` has them all in French.                                                                                                                                                                                                                                                                                   | `EditorLabels \| string`                                                  | `{}`        |
| `name`              | `name`               | The name of the field in the form data: the form data gets `value` under it (a builder without a name submits nothing).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `string`                                                                  | `undefined` |
| `pendingUploads`    | `pending-uploads`    | How many uploads of images are pending (read-only; `kmUploadChange` says when it changes). While one is, the builder is invalid (`validity.customError`), so that a form is not submitted without the picture.                                                                                                                                                                                                                                                                                                                                                                                                                                   | `number`                                                                  | `undefined` |
| `plugins`           | --                   | The plugins of the host (`EditorPlugin`, docs/guides/plugins.md), given to the editor of every text block, those in containers and those added later included: `builder.plugins = [mentions]`. As `<km-editor>.plugins`: a property only (no attribute), before the plugins of the block's text type; a new array of the same plugin objects, in the same order, changes nothing. One plugin object serves every block: what it keeps of an editor belongs in its `setup()`. Experimental in 0.5.0.                                                                                                                                              | `readonly EditorPlugin[]`                                                 | `[]`        |
| `readonly`          | `readonly`           | The user can read the blocks, go through them, select and copy their text, but not change them: no toolbar, no "+", no drag, and read-only editors. The value is submitted with the form. Code keeps its power (`value`, `setDocument()`).                                                                                                                                                                                                                                                                                                                                                                                                       | `boolean`                                                                 | `undefined` |
| `required`          | `required`           | The builder must have content for its form to be submitted (`valueMissing`): a block that is not an empty text block.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `boolean`                                                                 | `undefined` |
| `upload`            | --                   | The upload of the host, for the files the user picks, drops or pastes into an image: it stores the file and resolves with the URL it is served at (or `{ url, alt, width, height }`); `signal` is aborted when the upload is cancelled or no longer wanted. Only a URL `isSafeUrl()` accepts is kept, never a `data:` or `blob:` one. Without it, an image takes a URL only.                                                                                                                                                                                                                                                                     | `(file: File, context: BlockUploadContext) => Promise<BlockUploadResult>` | `undefined` |
| `validationMessage` | `validation-message` | The message of an invalid builder (read-only): `labels.valueMissing`, else the browser's own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `string`                                                                  | `undefined` |
| `validity`          | --                   | The validity of the builder, as the `validity` of a native control (read-only; once the component is loaded).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `ValidityState`                                                           | `undefined` |
| `value`             | `value`              | The content: each block between comment delimiters (`<!-- km:paragraph -->…<!-- /km:paragraph -->`, docs/blocks.md); a string without delimiters is one paragraph holding all of it. It is the string it was set to until the user changes the blocks, then the blocks written in the canonical form of the format (written when read): loading a value never makes a form dirty. Setting it replaces the blocks without `kmInput`; setting the value it already has does nothing. What could not be read as it was (an attribute refused for its default) is reported with `kmError` (`content-dropped`). Default: the empty string (no block). | `string`                                                                  | `undefined` |
| `willValidate`      | `will-validate`      | Whether the form validates the builder (read-only): not while it is disabled or `readonly`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `boolean`                                                                 | `undefined` |


## Events

| Event             | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Type                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `kmBlur`          | The focus left the builder.                                                                                                                                                                                                                                                                                                                                                                                                                                     | `CustomEvent<void>`               |
| `kmChange`        | The focus left the builder with a value different from the one it had when the focus came (a change without the focus: at once).                                                                                                                                                                                                                                                                                                                                | `CustomEvent<ValueChangeDetail>`  |
| `kmError`         | What the builder could not keep as it was: `content-dropped`, with the losses in `cause` (`ContentLoss[]`), when a value or a document was read (an attribute refused for its default, blocks past a bound). The `kmError` of the editors of the blocks bubble through the builder as they are (their `target` is the editor).                                                                                                                                  | `CustomEvent<EditorErrorDetail>`  |
| `kmFocus`         | The focus came into the builder (a block, an editor, a toolbar).                                                                                                                                                                                                                                                                                                                                                                                                | `CustomEvent<void>`               |
| `kmHistoryChange` | `canUndo` or `canRedo` changed.                                                                                                                                                                                                                                                                                                                                                                                                                                 | `CustomEvent<BlockHistoryDetail>` |
| `kmInput`         | Each change by the user (a block added, moved, transformed or deleted, a text typed): `detail.value` is the new value, written when read.                                                                                                                                                                                                                                                                                                                       | `CustomEvent<ValueChangeDetail>`  |
| `kmPrompt`        | A transform that loses content asks the user first: `detail.command` is `transform`, `detail.conversion` lists what is lost (its `report` names the block types), `apply()` transforms, `cancel()` does not. Cancelable: without `preventDefault()` the builder shows its own dialog; with it, the host shows its own and answers through `detail`, once. The `kmPrompt` of the editors of the blocks (the link dialog) bubble through the builder as they are. | `CustomEvent<PromptDetail>`       |
| `kmUploadChange`  | `pendingUploads` changed: an upload started, ended or was cancelled.                                                                                                                                                                                                                                                                                                                                                                                            | `CustomEvent<BlockUploadDetail>`  |


## Methods

### `checkValidity() => Promise<boolean>`

Whether the builder is valid; an invalid builder gets an `invalid` event.

#### Returns

Type: `Promise<boolean>`



### `getDocument() => Promise<BlockDocumentJson>`

The content as JSON: `{ format: 'k-meleon/blocks', version: 1, blocks }` (docs/blocks.md, "The JSON form"), without ids.

#### Returns

Type: `Promise<BlockDocumentJson>`



### `getEntities() => Promise<Entity[]>`

The linked entities of the whole page (`entity` atoms: the mentions an autocompletion inserted), in the order of the blocks
and of the text: `{ kind, id, label }`, as `<km-editor>.getEntities()`. Read from the value of each text block in its text
type (loaded if it is not yet), not from the editors. A block of a type the page does not have is not read, nor is one
whose text type cannot be loaded. Experimental in 0.5.0.

#### Returns

Type: `Promise<Entity[]>`



### `redo() => Promise<boolean>`

Redoes the last change undone; `false` when there is none.

#### Returns

Type: `Promise<boolean>`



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



### `undo() => Promise<boolean>`

Undoes the last change of the blocks (a run of typing is one change); `false` when there is none. It emits `kmInput`, as
the change it takes back did, and works while the builder is `readonly` or disabled, as for `<km-editor>`.

#### Returns

Type: `Promise<boolean>`




## Custom States

| State                  | Initial Value | Description                                                                                                                                     |
| ---------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `:state(user-invalid)` | `false`       | The builder is invalid (`required` and empty) and the user should see it: after an `invalid` event or a change by the user, until a form reset. |


## Dependencies

### Depends on

- ds-suggestions
- [km-toolbar](../km-toolbar)
- [km-editor](../km-editor)
- ds-sortable

### Graph
```mermaid
graph TD;
  km-block-builder --> ds-suggestions
  km-block-builder --> km-toolbar
  km-block-builder --> km-editor
  km-block-builder --> ds-sortable
  ds-suggestions --> ds-icon
  km-editor --> km-toolbar
  km-editor --> ds-suggestions
  style km-block-builder fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*

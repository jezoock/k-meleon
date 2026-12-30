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

- **Content**: `value` is a string in the syntax of the text type. The type the package ships so far is `plain` (the default): the text, one paragraph per line (`\n` between them; `\r\n` and `\r` are read as `\n`). `value` gives back the string it was set to until the content changes, then the content written in the canonical form (`\n`). `getDocument()` and `setDocument()` give and take the content as JSON (`KmDocument`).
- **Changes**: each change by the user (typing, pasting, a command, undo) emits `kmInput`, whose `detail.value` is written when it is read. A change from code (`value`, `setValue()`, `setDocument()`) emits nothing and starts the undo history again, unless its options say otherwise (`{ emit: true }`, `{ addToHistory: true }`); setting `value` to the value it already has does nothing, so a host can write back the value of each `kmInput`.
- **Events**: see [Events](#events) below: `kmInput`, `kmChange` (the focus leaves with another value, as a native `change`), `kmFocus`, `kmBlur`, `kmSelectionChange`, `kmTypeChange`, `kmModeChange` (the view changed: see [Source view](#source-view)), `kmPrompt` (a command asks the user for arguments, cancelable: see [Prompts](#prompts)), `kmError`. The types of their `CustomEvent`s are `KmEditorCustomEvent<Detail>` of the package root (`import type { KmEditorCustomEvent } from 'k-meleon'`).
- **States**: `readonly` (select and copy, no edit), `disabled`, `required`, `placeholder`; see [Forms](#forms).
- **Toolbar**: `toolbar` renders a [`<km-toolbar>`](../km-toolbar/readme.md) before the editable area, for the buttons of the text type; `getToolbar()` gives its items, commands, key bindings and texts as data, and `getCommandStates()` the state (`enabled`, `active`, `toggle`) of many commands at once, which is what the toolbar reads. `labels` also translates the label keys of the text types (`{"bold": "Gras"}`).
- **Commands**: `exec()` runs a command, `runCommand()` runs it as the user would from the interface (a command that asks for arguments opens a [prompt](#prompts)), `canExec()` tells whether it can run: the core ones (`undo`, `redo`, `select-all`; `undo()` and `redo()` are shortcuts) and those of the text type. A command is one undo step, which neither the typing before nor the typing after joins: its edit operations (marks, block types, lists and blockquotes, lift and sink, attributes; a mark toggled at a caret applies to what is typed next), or its function, which edits through an `EditorContext`. It runs where its `isEnabled` (a state query, or a function) holds and its edit applies; else `exec()` resolves `false` and nothing changes. `canExec()` and `getCommandStates()` try the operations of a command on a copy, but do not run a command function (it could open a dialog): it can run unless its `isEnabled` says otherwise; the context an `isActive` or `isEnabled` function gets never edits. They never reject (an error of a function is `false`); `exec()` rejects with the error of a command function. `toggle-source` switches between the rich and the source view (see [Source view](#source-view)). Enter in a list item starts a new item (in an empty last item, it leaves the list).
- **Syntax**: `value` is read and written by the declarative syntax engine, for any type with a `syntax`. A syntax the engine cannot honour is reported when the type is set (`kmError` `type-load-failed`, naming the rule and the reason), and the editor keeps its type.
- **Source view and conversion**: `mode="source"` shows the value as plain text; `convertTo(type)` converts the content to another text type and reports what it loses: see [Source view](#source-view) and [Converting](#converting).
- **Clipboard**: see [Clipboard](#clipboard).
- **Type**: see [Text types](#text-types) below.
- **Moving it**: the element can be moved in the document (removed and added again): it keeps its content, selection and history.

## Text types

`type` names a text type of the registry of the page (`registerTextType()` of `k-meleon`: an object, or a loader that runs when an editor first uses the type; see the [README](../../../README.md#text-types)). `plain` is the default and is always there; the lazy build (`k-meleon/loader`, the script tag) also pre-registers its built-in types as lazy loaders, the standalone custom elements (`k-meleon/components`) do not. Your own types are written with `defineTextType()`: see [Writing a text type](../../../docs/guides/custom-text-types.md).

- **Loading**: while a lazy type loads, the editor shows its `value` as the type it has reads it (`plain` at the start), with the `--loading` class and `aria-busy="true"` on the editable element; the user can type, `value` and `getValue()` give the string as it is, and no event is emitted. Editors that use the same type load it once. When it arrives, the value (as it is then) is read in the syntax of the type, the editor shows it, and `kmTypeChange` is emitted (`previousType` is the type the editor had, `plain` at the start). An element removed from the document during a load is not shown as loading while it is out, and asks for the type again when it is back. A type that is there at the start (`plain`, a registered object, one loaded for another editor) is used at once, with no `kmTypeChange`.
- **Errors**: a name nobody registered emits `kmError` with `code: 'type-unknown'`; a loader that rejects, or gives no text type of that name, emits `kmError` with `code: 'type-load-failed'` and the error in `detail.cause`. In both cases `detail.type` is the name, and the editor keeps the type it has (`plain` at the start), with its value, its loading state cleared and no `kmTypeChange`. The `type` property then names the type asked for, and the class `km-editor--<name>` the type in use. A failed load is not remembered, and a type registered since is found, but setting `type` to the value it already has does nothing (Stencil does not run the watcher again): to try again, set `type` to another value first, or register the type and set it again.
- **Changing `type`** on a live editor reads the current `value` in the syntax of the new type: `a;b` shown as one line in `plain` shows as two in a type where `;` separates the lines, and the reverse. It does not convert the content (see [Converting](#converting)). The editor gets a new state: the undo history starts again (the new type's schema, key maps and plugins), the caret goes to the start (positions do not map from one syntax to another), the focus stays in the editor, and `readonly`, the label and the tab stop are as they were; it is not an edit, so no `kmInput` and no `kmChange` (and a change made before the switch is not committed by a later blur: the focus compares with the content of the new state), only `kmTypeChange`. `value` is the string it was until the user edits it, then it is written in the syntax of the new type. The form value and `validity` follow (a value that is empty in the new syntax makes a `required` editor invalid), and a form reset gives back the same default value, read in the type of the moment. A change of `type` while another type loads cancels that load for this editor.
- **Not there yet**: setting a `TextType` object directly on the element (a property) is not offered: register the object, then set `type`.

## Prompts

A command can say which arguments it asks the user for (`prompt` of the command: its fields, each with a name, a label key, a kind `url` or `text`, whether it is required, and the mark it reads the current value from). The Markdown `link` is one: `href` (required, a URL) and `title`, and, where there is no text to link, `text` (`atCaretOutside`). `exec('link', { href })` runs it as it always did and, without `href`, returns `false`; **from the interface** (a button of the toolbar, a key binding as `Mod-k`, or `runCommand('link')`) a command that is not given what it asks for opens a prompt instead. So it works with the toolbar, with `<km-toolbar for=…>` and without any toolbar: the prompt belongs to the editor.

- **Where**: the built-in dialog is a `<form class="km-prompt" role="dialog">` in the light DOM of `<km-editor>`, named by the label of the command ("Link"), with a labelled field for each argument (`inputmode="url"` for a URL), **Apply** (also Enter), **Cancel** and, where the selection is in a link, **Remove link**. It is fixed near the selection (below it when it fits, else above), inside the visual viewport (`window.visualViewport`, so above an on-screen keyboard; as wide as the viewport, less a margin, on a phone), and follows the viewport while it is open. Fields and buttons are at least 44 pixels high.
- **Editing a link**: with the caret or the selection in a link, the fields hold its `href` and `title`, applying replaces the link (the whole link, from a caret inside it) and **Remove link** runs the `unlink` command of the type, whose button is next to the link's in the toolbar. With nothing selected and the caret outside a link, the dialog also asks for the text of the link (`text`; the URL when it is left empty), and the linked text is inserted at the caret. **Remove link** is also `Alt-Shift-k`.
- **Keys and focus**: the first field has the focus, its text selected. Enter applies, Escape cancels, gives the focus back to the editable element with its selection as it was and is heard by nobody else (neither the toolbar, nor the page); a press outside the dialog closes it, and so does the focus leaving the editor. Applying is one undo step, and gives the focus back too.
- **URLs**: a URL that `isSafeUrl()` refuses (`javascript:`, `data:`…) shows an error in the dialog (`urlInvalid`, `role="alert"`, `aria-invalid`, `aria-describedby`) and is not applied; so does an empty required field (`required`).
- **Labels**: `labels` of the toolbar, then of the editor, then of the text type, then the English texts: `url`, `title`, `apply`, `cancel`, `removeLink`, `required`, `urlInvalid`, and the label of the command (`link`) for the name of the dialog.
- **The host answers instead**: `kmPrompt` is emitted first and is cancelable. `detail` has the `command`, its `label`, the `fields` (`name`, `label`, `kind`, `required`, `value`: the value read from the document), `editing`, and the methods `apply(values)`, `remove()` (where the selection is in what the command edits) and `cancel()`. With `event.preventDefault()` the editor shows no dialog and waits for the host (a native sheet of a mobile shell) to call one of them, once; `apply({ href, title })` returns `false`, and the prompt stays, when a value is refused (empty required, unsafe URL, a command that cannot run), and gives the focus back to the editor when it applies. `apply()` and `remove()` act on the selection the prompt was opened on, mapped through the edits made since (the user may type or move the caret while the host's sheet is open); when that text was deleted, or the type changed, they return `false` and the prompt is over. A prompt that nobody answers is replaced by the next, closed by a change of text type, or when the editor becomes `readonly` or `disabled` or leaves the document.
- **Edge cases of a link**: a caret between two adjacent links acts on the one after the caret. A selection that covers only part of a link is edited or unlinked on the selection only (the link is split); `extend`, the whole link, is for a caret. With several editors on a page, each draws its own dialog; opening one in another editor closes the first, as its focus left.

```js
editor.addEventListener('kmPrompt', event => {
  event.preventDefault(); // no built-in dialog
  const { fields, apply, cancel } = event.detail;
  nativeSheet.ask(fields).then(values => (values ? apply(values) : cancel()));
});
```

## Source view

`mode="source"` (an attribute and a property, `"rich"` by default; it reflects) shows the value of the active type as plain text, to be edited as typed: for Markdown, the Markdown source. The `toggle-source` command (a button of the toolbar, `exec('toggle-source')`, a key a type binds to it) switches between the two views, and `kmModeChange` (`detail.mode`, `detail.previousMode`) tells the host.

```html
<km-editor type="markdown" mode="source" value="# Title&#10;&#10;Some **bold** text"></km-editor>
```

- **How it is made**: the source view is a second editing engine of the same editor, on an internal text type of one code block (no marks, no syntax). So it is not a `<textarea>`, but it does everything the rich view does around the text: composition (IME), the placeholder, `readonly` and `disabled`, the form value, `kmFocus`, `kmBlur`, `kmInput` and `kmChange`, undo and redo (its own history), and the clipboard (plain text only). Nothing converts while typing in it.
- **Look**: monospace, with the class `km-editor--source` on the element; spell checking and auto-correction are off. `--km-editor-source-font-family`, `--km-editor-source-font-size`, `--km-editor-source-line-height`, `--km-editor-source-tab-size` and `--km-editor-source-background` style it (the theme sets them for light and dark).
- **`value`** in the source view is the text as typed: nothing is normalised (no canonical form, `\r\n` aside, which is read as `\n`), and `kmInput` is emitted for each edit with that text. `getValue()` and the form value give it too.
- **A refused view**: a type without a source view (`plain`) keeps `rich`. Setting `mode="source"` on it (also at the start) puts `mode` back to `rich` and emits `kmModeChange` with `mode` and `previousMode` both `rich`, so that a host that mirrors `mode` (two-way binding) stays in sync. While a type is loading, `mode` waits for it.
- **Going back to the rich view** reads the source (reading never throws: what no rule reads is text). The whole source session is one undo step of the rich history (`undo()` brings back the content from before the source view). When the source was not changed, nothing is applied and the history is kept. `value` stays the text as typed until the next edit in the rich view, which writes the canonical form. The caret is kept at the same place of the text, both ways: in a marked or linked text, after an escaped character, a list or heading prefix, or one of several identical words. Where the place cannot be told exactly (inside the markup, in the URL of a link), it goes near it.
- **Plain**: the source of `plain` is its text, so its rich view is already its source: `toggle-source` is unavailable (`canExec()` and the button say `false`, `exec()` resolves `false`) and `mode="source"` goes back to `rich`. A text type says the same with `sourceView: false`.
- **While it is open**: a change of `type` keeps the source view when the new type has one (the text is read in the new syntax, the history of the source view starts again, the caret goes to the start) and goes back to the rich view with `kmModeChange` when it has not; `setValue()` and `value` set the source text; `readonly` and `disabled` only stop the editing (the view stays, and the toggle works from code); a prompt that is open is closed; leaving the document and coming back keeps the view, its text and its history. A `mode` set while the type is loading is applied when it has loaded.
- **The toolbar**: the `toggle-source` button is pressed in the source view, and every other button is unavailable; the focus stays in the editor.

## Converting

`convertTo(type, options)` converts the content to another text type ([ADR 0002](../../../docs/adr/0002-document-model-and-value.md)): the document is mapped into the schema of the target by name, as the types share the standard vocabulary. It resolves a `ConversionReport` (`from`, `to`, `lossless`, `applied`, and `losses`: `{ kind: 'block' | 'mark' | 'atom' | 'attr', name, count, fallback? }`).

```js
const report = await editor.convertTo('plain', { dryRun: true });
if (report.lossless || confirm(`This loses ${report.losses.length} kinds of content. Convert?`)) await editor.convertTo('plain');
```

- **Mapping**: a block the target does not have becomes its default block, with its text; a mark it does not have is dropped; an atom it does not have becomes its plain text (an image, its alt); an attribute the target does not declare is dropped. Each is a loss in the report (`name`, `count`, and `fallback` for what it became), except an attribute that has no value or its default.
- **Dry run**: `{ dryRun: true }` reports and changes nothing, emits nothing (`applied` is `false`).
- **Applying** changes `type` and `value` (and the class `km-editor--<name>`). It emits `kmTypeChange` (`detail.report` is the report), then `kmInput` when the value string changed, and `kmChange` as for any change of the user (at once when the editor has not the focus, else when it loses it): the host did not write the new value. `{ emit: false }` emits no `kmInput` and no `kmChange` (`kmTypeChange` is always emitted). The undo history starts again (the content of another schema cannot be brought back by an undo of the new one: convert back, or have the host keep the old value), and the caret goes to the start. In the source view, the typed text is what is converted, and the editor stays in the source view when the target has one. Converting to the type it already has does nothing (`applied: false`).
- **Errors**: a type that nobody registered, or whose loader fails, rejects the promise with a `ConversionError` (`code` `type-unknown` or `type-load-failed`, `textType` and `cause`; exported by `k-meleon`). The editor is not touched and emits nothing, as `convertTo()` is a call that the host made and answers (setting `type` still emits `kmError`).
- **Asking first**: `convertTo(type, { confirm: true })` asks the user before it converts what is not lossless, and does not ask for a lossless conversion. It reuses the dialog of a [prompt](#prompts): a `<form class="km-prompt" role="dialog">` named "Convert to {type}", with the sentence "Converting to {type} loses:", the list of losses in the language of the editor (`Heading → Paragraph (2)`, `Bold (3)`, `Image → Text`, `Link · Title`) and **Convert** and **Cancel**; Cancel has the focus, and Escape, a press outside, the editor becoming `readonly` or `disabled` or leaving the document are a Cancel. When the user cancels, nothing is converted and the report has `applied: false`.
- **The host asks instead**: `kmPrompt` is emitted first, cancelable, with `detail.command` `'convert'`, no `fields` and `detail.conversion` (`report`, `message` the sentence, `losses` each with its `text`). With `event.preventDefault()` the editor shows no dialog and waits for `detail.apply({})` (converts) or `detail.cancel()` (does not).

```js
editor.addEventListener('kmPrompt', event => {
  if (event.detail.command !== 'convert') return;
  event.preventDefault();
  const { conversion, apply, cancel } = event.detail;
  nativeSheet.confirm(conversion.message, conversion.losses.map(loss => loss.text)).then(ok => (ok ? apply({}) : cancel()));
});
```

- **A "Convert to…" menu** is the host's: the editor has no button for it, as which types to offer, and where, is the application's. Build it with the types you registered:

```js
const menu = document.querySelector('#convert-menu');
for (const type of ['plain', 'markdown']) {
  const item = Object.assign(document.createElement('button'), { textContent: `Convert to ${type}` });
  item.addEventListener('click', () => editor.convertTo(type, { confirm: true }).catch(error => console.error(error.code)));
  menu.append(item);
}
```

- **Labels**: `convertTo` (`Convert to {type}`), `convertLoss`, `convert`, the labels of the blocks, marks and atoms (`heading`, `bold`, `image`…), and `text`, `level`, `language`, `start`, `alt`, `href`, `src`: `labels` of the editor, then of the text type, then the English texts.

## Printing

A text type with a printer (`screenplay`) is printed with `print()`, which opens the print dialog of the browser with the pages of the type, and nothing else of the page. It resolves `false` for a type that cannot be printed (`plain`, `markdown`).

```js
await editor.print({ paper: 'a4' });
// The same pages, for a preview or your own way to print: data, stylesheet (`css`) and elements (`fragment`).
const preview = await editor.printLayout({ paper: 'letter' });
if (preview) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(preview.css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  container.replaceChildren(preview.fragment);
}
```

The content, the value and the history do not change, and there is no inline style attribute or event handler in the pages. The options and the page rules of the screenplay: [docs/types/screenplay.md](../../../docs/types/screenplay.md#printing).

## Clipboard

- **Copy and cut** write the formats the text type says (`clipboard.write`): `text/plain` as its source (the Markdown source for a selection of Markdown; the text for `plain`) and, for a type that writes it (Markdown does, `plain` does not), `text/html` from the rich view. The HTML is the rendering of the schema through an allow-list: only safe elements and attributes (no script, frame, form or style; `on*` handlers and unsafe URLs are dropped; no class, `style`, `contenteditable` nor other attribute of the editor). What stays is what another application, or a paste into another k-meleon editor, reads back: `title`, `lang` and `dir` on any element; `href` of `a` and `src` of `img` when the URL is safe; `alt`, `width` and `height` of `img`; `start` and `reversed` of `ol`; `value` of `li`; `colspan`, `rowspan` and `scope` of table cells; the `language-*` class of `code`; `data-km-entity` and `data-id` of an entity's `span` (any text, written as an escaped attribute value, never as markup); and `data-pm-slice` on the first element (the open ends of the slice). An empty selection writes nothing (the browser does its own); cut deletes the selection as one undo step, and does nothing in a `readonly` editor (copy works).
- **Paste** reads the format the type says (`clipboard.read`; see [the architecture](../../../docs/architecture.md)). Markdown reads the HTML when there is some (fitted to the schema: unknown elements keep their text, unsafe URLs are dropped), else the text as Markdown source; `plain` reads the text only. So Markdown into `plain` gives the Markdown source, plain text into Markdown is read as Markdown source, and Markdown into Markdown goes through the HTML and keeps what the schema has: marks, links, headings, lists (and the number an ordered list starts at), code and its language. A paste that brings several blocks splits the paragraph it lands in.
- **In the source view**, copy, cut and paste are plain text only: HTML on the clipboard is pasted as its text, and what is copied is the selected text.
- **RTF**: the `rtf` type writes `text/rtf` too, and pastes `text/rtf` before HTML and text; the other types do not read it, and take the HTML or the text that comes with it ([docs/types/rtf.md](../../../docs/types/rtf.md#paste-drop-and-copy)).

## Plugins

`plugins` (a property, no attribute; experimental in 0.5.0) gives the editor the host's plugins, which come before those of its text type ([Editor plugins](../../../docs/guides/plugins.md)). A plugin runs in the rich view while the editor is in the page: its setup runs when the view shows, and what it registered is removed when the view goes (the editor leaves the page, the source view, a change of `type`, other plugins in `plugins`). The same plugin objects in the same order, in a new array or not, keep running; changes inside an array are not seen. A plugin without a name, with the name of one before it, or with data the editor cannot use (a chord that is none), is refused with a console error, and the others keep running; one that throws is reported and the editor goes on.

- **Keys**: a plugin's key handlers run before every key binding, and not while the editor is `readonly` or `disabled`. In a block of `<km-block-builder>`, they run before the builder's keys too.
- **Attributes**: a plugin may make the editable element a combobox while it shows a list of suggestions (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`…, an allow-list); the editor's own role and attributes come back when it stops.
- **Edits**: what a plugin applies is the user's edit (an undo step, `kmInput`).
- **Autocompletion**: `createAutocomplete()` of `k-meleon/autocomplete` is such a plugin ([Autocompletion](../../../docs/guides/autocomplete.md)). Its list is `<ds-suggestions>` of dot-stash, which the editor defines in both builds (it is a dependency of `km-editor`, below), styled by the theme (`.km-autocomplete`).
- **The overlay layer**: `.km-editor__overlay`, inside the element, holds what plugins show next to the caret (a suggestion list). It is fixed over the viewport and, where the browser has popovers, in the top layer, raised again over a dialog or popover the page opens later; it lets the pointer through to the page, its children take it.
- **Entities**: `getEntities()` lists the linked entities of the content (`{ kind, id, label }`, in the order of the text), which an autocompletion inserts; each type writes them in its syntax ([Markdown](../../../docs/types/markdown.md#linked-entities), [HTML](../../../docs/types/html.md#linked-entities)) or as their label.

## Keyboard

| Key                | Does               |
| ------------------ | ------------------ |
| Enter, Shift+Enter | a new line         |
| Backspace, Delete  | delete, join lines |
| Mod+Z              | undo               |
| Mod+Shift+Z, Mod+Y | redo               |
| Mod+A              | select all         |

Mod is Cmd on Apple platforms, Ctrl elsewhere. The text types add their own keys (Markdown: Mod+B, Mod+I, Mod+K for the link…), and may bind `toggle-source` to one (it works in both views). A type may also use Tab and Shift+Tab to change the current block ([screenplay](../../../docs/types/screenplay.md#keys)): then **Escape, then Tab** (or Shift+Tab) leaves the editor.

## Forms

`<km-editor>` is a form-associated custom element (`ElementInternals`), as a `<textarea>`: it belongs to the form around it (or the one its `form` attribute names), and the browser asks it for its value, its validity and its state.

```html
<form>
  <label for="body">Message</label>
  <km-editor id="body" name="body" required placeholder="Write here" labels='{"valueMissing": "Write a message."}'></km-editor>
  <button>Send</button>
</form>
```

- **Value**: the form data has `value` under `name` (the string in the syntax of the type: for `plain`, the lines joined by `\n`), as it is when the form is submitted; an editor without a `name`, or disabled, submits nothing. A `readonly` editor is submitted. The form value is written after each change, so a very large document pays for it at each keystroke (the string is cached for the next reader).
- **`required`**: an empty editor (one empty block; a blank line is content) is invalid: `validity.valueMissing`, and `validationMessage` (the message of the browser for a required `textarea`, in its language, or `labels.valueMissing`). A submission is blocked; the browser shows the message at the editable element, which gets the focus. `checkValidity()` and `reportValidity()` do what the methods of a native control do, but, as every method of a Stencil component, they return a promise. A `readonly` or disabled editor is not validated (`willValidate` is `false`), as a native field.
- **Invalid state shown**: the `--invalid` class, `:state(user-invalid)` and `aria-invalid="true"` come after an `invalid` event (a submission, `checkValidity()`, `reportValidity()`) or a change by the user, while the editor is empty and required, until a form reset. Before that, a required empty editor has `aria-invalid="false"`, so that the page is not announced as invalid from the start.
- **Reset**: a form reset gives back the value the editor had before the first change by the user (as the default value of a `textarea`): the value of the `value` attribute, or the last one set from code before that change. It emits nothing and starts the undo history again, and the invalid state is not shown any more.
- **Restore**: when the browser gives back a state (history navigation, autofill), the editor takes it as its value, without events.
- **Disabled**: with the `disabled` attribute or property, or inside a disabled `<fieldset>` (the property stays as it is). A disabled editor shows `--disabled` (dimmed: `--km-editor-disabled-opacity`), cannot be edited nor focused, and loses the focus it had.
- **Read-only**: `readonly` keeps the editor in the Tab order, its content selectable (mouse, Shift+arrows, Mod+A selects the content of the editor, not the page) and copyable; typing, pasting, cutting and the other edit keys do nothing. The `--readonly` class is on the element. The value can still be set from code. Code keeps its power over the content, as with a native read-only `textarea`, whose value a script can set: `value`, `setValue()`, `setDocument()`, `exec()`, `undo()` and `redo()` still change it.
- **Placeholder**: `placeholder` is shown while the document is empty (a single empty block), by the stylesheet from a `data-placeholder` attribute of that block: it is not in the document nor in `value`, cannot be selected nor clicked, and is `aria-placeholder` of the editable element. The `--empty` class is on the element while it is empty. Style it with `--km-editor-placeholder-color`.
- **Events**: `kmChange` once when the editable element loses focus with a value different from the one it had when it got focus (a change undone does not count), before `kmBlur`; a change from code that does not emit (`value`, `setValue()`, a form reset) during the focus becomes the value the focus is compared with, so it gives none; an editor removed from the document while it has the focus does not make up a `kmChange` (the event comes only if the browser fires the focus events of a removed element, as Chromium does), and its focus session is over; none for a change from code, unless `emit: true` (then `kmChange` follows `kmInput`, at once if the editor has not the focus, else when it loses it). `kmFocus` and `kmBlur` for the editable element (they bubble, unlike `focus` and `blur`). `kmSelectionChange`: `detail.selection` has `anchor`, `head`, `from`, `to`, `empty`, the names of the active `marks`, the `block` of the caret and whether it is in `code` (a code block, inline code); the selection moves with typing too, and a change from code does not emit it.
- **Focus**: `setFocus()` and `focus()` on the element put the focus in the editable element (`setFocus({ at: 'end' })` also moves the caret); a click on a `<label>` of the editor does the same, and so does a click on the padding of the element.

## Accessibility

The editable element (`.km-editor__content`, in the light DOM) is the control; the `<km-editor>` element delegates its focus to it (it has `tabindex="-1"` only so that `focus()` and a click on it land in the editable element; it is not in the Tab order).

| Part             | Role      | Properties                                                                                                             |
| ---------------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| Editable element | `textbox` | `aria-multiline="true"`, `aria-readonly`, `aria-disabled`, `aria-required`, `aria-invalid`, `aria-placeholder`, a name |

- **Name** (required): the `label` property (`aria-label`); else a `<label>` element associated with the editor (`<label for="<id of the editor>">`, as `aria-labelledby`, or a `<label>` around it, its text without the editor's own, as `aria-label`); a click on the label focuses the editor. The labels are read at each render and when the editor gets the focus, so one added later names it from then on.
- **States**: `aria-readonly="true"` while `readonly`; `aria-disabled="true"` while disabled, and then no `tabindex` nor `contenteditable`; `aria-required="true"` while `required` (not disabled); `aria-invalid` as described in [Forms](#forms) (`"false"` while required and empty, until the user should see it, then `"true"`); `aria-placeholder` with `placeholder`.
- **Keys**: those of [Keyboard](#keyboard). Tab moves the focus out, Shift+Tab backwards, except in a type that uses them (screenplay; Markdown inside a list): in one whose blocks flow with Tab, Escape then Tab moves the focus, and the editable element has an `aria-description` that says so (label key `leaveEditorHint`). In a `readonly` editor only Mod+A (select the content), the arrows with Shift, and Mod+C act. The commands run from code (`exec()`, `undo()`, `redo()`) are not keys: they work in a read-only editor too.
- **Focus session**: `kmFocus`, `kmBlur` and `kmChange` count the editor and its connected toolbars (`<km-toolbar for=…>`, or the one `toolbar` renders) as one: the focus moving between the editable element, the element itself and a toolbar or its open menu emits nothing; `kmChange` (if the value changed) then `kmBlur` come once, when the focus leaves all of them. A toolbar tells its editor it is connected with an internal event, `kmToolbarAttach` (not part of the API).
- **Focus**: the editable element is the only tab stop of the editor (`tabindex="0"` while enabled, also when read-only); the focus outline is the browser's, on that element. It has an `id` (`km-editor-<n>-content`), which the `aria-controls` of its toolbar points to.

## Styling

- **Classes**: `km-editor` on `<km-editor>`, and `km-editor--<type>` (`km-editor--plain`; the class of the type shown, so `km-editor--plain` while another one loads); the states, as the controls of dot-stash have them: `--disabled`, `--readonly`, `--invalid` (see [Forms](#forms)), `--empty`, `--loading` (the text type is loading, see [Text types](#text-types)); `:state(user-invalid)` is the same as `--invalid` for a stylesheet that does not use the classes; `km-editor__surface`, the element the editable element is in; `km-editor__content`, the editable element (`contenteditable`), created by the editing engine: style it, but do not change its content or attributes; `km-editor__placeholder`, the empty block while the placeholder is shown.
- **Structure** (`km-editor.scss`): a block box; the editable element keeps spaces and line ends as typed (`white-space: break-spaces`), and plain text has no space between its paragraphs.
- **Theme**: `k-meleon/dist/css/k-meleon.css` (see the [README](../../../README.md#theming)) sets the properties below from the tokens of dot-stash, light and dark. Its rules read them on the element, so a page overrides one with a rule on `km-editor` (the theme declares them with no specificity).
- **Source view**: `--km-editor-source-font-family` (monospace), `--km-editor-source-font-size`, `--km-editor-source-line-height`, `--km-editor-source-tab-size`, `--km-editor-source-background` (the theme sets the family and the background; a read-only or disabled editor keeps its own background).
- **Custom properties**: the box: `--km-editor-border-color`, `--km-editor-border-radius`, `--km-editor-padding` (the editable area), `--km-editor-background`, `--km-editor-color`, `--km-editor-font-family`, `--km-editor-font-size`, `--km-editor-line-height`, `--km-editor-min-height` (default `1lh`, `4lh` in the theme), the height of an empty editor. The caret, selection and placeholder: `--km-editor-caret-color`, `--km-editor-selection-background`, `--km-editor-selection-color`, `--km-editor-placeholder-color` (default `GrayText`). The focus ring and states: `--km-editor-focus-color`, `--km-editor-invalid-color`, `--km-editor-readonly-background`, `--km-editor-disabled-background`, `--km-editor-disabled-opacity` (default `0.5`). `--km-editor-selected-node-outline` (default `2px solid Highlight`) is the outline of a selected element of the content (an image, in the text types that have them). `--km-editor-overlay-z-index` (default `1000`) places the overlay layer of the plugins where the browser has no popovers (`km-editor__overlay`).
- **Content** (the typography of the standard blocks and marks): `--km-content-block-gap`, `--km-content-heading-font-family`, `--km-content-heading-weight`, `--km-content-link-color`, `--km-content-code-font-family`, `--km-content-code-background`, `--km-content-code-radius`, `--km-content-quote-border-color`, `--km-content-quote-color`, `--km-content-rule-color`, `--km-content-image-radius`, `--km-content-soft-break-color` (the faint mark at the end of a soft line break, while editing), `--km-content-task-color` (the checkboxes of task lists), `--km-content-entity-color`, `--km-content-entity-background` and `--km-content-entity-radius` (a linked entity, `.km-entity`: a mention).
- **The prompt** (`.km-prompt`, `.km-prompt__field`, `__label`, `__input`, `__error`, `__actions`, `__button--apply`, `--cancel`, `--remove`): `--km-prompt-background`, `--km-prompt-color`, `--km-prompt-border-color`, `--km-prompt-radius`, `--km-prompt-shadow`, `--km-prompt-input-background`, `--km-prompt-button-background`, `--km-prompt-button-hover-background`, `--km-prompt-primary-background`, `--km-prompt-primary-border-color`, `--km-prompt-focus-outline`, `--km-prompt-error-color` (the border of a field in error), `--km-prompt-touch-size` (`44px`), `--km-prompt-gap`, `--km-prompt-padding`, `--km-prompt-z-index` (`1100`).
- **Colors by role**: the theme draws from `--km-color-<role>` (`surface`, `text`, `border`, `accent`…), which change with the mode; see the README.

<!-- Auto Generated Below -->


## Overview

A text editor, for plain text and, as plugins, other kinds of text (text types). Its content is `value`, a string in
the syntax of its text type (`plain`: the text, one paragraph per line); `getDocument()` gives it as JSON.
Each change by the user emits `kmInput`; a change from code (`value`, `setValue()`, `setDocument()`) does not, and starts
the undo history again, unless its options say otherwise.
It is a form field, as a `textarea`: form-associated (`name`, `required`, `disabled`, a disabled `<fieldset>`, a form
reset), it submits its `value`, and a `<label>` names it. Its editable element is a `textbox` (`aria-multiline`).
Light DOM, as every component of dot-stash: the theme styles it from the page. The editable element
(`.km-editor__content`) belongs to the editing engine: do not change its content.

## Properties

| Property            | Attribute            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Type                      | Default     |
| ------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ----------- |
| `disabled`          | `disabled`           | The user cannot edit nor focus the editor (`aria-disabled`, the `--disabled` class), and its value is not submitted. A disabled `<fieldset>` around it disables it too, without changing this prop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `boolean`                 | `undefined` |
| `label`             | `label`              | The accessible name of the editable element (`aria-label`). Without it, a `<label>` element names the editor: `<label for="<id of the editor>">` or a `<label>` around it (a click on it focuses the editor).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `string`                  | `undefined` |
| `labels`            | `labels`             | The texts of the editor and of its toolbar, to translate them: an object or a JSON string (`{"valueMissing": "Écrivez un texte.", "bold": "Gras"}`). `valueMissing`: the message of a required editor left empty, instead of the browser's own; `toolbar`: the name of the toolbar; any other key is a label key of the text type (`bold`, `heading2`), over its English text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `EditorLabels \| string`  | `{}`        |
| `mode`              | `mode`               | The view: `rich` (default) shows the rendered text, `source` shows the value of the text type as plain text, in monospace (`km-editor--source`), which the user edits as it is typed: `value` is that text, with no normalisation, and `kmInput` fires on each edit. The source view has its own undo history; going back to `rich` reads the source (reading never fails) and applies it as one undo step of the rich history, with the caret kept at the same place of the text. `value` stays the typed source until the next edit in the rich view. The same as the `toggle-source` command (`exec('toggle-source')`, the toolbar button). A type without a source view (`plain`: its rich view is its source) keeps `rich`: the property goes back to it, as for an unknown value, and `kmModeChange` says so. An editor whose type is still loading waits for it. Setting `type` while in the source view keeps it (the text is read in the new syntax, the history starts again), unless the new type has no source view. `readonly`, `disabled` and `setValue()` apply to the source text as to the rich one. | `"rich" \| "source"`      | `'rich'`    |
| `name`              | `name`               | The name of the field in the form data: the form data gets `value` under it (an editor without a name submits nothing).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `string`                  | `undefined` |
| `placeholder`       | `placeholder`        | Text shown while the editor is empty (one empty block), and given to assistive technologies (`aria-placeholder`). It is not part of the content: it is not in `value`, and the document does not have it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `string`                  | `undefined` |
| `plugins`           | --                   | The plugins of the host (`EditorPlugin`, docs/guides/plugins.md): behaviour in code, with commands, key bindings and input rules as data, and a `setup()` that runs while the plugin is active. A property only (no attribute): `editor.plugins = [mentions]`. They come before the plugins of the text type: their key handlers and bindings run first. A plugin is active while the rich view is shown: its setup runs when the editor connects, when its type changes and when this property is given other plugins, its disposer when the editor disconnects, the type changes, the plugins change or the source view opens. A new array of the same plugin objects, in the same order, changes nothing: they keep running. A name is unique among the active plugins: a second plugin with the name of one before it, or one whose data the editor cannot use (a chord that is none), is refused (a console error). Experimental in 0.5.0.                                                                                                                                                                       | `readonly EditorPlugin[]` | `[]`        |
| `readonly`          | `readonly`           | The user can read, select and copy the content, but not edit it. The editor stays in the Tab order, and its value is submitted with the form (`aria-readonly`, and, as a native read-only field, it is not validated). Code keeps its power over the content, as with a native read-only field: `value`, `setValue()`, `setDocument()`, `exec()`, `undo()` and `redo()` still change it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `boolean`                 | `undefined` |
| `required`          | `required`           | The editor must not be empty for its form to be submitted (`valueMissing`, `aria-required`): the browser shows a message at the editable element, which gets the focus. Not while it is `readonly` or disabled, as for a native field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `boolean`                 | `undefined` |
| `toolbar`           | `toolbar`            | Renders a `<km-toolbar>` before the editable area, connected to this editor: the buttons of the `toolbar` of the active text type. To put the toolbar elsewhere, leave it off and use `<km-toolbar for="<id of the editor>">`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `boolean`                 | `false`     |
| `type`              | `type`               | The name of the text type, one of the registry (`registerTextType()`): `plain` (default) or a type the page registered; the lazy build (`k-meleon/loader`) also knows its built-in types. A type registered as a loader loads when an editor first uses it, once for all the editors. While it loads the editor shows its value as the type it has reads it (`--loading`, `aria-busy`), and `value` is unchanged. A name nobody registered emits `kmError` (`type-unknown`), a type that fails to load `kmError` (`type-load-failed`): the editor keeps the type it has (`plain` at the start), so this property names the type asked for, and the class `km-editor--<name>` the one in use. Setting `type` on a live editor reads the current `value` in the syntax of the new type, starts the undo history again, and emits `kmTypeChange` (no `kmInput`, no `kmChange`); the caret goes to the start. It does not convert the content (`convertTo()` does).                                                                                                                                                       | `string`                  | `'plain'`   |
| `validationMessage` | `validation-message` | The message of an invalid editor, as the `validationMessage` of a native control (read-only): `labels.valueMissing`, else the browser's own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `string`                  | `undefined` |
| `validity`          | --                   | The validity of the editor, as the `validity` of a native control (read-only; once the component is loaded).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `ValidityState`           | `undefined` |
| `value`             | `value`              | The content, in the syntax of the text type: for `plain`, the text, one paragraph per line. It is the string it was set to until the content changes, then the content written in the canonical form of the syntax (written when read). Setting it replaces the content without `kmInput` and starts the undo history again (`setValue()` has options); setting the value it already has does nothing. Default: the empty string.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `string`                  | `undefined` |
| `willValidate`      | `will-validate`      | Whether the form validates the editor (read-only), as the browser tells it: not while it is disabled (its `disabled`, or a disabled fieldset) or `readonly`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `boolean`                 | `undefined` |


## Events

| Event               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Type                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `kmBlur`            | The editable element lost the focus.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `CustomEvent<void>`                  |
| `kmChange`          | The editor lost focus with a value different from the one it had when it got focus, as the `change` of a native field. `detail.value` is the value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `CustomEvent<ValueChangeDetail>`     |
| `kmError`           | Something failed without an exception to catch: an unknown text type, a type that did not load, content the type does not allow.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `CustomEvent<EditorErrorDetail>`     |
| `kmFocus`           | The editable element got the focus.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `CustomEvent<void>`                  |
| `kmInput`           | After each change of the content by the user (typing, pasting, a command, undo): `detail.value` is the new value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `CustomEvent<ValueChangeDetail>`     |
| `kmModeChange`      | The editor switched between its rich view and its source view (`mode`, the `toggle-source` command): `detail.mode` is the new one, `detail.previousMode` the one before. Also when a type that was loading makes the `mode` asked for possible, and when a change of `type` to a type without a source view takes the editor back to `rich`. Not for the view the editor starts with.  A source view that is refused emits it too, so that a host that mirrors `mode` stays in sync: `mode="source"` was asked for (also at the start) and the type has none, so `mode` is back to `rich`. The view did not change: `detail.mode` and `detail.previousMode` are both `rich`, which tells a refusal apart. A type that is still loading is waited for first. | `CustomEvent<ModeChangeDetail>`      |
| `kmPrompt`          | A command asks the user for arguments (the `link` of Markdown asks for the URL), from a button of the toolbar, a key binding (`Mod-k`) or `runCommand()`. `detail` (`PromptDetail`) has the command, its fields with their current values, and `apply()`, `remove()` and `cancel()`. Cancelable: without `preventDefault()` the editor shows its own dialog; with it, the host application shows its own (a native sheet of a mobile shell) and answers through `detail`, once.                                                                                                                                                                                                                                                                             | `CustomEvent<PromptDetail>`          |
| `kmSelectionChange` | The selection moved, or the marks at the caret changed (not by a change from code): `detail.selection` tells where.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `CustomEvent<SelectionChangeDetail>` |
| `kmTypeChange`      | The active text type changed: `detail.type` is the new one, `detail.previousType` the one before. After a change of `type` once the new type is loaded; also when a type that was loading becomes active. Not when a type is unknown or fails to load (`kmError`: the editor keeps its type). Not for the type the editor starts with, when it is there at once.                                                                                                                                                                                                                                                                                                                                                                                            | `CustomEvent<TypeChangeDetail>`      |


## Methods

### `canExec(command: CommandId, args?: CommandArgs) => Promise<boolean>`

Whether a command can run now: its `isEnabled` holds and its operations apply (a command function is not run for this).
A command that asks for arguments (`prompt`) is tried with a sample value for each it was not given. Never rejects (an error is `false`).

#### Parameters

| Name      | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `command` | `string`                               |             |
| `args`    | `{ readonly [x: string]: JsonValue; }` |             |

#### Returns

Type: `Promise<boolean>`



### `checkValidity() => Promise<boolean>`

Whether the editor is valid; an invalid editor gets an `invalid` event (as the `checkValidity()` of a native control, but asynchronous).

#### Returns

Type: `Promise<boolean>`



### `convertTo(type: TextTypeName, options?: ConvertOptions) => Promise<ConversionReport>`

Converts the content to another text type and makes it the active type: the document is mapped into the schema of the target
(an unknown block becomes the default block of the target with its text, an unknown mark is dropped, an unknown atom becomes
its text, an attribute the target does not declare is dropped) and `value` becomes the converted document written in the
syntax of the target. Resolves with the `ConversionReport`: `losses` lists each loss with its kind, name, count and what it
became, `lossless` and `applied` are set. A conversion to the active type changes nothing (`applied: false`).

- **`dryRun`**: reports and changes nothing, emits nothing.
- **`confirm`**: when the conversion would lose content, the user is asked first, with the losses listed: the built-in dialog
  of the prompts, or `kmPrompt` (`PromptDetail.conversion`, `command: 'convert'`), which the host cancels to show its own.
  Cancelling converts nothing (`applied: false`). A lossless conversion does not ask.
- **Events**: `kmTypeChange` (with the `report`), then `kmInput` (and `kmChange` as for any change) when the value changed,
  unless `emit` is `false`: unlike `setValue()`, the host did not write the new value. No event for a dry run.
- **History**: it starts again, as for a change of `type`; the caret goes to the start; in the source view, the source shows the
  converted value (or the editor goes back to the rich view when the target has no source view).
- **Errors**: a type that is not registered or fails to load rejects with a `ConversionError` (`code` `type-unknown` or
  `type-load-failed`); nothing changes. Setting `type` reports the same failures with `kmError` instead, as it cannot reject.

#### Parameters

| Name      | Type             | Description |
| --------- | ---------------- | ----------- |
| `type`    | `string`         |             |
| `options` | `ConvertOptions` |             |

#### Returns

Type: `Promise<ConversionReport>`



### `exec(command: CommandId, args?: CommandArgs) => Promise<boolean>`

Runs a command: one of the core (`undo`, `redo`, `select-all`, `toggle-source`) or of the text type, as the user would (it
emits `kmInput`), as one undo step. `false`, changing nothing, when it cannot run now, or is unknown (`toggle-source` of a type
without a source view). Rejects with the error of a command function. In the source view only the core commands run: the
source has its own undo history, and `select-all`.

#### Parameters

| Name      | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `command` | `string`                               |             |
| `args`    | `{ readonly [x: string]: JsonValue; }` |             |

#### Returns

Type: `Promise<boolean>`



### `getCommandStates(commands: readonly CommandId[]) => Promise<Record<CommandId, CommandState>>`

The state of several commands at the selection in one call: `{ enabled, active, toggle }` by command id (an unknown one
is all `false`, an error of a function is `false`). What a toolbar refreshes on each change of the selection; `readonly` and `disabled` do not count, as for `canExec()`.

#### Parameters

| Name       | Type                | Description |
| ---------- | ------------------- | ----------- |
| `commands` | `readonly string[]` |             |

#### Returns

Type: `Promise<Record<string, CommandState>>`



### `getDocument() => Promise<KmDocument>`

The content as a JSON document (a copy).

#### Returns

Type: `Promise<KmDocument>`



### `getEntities() => Promise<Entity[]>`

The linked entities of the content (`entity` atoms: the mentions an autocompletion inserted), in the order of the text:
`{ kind, id, label }`. In the source view, those of the typed source. While the text type loads, it is waited for: the
answer is that of the value read in it, not of the plain text shown meanwhile. Experimental in 0.5.0; `readEntities()`
of `k-meleon` reads them from a value without an editor (in Node too).

#### Returns

Type: `Promise<Entity[]>`



### `getSelectedValue() => Promise<SelectedValue>`

What is selected, in the syntax of the text type, or, in the source view, the source that is selected: `value`, `empty` (a
caret) and `id`, for `replaceSelection()`. A part of a line (a paragraph, a heading, a list item) is its text without the mark
of its block (`**bold** text`, no `# `, no `- `); several blocks are blocks (`- one`, `- two`). The spaces at the ends that the
syntax cannot hold are left out, and stay in the document when the text is replaced. RTF gives a whole RTF document.

#### Returns

Type: `Promise<SelectedValue>`



### `getToolbar() => Promise<ToolbarSpec>`

The toolbar of the active text type, as data: its items, commands, labels and key bindings (what `<km-toolbar>` draws).

#### Returns

Type: `Promise<ToolbarSpec>`



### `getValue() => Promise<string>`

The value, in the syntax of the text type (as `value`).

#### Returns

Type: `Promise<string>`



### `print(options?: PrintOptions) => Promise<boolean>`

Prints the content as its text type lays it out (`screenplay`: pages of A4 or US Letter, `options.paper`), with the print
dialog of the browser. The pages are put in the document, out of sight on screen, and taken out when the dialog closes; the
content, the value and the history do not change. `false`, printing nothing, for a type that cannot be printed, or when the
editor left the document or another `print()` replaced this one before the dialog opened.

#### Parameters

| Name      | Type           | Description |
| --------- | -------------- | ----------- |
| `options` | `PrintOptions` |             |

#### Returns

Type: `Promise<boolean>`



### `printLayout(options?: PrintOptions) => Promise<PrintPreview | null>`

The pages `print()` would print, for a host with its own preview or its own way to print: the layout as data, its
stylesheet (`css`, with its `@page` rule) and its elements (`fragment`: classes and text only). `null` for a type that
cannot be printed.

#### Parameters

| Name      | Type           | Description |
| --------- | -------------- | ----------- |
| `options` | `PrintOptions` |             |

#### Returns

Type: `Promise<PrintPreview>`



### `redo() => Promise<boolean>`

Redoes the last undone change; `false` when there is none.

#### Returns

Type: `Promise<boolean>`



### `replaceSelection(value: string, options?: ReplaceSelectionOptions) => Promise<boolean>`

Replaces the selection with a value in the syntax of the text type, read as `setValue()` reads it (the source as it is in the
source view and in a code block). One line of text goes in the line, several blocks as blocks, an empty value deletes. It is
one undo step, as the user would do it: it emits `kmInput` (then `kmChange` by the usual rules), and code can do it in a
`readonly` or `disabled` editor, as `exec()`. The editor does not take the focus.

- **`selection`**: what `getSelectedValue()` gave, to replace that text later, whatever the user did meanwhile: it is found
  where the edits around it took it. `false`, changing nothing, when it is no longer there as it was read (edited, deleted,
  replaced, a new value, another type), or not in this view (read in the other one).
- **`select`**: what was put in is selected. Otherwise the caret goes after it when the selection was that text, else the
  selection of the user stays where it is. The view scrolls to a selection that moved in the focused editor only, as for `exec()`.

#### Parameters

| Name      | Type                      | Description |
| --------- | ------------------------- | ----------- |
| `value`   | `string`                  |             |
| `options` | `ReplaceSelectionOptions` |             |

#### Returns

Type: `Promise<boolean>`



### `reportValidity() => Promise<boolean>`

As `checkValidity()`, and the browser shows the message of an invalid editor, at its editable element, which takes the focus.

#### Returns

Type: `Promise<boolean>`



### `runCommand(command: CommandId, args?: CommandArgs) => Promise<boolean>`

Runs a command as the user would from the interface (the toolbar, a key binding): as `exec()`, except that a command that asks
for arguments it is not given (`link` without `href`) opens a prompt: `kmPrompt`, else the built-in dialog, whose Apply runs
the command with the values, as one undo step. Resolves with `true` once the command ran or the prompt is open, `false` when it
cannot run (or the user cannot edit and it needs a prompt).

#### Parameters

| Name      | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `command` | `string`                               |             |
| `args`    | `{ readonly [x: string]: JsonValue; }` |             |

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

Focuses the editable element; `at` puts the caret at the start or the end of the content. Nothing happens while the editor is disabled.

#### Parameters

| Name      | Type                         | Description |
| --------- | ---------------------------- | ----------- |
| `options` | `{ at?: "start" \| "end"; }` |             |

#### Returns

Type: `Promise<void>`



### `setValue(value: string, options?: SetContentOptions) => Promise<void>`

Replaces the content with a value in the syntax of the text type. By default it emits nothing and starts the undo
history again; `{ emit: true }` emits `kmInput`, `{ addToHistory: true }` makes it one undo step, `{ keepSelection: true }`
keeps the caret at the same place of the text.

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




## Custom States

| State                  | Initial Value | Description                                                                                                                                    |
| ---------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `:state(user-invalid)` | `false`       | The editor is invalid (`required` and empty) and the user should see it: after an `invalid` event or a change by the user, until a form reset. |


## Dependencies

### Used by

 - [km-block-builder](../km-block-builder)

### Depends on

- [km-toolbar](../km-toolbar)
- ds-suggestions

### Graph
```mermaid
graph TD;
  km-editor --> km-toolbar
  km-editor --> ds-suggestions
  ds-suggestions --> ds-icon
  km-block-builder --> km-editor
  style km-editor fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------

*Built with [StencilJS](https://stenciljs.com/)*

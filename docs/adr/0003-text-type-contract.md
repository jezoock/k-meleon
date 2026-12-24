# 0003. The text type contract: data first, code as escape hatches

- Status: Accepted
- Date: 2026-12-15
- Task: KM-02

## Context

The core only handles plain text; Markdown, HTML, RTF, screenplay, code and integrators' own types are plugins. A type must say what content it allows, how it is written, how it is edited and how it looks, without access to the engine (0001). Integrators should be able to write a type without code (requirement 6), and a type may need code for what data cannot say (Fountain parsing, code highlighting, autocompletion).

## Decision

A text type is a `TextType` object (`src/core/text-type.ts`):

| Field                       | What                                                                                                                       | Data or code |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `name`, `label`, `mimeType` | Identity: kebab-case name, display name, MIME type of its source                                                           | data         |
| `schema`                    | Blocks, marks, inline atoms, attributes (`AttrSpec`), nesting (content expressions), rendering                             | data         |
| `syntax`                    | How it is written (0004)                                                                                                   | data         |
| `codec`                     | `parse` and/or `serialize`, for what the syntax cannot describe                                                            | code         |
| `commands`                  | `CommandSpec`: `run` is a list of `EditOperation`s or a function; `isActive`, `isEnabled` are a `StateQuery` or a function | data or code |
| `keymap`                    | `Mod-b` → command id, platform-neutral                                                                                     | data         |
| `inputRules`                | Regular expression before the caret → set a block, wrap, mark, replace text                                                | data         |
| `toolbar`                   | Buttons (command, dot-stash icon name, label key), groups, menus, separators                                               | data         |
| `clipboard`                 | Formats written and read, and their content (source, text, HTML, another type)                                             | data         |
| `behaviors`                 | Enter/Tab flow between blocks, uppercase blocks, indentation                                                               | data         |
| `highlight`                 | Tokens for the text of raw blocks                                                                                          | code         |
| `className`, `labels`       | Styling hook on `<km-editor>`; default English texts of the label keys                                                     | data         |
| `plugins`                   | `EditorPlugin`s active while the type is (0006)                                                                            | code         |

- A type has a `syntax`, a full `codec`, or both (the codec wins where it implements a direction). The type system enforces it.
- **Names**: node and mark names camelCase (content expressions take words only); command ids and type names kebab-case. Types share the standard vocabulary's names (`bold`, `heading`…) and command ids (`bold`, `heading-2`) where they share a meaning, so conversion, the toolbar and shortcuts carry over.
- **Commands as operations**: `toggleMark`, `toggleBlock`, `toggleWrap`, `setBlock`, `insertNode`, `replace`, `splitBlock`, `lift`, `sink`, `setAttrs`, `select`… applied as one transaction. Arguments of `exec(id, args)` override the operations' `attrs` (`exec('link', { href })`). `isActive` and `isEnabled` default to what the operations imply.
- **Core commands**: `undo`, `redo`, `select-all`, `toggle-source` exist in every editor (`CORE_COMMAND_IDS`).
- **Cross-references are validated** at registration (KM-15): every name a type uses exists in its schema or among its commands. The fixtures' checker (`test/helpers/text-types.ts`) is a first version.
- **Composition is plain object spreading**: a custom type starts from another (`{ ...markdown, name: 'my-markdown', syntax: { ...markdown.syntax, atoms: [...] } }`); there is no `extends` field.

## Consequences

- A data-only type is JSON: it can be stored, sent, or edited in a form (the fixtures check it).
- The surface for code is small and explicit (codec, command functions, highlighter, plugins), so it can be reviewed and sandboxed later.
- Behaviours that are not in `behaviors` need a plugin; frequent ones get promoted to data.
- Icon names refer to dot-stash's icon set; the editing icons come with dot-stash 0.4.0 (KM-06), so names used before are provisional.

## Alternatives

- **Types as classes with methods** (as engine extensions usually are): flexible, but not serializable, and integrators must code.
- **A type per engine extension**: couples types to the engine (0001).
- **Inheritance (`extends: 'markdown'`)**: merge rules would have to be specified for every field; spreading is explicit and already works.

## Decided questions

Decided by the owner on 2026-12-15, as recommended.

1. **What `text/plain` holds when copying from a rich Markdown editor.** The source (`**bold**`) or the plain text (`bold`)? Decision: the source for lightweight markup types (Markdown, BBCode, screenplay/Fountain), plain text for HTML and RTF; each type sets it in `clipboard`, as the fixtures do.

## Amendments (KM-11)

1. **`AttrSpec.format?: 'url'`.** An attribute that holds a URL says so (`link.href`, `image.src`, the `href` of a custom `embed`). `isSafeUrl()` (`src/core/url.ts`, pure) decides: it strips ASCII control characters and whitespace, lowercases the scheme, reads through character references and percent-escapes (three levels deep), and allows relative URLs, `#fragments`, `http`, `https`, `mailto` and `tel`. Everything else (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`…) is unsafe, as is anything it cannot decode in three rounds. It is enforced wherever a value enters or is shown, for every type: the syntax readers and `readValue()`; HTML paste (a parse rule whose URL is unsafe does not apply, so a link keeps its text; an `<img>` becomes its alt text); `setDocument()` and JSON; `apply()` operations and command arguments (`exec('link', { href })` returns `false`, `canExec()` reports `false`, the operation is not applied); ProseMirror's attribute validation; and `toDOM`, which leaves the attribute out. An unsafe link mark is dropped and its text kept; an atom (an image) becomes its `text` (its alt text, so an atom with a URL attribute should have one); a block gets the default of the attribute. The format is opt-in: an attribute that holds a URL but does not say so (`format: 'url'`) is not checked on the way in; the default rendering of the `link` and `image` of the standard vocabulary still checks `href` and `src` in `toDOM`, whatever the schema declares, and a fixed tag of a `RenderSpec` must be an element name (`checkSchema`, and `renderTag` again when it renders), so a tag cannot be turned into another element or namespace.
2. **Safe rendering of a `RenderSpec`.** A tag filled from attributes (`h{level}`, `{tag}`) must be a valid lowercase name on a list of formatting and structural elements, else it renders as `div` (block) or `span` (mark, atom). A static tag that is `script`, `style`, `iframe`, `frame`, `frameset`, `object`, `embed`, `link`, `meta`, `base`, `template`, `noscript`, `svg`, `math`, `form`, `input`, `button`, `textarea` or `select` fails when the type is compiled (`checkSchema()`), reported as `kmError` `type-load-failed` while the editor keeps its type. Rendered attributes never include `on*`, `srcdoc` or `formaction`; `href`, `src`, `action`, `cite`, `poster` and `xlink:href` go through `isSafeUrl()`; `style` is dropped when its value comes from a placeholder. (`src/core/render.ts`.)
3. **`InputRule.trigger?: 'text' | 'enter'`.** `'enter'` converts when Enter is pressed after text that matches (a code fence), instead of when a character completes the match. A `MatchGroup` that matched nothing leaves the attribute at its default. `TextType.inputRules` are now wired in the engine, with the rules the syntax implies ([ADR 0004](0004-declarative-syntax.md)); the rule list is checked when the type loads (`checkInputRules()`: the expression compiles, the blocks and the mark exist). The input rules of plugins (`EditorPlugin.inputRules`) are not wired yet.
4. **Clipboard.** Nothing changes in `ClipboardSpec`. The engine now cleans pasted HTML before the schema reads it, inserts text as it is in a `code` block, reads `text/plain` as the type's source when the type's `read` says `'source'`, and turns a pasted URL over selected text into a link (the schema's `link` mark, when the URL is safe). The default marks read the styles of word processors (`font-weight`, `font-style`, `text-decoration`).

## Amendments (KM-17)

1. **`CommandSpec.prompt?: CommandPrompt`.** A command declares the arguments it asks the user for: `fields` (`PromptField`: `name` of the argument, `label` key, `kind: 'url' | 'text'`, `required`, and `from: { mark, attr? }`, the mark whose attribute holds the current value where the selection is in it), and an optional `remove: { command, label }`, a command that undoes the edit, offered where a field was read from the document. It is data, so a type that declares it stays JSON. Run **from the interface** (a toolbar button, a key binding, `runCommand()` of `<km-editor>`) without the required arguments, such a command opens a prompt instead of failing: the host can answer it (the cancelable `kmPrompt` event, `PromptDetail`), else the editor shows its own dialog. `exec()` does not change: without the arguments it returns `false`. A dry run (`canExec()`, `getCommandStates()`, so the toolbar) tries the command with a sample value for each required field that has none, so that the button is available where the command could run once the user answers.
2. **`addMark` and `removeMark` take `extend?: boolean`.** At a caret inside text that has the mark, the operation acts on the whole run of that mark (the link under the caret); a caret anywhere else makes it not apply. `addMark` replaces the mark of the same type that is there, which makes it the operation to edit a link with: `toggleMark` removes the link instead.
3. **The Markdown `link` command** is `addMark` with `extend`, with `isActive: { mark: 'link' }` (a pressed button where the selection is in a link) and a `prompt` for `href` (required, a URL) and `title`; Markdown gains the `unlink` command (`removeMark`, `extend`) and `Mod-k` for `link`. `exec('link', { href })` on a link that is there sets its attributes, where it used to take the link off: a change that makes the command editable, `unlink` being the way to remove one.
4. **`plain` has a toolbar**: `undo` and `redo`, whose key bindings are the core's.
5. **Labels of the prompt.** The labels of a prompt are resolved as the others (`labels` of the toolbar and the editor, of the type, then English defaults): the standard vocabulary has `url`, `title`, `apply`, `cancel`, `removeLink`, `required` and `urlInvalid`.
6. **A prompt keeps its selection.** A prompt is bound to the selection the editor had when it opened, tracked through later edits: `apply()` and `remove()` (and the dialog's buttons) run the command on that selection, whatever the user did meanwhile, and return `false`, ending the prompt, when the text it covered is gone or the type changed. A caret between two adjacent links acts on the one after it; a selection over part of a link acts on that part only, `extend` being for a caret.

## Amendments (KM-14)

1. **`TextType.sourceView?: boolean`** (default `true`). `false` says that the rich view is the source of the type (`plain`): it has no source view, `toggle-source` is unavailable and `mode="source"` goes back to `rich`. See [ADR 0002](0002-document-model-and-value.md).
2. **Clipboard.** `ClipboardSpec.write` is what copy and cut write: `text/plain` and `text/html`, each as `source`, `text` or `html`. Without `write`, the editor writes the text as plain text and the HTML of the rich view; with it, exactly the formats it lists (and always `text/plain`). The HTML goes through an allow-list (the safe elements and attributes of the render safety: no script, frame, form or style, no `on*`, no unsafe URL, no class or attribute of the engine). Kept, all that another application or a k-meleon editor reads back: `title`, `lang` and `dir` on any element; `href` of `a` and `src` of `img` when the URL is safe; `alt`, `width` and `height` of `img`; `start` and `reversed` of `ol`; `value` of `li`; `colspan`, `rowspan` and `scope` of table cells; the `language-*` class of `code`; `data-km-entity` and `data-id` of an entity's `span` (any text, written as an escaped attribute value, never as markup); and `data-pm-slice` on the first element (the open ends of the slice). The source view, and a type with `sourceView: false`, read and write plain text only.
3. **Conversion.** `prepareConversion()` (`src/core/conversion.ts`, pure) turns unknown atoms into their `text` and counts the attributes the target does not declare as losses (`kind: 'attr'`, `name` `node.attr`); `convertDocument()` of the engine maps the rest by name.

## Amendments (KM-15)

1. **`defineTextType(definition)`** (exported by `k-meleon`) checks a whole definition and returns a frozen copy of it (arrays and plain objects, those of `codec`, `plugins` and `highlight` included since KM-24; functions and instances of classes are kept as they are). In TypeScript, a command, mark or block referred to by a literal that the definition does not declare is a compile-time error.
2. **Validation at registration.** `registerTextType()` applies the same checks to a type that was not made by `defineTextType()`, and the registry checks a loaded type when it loads it (`src/core/validate.ts`). Every problem is collected in one `TextTypeDefinitionError` (`issues`: `textType`, `path`, `message`). This is a change: an object with problems used to register, and failed when an editor used it, or silently did nothing.
3. **Guide**: [Writing a text type](../guides/custom-text-types.md), with BBCode and a wiki syntax in `examples/text-types/`.

## Amendments (KM-20)

The `screenplay` type is the first to use `behaviors.blockFlow` and `behaviors.uppercase`, which the engine now implements (`src/engine/behaviors.ts`). Nothing in them names a screenplay: any type can use them.

1. **`behaviors.blockFlow`** (by block name: `enter`, `enterEmpty`, `tab`, `shiftTab`, each a textblock name). Enter at the end of a non-empty block starts a block of type `enter`; in an empty block, the block becomes `enterEmpty`; elsewhere, Enter does what it did. Tab and Shift+Tab change every selected block that has a next type; where none has, they are not handled. The bindings of the type's `keymap` and input rules come first. Validation rejects any other key.
2. **Leaving a type that uses Tab.** A type with a `tab` or `shiftTab` entry lets the keyboard leave with Escape, then Tab: after Escape, the next Tab is not the editor's. The editable element says so in its `aria-description` (label key `leaveEditorHint`). A read-only editor does not take Tab.
3. **`behaviors.uppercase`** (block names). What the user types or pastes into such a block, and the text of a block turned into one, is **stored** in capitals, character by character (so positions do not move: `ß` is `ẞ`, a character with a longer capital stays). A value read by the type, a change from code and undo or redo keep their case; an input method composition is left alone until it ends. It is applied to the document, not with CSS `text-transform`, so that the value has what the user sees.
4. **Input rules**: `keep: true` on a `setBlock` rule keeps the matched text (`INT. ` starts a scene heading), and `atEnd: true` applies a rule only where nothing follows the caret. Both are data.
5. **Paste** into an empty block of a type with a `blockFlow`: blocks read from the clipboard take its place, keeping their types.

## Amendments (KM-24)

1. **A link without a selection.** `addMark` takes `insert?: { text, fallback }`: with `extend`, at a caret outside the mark, it inserts a text that has the mark (the argument `text`, else the argument `fallback`), where it did nothing before. A `PromptField` takes `atCaretOutside?: string` (a mark): the field is asked only there.

## Amendments (KM-21)

Printing is a capability of a text type, not something `<km-editor>` knows about screenplays.

1. **`TextType.print?(document, options, context)`** returns a `PrintLayout` (`src/core/print.ts`): the paper, a class for the container, the stylesheet of the pages (with its `@page` rule) and the pages as data (lines of runs of text with classes, two margin texts per line, a running head). It is a pure function of the document: no DOM, so that it runs in tests and on a server. `options` are `PrintOptions` (`paper`, plus what the type defines); `context.label(key)` gives the labels of the application, for text the type prints.
2. **`<km-editor>`** makes the elements from the layout (`textContent` and classes only, no HTML from the value) and exposes `print(options)` (`false` for a type without a printer) and `printLayout(options)` (`null`). `print()` adds the pages to the body and the stylesheet to `document.adoptedStyleSheets`, both of which a Content Security Policy without `'unsafe-inline'` allows, calls `window.print()`, and removes them on `afterprint` (else when the print media goes, or at the next press or key once `window.print()` has returned), at the next job of any editor of the document, or when the editor leaves the document.
3. **Commands.** A type that prints offers commands that call `print()` on `context.host`; the toolbar needs nothing new.
4. **`PromptField.from`** may name a block (`{ block, attr }`) as well as a mark, so that a prompt can show the attribute of the current block (the scene number).
5. **`behaviors.blockFlow`** and Enter: with a text selection, the selection is deleted and the flow applies at the caret; at the start of a block with text, an empty block of the same type goes before it. (Before, both split the block, which could put action between a character and its dialogue.)
6. **`CommandSpec.keepsContent`** (`true`): the command changes nothing in the content (print). `<km-toolbar>` keeps its button available in a read-only editor and in the source view, and disables it only in a disabled editor (`ToolbarSpec.commands` carries the flag). In the source view `<km-editor>` runs it on the rich view, which holds the commands of the type. The engine refuses one that changes the document. Validation rejects a value that is not a boolean.
7. **Input rules**: a `setBlock` rule may make a leaf block (a page break), when the match is all there is in its block; an empty default block follows it, with the caret.

## Amendments (KM-25)

1. **`ClipboardSpec.plainWithinBlock`** (`true`): a copy or a cut of a part of one line of a block writes its text as `text/plain`, where the syntax adds nothing to it but the mark of the block. Otherwise `write` applies.
2. **`ClipboardSpec.pasteIntoEmpty?(document, into)`**: in a type with a `blockFlow`, what a paste into an empty block puts there, from the document read from the clipboard, the block and the pasted text. It is a pure function of the document.
3. **`behaviors.uppercase`** applies to what the user writes (typing, pasting, dropping) and to a block turned into one by a key or a command. The text a command inserts, and what code writes (`apply()` as well as a value), keep their case.
4. **`behaviors.blockFlow`**: Enter at the end of a block that starts one of the same type gives it the same attributes.
5. **`ClipboardSpec.keepsCase?(block)`**: whether a block read from the clipboard that goes in whole keeps its case in a block of `behaviors.uppercase`.

## Amendments (KM-26)

Task lists need two additions to the data of a type, both usable by any type.

1. **`{ op: 'toggleAttr', block, attr, on, off }`** switches an attribute of the innermost `block` around each selected textblock: where all have a value other than `off` they get `off`, else those with `off` get `on`; a block whose attribute is `null` is left alone unless `off` is `null`. It applies to nothing (`false`) where there is no such block, unless the operation names one to `wrap` the selection in (a list), as `toggleWrap` does: the new blocks then get `on`. A command made of it alone is a toggle, on where the blocks it switches are all on. Markdown: `toggle-task` (`on: true, off: false`) and `task-list-item` (`on: false, off: null, wrap: 'bulletList'`).
2. **Input rules: `{ setWrapper }`** gives the block around the textblock the `attrs` of the rule and removes the match, only at the start of that block's first textblock and where those attributes are at their defaults (`[ ] ` in a list item).

## Amendments (KM-12)

1. **`AttrSpec.format?: 'url' | 'token'`.** `'token'` is one word of ASCII letters, digits, `_`, `+`, `#`, `.` and `-`, for a value that a rendering puts in a class: a code block's `language`, which otherwise added any class to the rich view, the value and the copy. `codeBlock.language` of the standard vocabulary is a token whether or not a type says so. What is read or given as a document (the syntax readers and codecs, `setDocument()`, JSON, a conversion, a paste or a drop read by the parse rules, the info string typed after a fence) is cut to its first token, else takes the default of the attribute (`setDocument()` reports the loss as `attr`); a command, an operation or a slice of the clipboard (`data-pm-slice`) with another value does not apply, as with an unsafe URL. The engine's attribute validation refuses it everywhere else, and `toDOM` and the markup writer check again.

## Amendments (KM-13)

The contract does not change. The RTF type (`src/types/rtf`, [docs/types/rtf.md](../types/rtf.md)) uses it as written: `clipboard.write` gives `text/plain` as `'text'`, `text/html` as `'html'` and `text/rtf` as `'source'`, and `clipboard.read` takes `text/rtf` as `'source'`, then `text/html` as `'html'`, then `text/plain` as `'text'`, as decision 1 has it for RTF.

The other built-in types do not read `text/rtf` with `as: 'rtf'`. That entry would need the RTF type registered and loaded when the paste happens: the lazy build loads a type when an editor first uses it, and a format whose type is not resolved is pasted as its raw text, which would put RTF control words in a Markdown or plain editor. The HTML that comes with RTF on the clipboard gives them the same content.

## Amendments (KM-37)

1. **`AttrSpec.format: 'line'`** is one line of text of at most 1,024 characters, not empty, without control characters or spaces at its ends: the rest of the info string of a Markdown code fence (`codeBlock.info`). As a token, it is made to fit where it is read or given as a document (line ends and tabs become spaces, other control characters are removed, the ends are trimmed; a value that is then empty or too long takes the default, and `setDocument()` reports the change as `attr`), and a command, an operation or a clipboard slice with another value does not apply. It says nothing of where the value may be rendered.
2. **`codeBlock.info`** joins the standard vocabulary. The default rendering puts it in `data-km-info` on the `<pre>`, set through the DOM, and reads it back from pasted HTML; the HTML of a copy keeps it on `pre` elements. It is never a class, a style, a URL or text.

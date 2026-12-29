# 0009. The base blocks and their static HTML

- Status: Accepted; open question 2 is settled by [0010](0010-custom-block-types.md), which amends "Keys"
- Date: 2026-12-24
- Task: KM-33 (V3)

## Context

ADR 0007 gives the block model, ADR 0008 the builder. KM-33 adds the blocks a page is made of (headings, lists, quotes, code, separators, columns, images beside paragraphs), their rendering in the builder, the upload of an image by the host, and a static HTML rendering of a tree, which a host stores beside the value (ADR 0007, open question 1).

## Decision

### The types

The base types are data in `src/core/blocks/base.ts`, written with `defineBlockType()`, exported by `k-meleon/blocks` (one by one, and as `BASE_BLOCK_TYPES` with `registerBaseBlockTypes(registry)`).

| Type        | Kind      | Attributes                                                       | Holds, or goes in                                    |
| ----------- | --------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| `paragraph` | text      | none                                                             | any text type, `plain` by default                    |
| `heading`   | text      | `level` 1 to 6 (2)                                               | any text type, `plain` by default                    |
| `list`      | container | `ordered` (`false`), `start` (1)                                 | `list-item`, at least one                            |
| `list-item` | text      | none                                                             | only in `list`                                       |
| `quote`     | container | `citation` (one line, empty)                                     | `paragraph`, `heading`, `list`, `code`, at least one |
| `code`      | text      | `language` (one token, empty)                                    | `plain` only                                         |
| `separator` | leaf      | none                                                             |                                                      |
| `columns`   | container | none                                                             | 2 to 4 `column`; group `layout`                      |
| `column`    | container | none                                                             | any block of the group `content`; only in `columns`  |
| `image`     | leaf      | `src` (URL, empty), `alt`, `caption`, `width`, `height` (`null`) |                                                      |

`column` takes the group `content`, and `columns` is in the group `layout`: columns do not nest.

**Registration.** The builder registers each base type whose name the registry of the page does not have, as it did for `paragraph`; `renderBlocksToHtml()` reads through to them without registering anything. They are not built into the registry: a page's own type of one of these names wins.

**A type of the page under a base name gets nothing of the base one**: not its rendering in the builder, its keys, its static HTML, its handling of columns or its image upload, which would all misread its attributes and content (a `url` where `src` is expected, a text where blocks are). Each base type carries a mark, a property under `Symbol.for('k-meleon.base-block.v1')`, which those places check. _Rejected: comparing with the objects of `base.ts`_: `k-meleon/blocks` and the components are two bundles with a copy each, and a host that calls `registerBaseBlockTypes()` would lose the base behaviour. The mark is not enumerable, so a copy made by a host (`{ ...paragraph, label: 'Text' }`, or with other attributes) is a type of its own; to rename a base block, give `labels` (`blockType.paragraph`).

_Rejected: opt-in, through an import or a call._ A builder with no block type but the paragraph is of little use, and every host would write the same line. The host that wants only some blocks has `allowedBlocks`.

**`allowedBlocks`** (attribute `allowed-blocks`) bounds what "+", "/", "Transform to…", the new block of Enter and a dropped image offer. No list (the attribute absent, the property `undefined`) is every type; an empty list (`""`, `[]`) is none: nothing is added to what the value has. A type that only goes in an offered one comes with it (`list-item`, `column`). It restricts the menus, not the content: blocks a value has are shown, edited, moved and duplicated whatever their type. It is what ADR 0007, open question 3, waited for. _Rejected: unregistering types_ (the registry is shared by the page, and a value would read them as unknown blocks).

**Labels** of attributes stay texts of `labels`, by name (`caption`) or `type.name`; the model has no `label` for an attribute (ADR 0008, open question 3): the settings panel already finds them, and a type of a page brings its texts the same way. One name clashes: `code` is also the inline mark of the editors ("Code en ligne"), so a type's label is looked up as `blockType.<name>` first.

### The list

A container of `list-item` text blocks: one editor per item, formatting per item, items moved as any block, Enter makes the next one. Lists do not nest in V3.

Rejected:

- **The lines of one text block** (with `ordered`): lighter (one editor), but an item is then not a block (no drag, no toolbar), formatting that crosses lines is ambiguous, and each text type would need to say what a line is.
- **A text block restricted to a list** (a Markdown or HTML list in one editor): nesting for free, but no `plain` list, the block's `ordered` and `start` would say what the text already says, and two text types out of the four cannot write a list.

The cost: an editor per item. A list of hundreds of items costs what hundreds of paragraphs cost.

### The quote

A container of text blocks with a `citation`: a quotation of several paragraphs, or with a list, is one quote. _Rejected: a single text block_, which needs no container but cannot hold two paragraphs in `plain`, and confuses a quote with a paragraph of Markdown that starts with `>`. The citation is a setting, shown under the quote; a second editor inside a container would be a block that is not one.

### Columns

`columns` holds 2 to 4 `column`s. Each is named by its place ("Column 1 of 3"), and side by side they move left and right (mirrored from right to left), up and down once one under the other. Their number is a field of the settings of `columns` (by the keyboard: toolbar, "Block settings"), not an attribute: it is the number of its children. A new column is empty, at the end. The blocks of a column that goes move into the column before it (after it for the first), by `move` operations before the `remove`, in one change of the history; "Delete" on a column does the same. No block is ever lost by a change of layout. _Rejected: a `count` attribute_ (two truths that can disagree) and _deleting the columns with their blocks_.

Side by side, wrapping where a column would be narrower than 12rem (`--km-block-builder-column-min-width`); one under the other, and moved with Up and Down, in a builder under 480 px: the orientation of the list is set from the measured width. _Rejected: a container query_, which makes the builder a containing block and a stacking context, under its fixed menus and docked tools.

### The image and the upload

The image holds a URL, never bytes: `src` goes through `isSafeUrl()`, which refuses `data:` and `blob:`. Without an upload, the URL is typed in the settings.

The host gives the upload as a property:

```ts
builder.upload = async (file, { signal }) => {
  const response = await fetch('/images', { method: 'POST', body: file, signal });
  return (await response.json()).url; // or { url, alt, width, height }
};
```

A property rather than a cancelable event like `kmPrompt`: whether there is an upload decides what the image offers (without one, no button and no drop), which an event cannot say before it is sent; and a promise with an `AbortSignal` is the whole contract (answer, failure, cancel), where an event would need a detail with three callbacks and a way to tell that nobody listens.

- Files come from a file field ("Upload an image", "Replace the image"), a drop or a paste (not a paste that also has text, in an editor). The first fills the image block it is brought to when that has no image; the others go into new image blocks after, one change of the history; then each upload that succeeds is one change.
- Pending, failed and refused uploads are states of the component, not of the tree: nothing of them is in the value or in the history. Pending shows with "Cancel upload", a failure with "Try again" and "Dismiss".
- The URL the host answers is kept only when `isSafeUrl()` accepts it; else the image says that the address is not allowed. `width` and `height` are the answer's when they are positive integers of at most 100,000 (the bound of the static HTML), else their default; `alt` is set only when the block has none.
- An upload is aborted (its signal), and its late answer ignored, when it is cancelled, when its block is gone (deleted) or has another `src`, when the builder is locked, disconnected or given another value, and at **any undo or redo**: an answer that came after would be a new change, which drops what was undone with no way back to it. Undo never brings a pending upload back: redo gives the block without it.
- **A pending upload makes the builder invalid** (`validity.customError`, `blockUploadPending`), so that a form is not submitted without the picture; the invalid state shows only once it stops a submission. `pendingUploads` and `kmUploadChange` tell the host. _Rejected: holding the submission and sending it when the upload ends_ (a form the user did not send at that moment).
- Success, failure, refusal and cancellation are told in the live region. A button that goes with a change of the image gives the focus to the button in its place, else to the block.
- A file that finds no place (no image may go there, or the page's `image` is its own type) is told (`blockImageNotAllowed`); the drop is still prevented, else the browser would open the file instead of the page.

The host checks the files itself: the type of a `File` is what the client says, and `image/*` includes SVG, which runs scripts when it is opened from the origin that serves it.

_Rejected: a placeholder `blob:` URL in the value while uploading_ (the value would hold an address that dies with the page) and _an upload kept by the history_.

### Keys

For the base types only, apart from the model (`behaviors.ts`):

- Enter at the end of a **list item** makes the next item; on the empty last item it leaves the list: a paragraph after it (in its place when it was the only one). The same on the empty last block of a **quote**.
- Enter at the end of a **heading** makes a paragraph (ADR 0008: the default block). A heading holds one line, which Markdown cannot write otherwise: it never takes a line end. **Shift-Enter** does what Enter does there, also the `insertLineBreak` of an on-screen keyboard, and lines pasted or dropped into it are one line, a space where each ended (KM-47: the engine does it, for every paste and drop it reads in an editor of one line). _Rejected: Shift-Enter doing nothing_ (a key that does nothing reads as a bug, and the user who presses it wants to go on).
- Where the paragraph is not offered (`allowedBlocks`) or may not go, the block Enter makes is of the **first text type** that is offered and may, in the order of the registry. With none, Enter does nothing in a heading and on the empty last block of a list or a quote; elsewhere it stays the editor's (a line end).
- In **code**, Enter is never taken, and "/" is text. It is left with the arrows, Escape or the toolbar.
- Backspace in the only item of a list, or the only block of a quote, when empty, turns the container into a paragraph (the same first text type). Items join only a block of their own type; code never joins (KM-44): two blocks of code glued at the seam would make one line of two.
- **Amended (KM-47): the citation is never lost by a key.** Where Backspace or Enter takes a quote away (its only paragraph, empty), a citation it has stays, as a paragraph after the empty one, written by the text type so that it reads back as the same words; where no paragraph may take it, the quote is kept. One change of the history. _Rejected: asking first, as a transform that loses content does_ (a dialog on a key that is pressed to delete an empty line, when nothing needs to be lost).
- A new list or quote takes the focus in its first text.

### Splitting (KM-44)

Enter in the middle of a text block splits it in two, the caret at the start of the second; at the very start it puts an empty block before (of the default type, an item before an item) and leaves the caret in the text. For every text block, of the base and of a page, where Enter would only split a paragraph of the document: a textblock at its top that is not code, in a type without a block flow nor indentation, that binds Enter to nothing, with no input rule of Enter there. In code, in a list, a quote or a table of a Markdown or HTML text, Enter stays the type's, as does Shift-Enter in a paragraph.

- **The second block is of the same type, text type and attributes**, so a heading gives two headings of its level. The text after the caret is still what it was, and splitting never changes how it looks; Backspace joins the two back. _Rejected: a paragraph, as at the end_ (the second half of a title would stop being one); _a `split` rule per type_ (a need nobody has yet).
- **The split is one of the document**, not of the string: the editor cuts its document at the caret, and its type writes both parts, so that marks are closed and reopened and Markdown is escaped (`go |- now` gives `go` and `\- now`). Line breaks beside the caret go, and the spaces there where the type keeps none (Markdown, HTML). When a part would not read back as it is, nothing is split and Enter stays the editor's. _Rejected: slicing the value_ (broken marks and escapes).
- **One change of the history**: undo gives the single block back with its caret, redo splits again.
- **Backspace right after**, at the start of the second part while the split is the last change, applies its inverse as a new change: the exact text comes back, with the spaces and line breaks the two parts could not keep, which no join can give back. Any other Backspace joins the documents (0008).
- **Only where the builder offers the type and the rules take another block** (`allowedBlocks`, `parents`, `max`); else Enter does what it did before (a line of the block; nothing in a heading).

Every change (settings, the number of columns, an upload's answer) is an operation in the one history of the builder. What the rules refuse (the only item of a list, one of two columns, a fifth column) has its button `aria-disabled`, found by trying the operation, and says why when pressed. "Transform to…" does not offer a leaf that shares no attribute with the block (an image and a separator): all of it would be lost.

### Rendering in the builder

The internal renderer table of ADR 0008 has the base renderings (`base-renderers.tsx`), for the base types, with every attribute read as untrusted: the image (preview, caption, states), the separator, the list and quote around their children, columns side by side, the level of a heading, the monospace of code. The size of a heading and the font of code are set on their `<km-editor>`, relative to the editor's text size: a theme gives every `km-editor` its own, which wins over what the block around it says. A list item is as tall as its text. On a touch screen, a block in a container has a small indent in place of the gutter of its handle, which shows above the selected one: three containers deep still leave a phone a line to write on. `setBlockRenderer()` still wins over them. It gained `hideLabel`, `editorAttributes` and, for leaves, the actions on a file.

### Static HTML

`renderBlocksToHtml(value | tree, options)` of `k-meleon/blocks` gives `{ html, losses }`.

- **Asynchronous**: text types may be lazy. The types a tree needs are loaded first (`textTypes`: a list or a registry; by default the registry of the page), then everything is written at once. In Node, pass the types.
- **Text blocks** are read by their text type into the core document (`readValue()`, which checks URLs), and the document is mapped to elements here. A type's syntax never writes the markup; a type contributes element names (from the safe list) and classes through the render specs of its schema, nothing else. _Rejected: writing with the HTML type_, which writes what its syntax knows and would drop or mangle the nodes of other types (a screenplay).
- **Blocks**: `<h1>`–`<h6>`, `<ul>`/`<ol start>`, `<blockquote>` (in `<figure class="km-quote">` with `<figcaption><cite>` when it has a citation), `<pre><code class="language-…">`, `<hr>`, `<figure class="km-image"><img><figcaption>`, `<div class="km-columns km-columns--N"><div class="km-column">`. A plain text is `<p class="km-text-plain">` with `<br>`. Empty text blocks and images without a source are left out. The theme has minimal CSS for these classes.
- **A type of the page**, under a base name or not: a text or container block is a `<div class="km-block-<name>">` around its content (the name reduced to `a-z0-9-`); a leaf is left out and listed in `losses`.
- **The size of the output is in proportion to the input.** A link is the outermost mark, so neighbours that differ in bold or italic share one `<a>`. Inline code takes no other mark, so a link around pieces of code is as many links, each with the whole address: the attributes of marks have a budget per text (8 times its source, plus 16 kB); past it the text is written without the link, listed in `losses` (`kind: 'mark'`). _Rejected: cutting long addresses_ (a broken link that looks whole).
- **What cannot be drawn** (an opaque block, a text type that is not there or cannot take the source, such a leaf) is left out, or, with `unknown: 'text'`, written as escaped text in `<pre class="km-block-unknown"><code>`. Never as markup. It is listed in `losses`; the names there come from the value, so a host escapes them when it shows them.
- **One writer** (`html/nodes.ts`). A renderer of a type returns a structure of elements and texts, never a string of markup. The writer alone writes `<`: an allow-list of elements (the safe tags of the schema) and, per element, of attributes (`class` of plain tokens; `href` and `title`; `src`, `alt`, `title`, `width`, `height`; `start`), URLs checked by `isSafeUrl()`, everything escaped; no `style`, no `id`, no event handler. An element that is not allowed is replaced by its children. The walk and the writer are iterative and linear, bounded by the depth and number of blocks of a tree (also for a tree made by hand).

The per-type renderers return structures so that KM-34 can make their shape public without letting a type write markup; the table is internal until then. _Rejected: a `toHTML` string on the block type_ (every third-party type would be an injection to audit) and _writing the markup into the value_ (ADR 0007, open question 1).

The HTML is for showing a page: it is not read back, and a value is never made from it.

## Consequences

- `k-meleon/blocks` now holds the reading of texts (the syntax engine) and the HTML writer; it still imports nothing and runs in Node.
- The builder's menus have eight blocks where they had one.
- Turning a paragraph into a list or a quote is not in "Transform to…" (the model converts within a kind): "/" or "+" add one.

## Open questions

1. **Nested lists.** Recommendation: wait for a need; `list-item` would become a container of a text and a list.
2. **Public renderers**, in the builder and for the static HTML: KM-34.
3. **Alignment, sizes and links of images**: attributes to add when a host asks.

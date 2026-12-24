# 0009. The base blocks and their static HTML

- Status: Accepted (experimental until KM-35)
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

**Registration.** The builder registers each base type whose name the registry of the page does not have, as it did for `paragraph`; `renderBlocksToHtml()` reads through to them without registering anything. They are not built into the registry: a page's own type of one of these names wins. _Rejected: opt-in, through an import or a call._ A builder with no block type but the paragraph is of little use, and every host would write the same line. The host that wants only some blocks has `allowedBlocks`.

**`allowedBlocks`** (attribute `allowed-blocks`) bounds what "+", "/", "Transform to…", Enter's new paragraph and a dropped image offer. A type that only goes in an offered one comes with it (`list-item`, `column`). It restricts the menus, not the content: blocks a value has are shown, edited, moved and duplicated whatever their type. It is what ADR 0007, open question 3, waited for. _Rejected: unregistering types_ (the registry is shared by the page, and a value would read them as unknown blocks).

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

`columns` holds 2 to 4 `column`s. Their number is a field of the settings of `columns` (by the keyboard: toolbar, "Block settings"), not an attribute: it is the number of its children. A new column is empty, at the end. The blocks of a column that goes move into the column before it (after it for the first), by `move` operations before the `remove`, in one change of the history; "Delete" on a column does the same. No block is ever lost by a change of layout. _Rejected: a `count` attribute_ (two truths that can disagree) and _deleting the columns with their blocks_.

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
- The URL the host answers is kept only when `isSafeUrl()` accepts it; else the image says that the address is not allowed. `width` and `height` are the answer's or their default; `alt` is set only when the block has none.
- An upload is aborted (its signal), and its late answer ignored, when it is cancelled, when its block is gone (deleted, undone) or has another `src`, when the builder is locked, disconnected or given another value. Undo never brings a pending upload back: redo gives the block without it.

_Rejected: a placeholder `blob:` URL in the value while uploading_ (the value would hold an address that dies with the page) and _an upload kept by the history_.

### Keys

By type name, apart from the model (`behaviors.ts`):

- Enter at the end of a **list item** makes the next item; on the empty last item it leaves the list: a paragraph after it (in its place when it was the only one). The same on the empty last block of a **quote**.
- Enter at the end of a **heading** makes a paragraph (ADR 0008: the default block).
- In **code**, Enter is never taken, and "/" is text. It is left with the arrows, Escape or the toolbar.
- Backspace in the only item of a list, or the only block of a quote, when empty, turns the container into a paragraph. Items and code join only a block of their own type.
- A new list or quote takes the focus in its first text.

Every change (settings, the number of columns, an upload's answer) is an operation in the one history of the builder.

### Rendering in the builder

The internal renderer table of ADR 0008 has the base renderings (`base-renderers.tsx`), by type name, with every attribute read as untrusted: the image (preview, caption, states), the separator, the list and quote around their children, columns side by side, the level of a heading, the monospace of code. `setBlockRenderer()` still wins over them. It gained `hideLabel`, `editorAttributes` and, for leaves, the actions on a file.

### Static HTML

`renderBlocksToHtml(value | tree, options)` of `k-meleon/blocks` gives `{ html, losses }`.

- **Asynchronous**: text types may be lazy. The types a tree needs are loaded first (`textTypes`: a list or a registry; by default the registry of the page), then everything is written at once. In Node, pass the types.
- **Text blocks** are read by their text type into the core document (`readValue()`, which checks URLs), and the document is mapped to elements here. A type's syntax never writes the markup; a type contributes element names (from the safe list) and classes through the render specs of its schema, nothing else. _Rejected: writing with the HTML type_, which writes what its syntax knows and would drop or mangle the nodes of other types (a screenplay).
- **Blocks**: `<h1>`–`<h6>`, `<ul>`/`<ol start>`, `<blockquote>` (in `<figure class="km-quote">` with `<figcaption><cite>` when it has a citation), `<pre><code class="language-…">`, `<hr>`, `<figure class="km-image"><img><figcaption>`, `<div class="km-columns km-columns--N"><div class="km-column">`. A plain text is `<p class="km-text-plain">` with `<br>`. Empty text blocks and images without a source are left out. The theme has minimal CSS for these classes.
- **A type of the page**: a text or container block is a `<div class="km-block-<name>">` around its content (the name reduced to `a-z0-9-`); a leaf is left out.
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

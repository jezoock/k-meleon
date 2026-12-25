# The block format

The value of the block builder (V3) is a string: each block between comment delimiters, in the manner of WordPress Gutenberg. This page describes the format and the model that reads it, `k-meleon/blocks`; the component that edits it, `<km-block-builder>`, has [its readme](../src/components/km-block-builder/readme.md). To add a block type of your own, see [Writing a block type](guides/block-types.md). The decisions behind them are in [ADR 0007](adr/0007-block-model.md), [ADR 0008](adr/0008-block-builder.md), [ADR 0009](adr/0009-base-blocks.md) and [ADR 0010](adr/0010-custom-block-types.md). The model and its shapes are experimental until KM-35.

```html
<!-- km:heading {"level":1} -->
Title
<!-- /km:heading -->
<!-- km:paragraph {"textType":"markdown"} -->
Some **Markdown**.
<!-- /km:paragraph -->
<!-- km:columns -->
<!-- km:column -->
<!-- km:image {"src":"/a.png","alt":"A"} /-->
<!-- /km:column -->
<!-- km:column -->
<!-- km:separator /-->
<!-- /km:column -->
<!-- /km:columns -->
```

## Delimiters

- A block opens with `<!-- km:name {attrs} -->` and closes with `<!-- /km:name -->`. The name is kebab-case, with an optional namespace (`acme/pricing-table`). The attributes are a JSON object, left out when it is empty.
- A block without content is written self-closing: `<!-- km:separator /-->`. An opening and a closing delimiter with nothing between them read the same.
- Attributes equal to their default are not written; the others are written in the order of the block type. A text block writes its text type as `textType` when it is not the block type's default.
- In the attribute JSON, `--`, `<` and `>` are written as `\u002d\u002d`, `\u003c` and `\u003e`, so that no value can end the comment: `<!-- km:image {"alt":"\u002d\u002d\u003e"} /-->`.
- Blocks are written one per line, with no blank lines; a container writes its children between its delimiters.

## Text blocks

- The content of a text block is its text, in the syntax of its text type, as the text's own `<km-editor>` writes it: Markdown in a Markdown block, HTML in an HTML block. It is written on its own lines between the delimiters, and read without the one line break after the opening delimiter and the one before the closing delimiter.
- **One escape.** A `<!--` followed by whitespace and `km:` or `/km:` in the content would read as a delimiter. It is written with a backslash after `<!--`: `<!--\ km:x -->`. Reading removes one backslash, so content that already has backslashes there (`<!--\ km:`) gets one more, and every text reads back exactly. Nothing else is escaped: comments, `-->` and `--` stay as they are.

## Reading

- Reading never throws, and its time is linear in the length of the value.
- Whitespace between blocks is not content. CRLF line breaks are read as line breaks.
- What is not a delimiter is text: `<!--km:` without whitespace, attributes that are not between `{` and `}`, a closing delimiter that closes no open block. Attributes that are not JSON, or longer than 64 KiB as they are written (`textType` included), leave the block with its default attributes, and the loss is reported.
- A block that is not closed ends where its parent ends, or at the end of the value. A closing delimiter closes the nearest open block of its name.
- Text outside any block is a block of the default type (`paragraph`). **A value with no delimiters at all is one paragraph holding the whole string**, as it is.
- Attributes are checked against the block type: an unknown attribute, or a value its type refuses (a `javascript:` URL in an image's `src`), is dropped for its default and reported, as a `ContentLoss` (`{ kind: 'attr', name: 'image.src', count: 1, fallback: '""' }`). `__proto__`, `constructor` and `prototype` are never copied.
- **A block the model cannot read is kept as it is**: a block of an unknown type, a block where its type may not be (a column outside columns), a block without a required attribute, a separator with content. It is an opaque block that holds its source, written back unchanged. The builder shows it as text, never as markup, and can move, duplicate or remove it, not edit it. Once its type is registered, it reads as that block.
- The source of an opaque block reads alone as one block. A closing delimiter in it that closes nothing of the source is escaped, `<!--\ /km:columns -->`, and the blocks it leaves open are closed. Moved anywhere, it closes and opens nothing around it. It may move only where its type may be (an unknown type counts as a block of the group `content`) and where it reads back as the same opaque block.
- Blocks nest at most 1,024 levels deep. A value holds at most 100,000 blocks, every block counted: a top-level block that would pass the bound, and the rest of the value, is one text block holding that text as it is, and the blocks it held are reported lost. What is too deep stays in the value, in the source of an opaque block.

A value read and written again gives its canonical form: the same blocks, attributes in order, no blank lines between blocks. Writing that form and reading it again gives the same tree, and the same string.

## The JSON form

`toJSON(tree)` gives the tree as JSON, without ids:

```json
{
  "format": "k-meleon/blocks",
  "version": 1,
  "blocks": [
    { "type": "heading", "attrs": { "level": 1 }, "textType": "plain", "value": "Title" },
    {
      "type": "columns",
      "children": [
        { "type": "column", "children": [{ "type": "separator" }] },
        { "type": "column", "children": [] }
      ]
    },
    { "type": "acme/x", "source": "<!-- km:acme/x -->\nhi\n<!-- /km:acme/x -->" }
  ]
}
```

`fromJSON(json)` reads it, from a string or a parsed value, with the same checks and bounds as a value, and never throws. Children of an entry that cannot have them are dropped and reported. It returns `{ ok: true, tree, losses }`, or `{ ok: false, error }` for input that is not a document of this format and version.

## The model

```ts
import { createBlockModel, createBlockTypeRegistry, defineBlockType } from 'k-meleon/blocks';

const paragraph = defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain', types: ['plain', 'markdown'] } });
const model = createBlockModel({ registry: createBlockTypeRegistry([paragraph]) });

const { tree, losses } = model.parse(value);
const created = model.createBlock('paragraph', { value: 'New', textType: 'markdown' });
if (created.ok) {
  const result = model.apply(tree, { op: 'insert', parent: null, index: 0, block: created.block });
  if (result.ok) value = model.serialize(result.tree); // result.inverse undoes it
}
```

- `defineBlockType(spec)` checks a block type and freezes it; it throws a `BlockTypeDefinitionError` listing every problem. A type has a `name`, a `label`, `attrs` (as the attributes of text types: `type`, `default`, `values`, `format: 'url' | 'token' | 'line'`), `groups`, `parents` (`root` is the top level), and `text` (`defaultType`, `types`) or `container` (`types`, `groups`, `min`, `max`), or neither (a leaf).
- `registerBlockType(type)` adds a type of your own, with a namespaced name, to the registry of the page ([Writing a block type](guides/block-types.md)).
- `getBlockTypeRegistry()` is the registry of the page, on `globalThis`; `createBlockTypeRegistry()` makes another.
- Trees are immutable. `apply(tree, operations)` applies `insert`, `remove`, `move`, `replace`, `setAttrs`, `setText` and `duplicate`. It returns a new tree that shares what did not change, and the inverse operations, or `{ ok: false, error }`, the tree untouched, when an operation breaks a rule. A list of operations is applied whole or not at all, in time linear in its length and in the size of the containers it changes.
- An operation is refused when it takes a container further from its `min` and `max`; a value read with one column can take a second. A new block must have its containers within their bounds. The inverse operations always restore the tree they came from, even one the rules would refuse now (a container out of bounds, a block whose type was registered since), when they are applied by the same model, whole and in order, to the tree the operations returned, or to a tree an undo or a redo gave back for it. Applied anywhere else, they are checked as any operation. A block given to an operation is copied, then checked: changing it afterwards changes nothing.
- `moveTargets(tree, id)` lists the containers a block may move to (`null`: the top level); `convert(block, type)` makes a block of another type of the same kind, keeping its id, for a `replace`, and reports what it drops.

## The base block types

`k-meleon/blocks` has the types of the blocks a page is made of: `paragraph`, `heading` (`level`), `list` (`ordered`, `start`) and `list-item`, `quote` (`citation`), `code` (`language`, plain text), `separator`, `columns` (2 to 4 `column`s) and `image` (`src`, `alt`, `caption`, `width`, `height`). `<km-block-builder>` registers those whose name the page has not taken; a server that reads values does the same:

```ts
import { createBlockModel, createBlockTypeRegistry, registerBaseBlockTypes } from 'k-meleon/blocks';

const registry = createBlockTypeRegistry();
registerBaseBlockTypes(registry);
const model = createBlockModel({ registry });
```

A type of your own under one of these names is yours alone: the builder and the static HTML treat it as any type of the page, with nothing of the base block of its name. So is a copy of a base type (`{ ...paragraph, label: 'Text' }`); to rename a base block in the builder, give `labels` (`blockType.paragraph`).

### Values written before 0.4.0

Before 0.4.0, `list`, `code` and `image` were not types of k-meleon: a value could hold blocks of these names with attributes and content of your own. Read with the base types:

- An attribute the base type does not have is dropped and reported (`kmError`, `content-dropped`; `losses`): `list.style`, `code.lang`, `image.align`, and the text type of a `code` block other than `plain` (`code.textType`). `value` stays the string it was set to until the first change by the user, which writes the blocks without them.
- A `list` holding raw content rather than `list-item` blocks reads as a list holding an unknown "paragraph" block: its content is kept, shown as source, and written back between `<!-- km:paragraph -->` delimiters that the value did not have.

To keep such blocks as they were, register your own types of these names before setting a value. To move to the base types, rewrite the values first: each item of a list in a `list-item`, the language of code in `language`.

## Static HTML

A value holds texts and delimiters, not the markup of its blocks. To show a page without k-meleon, write its HTML and store it beside the value.

**Write it on the server, from the value you store.** HTML that a client posts is whatever the client chooses to send, however it was made in the page: it is not the output of this function and must not be trusted as it is.

```ts
import { renderBlocksToHtml } from 'k-meleon/blocks';
import markdown from 'k-meleon/types/markdown';

const { html, losses } = await renderBlocksToHtml(value, { textTypes: [markdown] });
```

- `textTypes` are the types of the text blocks, as a list or a registry. In a page that registered them with `registerTextType()`, leave it out. `plain` needs none.
- `registry` is the registry of block types (default: the page's); the base types stand in for what it lacks.
- The output is semantic HTML, one top-level block per line: `<h1>`–`<h6>`, `<p>`, `<ul>`/`<ol>`, `<blockquote>`, `<pre><code class="language-…">`, `<hr>`, `<figure class="km-image">`, `<div class="km-columns km-columns--2"><div class="km-column">`. The theme (`k-meleon.css`) lays the columns out; without it, give `.km-columns` a `display: flex`.
- A block of a type of the page is what its `render.html` says ([Drawing it](guides/block-types.md#drawing-it)). Without one, it is a `<div class="km-block-<name>">` around its text or blocks; a leaf of such a type, an unknown block and a text whose type is missing are left out and listed in `losses`. `unknown: 'text'` writes their source as escaped text instead.
- The output is in proportion to the input. A link cut into very many pieces (by inline code, which takes no other mark) keeps the first ones; the rest of its text is written without it, listed in `losses` (`kind: 'mark'`).
- The values are untrusted input, and the output is safe to put in a page: only a fixed list of elements and attributes, every text and attribute escaped, URLs checked (`javascript:`, `data:` and `blob:` are not written), no `style` and no event handler, never the source of a block as markup. The names in `losses` come from the value: escape them where you show them. Time is linear in the size of the content.

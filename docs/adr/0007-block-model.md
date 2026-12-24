# 0007. The block model of the block builder

- Status: Accepted (the shapes are experimental until KM-35)
- Date: 2026-12-24
- Task: KM-31 (V3)

## Context

V3 is a block builder, `<km-block-builder>`, in the manner of WordPress Gutenberg: a page is a list of blocks (paragraphs, headings, images, separators, columns), which the user inserts, reorders, nests in columns and edits one by one. Text blocks are text of any registered text type (plain, Markdown, HTML…), each edited by its own `<km-editor>`. The builder has one undo history for everything. Its `value` is a string, as the value of `<km-editor>` is (0002), and it must survive being stored, hand-edited and read back by a later version.

The first idea ([architecture.md](../architecture.md), KM-02) was one ProseMirror document: layout blocks as nodes of a schema of the builder, text blocks as nodes holding the document of a nested editor, and the value written by the declarative syntax with a `comment` rule. That idea was not built. This record replaces it with a model of its own, below the components, which KM-32 to KM-34 build on.

## Decision

### The tree

- **A tree of typed blocks**, plain immutable data (`src/core/blocks/`): a `BlockTree` holds the top-level `blocks`; each `Block` has a runtime `id`, a `type` and a `kind`:
  - `text`: `attrs`, `textType` and `value`, the source of the text in the syntax of that text type, kept as it is (a Markdown block holds Markdown);
  - `container`: `attrs` and `children`, blocks;
  - `leaf`: `attrs` only (a separator, an image);
  - `opaque`: a block the model keeps but cannot edit, with its `source`, the exact text it was read from (below).
- **Block types** are data, written with `defineBlockType()`: a `name`, a `label`, `attrs` as `AttrSpec`s of text types (so `format: 'url'` goes through `isSafeUrl()`, `token` and `line` hold as for text types), `groups`, and one of `text` (`defaultType`, the allowed `types`) or `container` (the allowed child `types` and `groups`, `min` and `max`), and `parents`, the containers it may be in. The definition is checked whole, with every problem listed in one `BlockTypeDefinitionError`, and frozen.
- **Names** are kebab-case, with an optional namespace: `paragraph`, `columns`, `acme/pricing-table`. Names without a namespace are for the blocks of k-meleon (KM-33); `registerBlockType()` (KM-34) will ask others for one. `root` is reserved: in `parents`, it is the top level of the tree.
- **The registry of block types** is apart from the registry of text types, with the same pattern: `createBlockTypeRegistry()`, and the page's own on `globalThis` under `Symbol.for('k-meleon.block-type-registry.v1')` (`getBlockTypeRegistry()`), so that every bundle of the package on a page shares it. It takes block type objects, not loaders: a block type is a small object, and the code that renders it is the builder's concern (KM-32, KM-33).

### Containers and placement

- A block may be in a container when the container's `types` or `groups` admit it, and the block's `parents`, when it has them, name the container; at the top level, when it has no `parents` or they include `root`. Groups default to `content`: the fixtures' `column` admits `content` blocks, and `columns` and `column` are in the group `layout`, so columns do not nest.
- `min` and `max` bound the children of a container (`columns`: 2 to 4 `column`). Reading keeps a container as it finds it, out of bounds or not. An operation is refused only when it takes a container further from its bounds: a value with one column may take a second, not lose the first. A new block (inserted, put in the place of another, duplicated) must have every container it holds within its bounds. `createBlock('columns')` fills it with its first child type, `min` times; a type whose `min` would fill it without end (a type that must hold itself, or two that must hold each other) is refused, `too-deep` or `too-large`, as soon as the block would pass the depth or the number of blocks.
- Blocks nest at most 1,024 levels deep (as RTF groups): a container at the last level that holds something keeps it as its source (an opaque block, below).
- A tree holds at most 100,000 blocks (`MAX_BLOCKS`), every block counted, text and opaque blocks included; an opaque block counts as one, whatever its source holds. Reading a value, reading JSON, `createBlock` and the operations count the same way.

### Text blocks

- A text block is one text, of one text type, edited by its own `<km-editor>` (KM-32). The model does not read the text: `value` is the string the editor reads and writes, so it follows the value contract of `<km-editor>` (0002) and stays the exact string it was until that editor changes it.
- `textType` is checked against the block type's `types`, not against the registry of text types: a type that is not registered is the editor's to report (`type-load-failed`), and the text is kept.

### Identity

- **Ids are runtime only.** Every block gets an `id` when it is created, read or copied; KM-32 uses it as the key of its elements and the target of focus. Ids are not written in the value or in the JSON: they would be noise in a hand-edited value, could collide when values are pasted together, and the order of the blocks already identifies them in a stored value. An id is unique in its tree; the operations refuse a block whose ids are already there. Ids are a counter after a random prefix per copy of the module, so that two bundles of the package on a page do not give the same ids.

### Operations and undo

- Operations are data (`insert`, `remove`, `move`, `replace`, `setAttrs`, `setText`, `duplicate`) applied by one pure function, `apply(tree, operations)`. Blocks are addressed by id, positions by parent id (`null` for the top level) and index; `positionAt(tree, path)` turns a path of indices into one. `move` takes a block across containers (the "Move to…" menu of KM-32, `moveTargets()` lists where a block may go) as well as within one (drag and drop); its index is the block's index at its target once it has left its place. `convert()` makes a block of another type of the same kind, keeping its id, what both types have and its text, for a `replace`, and reports what it drops.
- Each operation checks the rules: placement, `min` and `max`, attribute values (strictly: a refused value is an error, not a default), the length of the attributes as written (below), text types, a block moved into itself, unique ids, depth and size. A block made by hand is read once into a frozen copy, which is checked and kept: changing the object afterwards, or a getter that answers differently, changes nothing in the tree. What is known of a block or a tree (the shape of an opaque block's source, the index of a tree) is kept only for those this module made, which cannot change. A refused operation returns `{ ok: false, error }` with a code (`not-allowed`, `too-few`, `too-many`, `into-itself`, `duplicate-id`, `opaque`…) and a message; the tree is not touched. A list of operations is applied whole or not at all, and the error says which one was refused.
- **The result is a new tree with structural sharing**: only the blocks on the path to a change are new, everything else is the same object, and an operation that changes nothing gives the same tree. A success also returns the **inverse** operations, which applied to the new tree give back the old one, with the same ids; redo applies the inverse of the inverse (a `duplicate` is undone by a `remove`, redone by an `insert` of the same copy).
- **An inverse always restores, in the state it was made for.** A tree read from a value can hold what the operations refuse: a container out of its bounds, an opaque block of a type registered since, attributes a later type refuses. Undo must put it back all the same, so an inverse list is trusted, but only where it restores exactly:
  - each model gives every tree it made (read from a value or JSON, `emptyTree()`, returned by `apply()`) a **state**, an object kept in a WeakMap of the model: two trees of one state hold the same blocks;
  - the inverse list `apply()` returns is remembered with the state of the tree it returned (where it applies) and the state of the tree it was applied to (what it gives back);
  - applied by the same model, whole and in order, to a tree of the first state, the list puts back what was there without checking placement, bounds or attributes again (ids and the number of blocks still are), and the tree it returns gets the second state. Its own inverse list, the redo, is then trusted on that tree, so undo and redo chain over any number of steps. Several lists in a row (the steps of a history, newest first) are trusted one after the other;
  - anything else is checked as any operation: an inverse list applied to another state, in part, out of order, twice, by another model, or written by hand. A tree made by hand has no state.
- The alternatives were: trusting an inverse operation where its parent has the same type at the same depth (the first design: an inverse kept and replayed after other changes could put a block where it may not be, past `max`, past the depth or the attribute length); checking every inverse (undo of a tree read out of bounds, or of a block of a type registered since, would be refused); trusting an inverse only on the very tree object it was made with (undo after redo gives another object, so a history could undo once); and comparing the tree with the one recorded (a walk of the whole tree for each undo). A state is the identity of the tree object, carried over to every tree that holds the same blocks, at the cost of one WeakMap entry per tree.
- Lists of operations take time linear in their length and in the size of the containers they change: they are applied to a draft of the tree, whose containers are copied once and whose blocks are found through an index of the tree, kept for the tree an operation returns. A move to another container checks what the block holds once in a list, and again only once it has changed. `moveTargets()` is one walk of the tree.
- For KM-32b's global undo, both are there: a snapshot of the tree costs the path to the change, and the inverse a few operations. The recommendation is snapshots (an entry is the tree before and the tree after, with the focus): they cannot drift from the tree, and undo is identity of objects, which a renderer keyed by id redraws cheaply. The inverses are for what snapshots cannot do: describe a step, merge steps (typing in one block), or a later collaborative mode. A history of inverses keeps each list as `apply()` returned it and applies it whole to the tree of the step it undoes (the tree the step returned, or a tree an undo or a redo gave back for it); the lists of merged steps are concatenated, newest first. It uses the one model that made them: a model of another bundle of the package does not trust them.

### The JSON form

- `toJSON(tree)` gives `{ "format": "k-meleon/blocks", "version": 1, "blocks": [...] }`; a block is `{ type, attrs?, textType, value }`, `{ type, attrs?, children }`, `{ type, attrs? }` or, opaque, `{ type, source }`. Attributes equal to their default are left out, the others in the order of the block type; ids are not written.
- `fromJSON(json)` reads untrusted JSON (a string or a parsed value) and never throws: `{ ok: true, tree, losses }`, or `{ ok: false, error }` when it is not a document of this format and version (or a hostile object throws). Each block is checked against its type as a value is read (below): an attribute that is not declared, or whose value its spec refuses (a `javascript:` URL), is dropped for its default, and reported as a loss in the shape conversions use (`ContentLoss`, `kind: 'attr'`, `heading.level`). The keys `__proto__`, `constructor` and `prototype` are never copied, at any depth. A block the model cannot read (of an unknown type, misplaced, without a required attribute) is kept as an opaque block whose source is the entry written in the string format; the source of an opaque entry is read as the string format reads it, where it is, so a block whose type is registered since reads as a block. A `source` is made self-contained as a value's opaque blocks are (below); the `source` of an entry inside an opaque block must be one block already, or it is dropped and reported. The children of an entry that cannot have them (a text entry, an entry with a `value`) are dropped and reported. Depth (1,024 levels), number of blocks (100,000, opaque blocks included), the attributes of a block (64 KiB, as written) and the depth of a `json` attribute (64) are bounded; what passes a bound is dropped (attributes for their defaults) and reported, each loss once.

### The string value

The builder's `value` is a string, written with HTML comments as delimiters, as Gutenberg's:

```
<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph {"textType":"markdown"} -->
Some **Markdown** source
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:separator /-->
```

- **Delimiters.** An opening one is `<!--`, whitespace, `km:`, the name, optionally whitespace and a JSON object of attributes, whitespace and `-->`; a closing one `<!-- /km:name -->`; a block without content (a leaf) is written self-closing, `<!-- km:separator /-->`, and an empty pair reads the same. The `textType` of a text block is a key of the JSON, left out when it is the block type's default; so `textType` cannot be the name of an attribute.
- **Attributes** are JSON in which `--`, `<` and `>` are written `\u002d\u002d`, `\u003c` and `\u003e`: a string value cannot end the comment or open another, and the HTML comment stays valid. Attributes equal to their default are left out, the others are written in the order of the block type.
- **The length of attributes** is the length of that JSON as it is written, `textType` included, at most 64 KiB (`MAX_ATTRS_LENGTH`). One function measures it, for reading a value, reading JSON, `createBlock` and the operations: attributes that read short but write long (`1e20` is written `100000000000000000000`, `<` is written `\u003c`) are dropped for their defaults when read, and reported, so a value read never writes delimiters it would not read back.
- **Content.** Between the delimiters of a text block is its source, framed by a line end on each side; a block is written on lines of its own, without indentation (which would change the text). Containers write their children one per line.
- **Escaping.** Inside content, every `<!--` that whitespace and `km:` or `/km:` follow (what could read as a delimiter) is written with one more backslash after `<!--`: `<!-- km:x` is written `<!--\ km:x`, `<!--\ km:x` is written `<!--\\ km:x`. Reading takes one backslash from each such run. Nothing else is escaped, so ordinary content (Markdown, HTML with comments, `-->`, `<!-- note -->`) is written as it is; content cannot open or close a delimiter, and any content reads back exactly.
- **Writing** (`serialize()`) is deterministic. `serialize(parse(serialize(t))) === serialize(t)`, and `parse(serialize(t))` is `t` but for the ids.
- **Reading** (`parse()`) is linear in the length of the value, never throws, and keeps every character of the value somewhere in the tree:
  - whitespace between and around blocks is not content; a hand-edited value with blank lines or CRLF reads the same;
  - what is not a delimiter is text: `<!--km:` without whitespace, a name that is not one, attributes that are not between `{` and `}`, a `-->` inside the JSON, a closing delimiter that closes no open block or has attributes. Attributes between `{` and `}` that are not a JSON object, or longer than 64 KiB, leave the block with its defaults, reported;
  - a block that is not closed ends where its parent ends, or at the end of the value, holding what follows it, as Gutenberg reads it; a closing delimiter closes the nearest open block of its name and every block opened inside it;
  - a value holds at most 100,000 blocks. A top-level block that would pass the bound, and what follows it, is one text block of the default type, holding that part of the value as it is; each block it held is reported lost (`{ kind: 'block', name, count, fallback }`). Reading such a value again gives the same tree;
  - text outside any delimiter, at the top level or in a container that takes text blocks, is a block of the default type (`defaultBlock`, `paragraph` by default) holding that text, without the blank lines before it and the whitespace after it;
  - **a value with no delimiter at all is one block of the default type holding the whole string**, as it is: a plain string given to the builder is not lost, and is the text of its first block. A value of whitespace only is an empty tree.
- **Unknown, misplaced and invalid blocks are opaque**, as Gutenberg's "missing block": a block whose type is not registered, a known block where its parents or its container refuse it, a block whose required attribute is missing or refused, or a leaf with content, is kept as an `opaque` block holding its source, the text from its opening delimiter to its closing one, written back as it is, with nothing of it reported lost. The builder shows it, can reorder, duplicate or remove it, and move it to another container where its source still reads as the same opaque block. It cannot edit it.
- **The source of an opaque block is self-contained**: read alone, it is one closed block, and nothing in it closes or opens a block outside it. Reading makes it so. A closing delimiter in it that closes no block of the source (it closed a block around it, or nothing), and a delimiter deeper than blocks nest, get the escape backslash of content (`<!--\ /km:columns -->`), so they read as text of the source. The blocks the source leaves open get their closing delimiters, innermost first (`<!-- km:x --><!-- km:x -->hi` becomes `…hi\n<!-- /km:x -->\n<!-- /km:x -->`). An opaque block then reads the same wherever it is written, and writing it never changes the blocks around it, so the tree reads back as itself after any operation.
  - An opaque block may go where its type, taken as a block of the group `content` with no `parents` when it is not registered, is admitted (an unknown block is not a column), and at a depth where its source reads back as itself: a block of an unknown type reads so at any depth that leaves room for what its source holds; a misplaced paragraph would read as a paragraph at the top level, so it cannot go there. The same rule holds for its descendants when a container that holds it moves. A block inserted or put in place by hand must be opaque by this rule, its source self-contained and of its type's name.
  - The alternatives were to check, after each operation, that the whole tree reads back as itself (a reread of the tree per operation, and no rule for `moveTargets()` to list), or to refuse moving an opaque block whose source holds a stray delimiter (the source still forges blocks from JSON, and the builder cannot say why a block will not move). Escaping when reading costs one pass over the source, and keeps every character: the escape is content escaping, which the source of a block of that type, once registered, reads back exactly. Text that a container cannot take (text between two columns) is an opaque block of the default type, its text wrapped in delimiters so that it stays one block. Once its type is registered, reading the value again reads the block.
- **Versioning.** The string has no version mark: this is version 1, and new block types or attributes need no new version (a block type reads what it wrote before, with defaults for new attributes). A change that version 1 could not read would use another namespace than `km:`, which version 1 reads as text and keeps. The JSON form has its `version`.

### The value contract

- Before any edit, the builder's `value` is the string it was given, verbatim, as for `<km-editor>`: reading a value and writing it again gives its canonical form, which may differ (attribute order, defaults, whitespace between blocks), and a form must not become dirty by being loaded. KM-32 keeps the string and the tree read from it; the first operation that changes the tree makes `value` the serialization of the tree, computed when read.
- Even then, editing one block does not rewrite the source of another: a text block holds its source unchanged, escaping is undone exactly, and an opaque block is written as it was read. Only the delimiters, the attributes and the whitespace between blocks take their canonical form.

### Why not ProseMirror for the outer level

- A text block must be a full `<km-editor>` of any text type, each with its own schema, syntax, plugins and toolbar. One ProseMirror document cannot hold documents of several schemas; nested editors in node views can, but then the outer document only stores what they own, and ProseMirror adds nothing but its undo history and its mapping.
- What the builder does is few, coarse operations on a small tree (insert, move, nest), which plain data does in a few lines, in Node, and testable without a DOM; ProseMirror's strength is the editing of text, which the nested editors keep.
- The value is not a syntax of one text type: the declarative engine reads one text type, while a builder value holds the sources of several types, each verbatim. The `comment` rule stays a capability of text types (0004): a type may wrap its blocks in comments. `test/fixtures/text-types/block-builder.ts` stays as the test of that rule and of embedded documents; it is no longer the design of the builder.
- Global undo across nested editors needs the builder to own the history anyway, which is simpler over an immutable tree.

### Packaging

- **`k-meleon/blocks`** is a new entry point (`dist/blocks/index.js`, 98 KB, 26 KB gzipped, not minified as the other entry points, its declarations those Stencil writes in `dist/types/core/blocks/`), built apart from Stencil as the text types are (0005), by `scripts/build-blocks.mjs`; `check:build` and `check:package` check it. It imports nothing: the few checks it shares with the core (`isSafeUrl()`, attribute values) are bundled in it, so that the main bundle is unchanged, and a server can read and check builder values in Node without the editor. The registry being on `globalThis`, the copy of the model in the components (KM-32) and this entry share it.
- Its surface: `defineBlockType()`, `BlockTypeDefinitionError`, `createBlockTypeRegistry()`, `getBlockTypeRegistry()`, `createBlockModel({ registry, defaultBlock, defaultTextType })` (`parse`, `serialize`, `toJSON`, `fromJSON`, `createBlock`, `apply`, `moveTargets`, `convert`), the helpers `emptyTree()`, `findBlock()`, `pathOf()`, `blockAt()`, `positionAt()`, `positionAfter()`, `walkBlocks()`, `admits()`, the bounds, and the types. It is experimental until KM-35: KM-32 to KM-34 may change it.

## Consequences

- KM-32 renders a `BlockTree` keyed by id, keeps the raw value until the first operation, and turns user actions into operations; drag and drop is a `move` within a container, "Move to…" a `move` across containers, with `moveTargets()`. Each text block's `<km-editor>` reports its value, which becomes a `setText` operation.
- KM-32b builds undo on snapshots, or on the inverse operations.
- KM-33 defines the base blocks with `defineBlockType()`; their rendering, and a static HTML rendering of a tree, are its own.
- KM-34 makes `registerBlockType()` public over this registry.
- A value is readable and writable without k-meleon's components, in Node: a server can check what is posted with the same rules as the builder.
- The value displayed as HTML shows text blocks of the HTML type as HTML, and other text as source; the layout of columns is not visible without k-meleon (see the open questions).

## Alternatives

- **One ProseMirror document for the builder** (the idea of KM-02): one undo history for free, but text blocks of several schemas, the nested editors and a value of several syntaxes do not fit it (above).
- **The value as JSON**: lossless and simple, but not readable or editable by hand, unlike the other values of k-meleon; the JSON form is there for those who want it.
- **Serialized ids** (`<!-- km:paragraph {"id":"…"} -->`): stable keys across reads, but noise in every value, collisions when values are combined, and nothing the builder needs, which keeps its tree between edits.
- **Escaping every `<!--` or `--` of content**: simpler to state, but Markdown and HTML with comments would be unreadable, for no gain.
- **Unknown blocks dropped, or turned into text**: Gutenberg keeps them; dropping loses content, and text would lose their attributes and nesting.
- **Mutable trees with an undo of reversed patches**: less allocation, but every renderer and every snapshot must then copy, and a forgotten copy corrupts the history.

## Notes for later tasks

- **Opaque sources are arbitrary HTML.** A value is untrusted input, and the source of an opaque block is any text, scripts included. KM-32 shows it as text, and KM-33's static HTML rendering of a tree must never write it as markup: escape it, or leave it out.
- **Loss names hold keys chosen by the author of a value** (`acme/x.<anything>`). A UI that lists losses escapes them as text.
- **Text type names** are checked as names (kebab-case), and `constructor` and `prototype` are refused, as `__proto__`: a registry of text types keyed by an object would otherwise find its prototype's members.

## Open questions

1. **The markup of non-text blocks in the value.** 0004 decided that a block-builder value holds each block's HTML between its delimiters, so that a stored value displays without k-meleon, and that a text block of a non-HTML type holds its own source. This record keeps the second part and, for now, writes no markup for the other blocks (columns, separator, image): their delimiters and attributes are the whole truth, and a value displayed as HTML shows the text in order without the layout. Recommendation: keep it so; a static HTML rendering of a tree is a separate output (KM-33), which the host stores beside the value when it needs one. Writing markup into the value would mean ignoring it when reading (or checking it, as Gutenberg does, and failing blocks on a mismatch) and keeping it in step with every block type, for a display that the Markdown blocks would spoil anyway.
2. **Moving an opaque block where it would read as a block.** It is refused now: a misplaced paragraph cannot go to the top level, where its source would read as a paragraph, since the tree would then not read back as itself. Recommendation: let KM-32b offer it, and move the block that its source reads as there.
3. **The root.** The top level takes every block whose `parents` allow `root`. A builder that restricts it (only text blocks, say) would need a `root` option of the model. Recommendation: wait for a need (KM-32).

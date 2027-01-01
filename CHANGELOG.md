# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html); what a minor version may change while the version is 0.x is in the [stability policy](docs/stability.md) (before 0.6.0, any minor version could break the API).

## [Unreleased]

### Deprecated

Still working, removed or refused in 1.0.0; each use that the run time can see warns once on the console ([migration guide from 0.6 to 0.7](docs/migration/0.7.md), [ADR 0013](docs/adr/0013-public-api-for-1.0.md), KM-58a).

- The `comment` block rule of a syntax (`CommentBlockRule`): read and write the format in a `codec`.
- `EmbedContent`: read and write a document embedded in a block in a `codec`.
- A text type named `source`: give the type another name.

### Fixed

- A key of the `attrs` of a decoration that is not the name of an attribute (`'a b'`) is left out and reported on the console, naming the plugin, instead of throwing an `InvalidCharacterError`; the other attributes and the decoration stay ([migration guide](docs/migration/0.7.md), KM-58a).

## [0.6.0] - 2026-12-31

The plugins, the linked entities and the autocompletion leave their experimental status, after a last round of changes, and a [stability policy](docs/stability.md) says what a host can rely on until 1.0.0: in 0.x, nothing public is removed or changed incompatibly without a deprecation one minor release before (KM-53, KM-55, [ADR 0012](docs/adr/0012-stable-plugin-and-autocomplete-apis.md)). Three of the changes break, for uses with no known host: `nodeName` in the `attrs` of a decoration, the context of `DataProvider.connect()` and the type of `Suggestion.data`. Coming from 0.5: the [migration guide](docs/migration/0.6.md). The reports of the public API in `api/` are checked by CI (KM-51).

### Changed

- The plugins (`EditorPlugin`, `PluginContext` and their types, the `plugins` properties, `TextType.plugins`), the linked entities (the `entity` atom, `getEntities()`, `readEntities()`), the autocompletion (`k-meleon/autocomplete` and its types) and `percentEncoded` of the syntax are no longer experimental: from 0.6.0 they follow the [stability policy](docs/stability.md). The `comment` block rule (`CommentBlockRule`) and `EmbedContent` stay experimental (KM-55).
- **Breaking.** The `attrs` of a decoration are attributes of the DOM only: `nodeName`, which wrapped the range in an element of that name, is left out and reported on the console. Migration: style the decoration by its `class`, or show an element with a `widget` decoration.
- **Breaking.** `DataProvider.connect()` of an autocompletion gets a `ProviderContext`: the reads of the plugin context and `onUpdate()`, with no `apply()`, `exec()`, `setDecorations()`, `setAttributes()`, `mount()` nor `onKey()`. Migration: what edits, decorates or shows something is a plugin of its own, next to the autocompletion.
- **Breaking (TypeScript).** `Suggestion.data` is `unknown` instead of `JsonValue`, so that it holds typed records, dates and instances of classes. Migration: an `onChoose` that reads it narrows it (`suggestion.data as User`).
- **Breaking (TypeScript).** `plugins` of `<km-editor>` and of `<km-block-builder>` is a `readonly EditorPlugin[]`, so that a read-only list (`textType.plugins`) is assigned as it is. The list read back no longer takes `push()`, `sort()` or an assignment by index, nor goes where an `EditorPlugin[]` is expected. Migration: assign a new list (`editor.plugins = [...editor.plugins, plugin]`), and copy it (`[...editor.plugins]`) where a mutable array is needed. A push into the list was not seen at once anyway: only a later change of the text type, or a new block of a builder, saw it.
- `EditorPlugin.setup()` may be `async` in TypeScript too: it returns `Dispose | void | PromiseLike<Dispose | void>`, and a thenable whose `then()` throws is reported as a rejection. Migration: a host that calls `plugin.setup()` itself (a wrapper of plugins) awaits what it returns.

### Added

- `ProviderContext`, the type of what `DataProvider.connect()` gets, exported by `k-meleon` and `k-meleon/autocomplete`.
- `plugins` in `EditorProperties` and `getEntities()` in `EditorMethods` (and so in `EditorApi`), as `<km-editor>` has them. A host that implements these interfaces itself (a test double) adds both.

### Fixed

- A `then` getter that throws, on what the `setup()` of a plugin or the `search()` of a provider returns, is an error of that setup or a failure of that provider, as a `setup()` or a `search()` that throws: the other plugins still set up (#54).

### Documentation

- A [stability policy](docs/stability.md): what is public, what is not, and what a patch, a minor and a major release may change (KM-55).
- A [migration guide from 0.5 to 0.6](docs/migration/0.6.md) (KM-55).
- The guides say that the `comment` rule and `EmbedContent` stay experimental, and that the `--ds-suggestions-*` custom properties follow the versions of dot-stash (KM-55).
- `EditorInput`, the `origin` of an `EditorUpdate`, `EditorUpdate`, `PluginContext` and `SelectionInfo` may gain members in a minor release: the [plugins guide](docs/guides/plugins.md#what-may-grow) says how a plugin and a host write for that.
- The bounds of `debounce` and `cache` of a trigger, which throw a `TypeError`, are written; `keepTrigger` of a pair says that the closing is kept too.
- The plugins guide says that a key handler returns `false` for `event.isComposing`, and lists `EditableAttribute`; the guide of text types uses `ENTITY_KIND` in its entity rule.

## [0.5.1] - 2026-12-30

A follow-up to the autocompletion release, with no new public API. `jsonSource()` works in applications that are not served over HTTP (Capacitor, Tauri, Electron), the character names of a screenplay come from the whole page in the block builder, and keys typed right after Enter in the builder go to the new block. Plugins, entities and autocompletion stay experimental.

### Changed

- `jsonSource()` accepts a URL of the page's own origin (the scheme and authority of `document.baseURI`), relative or absolute, whatever its scheme: `capacitor://localhost/`, `tauri://localhost/`, an Electron app protocol. Any other URL must still be `http:` or `https:`, and `javascript:`, `data:` and `blob:` are always refused. A `file:` URL needs the host's `fetch`, and the error says so. No request is sent for a query with `/` or `\` in the path of a URL that is not `http:` or `https:`, also when a function URL changes the query ([Autocompletion](docs/guides/autocomplete.md), [ADR 0011](docs/adr/0011-autocomplete.md), KM-46).
- `characterNames()` in a `<km-block-builder>` suggests the names of every text block of the editor's text type, in page order, blocks with no editor drawn included; outside a builder nothing changes (KM-46).
- The block builder: keys typed right after Enter, Backspace or a choice in the "/" menu go to the new block. The editor where the key was pressed stands in for it until its own editor is ready, input method compositions and text without a key included; a toolbar button pressed meanwhile does not take the keys back, and Alt+F10 waits for the new block's toolbar (KM-47, [ADR 0008](docs/adr/0008-block-builder.md)).
- The block builder: Backspace in an empty first block of a container at the top of the page removes the block and puts the caret at the start of the next one; where the container's `min` forbids the removal, only the caret moves (KM-47).
- The website: the landing page presents the whole of 0.5 (the text types with a type picker in its editor, the block builder, the autocompletion, the guides) (KM-50).

### Fixed

- The block builder: a quote keeps its citation when Enter or Backspace takes the quote away from its empty only paragraph, in one undo step (KM-47, [ADR 0009](docs/adr/0009-base-blocks.md)).
- The block builder: several lines pasted or dropped into a heading become one line, whatever the heading's text type (plain, Markdown, HTML, RTF) and the format the clipboard is read from; the rule is in the engine, for paste and drop (KM-47).
- The integration guide no longer says that `plain` has no toolbar buttons: it has undo and redo (KM-50).

### Documentation

- The HTML type collapses a double space inserted by an autocompletion as it does typed text: the guide says that `insert: 'text'` follows the whitespace rule of the text type (KM-46).
- The plugins guide says that a plugin should take Enter only while it shows something (KM-46).

## [0.5.0] - 2026-12-28

Autocompletion from linked data.

- **Plugins.** An editor runs plugins, and a host can give its own through `plugins`.
- **Linked entities.** What a plugin inserts can be a linked entity, an atom that Markdown writes `[@Léa](km:user/42)`. `getEntities()` and `readEntities()` list them.
- **Autocompletion.** `createAutocomplete()`, in the new entry point `k-meleon/autocomplete`, suggests entities or text while the user types a trigger (`@lé`). The list sits next to the caret: `<ds-suggestions>` of dot-stash 0.7.0. Ready-made sources cover a list, a JSON endpoint and the character names of a screenplay.
- **The block builder.** It takes the same plugins, and its "/" menu moves to the same list. Enter in the middle of a block now splits it.

Plugins, entities and autocompletion are experimental in 0.5.0: they may change in a minor release.

### Added

- Editor plugins: the experimental `plugins` property of `<km-editor>` (KM-40, [docs/guides/plugins.md](docs/guides/plugins.md), [ADR 0006](docs/adr/0006-plugins-and-entities.md) amendments).
  - A plugin brings commands, key bindings and input rules as data, and a `setup(context)` that runs while the rich view is shown. Its disposer runs when the plugin stops.
  - `PluginContext` gives:
    - `onUpdate`;
    - `setDecorations`: inline, block and widget decorations;
    - `onKey`, before every keymap;
    - `coordsAt`;
    - `mount`, into a top-layer overlay that stays above dialogs and popovers;
    - `apply`;
    - `setAttributes()`, an allow-list of the ARIA combobox attributes on the editable element (KM-42);
    - `canApply()` (KM-42).

    The core types gain `EditorUpdate.input` (paste, drop, cut, history or composition) and `SelectionInfo.code`, which is also in the detail of `kmSelectionChange` (KM-42).

  - Host plugins come before those of the text type. A new array of the same plugin objects, in the same order, changes nothing.
  - Bad plugin data, errors and rejected setups are refused or reported with the plugin's name, and the other plugins keep running.

- Linked entities, an `entity` atom (KM-40):
  - The Markdown and HTML types read and write it: `[@Léa](km:user/42)`, with the reserved `km:` prefix ([Markdown](docs/types/markdown.md#linked-entities)), and `<span data-km-entity="user" data-id="42">@Léa</span>` ([HTML](docs/types/html.md#linked-entities)). The other types keep the label, and a conversion reports the loss.
  - `getEntities()` of `<km-editor>` lists the entities of the content, waiting for a text type that loads (KM-43). `readEntities(type, value)` of `k-meleon` reads them from a value, in Node too.
  - Ids and labels are bounded, and C0 control characters are not valid in ids (KM-42).
  - The theme draws them with `.km-entity` and `--km-content-entity-color`, `--km-content-entity-background` and `--km-content-entity-radius`.
- `createAutocomplete()`, in the new entry point `k-meleon/autocomplete` (KM-42, [docs/guides/autocomplete.md](docs/guides/autocomplete.md), [ADR 0011](docs/adr/0011-autocomplete.md)):
  - **Triggers.** It has four kinds:
    - a prefix at the start of a word (`@`, `#`);
    - a pair (`[[` … `]]`);
    - a regular expression;
    - a textblock type.

    Each kind has its options (`kind`, `insert`, `in`, `minLength`, `maxLength`, `spaces`, `limit`, `debounce`, `cache`, `tabChooses`, `showEmpty`, `onChoose`…). Matching reads a bounded text before the caret.

  - **Providers.** `search(query, { signal, limit })` may be synchronous or return a promise.
    - Asynchronous answers are debounced (150 ms), aborted when the query changes, cached per editor (50 queries for 5 minutes) and dropped when late. "Loading" shows after 300 ms.
    - A failure is reported once. Suggestions whose id or label cannot make an entity are left out.
  - **Choosing.** Enter, Tab or a click inserts an entity or text in one undo step, also in the history of the block builder. Escape closes the list.
  - **Accessibility.** While the list shows options, the text is an ARIA combobox. The labels are translated, in French in `k-meleon/labels/fr`.
  - **Placement and theme.** The list is placed next to the caret, above a toolbar docked at the bottom of the screen. The theme draws it in light, dark and forced colors (`.km-autocomplete`, `.km-autocomplete-query`).
  - **Size.** The entry point is apart from `k-meleon`, so the main entry does not grow: 28.1 kB, 10.4 kB compressed (KM-43).

- Ready-made sources in `k-meleon/autocomplete` (KM-43):
  - `staticSource(items)`, a list in memory searched without case or accents. Label starts come first, then word starts, then `keywords`.
  - `jsonSource(options)`, a JSON endpoint, or a static file fetched once and filtered in the page (`filter`).
    - The query is always encoded and cannot change the host or the scheme, and only `http:` and `https:` are accepted.
    - The response must be a success with a JSON content type. It is read as a stream up to `maxBytes` (1 MB) within `timeout` (30 s), and parsed with `JSON.parse()`.
    - Items are read as four strings, so there is no prototype pollution. Credentials are `same-origin` by default.
    - The threat model is in ADR 0011.
  - `characterNames()`, a trigger for the character lines of the screenplay type. It suggests the characters the script has, without extensions (`(V.O.)`, `(CONT'D)`), the most frequent first, then the names the host gives.
  - `DataProvider.connect(context)`, for a provider that reads the editor it suggests in.
- In `<km-block-builder>`:
  - the experimental `plugins` property, given to the editor of every text block (KM-43);
  - `getEntities()` for the whole page, read from the value, so it includes blocks not drawn yet (KM-43);
  - while a plugin's list is open in a block, Enter, Escape and the arrows go to the list, and no "/" menu opens (KM-42).
- The settings panel of the builder labels the values of attributes with `labels` (`<type>.<attribute>.<value>`, else `<attribute>.<value>`) (KM-44).
- An Autocomplete page on the site, with mentions, pages, a screenplay and a block builder (KM-43).

### Changed

- k-meleon uses dot-stash 0.7.0, for `<ds-suggestions>` (KM-41, [dot-stash#14](https://github.com/jezoock/dot-stash/pull/14)).
  - `<km-editor>` depends on it. In the lazy build, `ds-suggestions` is a chunk of its own, loaded when a list first opens.
  - The custom-elements `km-editor` defines it with the application's runtime. That costs 6.7 kB compressed, even without autocompletion.
- The "/" menu of the block builder is a `<ds-suggestions>`, with the same keys, labels and behaviour (KM-42).
- Enter in the middle of a top-level paragraph, heading or list item of the builder splits it into two blocks of the same type, text type and attributes (a list item into two items), as one change of the history (KM-44).
  - Backspace right after a split takes it back.
  - Any other join of two text blocks merges their documents where they meet. Code blocks never join.
  - Shift-Enter in a heading does what Enter does. Lines pasted in a heading are joined with spaces.

### Fixed

- In the built package of 0.4.0, a declarative syntax or an input rule whose pattern does not compile was accepted, because the minifier removed the check (KM-40).
- A tag syntax (HTML) threw a `RangeError` on an element with very many children (KM-40).
- Backspace in the empty only block of a host container deletes the container only when its attributes are the defaults (KM-44).
- A key typed while the "/" menu redrew could choose the option of the previous filter (`/sep`, then Tab, chose Paragraph) (KM-42).

## [0.4.0] - 2026-12-25

The block builder. `<km-block-builder>` edits a page of typed blocks: headings, lists, quotes, code, separators, columns, images and blocks a host defines. Every text block is a `<km-editor>` of its own text type. Its value is still a string, the text of each block between comment delimiters, and it stays the string it was set to until the first edit. The block model behind it is published, framework-free, as `k-meleon/blocks`, with a static HTML rendering that is safe by construction. k-meleon now uses dot-stash 0.6.0. In `<km-editor>`, the selected text is a value too, which an application can read, and replace later.

### Added

- The block model, `k-meleon/blocks`, a framework-free entry point that runs in Node ([docs/blocks.md](docs/blocks.md), [ADR 0007](docs/adr/0007-block-model.md), KM-31):
  - Blocks are immutable trees of text blocks (a text type and a verbatim value), containers, leaves and opaque blocks. Opaque blocks keep the source of an unknown or misplaced block.
  - `defineBlockType()` and a registry of block types for the page.
  - Operations (`insert`, `remove`, `move`, `replace`, `setAttrs`, `setText`, `duplicate`) are applied whole or not at all. Each returns inverse operations that restore the same ids.
  - The value format is `<!-- km:name {json} -->…<!-- /km:name -->`, read in linear time and never throwing. There is also a JSON form.
  - Reading has caps: 1,024 levels, 100k blocks and 64 KiB of attributes per block. An opaque source can never forge structure (KM-31b).
- `<km-block-builder>`, the block builder ([readme](src/components/km-block-builder/readme.md), [ADR 0008](docs/adr/0008-block-builder.md), KM-32, KM-32b):
  - A `<km-editor>` for each text block, and nested lists for containers.
  - "+" before and after blocks, and a "/" menu in an empty block.
  - Keyboard navigation between blocks. Drag and drop by a handle. A block toolbar (Alt+F10) with Move up and down, "Move to…", "Transform to…" (a transform that loses content asks first), Duplicate and Delete.
  - A settings panel generated from each type's attributes, which refuses unsafe URLs. One formatting toolbar for the focused editor.
  - One undo history for the whole page (`undo()`, `redo()`, `canUndo`, `canRedo`, `kmHistoryChange`), and Enter and Backspace across blocks.
  - On phones, tools docked above the keyboard and 44 px targets.
  - The value and form contract of `<km-editor>` (`value`, `readonly`, `disabled`, `required`, `name`, reset and restore, `getDocument()` and `setDocument()`), and French texts.
- The base blocks (KM-33, [ADR 0009](docs/adr/0009-base-blocks.md)):
  - paragraph and heading (levels 1 to 6);
  - list, made of list items;
  - quote, with a citation;
  - code, with a language;
  - separator;
  - columns, 2 to 4;
  - image, with a source, alternative text, caption and size.

  The builder registers them where the page has none of those names. `allowedBlocks` restricts what it offers. Changing the number of columns never loses a block. Delete, Duplicate and Move say why when the rules refuse them.

- Image upload supplied by the host (KM-33): `upload(file, { signal })` for picked, dropped or pasted images.
  - Pending, failed and cancelled states are announced.
  - Only a URL the URL policy accepts is stored.
  - Uploads are aborted by undo, delete, lock or a new value.
  - The builder is invalid while an upload is pending (`pendingUploads`, `kmUploadChange`).
- `renderBlocksToHtml(valueOrTree, options)` (KM-33). It writes the static HTML of a value, which a host stores beside it.
  - A single allow-list writer writes every element. It escapes every text and attribute and checks every URL.
  - The source of an opaque or unknown block is never written as markup.
  - The output stays linear in the size of the value.
  - An optional theme partial styles the output.
- `registerBlockType()` for block types written outside k-meleon, which need a namespace (`acme/callout`) (KM-34, [ADR 0010](docs/adr/0010-custom-block-types.md)):
  - an optional data-only `render` (`html`, `preview`, `classes`, `orientation`), whose output goes through the same allow-list, within bounds, and falls back to the generic rendering when a renderer fails;
  - types registered late appear in open builders;
  - the guide [docs/guides/block-types.md](docs/guides/block-types.md) and the example [examples/blocks/callout.ts](examples/blocks/callout.ts).

- `getSelectedValue()` and `replaceSelection(value, { selection, select })` on `<km-editor>`: the selected text in the syntax of the text type, and a value in its place, as one undo step, at once or later: the text that was read is found where the edits took it, or the answer is `false` and nothing changes ([Integrating k-meleon](docs/integration.md#the-selected-text), [ADR 0002](docs/adr/0002-document-model-and-value.md)).
- `keepSelection` in the options of `setValue()` and `setDocument()`: the caret stays at the same place of the text.
- `infoRest` on `fence` rules of the declarative syntax: the info string split in two attributes, its first word (`info`) and the rest (KM-37, [ADR 0004](docs/adr/0004-declarative-syntax.md) amendments).
- `format: 'line'` on attributes: one line of at most 1,024 characters, without control characters (KM-37, [ADR 0003](docs/adr/0003-text-type-contract.md) amendments).

### Changed

- k-meleon uses dot-stash 0.6.0, whose `ds-sortable` adds pointer and touch drag and drop (KM-30, KM-32).
- `<km-toolbar>` leaves out undo and redo for an editor whose host keeps the history (`data-km-history="host"`), as the block builder does (KM-32b).

- The `codeBlock` of the Markdown type has an `info` attribute, so its documents (`getDocument()`) have `info: null` where a fence has no more than its language. A type made from `markdown` that replaces `codeBlock` must declare `info`, or change the fence rule. Converting a code block that has one to a type without it reports the loss `codeBlock.info` (KM-37).
- The rich view and the HTML of a copy carry the rest of an info string in `data-km-info` on the `<pre>`, which pasted HTML may set (KM-37).

### Fixed

- Markdown lists nested with tabs (`- a`, then a tab and `- b`) are read as lists, as in CommonMark, and so is all the content of an item that is indented with tabs. It was read as text or as a code block after the list, and written so once the value was edited.
- Markdown keeps the whole info string of a code fence when a value is edited (` ```js title="a" `, `~~~ {.haskell}`, non-ASCII text); the language stays one token. It writes a `~~~` fence when the info string holds a backtick (KM-37).
- A link or image whose URL has up to 8,192 characters is read and written in Markdown and in the template rules of the declarative syntax (the BBCode example's `[url=…]`), counted on the URL and not on how it is written (escapes, non-ASCII characters). A link of more than 4,096 characters was read as text, and one that a document held (from `setDocument()`, a paste, a command or another type) was dropped from `value` while the editor showed it. A longer URL is no link, and its text is kept, as in RTF, which uses the same limit, now `MAX_URL_LENGTH` of the core. Reading stays linear: a template value is found once per place, many images that share a destination no longer each read it, and what goes past 4,096 characters has a budget per source. A template value longer than its bound, at the end of a template too, is read as text, never cut to a shorter value (KM-38, [ADR 0004](docs/adr/0004-declarative-syntax.md) amendments).

## [0.3.0] - 2026-12-24

The HTML and RTF text types complete the types of the first plan. Both are built in and safe by construction: HTML keeps an allow-list of elements and attributes, and RTF reads what word processors write and writes RTF that they open with the same structure, with its own clipboard format. The language of a code block is now one token in every type, which changes what Markdown keeps of a fence's info string once a value is edited.

### Added

- The HTML text type, `k-meleon/types/html`, built in the lazy build (`type="html"`): basic HTML with the features of the Markdown type, task lists included, and underline; safe by construction, with an allow-list of elements and attributes and the URL policy of every type ([docs/types/html.md](docs/types/html.md), KM-12). Note that `value` stays the string it was set to until the first edit, as for every type.
- The RTF text type, `k-meleon/types/rtf`, built in the lazy build (`type="rtf"`): paragraphs, headings, bulleted and numbered lists, bold, italic, underline, strike, line breaks and links, read from RTF as Word, LibreOffice, TextEdit, WordPad and Google Docs write it, and written as canonical RTF. Copy writes `text/rtf` with the plain text and HTML; paste reads `text/rtf`, then HTML, then text. Pictures, objects, field instructions, hidden text and hidden destinations are never read; reading and writing are linear, and a link URL is at most 8,192 characters ([docs/types/rtf.md](docs/types/rtf.md), KM-13). As for every type, `value` stays the string it was set to until the first edit.
- `checkbox` on `tag` block rules of the declarative syntax (KM-12, [ADR 0004](docs/adr/0004-declarative-syntax.md) amendments).
- `format: 'token'` on attributes, for a value that a rendering puts in a class (KM-12, [ADR 0003](docs/adr/0003-text-type-contract.md) amendments).

### Changed

- In HTML, the syntax engine drops `applet`, `datalist`, `frameset`, `noembed`, `noframes`, `optgroup`, `option`, `plaintext` and `xmp` with their content, and its own parser (where there is no `DOMParser`) follows the browser on broken markup, comments, raw text, attribute values and character references (KM-12).
- Pasted HTML that a type reads with its HTML syntax is cleaned first, and the bold, italic, strikethrough and underline of word processors become their tags (KM-12).

### Fixed

- The language of a code block is one token in every type, Markdown included: a document, a paste or a drop could put any classes in the page, the value and the copy. The rest of a fence's info string (` ```js title=a `) is no longer kept once a Markdown value is edited (KM-12).
- An ordered list given a start out of bounds by `setDocument()` is written in HTML with the number the rich view shows (KM-12).

## [0.2.1] - 2026-12-23

A follow-up to the screenplay release. Markdown keeps what it reads: soft line breaks, loose lists, email autolinks and GFM task lists with checkboxes. The screenplay gets its finishing touches for copy, paste, capitals and pages. The editor answers about fifteen times faster on a large Markdown document, and the browser tests run in Firefox and WebKit as well as Chromium.

### Added

- Markdown reads and writes GFM task lists, `- [ ]` and `- [x]`: a checkbox in the rich view, checked by a click or `Mod-Alt-Enter`, a `task-list-item` command (`Mod-Shift-9`, in the block type menu), and the checkboxes in copied and pasted HTML ([docs/types/markdown.md](docs/types/markdown.md#task-lists), KM-26). A `checked` attribute on the standard `listItem`, the `toggleAttr` operation, `setWrapper` input rules and `checkbox` on `prefix` syntax rules, which any text type can use.
- Markdown reads email autolinks, `<name@example.com>`, as `mailto:` links and writes them back so; the declarative syntax takes `textPrefix` on a mark rule with `textAttr`, which now also writes (KM-26).
- A `tight` attribute on the standard lists, and `container.tightness` in the declarative syntax (KM-26, [ADR 0004](docs/adr/0004-declarative-syntax.md) amendments).
- A standard `softBreak` inline atom, and `whitespace.softBreak: { atom }` in the declarative syntax, which any text type can use (KM-26, [ADR 0004](docs/adr/0004-declarative-syntax.md) amendments).
- `ClipboardSpec.plainWithinBlock`, `pasteIntoEmpty` and `keepsCase` for text types ([ADR 0003](docs/adr/0003-text-type-contract.md), amendments of KM-25).
- The browser tests run in Firefox and WebKit too, one CI job for each engine, and locally with `KM_BROWSERS`; the emulated iPhone of the examples runs in WebKit (KM-27).

### Changed

- Markdown keeps loose lists loose: a list with blank lines between its items is written with them, and the rich view spaces its items apart (KM-26).
- Markdown keeps soft line breaks: a paragraph wrapped over several lines stays wrapped after an edit, the rich view shows its lines with a faint mark, and a soft break is a space in copied HTML and converted documents ([docs/types/markdown.md](docs/types/markdown.md#soft-line-breaks), KM-26). A value read from Markdown now holds `softBreak` atoms where it held spaces.
- Automatic capitals (`behaviors.uppercase`) apply to what the user writes, by typing or pasting, and to a block the user turns into one: the text that `apply()` or a command inserts keeps its case (KM-25).
- Screenplay: the `lyrics` block has an attribute `inSpeech` (default `true`); lyrics with `inSpeech: false` that end a speech are written after a blank line, and printed apart from it (KM-25).
- Faster: a keystroke in a large document writes the value again only for the blocks the edit changed (types of the declarative syntax without a codec: Markdown, plain text), about 15 times faster on a document of 330 KB; the declarative syntax reads and writes about twice as fast (the inline writer compares compact signatures, scans text between delimiters by a lookup table, and skips block rules that cannot start at a line); the same values and documents as before ([docs/performance.md](docs/performance.md), `npm run bench`, KM-29).
- The growth tests time the two sizes in turn, and their timeouts are 20 s (KM-29).

### Fixed

- Screenplay: copying a part of a line no longer puts the forcing mark (`.`, `@`, `>`, `!`, `~`) in the plain text (KM-25).
- Screenplay: pasting into an empty character cue, parenthetical or dialogue no longer replaces the block with action or with another element (KM-25).
- Screenplay: wide characters (CJK, fullwidth, emoji) no longer run past the printed line, and a grapheme cluster is not cut (KM-25).
- Screenplay: a transition no longer starts a printed page (KM-25).
- Screenplay: the blank line between a speech and the lyrics that follow it is no longer lost (KM-25).

## [0.2.0] - 2026-12-22

The screenplay release. The `screenplay` text type edits Fountain like screenwriting software and prints on A4 or US Letter with the layout of the trade. A French label table, an exact caret between the rich view and the source view, and links without a selection consolidate V1.

### Added

- The `screenplay` text type (`k-meleon/types/screenplay`, built in in the lazy build): a screenplay whose value is Fountain, with the Enter and Tab flow of screenwriting software, automatic capitals, an element picker, and Escape then Tab to leave the editor ([docs/types/screenplay.md](docs/types/screenplay.md)).
- Full Fountain in the `screenplay` type (KM-21): title page, notes, boneyard, sections, synopses, page breaks, lyrics, centered text, dual dialogue and scene numbers, each an element or a mark of the editor, with its styling, commands and keys.
- Printing a screenplay on A4 or US Letter (KM-21): a deterministic paginator with the metrics of the trade, `(MORE)` and `(CONT'D)`, scene numbers, the title page; `print()` and `printLayout()` on `<km-editor>`, a "Print…" menu, and `TextType.print` for any text type ([ADR 0003](docs/adr/0003-text-type-contract.md), amendments of KM-21).
- Courier Prime with an optional stylesheet, `k-meleon/fonts/courier-prime.css`.
- The engine implements `behaviors.blockFlow` and `behaviors.uppercase` of a text type; input rules take `keep` and `atEnd`, and a `setBlock` rule may make a leaf block.
- `PromptField.from` may read its value from the current block, and `CommandSpec.keepsContent` keeps the button of a command that changes nothing (print) available in a read-only editor and in the source view.
- A French label table, `k-meleon/labels/fr` (`editor.labels = fr`), an entry point of its own, for the standard vocabulary, the editor's messages and the built-in types; the guide [docs/guides/localization.md](docs/guides/localization.md) says how labels resolve and how to write another language (KM-24).
- A link without a selection (KM-24): the `link` command is available at a caret, its dialog also asks for the text (the URL by default) and inserts a linked text; `addMark` takes `insert`, and a prompt field `atCaretOutside` ([ADR 0003](docs/adr/0003-text-type-contract.md) amendments).
- `Alt-Shift-k` runs `unlink` in Markdown and in the BBCode and wiki examples, and the tooltip of its button shows it (KM-24).
- The BBCode example reads and writes escaped tags: `\[b]` is the text `[b]` (KM-24).

### Changed

- `defineTextType()` also copies and freezes the arrays and plain objects of `codec`, `plugins` and `highlight`, so that nothing that was checked can change; state that changes belongs in a closure or an instance of a class (KM-24).
- `exec('link', { href })` with a caret outside a link inserts the URL as a linked text, where it returned `false` (KM-24).
- A `mode="source"` refused by a type without a source view emits `kmModeChange`, with `mode` and `previousMode` both `rich`, so that a host that mirrors `mode` stays in sync (KM-24).

### Fixed

- Switching between the rich view and the source view keeps the caret at the same place of the text, in marks, links, after escapes and list or heading prefixes, and among repeated words; at the start of a heading or list item, it now goes after the prefix (KM-24).
- Screenplay: a character cue that ended in escaped text could be written differently at each save; Enter with a selection, or at the start of a block, could put action between a character and its dialogue.

## [0.1.0] - 2026-12-21

First release. `<km-editor>` and `<km-toolbar>` are custom elements that edit plain text and Markdown, with a source view, conversion between text types and the clipboard. `defineTextType()` lets an application write its own text types, and the website presents them with a live playground.

### Added

- The release workflow (KM-16, `.github/workflows/release.yml`): a tag `v<version>` checks that it matches `package.json`, builds and tests the package, checks the archive installed by its address (`scripts/check-package.mjs`) and attaches `k-meleon-<version>.tgz` to the GitHub release, with its section of this changelog as the notes (`scripts/release-notes.mjs`).
- Writing text types (KM-15): `defineTextType()` (exported by `k-meleon`) checks a whole definition (name, schema, syntax, commands, toolbar, key bindings, prompts, input rules, `sourceView`), reports every problem at once (`TextTypeDefinitionError` and its `issues`, exported) and returns it frozen; in TypeScript a misspelled command, mark or block name is a compile error. The guide [docs/guides/custom-text-types.md](docs/guides/custom-text-types.md), and two example types with their tests in `examples/text-types/`, BBCode and a wiki syntax, also offered in the playground of the website.
- The source view, conversion between text types and the clipboard (KM-14, [ADR 0002](docs/adr/0002-document-model-and-value.md) and [0003](docs/adr/0003-text-type-contract.md) amendments). `mode="source"` (a reflected attribute and property) and the `toggle-source` command show the value as plain text, edited as typed, in a second engine of the editor (so IME, placeholder, `readonly`/`disabled`, forms and `kmInput`/`kmChange` work as in the rich view; monospace, `km-editor--source`, themed); going back reads the source as one undo step of the rich history, with the caret kept after the same words, and `kmModeChange` tells the host. `plain` has no source view (`TextType.sourceView: false`). The toolbar button is pressed in the source view and the others are unavailable.
- `convertTo(type, { dryRun, confirm, emit })` (KM-14): maps the content into another text type and resolves a `ConversionReport` (the losses by name, count and fallback, `lossless`, `applied`); a dry run changes and emits nothing, applying emits `kmTypeChange` (with the report) and `kmInput`, restarts the history, and an unknown or failing type rejects with a `ConversionError` (exported). `{ confirm: true }` asks first when content would be lost, in the dialog of the prompts (`kmPrompt` with `command: 'convert'` and `detail.conversion`, which the host can replace) with localized labels (`convertTo`, `convertLoss`, `convert`…); Cancel converts nothing. The editor has no "Convert to…" control: the readme shows how a host builds one.
- Clipboard (KM-14): copy and cut write `text/plain` as the type's source and `text/html` from the rich view, cleaned to the safe elements and attributes (no `on*`, unsafe URLs, class, style or attribute of the engine; the attributes kept are listed in [ADR 0003](docs/adr/0003-text-type-contract.md), amendments of KM-14); in the source view, plain text only. Cross-type paste (Markdown to plain, plain to Markdown, Markdown to Markdown) follows `clipboard.read`, with browser tests. RTF is out of scope.
- The website (KM-18, `site/`, `npm run build:site`, `npm run test:site`): a landing page (features, text types, integration, links), a live playground (the script tag integration: `<km-editor toolbar>` with a type switch, `readonly`, `disabled` and dark mode toggles, the value and the events, and a form that shows form association) and the integration examples built with a relative base path (`node scripts/examples.mjs --site`, into `dist-site/`). The workflow `.github/workflows/pages.yml` builds and smoke-tests it on pull requests, and deploys it to GitHub Pages on pushes to `main` (the repository needs Settings > Pages > Source: GitHub Actions).
- Command prompts and the link dialog (KM-17, [ADR 0003](docs/adr/0003-text-type-contract.md) amendments): a command declares the arguments it asks the user for (`CommandSpec.prompt`: fields with a name, a label key, a kind `url` or `text`, `required` and `from`, the mark the current value is read from; and an optional `remove` command). Run from the interface (`runCommand()`, a toolbar button, a key binding) without them, it opens a prompt: the cancelable `kmPrompt` event (`PromptDetail`: the fields with their values, `apply()`, `remove()`, `cancel()`) lets the host answer, else `<km-editor>` shows its own dialog (light DOM, `role="dialog"`, labelled fields, Enter applies, Escape cancels and gives the focus back, anchored at the selection inside the visual viewport, 44 px targets, themed light and dark). A URL that `isSafeUrl()` refuses shows an error and is not applied; applying is one undo step. It works from the toolbar, from `Mod-k` and without any toolbar. The Markdown `link` command uses it, edits the link under the selection or the caret, and comes with `unlink` and `Mod-k`.
- The `runCommand()` method of `<km-editor>`, the `extend` option of the `addMark` and `removeMark` operations (the whole mark around a caret), and the labels `url`, `title`, `apply`, `cancel`, `removeLink`, `required` and `urlInvalid` (KM-17).
- The toolbar of `plain` has undo and redo, with their key bindings (KM-17).
- `KmEditorCustomEvent` is exported by `k-meleon` (KM-17); `npm run check:build` checks the built declarations.
- `<km-toolbar dock="keyboard">` (KM-17): on a touch screen, while the editor, its toolbar or its prompt has the focus, the toolbar is fixed to the bottom of the visual viewport (`window.visualViewport`), above the on-screen keyboard, and keeps its room in the page; without `visualViewport` nothing breaks.
- The menus of `<km-toolbar>` are placed within `visualViewport` (above an on-screen keyboard), docked or not (KM-17). A prompt the host answers later applies to the selection it was opened on, mapped through the edits since.
- Link color of the dark theme (KM-17): a mix of dot-stash's primary tints with at least 5:1 on the darkest surface and on code, where the color was nearly the one of the text; the theme test checks the contrast of the links on every surface, in both modes.
- The Markdown text type (KM-11, `src/types/markdown/`, `k-meleon/types/markdown`, a built-in type of the lazy build): CommonMark (ATX and setext headings, paragraphs, hard breaks, emphasis and strong, inline code, links and autolinks, images, nested lists, quotes with lazy lines, fenced and indented code, thematic breaks, escapes, character references) and GFM strikethrough, as data. Raw HTML, reference links, tables and task lists are read as text and written back. The page [docs/types/markdown.md](docs/types/markdown.md) lists what is supported. A differential test reads about 390 examples of the specification with commonmark.js (a dev dependency, never imported from `src/`) and k-meleon and compares them; the deliberate differences are listed with a reason.
- Capabilities of the syntax engine (KM-11, [ADR 0004](docs/adr/0004-declarative-syntax.md)): `readOnly` rules, the `underline`, `line` and `indent` block rules, `indentToContent`, `lazy`, `interrupt`, `closing` and `container.byForm` on `prefix` rules, `Separator.tight`, per-form `patterns` and write-the-first-form-that-fits for templates, `textAttr`, `escapes.read` and `escapes.entities`, `whitespace.trimLines`.
- Input rules (KM-11): the `inputRules` of a type and the rules marked `inputRule: true` in its syntax convert while typing in the rich view (`## `, `- `, `1. `, `> `, a code fence then Enter or a space, `**bold**`, `*em*`, `~~strike~~`). Backspace right after undoes the conversion, a conversion is one undo step, nothing converts in code, and the rules follow the type. `InputRule.trigger` (`'text'` or `'enter'`).
- Paste (KM-11): HTML from other sites, Google Docs and Word is fitted to the schema (styles that mean a mark, Word's lists, unknown elements keep their text), plain text is read as the type's source, text pasted in a code block is inserted as it is, and a safe URL pasted over selected text makes a link.
- URL safety and safe rendering (KM-11, [ADR 0003](docs/adr/0003-text-type-contract.md)): `AttrSpec.format: 'url'` and `isSafeUrl()` (exported by `k-meleon`); a link or an image with a URL that is not safe is dropped and its text kept, wherever it comes from (a value, HTML paste, `setDocument()`, an operation, a command) and again when rendering. A render spec cannot render a script, a frame or a form (the type fails to load: `kmError` `type-load-failed`), a tag filled from attributes must be a safe element, and `on*`, `srcdoc`, `formaction`, unsafe URLs and a style filled from an attribute are never rendered.
- Follow-up fixes of KM-11 (review): reading and writing Markdown stay linear on 200 KB adversarial inputs (lazy lines, whitespace, blank lines, hard breaks, nested links and images; `test/markdown/performance.spec.ts` is the guard); a fixed render tag must be an element name; URL safety reads zero-padded character references and keeps `see notes: x` relative; an ordered list starts at an integer from 0 to 999999999 (read, pasted and written); link text that starts with a bracket, `&amp;` in a URL, title or info string, and a horizontal rule that starts a list item are written so that they read back (`LineBlockRule.alternatives`); autolinks are read for safe schemes only (`<irc://x>` stays text); block input rules accept the no-break space Chrome types, and an underscore does not close emphasis before a word character (`InputRule.notFollowedBy`). a pasted ordered list into an empty paragraph stays ordered (lists are `defining`). `docs/types/markdown.md` lists what does not round-trip.
- The Stencil scaffold (KM-01): the package (`k-meleon`, `km-` tag prefix) built with Stencil and based on [dot-stash](https://github.com/jezoock/dot-stash) (a dependency, installed from its release archive), with the lazy build, the standalone custom elements (`k-meleon/components/<tag>.js`) and a dev page.
- A placeholder `<km-editor>` component (light DOM, a `value` property), and `src/core/`, the framework-agnostic TypeScript the components build on.
- Tests: Vitest unit tests (Stencil's simulated DOM) and browser tests (Chromium, Playwright).
- ESLint, Prettier and Stylelint, and a CI workflow (build, format, lint, type-check, unit and browser tests).
- The architecture (KM-02): [docs/architecture.md](docs/architecture.md) and six decision records in [docs/adr/](docs/adr/README.md).
- The contracts of the core, as TypeScript types exported by `k-meleon` (KM-02): the document model (`KmDocument`), the standard vocabulary, the text type contract (`TextType`: schema, declarative `SyntaxDefinition`, codec, commands, key bindings, input rules, toolbar, clipboard, behaviours, highlighting, plugins), the editor context and plugins (`EditorPlugin`), the registry (`TextTypeRegistry`), the API and events of `<km-editor>` (`EditorApi`, `EditorEventMap`), and experimental autocompletion shapes; `CORE_COMMAND_IDS`. ESLint rules keep the core and the text types free of Stencil and ProseMirror.
- The editor core (KM-03): `<km-editor>` edits plain text with ProseMirror (a dependency, bundled in the component), behind an adapter (`src/engine/`) that compiles a text type's schema, converts documents, runs the commands and edit operations, and owns the view. `value` (the string it was set to until the first edit, then the canonical form), `type` (`plain` only: another name emits `kmError`), `getValue()`/`setValue()`, `getDocument()`/`setDocument()` (with `emit` and `addToHistory` options), `exec()`/`canExec()` (`undo`, `redo`, `select-all`), `undo()`/`redo()`, `setFocus()`; the `kmInput` and `kmError` events; undo history and key bindings (Mod-Z, Mod-Shift-Z, Mod-Y, Mod-A, Enter, Backspace); paste of rich content as text. The editor keeps its content when it is moved in the document or rendered again.
- The `plain` text type (`src/types/plain/`), data only, and the first layer of the declarative syntax engine (`src/core/format.ts`): the default block and the block separator, line ends read in any form.
- The host integration of `<km-editor>` (KM-04). Forms: it is a form-associated custom element (`ElementInternals`) with `name`, `required` (`valueMissing`, anchored to the editable element; `labels.valueMissing` overrides the message), `readonly`, `disabled` (also from a disabled `<fieldset>`; a disabled editor is not submitted) and `placeholder` (drawn by a decoration, not part of the value); `validity`, `validationMessage`, `willValidate`, `checkValidity()` and `reportValidity()`; a form reset gives back the value set before the first change by the user, and the browser can restore the value (`formStateRestoreCallback`). The classes `--disabled`, `--readonly`, `--invalid`, `--empty` and the custom state `:state(user-invalid)`. Events: `kmChange` (the focus leaves with another value, once per focus), `kmFocus`, `kmBlur`, `kmSelectionChange`. Accessibility: the editable element is a `textbox` with `aria-multiline`, `aria-readonly`, `aria-disabled`, `aria-required`, `aria-invalid` and `aria-placeholder`, named by `label` or by a `<label>`; the element delegates its focus to it.
- The contract of the editor (`src/core/editor.ts`, KM-04): `labels` and the read-only `validity`, `validationMessage`, `willValidate` properties, and the `checkValidity()` and `reportValidity()` methods; `EditorLabels`.
- Browser tests read the accessibility tree of Chromium (Chrome DevTools Protocol) (KM-04).
- The registry of text types (KM-05): `registerTextType()` (exported by `k-meleon`) registers a text type as an object, or as a lazy loader (`registerTextType('markdown', () => import('k-meleon/types/markdown'))`), loaded when an editor first uses it, once for the page, and loaded again after a failure. Names are kebab-case, a name registered again is replaced, `plain` is always there and cannot be replaced. The registry of the page lives on `globalThis` (under a versioned key; a value that is not a registry is replaced, with a warning), shared by every bundle of the package. `createTextTypeRegistry()` and `resolveTextType()` in the core.
- `<km-editor>` takes its `type` from the registry (KM-05): a lazy type loads on demand (the editor shows its value as the type it has reads it meanwhile: `--loading`, `aria-busy`), an unknown type or a failed load emits `kmError` (`type-unknown`, `type-load-failed`) and the editor keeps the type it has (`plain` at the start), without `kmTypeChange`. Changing `type` on a live editor reads the current value in the new syntax, starts the undo history again, and emits the new `kmTypeChange` event, without `kmInput` or `kmChange`; the form value and validity follow.
- One entry point per text type, `k-meleon/types/<name>` (KM-05), built into `dist/text-types/` with Vite's library mode by `npm run build` (`scripts/build-text-types.mjs`), with declarations. Importing a type registers nothing. `npm run check:build` (in CI) imports each entry in Node ESM, as a consumer does (through `node_modules`), and checks that a type imports nothing but `k-meleon`.
- The lazy build pre-registers its built-in text types as lazy loaders (KM-05, `src/built-in-types.ts`, run by the Stencil global script); the standalone custom elements (`includeGlobalScripts: false`) pre-register nothing. Only `plain` exists yet.
- `<km-toolbar>` (KM-07): the toolbar of an editor, generated from the `toolbar` of the active text type with its commands and key bindings. Connect it with `for="<id>"` (the editor may come later, or be replaced) or the `editor` property, or let `<km-editor toolbar>` render it. It follows `kmTypeChange`, the selection and content, `readonly`, `disabled` and `mode`; a click runs the command and keeps the focus in the editor. WAI-ARIA toolbar pattern (roving tabindex, arrow keys, Home and End, mirrored in right-to-left; `aria-pressed`, `aria-disabled` and focusable unavailable buttons, `aria-keyshortcuts`, tooltip with the key binding; Alt+F10 in the editor, Escape back), a menu button for `display: 'menu'` groups, groups and separators. Labels are label keys resolved from `labels` (toolbar, editor), the text type, then the standard vocabulary in English. Icons are dot-stash's text editing icons and `link`, drawn with its SCSS engine; a button without a known icon shows its label. A mobile layout (`layout`, auto from `(pointer: coarse)` or a narrow toolbar): one row that scrolls, 44 px targets, menus that fit the viewport. Structural styles only (`--km-toolbar-*`); the theme is KM-08.
- The contract of the editor (`src/core/editor.ts`, KM-07): the `toolbar` property, the `getCommandStates()` and `getToolbar()` methods (`CommandState`, `ToolbarSpec`), and `EditorLabels` now carries the label keys of the text types and `toolbar`. The engine evaluates state queries: `isActive` (and the default of a single toggle operation) gives a command's pressed state, and a state query as `isEnabled` decides `canExec()` and `exec()`.
- The editable element of `<km-editor>` has an id (`km-editor-<n>-content`).
- The theme (KM-08): `scss/themes/default/` (SCSS, shipped in the package) compiled to `dist/css/k-meleon.css` by `npm run build:css`, built on the SCSS engine of dot-stash. It sets the `--km-*` properties of `<km-editor>` and `<km-toolbar>` and the look of the content (paragraphs, headings, lists, blockquote, code, links, rules, images, marks) from the tokens of dot-stash, and writes the tokens it reads (`:where(:root)`, no specificity), so it works with or without the theme of dot-stash. Light and dark: `prefers-color-scheme`, or `.km-theme-light` / `.km-theme-dark` on an ancestor; `color-scheme` is set, `forced-colors` respected. A Vitest check of the WCAG AA contrast of its colors, a dev page with a light/dark switch, and the `styles` test project.
- The integration kit (KM-09): [docs/integration.md](docs/integration.md) (install from a release archive, entry points, text types, theme, forms, events and properties in React 19, Vue 3 and Angular, server-side rendering, Content Security Policy, Capacitor, Electron and Tauri) and one runnable example per target in [examples/](examples/README.md) (plain HTML, Vite, React 19, Vue 3, Angular), each installing the archive of `npm pack`. `npm run examples` builds, packs and builds them; `npm run test:examples` opens them in Chromium under device emulation (a phone and a desktop); a CI job runs both.
- The declarative syntax engine (KM-10, `src/core/syntax/`): reads and writes any `SyntaxDefinition` (prefix, fence, tag, template, delimiter and comment rules; escapes; separators; the document wrapper; the whitespace policy; HTML through `DOMParser` in a browser and a tolerant parser elsewhere, XML), with nesting, the first form written and the alternatives read, escaping only where needed (checked by reading back), and reading that never throws and stays linear. A definition it cannot honour throws a `SyntaxDefinitionError` naming the type, the rule and the reason; `<km-editor>` emits it as `kmError` `type-load-failed` and keeps its type. `CodecContext.syntax` uses it. Embedded documents of another type are read through the registry (8 levels deep at most; deeper, or of a type whose syntax it cannot honour, as text). Writing never throws, at any depth, and drops a mark it cannot write where it is, never its text. Tests: round trips of the fixture types, generated documents, adversarial input, performance.
- The edit operations (KM-10): `toggleMark`, `addMark`, `removeMark` (with attributes and arguments; at a caret, for what is typed next), `setBlock`, `toggleBlock` (back to the default block; a code block's line ends and hard breaks become one another), `toggleWrap` (lists and blockquotes; a list of the other kind changes kind), `lift`, `sink` and `setAttrs`. Commands as functions get an `EditorContext` (`apply()`, `exec()`, `canExec()`, `is()`, `textBefore()`, `textBetween()`, `getDocument()`, `selection`, `host`), and `isActive`/`isEnabled` may be functions. Every command is one undo step. Enter in a list item starts a new item.

### Changed

- Text types are validated when registered or loaded (KM-15, [ADR 0003](docs/adr/0003-text-type-contract.md) amendments): `registerTextType()` throws a `TextTypeDefinitionError` for an object with problems, which it used to accept, and a lazy type with problems fails to load (`type-load-failed`).
- `exec('toggle-source')` no longer rejects: it runs when the type has a source view, else resolves `false`; `NotSupportedError` is removed from `src/core/format.ts` (KM-14).
- The `type` property reflects, as `mode` does (KM-14).
- The `plain` text type writes `text/plain` only on copy (KM-14).
- The Markdown `link` command sets the link (it replaces the one that is there) instead of toggling it, and its button is available where a link could be made (KM-17); `canExec()` of a command with a `prompt` tells whether it could run with values. The editor refreshes its toolbars after a change from code that emits nothing (`setValue()`, `value`, `setDocument()`, a form reset), with an internal signal: the public `kmInput` and `kmChange` are unchanged (KM-17).
- `value` is read and written by the syntax engine for every type with a `syntax` (KM-10), as is the clipboard; a code block holds raw text (no atoms). `canExec()`, `exec()` and `getCommandStates()` evaluate `isEnabled` and `isActive` functions; `canExec()` and `getCommandStates()` never throw, and only `toggle-source` is still not supported (KM-10).
- `kmError` of an unknown text type now says it is "not registered" (KM-05).
- dot-stash 0.4.0 (KM-07): the text editing icons; the component stylesheets load its SCSS engine (`node_modules` is a load path of the Sass plugin). The icon names of the fixture text types are those of the set.
- `canExec()` and `exec()` read a state query given as `isEnabled` (they threw "not supported"); an `isEnabled` function still throws (KM-07).
- CI: the Chromium of the browser tests is cached (`~/.cache/ms-playwright`, by version of Playwright), and its installation, with the system dependencies, is tried again (four attempts, with a pause) when the runner's package sources fail; it still fails the job when the last attempt fails (KM-04).
- The six open questions of the decision records were decided by the owner on 2026-12-15, as recommended (KM-03): their sections are now **Decided questions**.

### Fixed

- Long toolbar button labels no longer widen the page on narrow screens (KM-15).
- The performance tests check how time grows with the input instead of budgets in milliseconds, which failed on slow CI machines (KM-15).

[Unreleased]: https://github.com/jezoock/k-meleon/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/jezoock/k-meleon/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/jezoock/k-meleon/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/jezoock/k-meleon/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/jezoock/k-meleon/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/jezoock/k-meleon/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/jezoock/k-meleon/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/jezoock/k-meleon/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/jezoock/k-meleon/releases/tag/v0.1.0

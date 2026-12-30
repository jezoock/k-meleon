# Architecture

How k-meleon is built: its layers, how content flows through them, and where each later feature plugs in. The decisions behind it are in [the decision records](adr/README.md); the contracts themselves, as TypeScript, are in [`src/core/`](../src/core/index.ts).

## Goals

1. **Embeddable**: `<km-editor>` is a custom element, used from plain HTML, a bundler or any framework, on mobile and desktop. It is a form field (`name`, `value`, `required`), with DOM events.
2. **Plain text first**: the core only knows `plain`. Every other kind of text is a _text type_, a plugin loaded when an editor uses it.
3. **One model, several syntaxes**: every text type edits the same kind of document (blocks, marks, inline atoms). A type says what it allows and how it is written.
4. **Declarative syntax**: a type describes its syntax as data (delimiters, tags, line prefixes…) that one generic engine reads and writes, so integrators can write their own type without code. Code is the exception, for what data cannot say.
5. **Engine-independent**: the editing engine (ProseMirror) is an implementation detail, never part of the public API.

## Layers

```mermaid
flowchart TB
  app["Host application<br/>(HTML, React, Vue, Angular…)"]
  components["src/components/<br/>Stencil: km-editor, km-toolbar, km-block-builder"]
  engine["src/engine/<br/>ProseMirror adapter"]
  types["src/types/&lt;name&gt;/<br/>text types: markdown, html, rtf…"]
  core["src/core/<br/>contracts, registry, syntax engine, conversion"]
  pm[("ProseMirror")]
  ds[("dot-stash")]
  app --> components
  app -. registers .-> types
  components --> engine
  components --> core
  components --> ds
  engine --> core
  engine --> pm
  types --> core
```

| Folder              | Holds                                                                                                                   | May import                            | From  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----- |
| `src/core/`         | The contracts (this task), then the registry, the syntax engine, document helpers, conversion. Framework-agnostic code. | no other layer, no framework          | KM-02 |
| `src/core/blocks/`  | The block model of the builder: block types, the tree, its operations, its value and JSON. Its own entry point.         | `src/core/`                           | KM-31 |
| `src/types/<name>/` | One text type per folder, mostly data. Each is its own entry point, `k-meleon/types/<name>`.                            | `src/core/`                           | KM-03 |
| `src/engine/`       | The ProseMirror adapter: compiles a text type into a schema, parser rules, key maps and plugins; implements contexts.   | `src/core/`, ProseMirror              | KM-03 |
| `src/components/`   | The custom elements: form association, events, toolbar, themes (dot-stash).                                             | `src/core/`, `src/engine/`, dot-stash | KM-01 |

The rules are checked by ESLint (`no-restricted-imports` in `eslint.config.mjs`): the core and the text types import neither Stencil, nor ProseMirror, nor the engine or the components; the components do not import ProseMirror. So the core and the types can be tested in Node, and the engine can be replaced without touching a text type ([ADR 0001](adr/0001-engine-encapsulation.md)).

## Concepts

| Concept    | What it is                                                                                                                                                       | Contract                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Document   | JSON: a `doc` of blocks; blocks hold blocks or inline content; text carries marks; inline atoms (hard break, entity) are leaves. Shaped like ProseMirror's JSON. | `KmDocument` (`document.ts`)                |
| Vocabulary | The node and mark names with a shared meaning (`paragraph`, `heading`, `bold`, `link`, `entity`…), which conversion, rendering and commands rely on.             | `StandardBlocks`… (`vocabulary.ts`)         |
| Text type  | A kind of text: its schema, its format (syntax and/or codec), its commands, keys, toolbar, behaviours, plugins.                                                  | `TextType` (`text-type.ts`)                 |
| Schema     | What a type allows: blocks, marks, atoms, their attributes and nesting (content expressions).                                                                    | `TextTypeSchema` (`schema.ts`)              |
| Syntax     | How a type is written, as rules (prefix, fence, tag, template, delimiter, comment), escapes and whitespace policy.                                               | `SyntaxDefinition` (`syntax.ts`)            |
| Codec      | Code that reads and/or writes a format the syntax cannot describe (Fountain, real-world RTF).                                                                    | `TextCodec` (`text-type.ts`)                |
| Command    | A named action (`bold`, `heading-2`): edit operations as data, or a function; with `isActive`/`isEnabled`.                                                       | `CommandSpec` (`commands.ts`)               |
| Context    | What commands and plugins see of an editor: selection, text around the caret, `apply(operations)`, `exec()`.                                                     | `EditorContext` (`context.ts`)              |
| Plugin     | Behaviour that data cannot describe: listens to updates, decorates, handles keys, mounts UI.                                                                     | `EditorPlugin` (`plugin.ts`)                |
| Registry   | The text types of a page, as objects or lazy loaders.                                                                                                            | `TextTypeRegistry` (`registry.ts`)          |
| Editor API | Properties, methods and events of `<km-editor>`.                                                                                                                 | `EditorApi`, `EditorEventMap` (`editor.ts`) |
| Block      | A block of the builder (V3): text of a text type, a container, a leaf or an opaque block; typed by a block type, in a tree that operations change.               | `Block`, `BlockType` (`blocks/types.ts`)    |

## Data flow

`value` is a string in the syntax of the active type; the document is the editor's internal truth ([ADR 0002](adr/0002-document-model-and-value.md)).

```mermaid
sequenceDiagram
  participant App as Host application
  participant El as km-editor
  participant Reg as Registry
  participant Syn as Syntax engine / codec
  participant Eng as Engine adapter
  App->>El: type="markdown", value="# Hi"
  El->>Reg: load("markdown")
  Reg-->>El: TextType (loaded once)
  El->>Eng: compile(type) (cached per type)
  El->>Syn: parse("# Hi")
  Syn-->>El: KmDocument
  El->>Eng: set document
  Note over Eng: the user types
  Eng-->>El: document changed
  El-->>App: kmInput { value } (serialized when read)
  Note over El: focus leaves, value differs
  El-->>App: kmChange { value }
```

- **In**: setting `value` (or `setValue()`) parses the string with the type's codec or syntax into a `KmDocument`, which the adapter turns into the engine's state. `setDocument()` skips the parse. Text that no rule matches is never lost: it becomes text of the default block.
- **Out**: each user change emits `kmInput`; `value`, `getValue()` and `detail.value` serialize the document when read (cached per document version), so a keystroke does not pay for serialization nobody reads. `kmChange` follows when the user commits, like a native `change`.
- **The selection**: `getSelectedValue()` writes a part of the document as `value` is written, and `replaceSelection()` reads a value in the place of a part (`src/engine/selected-value.ts`), now or later: the engine keeps the range that was read, maps it through each edit, and compares what it holds ([ADR 0002](adr/0002-document-model-and-value.md)).
- **Commands** run through the same path: `exec('bold')` runs the command's operations as one transaction (one undo step). A command as a function gets an `EditorContext` over that transaction: its `apply()` and `exec()` calls add to it, and the command is still one undo step, or nothing when it returns `false`. After the function returns, a context it kept acts on the editor itself (an edit after a dialog is an undo step of its own). `isActive` and `isEnabled` may be state queries or functions of a context, which reads a copy of the state and never edits. `getCommandStates()` and `canExec()` run a command's operations on a copy, but never its function (it could open a dialog at each move of the caret): a command function can run unless its `isEnabled` says otherwise. They never throw (an error is `false`). A command can declare the arguments it asks the user for (`prompt`, ADR 0003 amendments of KM-17): run from the interface (`runCommand()`, a toolbar button, a key binding) without them, it opens a prompt (`kmPrompt`, else the editor's dialog) whose Apply runs `exec()` with the values; the engine only says what to ask (`promptRequest()`), the component draws it.

## Text types: registration and loading

With the registry that KM-05 implements (`TextTypeRegistry`):

```js
import { registerTextType } from 'k-meleon';

// Lazy: the module loads when an editor first uses the type.
registerTextType('markdown', () => import('k-meleon/types/markdown'));

// Or eager, with the object.
import { bbcode } from './my-types/bbcode.js';
registerTextType(bbcode);
```

```html
<km-editor type="markdown" name="body" value="# Hello"></km-editor>
```

A type is written with `defineTextType()` ([guide](guides/custom-text-types.md)), and checked, by it or by the registry, before an editor can use it (`src/core/validate.ts`).

Life cycle of a type: **registered** (an object or a loader) → **loaded** (the loader runs once per page; a failure emits `kmError` `type-load-failed` and the editor stays on its previous type; while a type loads, the editor shows its value as the previous type reads it, which is plain at the start) → **compiled** (schema, syntax and key maps turned into engine structures, once per type, cached) → **active** in an editor (its plugins' `setup()` run) → **inactive** when the editor changes type or disconnects (their disposers run). Each type is its own entry point, so an application ships only the types it registers ([ADR 0005](adr/0005-packaging-and-entry-points.md)).

## The declarative syntax

A `SyntaxDefinition` ([ADR 0004](adr/0004-declarative-syntax.md)) lists rules for blocks, marks and inline atoms:

| Rule kind   | For                  | Example                                                                              |
| ----------- | -------------------- | ------------------------------------------------------------------------------------ |
| `prefix`    | blocks               | `# ` (with `repeat` for the level), `> `, `- `, `{n}. ` (with an implicit container) |
| `fence`     | blocks               | ` ``` ` with an info string, in one attribute or two                                 |
| `underline` | blocks               | setext headings: a line of `===` or `---` under the text (read only)                 |
| `line`      | blocks               | a leaf block written as one line: `---` (read as `***`, `_ _ _`)                     |
| `indent`    | blocks               | indented code (read only)                                                            |
| `tag`       | blocks, marks, atoms | `<h{level}>`, `<strong>` (or `<b>`), `<a href>`, `<br>`                              |
| `template`  | blocks, marks, atoms | `[b]`…`[/b]`, `[`…`]({href})`, `{\b `…`}`, `[{label}]({kind}:{id})`                  |
| `delimiter` | marks                | `**`…`**` (or `__`), with CommonMark flanking                                        |
| `comment`   | blocks               | `<!-- km:heading {"level":2} -->`…`<!-- /km:heading -->`                             |

Around them: the default block and the block separator (`\n`, a blank line, RTF's `\par`), escapes per context (prefix, replacement, Unicode code), a document wrapper (`{\rtf1 … }`), the whitespace policy, and how markup is read (`html`: through `DOMParser`, so real-world HTML is parsed as browsers do). Every rule writes the first form and reads its alternatives; templates take attributes as `{name}` placeholders. Rules marked `inputRule` also convert while typing (`## ` → heading): see [Input rules, paste and URL safety](#input-rules-paste-and-url-safety).

The engine (`src/core/syntax/`, KM-10) reads and writes any definition, without ProseMirror (it runs in Node):

| File           | Does                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `compile.ts`   | Checks a definition against the schema and compiles it once per type: separators, templates, escapes, rules by first character            |
| `blocks.ts`    | Text syntaxes: blocks line by line (prefixes, fences, containers, block templates, separators), and their writer                          |
| `inline.ts`    | Text syntaxes: inline content in one pass over tokens (escapes, CommonMark's delimiter runs, code spans, templates), and its writer       |
| `markup.ts`    | Markup syntaxes: HTML through `DOMParser` (browsers), else `markup-parser.ts`, a tolerant HTML/XML parser (Node, workers); and the writer |
| `model.ts`     | What the schema allows: content expressions (`content.ts`), attributes, fitting what is read into the schema                              |
| `templates.ts` | Templates with placeholders, escapes                                                                                                      |
| `index.ts`     | The document wrapper, comment rules and embedded documents, line ends; `readSyntax()` and `writeSyntax()`                                 |

Reading never throws and is linear in the size of the source (a 200 KB Markdown document reads and writes in well under a second): what no rule reads is text, and blocks nest no deeper than 48 levels (embedded documents, 8). A template value spans at most 4,096 characters of the source (`TEMPLATE_WINDOW`), and a URL at most `MAX_URL_LENGTH` characters once read (its source as long as writing it can make it). A longer value is not read, never cut. The literals of a template are found once per source, a value after another once for each place it starts, values are read once the whole template matches, and a pattern runs within the bound of its value: an opening that never closes costs a few look-ups. What goes past 4,096 characters (a long URL, an opening closed farther) is charged to a budget of 8 characters per character of the source, kept for one read; once it is spent, the rest of the source is read with the ordinary bounds ([ADR 0004](adr/0004-declarative-syntax.md), amendments of KM-38). Writing never throws either: blocks nested deeper than the syntax reads are written as the blocks they hold. Writing escapes only what would read as syntax, and checks it by reading back; a mark that cannot be written where it is (its delimiters would read as text) is dropped, never its text. Each rule writes its first form, so a value read and written again is canonical; `value` stays the exact string it was set to until the first edit ([ADR 0002](adr/0002-document-model-and-value.md)). A definition the engine cannot honour throws a `SyntaxDefinitionError` (type, rule, reason) when the type is first used; `<km-editor>` emits it as `kmError` (`type-load-failed`). When a format needs context a rule cannot express (Fountain's "an uppercase line followed by text is a character", RTF font tables), the type adds a `codec` for that direction and can still call the declarative engine for the rest (`CodecContext.syntax`).

## Rich view, source view, conversion

- **Rich view** (`mode="rich"`, default): the engine renders the document; each node renders from its `RenderSpec` (a tag, classes, attributes), with defaults for the standard vocabulary. The toolbar (`<km-toolbar>`) is generated from the type's `toolbar` items, commands and key bindings: it asks the editor for them as data (`getToolbar()`, `ToolbarSpec`) and for the state of its commands (`getCommandStates()`: `enabled`, `active`, `toggle`), so it never sees the engine; it draws its icons with the SCSS engine of dot-stash.
- **Source view** (`mode="source"`, or the `toggle-source` command): a plain-text editor of the value. Entering it serializes the document; leaving it parses the source. The source view is a second engine on an internal one-block text type (so composition, placeholder, form value and events need no second implementation); it has its own undo history while it is open, and a type can opt out with `sourceView: false` (`plain`: its text is its source); going back to the rich view applies the whole source edit as one undo step of the rich history ([ADR 0002](adr/0002-document-model-and-value.md)).
- **Conversion** (`convertTo(type)`): the document is mapped into the target schema by name. Shared names (the standard vocabulary) carry over with their attributes; a block the target lacks becomes its default block, keeping its text; a mark it lacks is dropped; an atom it lacks becomes its plain `text` (an entity keeps its label). The `ConversionReport` lists what was lost, and `{ dryRun: true }` gives it before anything changes, so the UI can warn. `convertTo()` also takes `{ confirm: true }` (ask the user first, through the dialog of the prompts or the host's `kmPrompt`), rejects with a `ConversionError` for a type it cannot load, and restarts the history. Setting `type` alone does not convert: it reads the current value in the new syntax.
- **Clipboard**: each type says what it writes and reads (`ClipboardSpec`): its source, plain text, the rich view's HTML, or another type's syntax. Copy and cut write `text/plain` and, from the rich view, `text/html` cleaned to the safe elements and attributes (`src/engine/copy.ts`); the source view copies and pastes plain text only. The RTF type also writes `text/rtf` (its value for the selection) and reads it first on paste; the other types do not read `text/rtf` ([docs/types/rtf.md](types/rtf.md#paste-drop-and-copy)).

## Later versions

**V2, screenplay** ([docs/types/screenplay.md](types/screenplay.md)). A schema of flat blocks, one per element of Fountain; `behaviors.blockFlow` says where Enter and Tab lead from each one, `behaviors.uppercase` which ones are capitals (`src/engine/behaviors.ts`), input rules turn `INT. ` into a scene heading, the class of the type hooks the theme. Its value is Fountain, through a codec that reads the lines in their context and gives each one to the syntax for its emphasis. Printing is a hook of the type (`TextType.print`): a pure paginator gives pages of lines, and `<km-editor>` renders and prints them.

**V2, code.** A type whose document is one `codeBlock` (raw text); `behaviors.indentation` gives Tab/Shift-Tab and auto-indent, `highlight` returns tokens per block that the adapter turns into decorations (no document change); line numbers are a rendering concern.

**V3, block builder** ([ADR 0007](adr/0007-block-model.md), [docs/blocks.md](blocks.md)). `<km-block-builder>` (KM-32) edits a tree of typed blocks, which is not a ProseMirror document: the model is framework-free code of its own (`src/core/blocks/`, the entry point `k-meleon/blocks`). Block types are data (`defineBlockType()`: attributes, groups, allowed parents; text or container), in a registry apart from that of text types. A block is a text block (a text type and its source, edited by its own `<km-editor>`), a container (columns, a column), a leaf (separator, image), or opaque (a block of an unknown type, kept as the text it was read from). The tree is immutable; edits are pure operations (insert, remove, move within and across containers, replace, set attributes, set text, duplicate) that check the rules, share what they do not change, and return their inverse for one undo history. The value is a string of Gutenberg-style delimiters, `<!-- km:heading {"level":2} -->`…`<!-- /km:heading -->`, around each text block's source in its own syntax; reading it never throws and is linear, and it writes back as itself. The JSON form (`toJSON()`, `fromJSON()`) checks untrusted input as strictly. Reordering uses dot-stash (`ds-sortable`); the component is described in [ADR 0008](adr/0008-block-builder.md).

**V4, autocompletion.** An `EditorPlugin` ([ADR 0006](adr/0006-plugins-and-entities.md)): on each update it looks at `textBefore()` for a trigger (`@`, `#`, `[[`), queries a `DataProvider` (sync or async, aborted when the query changes), shows a list placed with `coordsAt()` and `mount()`, takes the arrow keys with `onKey()`, and inserts either text or a standard `entity` atom (`kind`, `id`, `label`), which every type writes in its own syntax (`[@Léa](km:user/42)`, `<span data-km-entity="user" data-id="42">@Léa</span>`). It is `createAutocomplete()` of `k-meleon/autocomplete` (`src/autocomplete/`), on `<ds-suggestions>` of dot-stash ([ADR 0011](adr/0011-autocomplete.md)).

## Input rules, paste and URL safety

**Input rules** (KM-11). The conversions while typing in the rich view are data: the `inputRules` of a text type (regular expression before the caret → set a block, wrap, mark, replace text, with groups of the match as attributes) and the rules its syntax implies (`inputRule: true` on a `prefix`, `fence` or `delimiter` rule; `src/core/input-rules.ts` derives them). The engine (`src/engine/input-rules.ts`) compiles any list of rules into ProseMirror input rules, plus Enter for the rules that trigger on it, plus Backspace, which undoes the conversion just made. The engine, and so its plugins, is made for the active type: changing type replaces the rules. A conversion is one undo step; nothing converts in a code block or in inline code. Plugins' input rules are not wired yet.

**Paste** (`src/engine/clipboard.ts`, `paste.ts`). The type's `clipboard.read` says which format is read and as what. HTML is cleaned (`cleanPastedHtml()`: no scripts or comments, an image whose URL is not safe becomes its alt text, Word's list paragraphs become lists) and read by ProseMirror with the schema: unknown elements are dropped and their text kept, styles, classes and attributes are ignored but the styles that mean a mark, which the default `bold`, `italic` and `strike` rules read (`font-weight: 700`, `font-style: italic`, `text-decoration: line-through`; `font-weight: normal` clears bold, as Google Docs' wrapper needs). Plain text is read as the type's source. In a code block the text is inserted as it is. A safe URL pasted over selected text makes the selection a link.

**URL safety and safe rendering** (`src/core/url.ts`, `render.ts`, `sanitize.ts`; [ADR 0003](adr/0003-text-type-contract.md)). One pure function, `isSafeUrl()`, decides what a URL may be; an attribute says it holds one (`AttrSpec.format: 'url'`). It is enforced at every entry (the syntax readers, HTML paste, `setDocument()`, operations and commands) and again in `toDOM`. A URL that a type reads and writes has at most `MAX_URL_LENGTH` (8,192) characters, counted on the URL and not on its escaped form, so that signed URLs and long query strings fit: the syntax engine (a template placeholder of an attribute of `format: 'url'`, an autolink's text) and the RTF codec read a longer one as no link and its text, and write such a link as its text (an image as its alt text). Reading stays linear with URLs that long: a template value is found once per place, and its pattern runs in the bound of that value only (see the syntax engine below). An attribute that ends up in a class is one word (`format: 'token'`, a code block's `language`), and one that holds a line of text is one bounded line (`format: 'line'`, the `info` of a Markdown code block). A `RenderSpec` cannot render a script, a frame or a form, a tag filled from attributes must be on a list of safe elements, and `on*` attributes, unsafe URLs and a style filled from an attribute are never rendered.

## The contracts

| File                                                   | Contents                                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document.ts`                                          | `KmDocument`, `KmNode`, `KmMark`, `Attrs`, `JsonValue`, `Position`                                                                                            |
| `vocabulary.ts`                                        | The standard blocks, marks and atoms, with their attributes                                                                                                   |
| `schema.ts`                                            | `TextTypeSchema`, `BlockSpec`, `MarkSpec`, `AtomSpec`, `AttrSpec`, `RenderSpec`                                                                               |
| `syntax.ts`                                            | `SyntaxDefinition`, the rule kinds, `Template`, `Separator`, `EscapeRules`, `WhitespacePolicy`                                                                |
| `commands.ts`                                          | `CommandSpec`, `EditOperation`, `StateQuery`, key bindings, `InputRule`, `CORE_COMMAND_IDS`                                                                   |
| `url.ts`, `render.ts`, `sanitize.ts`, `input-rules.ts` | Not contracts but pure code shared by the layers: `isSafeUrl()` and `MAX_URL_LENGTH`, safe rendering, the sanitizing of documents, the input rules a type has |
| `context.ts`                                           | `EditorContext`, `SelectionInfo`                                                                                                                              |
| `text-type.ts`                                         | `TextType`, `TextCodec`, toolbar items, `ClipboardSpec`, behaviours, `Highlighter`                                                                            |
| `plugin.ts`                                            | `EditorPlugin`, `PluginContext`, `Decoration`                                                                                                                 |
| `registry.ts`                                          | `TextTypeRegistry`, `TextTypeLoader`                                                                                                                          |
| `editor.ts`                                            | `EditorProperties`, `EditorMethods`, `CommandState`, `ToolbarSpec`, `ConversionReport`, event details, `EditorEventMap`                                       |
| `autocomplete.ts`                                      | `DataProvider`, `ProviderContext`, `Suggestion`, `AutocompleteTrigger` (experimental, KM-40)                                                                  |

They are types only (but `VERSION` and `CORE_COMMAND_IDS`), so they add nothing to the bundle. `test/fixtures/text-types/` holds the proof that they can express the planned types, as data; `src/core/contracts.spec.ts` checks it.

## The reports of the public API

`api/` holds what a consumer of the published package sees, one file for each entry point of `exports` that has types, made from the built declarations:

- `k-meleon.api.md`, `blocks.api.md`, `autocomplete.api.md`, `types-<name>.api.md`, `labels-<lang>.api.md`, `loader.api.md`, `components.api.md` and `components-<tag>.api.md`: every exported name with its signature, written by [API Extractor](https://api-extractor.com/). An entry point that re-exports another says so and does not repeat it.
- `elements.api.md`: the elements, from the `docs-json` output of Stencil: tags, properties with their attributes and defaults, methods, events, slots, parts and CSS custom properties (those declared to Stencil with `@slot`, `@part` and `@prop`).

A report keeps the tags `@experimental`, `@deprecated`, `@internal`, `@alpha`, `@beta` and `@readonly`, and no other part of the doc comments. `ae-forgotten-export` marks a type that a signature refers to and that the entry point does not export. The global augmentations Stencil declares (`HTMLElementTagNameMap`, the `HTMLKm…Element` types, the JSX of `@stencil/core`) are not listed: they follow from `elements.api.md`.

The declarations of `k-meleon/autocomplete` are written by hand (`scripts/declarations/autocomplete.d.ts`): `npm run typecheck` checks that each export of its code has the type declared there (`src/autocomplete/declarations.spec.ts`), so that the report shows the code as it is. Its second pass (`tsconfig.strict.json`) compiles that check, and the type tests of the plugin and autocompletion APIs, under `strict`.

Run `npm run api` after a change that may change the API, and commit `api/` with it. CI runs `npm run check:api` after its build and fails when a report differs from the build or is missing, or when a report is left of an entry point that is gone. `check:api` does not build: run it after `npm run build`. **A pull request that changes a report changes the public API: its CHANGELOG entry must say how.**

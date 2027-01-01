# Stability

What a host of k-meleon can rely on from 0.6.0 until 1.0.0. A change that breaks it without the deprecation that [the rule in 0.x](#the-rule-in-0x) asks for is a bug, but for the [exceptions](#exceptions) below.

## What is public

- **What the reports of [`api/`](../api) list** ([how they are made](architecture.md#the-reports-of-the-public-api)): the entry points of the package (`k-meleon`, `k-meleon/components` and `k-meleon/components/<tag>.js`, `k-meleon/loader` ([in part](#k-meleonloader)), `k-meleon/blocks`, `k-meleon/autocomplete`, `k-meleon/types/<name>`, `k-meleon/labels/<lang>`), the names they export and their signatures, and the elements `<km-editor>`, `<km-toolbar>` and `<km-block-builder>` with their properties, attributes, methods and events.
- **The files the docs name by their path**: `k-meleon/dist/css/k-meleon.css`, `k-meleon/fonts/courier-prime.css`, `k-meleon/scss/themes/default/index.scss`, `k-meleon/dist/k-meleon/k-meleon.esm.js`, and `dist/index.js` and `dist/text-types/<name>.js` for a page without a bundler ([Integration](integration.md)).
- **The value formats**: what each text type reads and writes (plain text, one paragraph per line; [Markdown](types/markdown.md); [HTML](types/html.md); [RTF](types/rtf.md); [screenplay](types/screenplay.md)), the [block format](blocks.md) (the string and the JSON of `k-meleon/blocks`) with its static HTML, and the JSON document of `getDocument()` (`KmDocument`).
- **The linked entities**: `[@Léa](km:user/42)` in Markdown, `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML, the reserved `km:` scheme and the limits of a `kind`, an `id` and a `label` ([Entities](guides/plugins.md#entities)). The limits are part of the format: they move neither way, with or without a deprecation ([ADR 0012](adr/0012-stable-plugin-and-autocomplete-apis.md#kept-as-they-are)).
- **The names a host writes**: the names of the built-in text types and base blocks, the ids of their commands and the keys of the [labels](guides/localization.md). The English texts themselves may change.
- **The documented styling**: the `--km-*` custom properties, the `km-` classes and the custom states listed in the Styling sections of [km-editor](../src/components/km-editor/readme.md#styling), [km-toolbar](../src/components/km-toolbar/readme.md#styling) and [km-block-builder](../src/components/km-block-builder/readme.md#styling), and those the [README](../README.md#theming) and the guides name (`--km-color-<role>`, `.km-theme-dark`, `.km-entity`, `.km-autocomplete`, `.km-autocomplete-query`, `data-km-docked`).

## What is not public

- **Internals**: every module, name and file that the list above does not cover.
- **What is marked `@experimental`** (the reports of `api/` show the mark): it may change in any minor release, with a note in the [CHANGELOG](../CHANGELOG.md). From 0.7.0 nothing is: the last experimental members are [deprecated](#deprecated-in-070).
- **`@internal` names.**
- **The DOM inside the components**: its elements, their nesting and their order, but for what the docs say of it.
- **The `--ds-*` custom properties and the behaviour of dot-stash's elements** (`<ds-suggestions>`, `<ds-sortable>`, `<ds-icon>`): they follow the versions of [dot-stash](https://github.com/jezoock/dot-stash).

### `k-meleon/loader`

Its public part is `defineCustomElements()` ([Choosing an entry point](integration.md#choosing-an-entry-point)) and `setNonce()` ([Content Security Policy](integration.md#content-security-policy)), and the global element types (`HTMLKmEditorElement`…) that importing it declares. Its types, written by Stencil, list more, the internal `EditorEngine` among them: none of the rest is public through this entry point. The types of the events, of the properties and of the methods are public as exports of `k-meleon`.

## The rule in 0.x

- **A patch release** (0.6.1) fixes. It adds nothing to the public API.
- **A minor release** (0.7.0) may add.
- **A minor release removes or changes incompatibly only what an earlier minor release deprecated**: with `@deprecated` in the doc comment (in the docs, for what has none: a custom property, a class, a format), a **Deprecated** section in the CHANGELOG, and a warning on the console where that is possible at run time.

### Exceptions

- **Experimental APIs** may change in any minor release, with a note in the CHANGELOG.
- **A security fix** may break at once, in any release, with a note in the CHANGELOG.
- **A bug**: where the code does not do what is documented, the documented behaviour wins, and a fix is not a breaking change.

## Deprecated in 0.7.0

Still there and working in 0.7, removed or refused in 1.0.0. What to change is in the [migration guide from 0.6 to 0.7](migration/0.7.md) (coming from 0.5, read the [guide to 0.6](migration/0.6.md) first).

- The `comment` block rule (`CommentBlockRule`) and `EmbedContent` ([the rule](guides/custom-text-types.md#the-comment-rule-deprecated)).
- A text type named `source` ([why](migration/0.7.md#a-text-type-named-source)).

## Shapes that may grow

An exported interface that a host only receives (the library implements it: `PluginContext`, `SelectionInfo`, `EditorApi`) may gain members in a minor release, and so may a union of values that the editor gives (`EditorInput`, the `origin` of an `EditorUpdate`). An interface that a host implements and the library calls (`EditorPlugin`, `TextType`, `DataProvider`) gains only optional members. A host that implements one of the first kind, as a test double, adds what is new. [What may grow](guides/plugins.md#what-may-grow) says how a plugin and a host write for that.

## From 1.0.0

[Semantic Versioning](https://semver.org/spec/v2.0.0.html) in full: breaking changes only in a major release.

## How it is checked

CI builds the reports of [`api/`](../api) and fails when they differ from the committed ones (`npm run check:api`), so that a change of an exported name, a signature or a member of an element is seen in the pull request that makes it, and said in the [CHANGELOG](../CHANGELOG.md). The reports do not list the value formats, the custom properties nor the classes: tests and review cover those.

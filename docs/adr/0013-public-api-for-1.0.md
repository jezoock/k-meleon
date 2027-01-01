# 0013. The public API before 1.0

- Status: Accepted (decided by the owner on 2027-01-01, see [Decided questions](#decided-questions)), to be implemented in 0.7.0 by KM-58a to KM-58d and in 1.0.0 by KM-60 and KM-61
- Date: 2027-01-01
- Task: KM-57 (the audit); KM-58a to KM-58d make the changes of 0.7.0; KM-61 the removals of 1.0.0 and the npm package of k-meleon; KM-60 the npm package of dot-stash

## Context

0.6.0 froze the plugin, entity and autocompletion APIs ([ADR 0012](0012-stable-plugin-and-autocomplete-apis.md)) and wrote the [stability policy](../stability.md). This record audits everything the policy calls public before 1.0.0 freezes it for 1.x: the reports of `api/`, the elements, the value formats, the documented styling, the package. The owner chose 0.7.0 then 1.0.0: 0.7.0 adds, fixes and deprecates (`@deprecated`, a console warning where possible, a **Deprecated** section in the CHANGELOG), 1.0.0 removes what 0.7.0 deprecated. k-meleon and dot-stash go to npm at 1.0 (KM-60 for dot-stash, then KM-61 for k-meleon). A change is proposed only for a concrete reason: every deprecation costs the hosts of 0.6 a migration.

**Checked with probes** (scratch files outside the repository, against the build of `894635c`; not committed):

- Node 22, the package as installed: `ConversionError`, `TextTypeDefinitionError` and `defineTextType` of `k-meleon` are other objects than those of `k-meleon/components`, and than those of `require('k-meleon')`; importing `k-meleon`, `k-meleon/loader` or `k-meleon/components/km-editor.js` prints `MODULE_TYPELESS_PACKAGE_JSON`; `k-meleon/loader` exports `defineCustomElements` and `setNonce` at run time, not the `applyPolyfills` its types declare; `registerTextType()` accepts a type named `source`.
- Vite 8 production bundles of the installed package: `registerTextType` of `k-meleon`, `defineCustomElement` of `k-meleon/components/km-editor.js` and the Markdown type make 842,899 bytes (236,442 gzipped), 758,914 (211,770) with `registerTextType` of `k-meleon/components`: a second copy of the core; `isSafeUrl` of `k-meleon` alone is 5.2 kB; without `@stencil/core` installed, the custom elements fail to build with 22 `MISSING_EXPORT` errors on a stub of the optional peer.
- `tsc --strict`: a `DataProvider` whose `connect(context: PluginContext)` calls `apply()` compiles, the same as a property signature does not; `builder.canUndo = true`, `builder.pendingUploads = 2` and `editor.willValidate = false` compile; `import { EditorEngine, applyPolyfills } from 'k-meleon/loader'` compiles; with `moduleResolution: node10`, `k-meleon/blocks` and `k-meleon/autocomplete` have no types; with `nodenext` from an ES module, every entry point resolves.
- Chromium (Playwright, the lazy build): assigning `canUndo`, `pendingUploads`, `willValidate` or `validationMessage`, or setting the attributes `can-undo` and `will-validate`, changes nothing and throws nothing; an editor whose type is named `source` has no `km-editor--source` class (the class of the source view, `false` there, wins over the class of the type); `builder.setDocument()` given a value string rejects with `TypeError: The text is not JSON.`
- The declarations emitted with and without `strictNullChecks` (the build has none): the public entry points differ only in `image.attrs.width.default` and `height.default`, `any` instead of `null`.
- `npm pack`: 2.5 MB, 9.2 MB unpacked, 420 files; `dist/cjs` and `dist/esm` 2.2 MB each, `dist/collection` 1.7 MB.
- Not checked: the `event.isComposing` advice on Safari (no WebKit here); the `InvalidCharacterError` of item 8 is KM-53's finding, not probed again.

## Proposed changes

### Packaging and entry points

1. **`k-meleon/loader` declares its public part only.**
   - Before: `loader/index.d.ts` (Stencil's) re-exports all of `dist/types/components.d.ts`: the internal `EditorEngine` with about 30 types of the engine and an import of `prosemirror-model`, the detail types, `Components`, `JSX`; and it declares `applyPolyfills()`, which the module does not export. After (0.7): the build writes it: `defineCustomElements(win?, opts?)`, `CustomElementsDefineOptions`, `setNonce()`, an import of the components' declarations for the global element types (`HTMLKmEditorElement`…), and the detail types, `Components` and `JSX` as re-exports marked `@deprecated Import it from 'k-meleon'`. `EditorEngine`, the engine's types and `applyPolyfills` go at once: [stability.md](../stability.md#k-meleonloader) says they are not public there, and `applyPolyfills` does not exist at run time. 1.0: the deprecated re-exports go.
   - Why: the report of the loader (524 lines) lists what is internal as if it were public; a host that imports a type from there gets `prosemirror-model`'s.
   - Kind: fix (0.7) and deprecate in 0.7, remove in 1.0; the replacement is the same type from `k-meleon`. Migration: `import type { ValueChangeDetail } from 'k-meleon'`.
   - S, 0.7 and 1.0. **Do.**

2. **One copy of the core in an application.**
   - Before: `k-meleon/components/<tag>.js` bundle their own copy of the core (`dist/components/default-registry.js`); an application that imports `registerTextType` from `k-meleon`, as the docs say, and a custom element has two: 84 kB minified, 25 kB gzipped more (probe), and the `ConversionError` the editor rejects with is not the `ConversionError` of `k-meleon`, so `instanceof` is `false`. The registry is shared (it is on `globalThis`), the classes are not. After: the custom elements import the core from `k-meleon`, as the text types do; one module graph. The lazy build and `dist/index.js` stay two copies for a page without a bundler (two builds), which the docs say.
   - Why: the docs say `ConversionError` is exported by `k-meleon`, which a host reads as `instanceof` working, and promise an application that pays for what it uses. KM-48 changes the same build (the list loaded on demand): after it.
   - Kind: 1.0 packaging (a fix: no API changes). Migration: none. Until then (0.7, docs): test `error.name` or `error.code`, or import `registerTextType` from `k-meleon/components`.
   - M, 1.0 with KM-61 (0.7 if KM-58c finds the setting of Stencil for it). **Do.**

3. **What the npm package needs (KM-61).**
   - `exports`: the map stays as it is: it is the list of the public entry points; `./dist/*`, `./fonts/*` and `./scss/*` stay for the files the docs name by path (the others are not public, [stability.md](../stability.md#what-is-public)).
   - `files`: as today. `dist/collection` (1.7 MB, the Stencil collection, with the `collection` fields) is not public and no doc names it: optional, drop it at 1.0, with a note in 0.7.
   - `types`: as today, `types` first in each condition (probe: `nodenext` resolves every entry). Optional: `typesVersions` for `moduleResolution: node10`, which reads no `exports` (probe: no types for the subpaths).
   - `sideEffects`: declare it, a list that `check:package` verifies with a bundle (the stylesheet stays, an unused component goes), starting from: `*.css` (imported for their effect: `sideEffects: false` would let a bundler drop `import 'k-meleon/dist/css/k-meleon.css'`), `./loader/**` (it patches `HTMLElement` when imported), `./dist/esm/**`, `./dist/cjs/**`, `./dist/k-meleon/**`, `./dist/index*.js` (the lazy build: its loader imports chunks for their effect); the custom elements, `dist/text-types`, `dist/blocks`, `dist/autocomplete` and `dist/labels` are free of side effects.
   - `peerDependencies`: `@stencil/core` stays an optional peer (`^4.45.2`): only the custom elements import it (`@stencil/core/internal/client`, an internal of Stencil tied to its major), the lazy build bundles its runtime. The range is part of the 1.x promise: a k-meleon built with Stencil 5 is a 2.0. The install section keeps saying the custom elements need it (without it the build errors are cryptic, probe).
   - `dependencies`: `dot-stash` becomes a range of the npm registry (`^1.0.0` once KM-60 publishes dot-stash 1.0), and stays a dependency, not a peer: k-meleon's code imports nothing of it at run time (both builds bundle `ds-suggestions`, `ds-sortable` and `ds-icon`; with KM-48 the import of the list is resolved when k-meleon is built). The installed dot-stash serves the theme's SCSS (`_tokens.scss` forwards `dot-stash/scss/engine`) and the optional `default.css`. ProseMirror stays in `dependencies` while the published declarations import it (`dist/types/components.d.ts` imports `EditorEngine`); its code is bundled in every build, so it can move to `devDependencies` once they do not.
   - Kind: 1.0 packaging. Migration: install `k-meleon` by name instead of the address of an archive.
   - M, 1.0 (KM-61). **Do.**

4. **Node imports the package without a warning.**
   - Before: `package.json` has no `type`; `dist/index.js`, `loader/index.js` and `dist/components/*.js` are ES modules, so Node reparses them and prints `MODULE_TYPELESS_PACKAGE_JSON` on every import (probe), on a server that calls `readEntities()` too. `dist/blocks`, `dist/text-types`, `dist/autocomplete` and `dist/labels` already have a `package.json` with `"type": "module"`. After: each folder of ES modules says so (a `package.json`, or the `import` targets moved where one is), the CommonJS files keep working; `check:package` fails on the warning.
   - Kind: fix. Migration: none.
   - S, 0.7. **Do.**

### Types and the reports

5. **Export the types that public signatures use.**
   - Before: the reports mark as `ae-forgotten-export` `RuleBase`, `UnderlineBlockRule`, `LineBlockRule` and `IndentBlockRule` (members of `BlockRule`) in `k-meleon`; `BlockBase` (the `id` and `type` of every block) in `k-meleon/blocks`; `BlockDocumentJson` and `BlockJson`, which `<km-block-builder>`'s `getDocument()` and `setDocument()` use, are not exported by `k-meleon`; `k-meleon/blocks` uses `JsonValue`, `ContentLoss`, `AttrSpec`, `TextType` and `TextTypeRegistry` of `k-meleon` without re-exporting them. After: each is exported (`export type`) by the entry point whose signatures use it; those of `k-meleon/blocks` as type-only re-exports (the entry point still imports nothing at run time).
   - Why: a host cannot name them (a `LineBlockRule` written apart), and a report does not list the members of a type it does not export: a change of `RuleBase.priority` or `BlockBase.id` would not show in `check:api`, a hole in the inventory of the freeze. And [stability.md](../stability.md#k-meleonloader) says the types of the methods are exports of `k-meleon`.
   - Kept unexported: `CheckedItems`, `CommandNames`, `CheckedKeymap`, `CheckedCommands`, `Names`, the compile-time checks behind `CheckedReferences` of `defineTextType()`. The doc of `CheckedReferences` and the policy say that a check that catches more misspelled names is not a breaking change.
   - Kind: addition (and docs). Migration: none.
   - S, 0.7. **Do.**

6. **`image.width` and `image.height` defaults are `null` in the types.**
   - Before: `readonly default: any` in the declaration of `image` of `k-meleon/blocks` (the declarations are emitted without `strictNullChecks`, which widens `null`; probe). After: `readonly default: null`, by an annotation or a build of the declarations with `strictNullChecks`.
   - Kind: fix. Migration: none.
   - S, 0.7. **Do.**

7. **The declarations test of `k-meleon/autocomplete` compares the names too.**
   - Before: `src/autocomplete/declarations.spec.ts` assigns each value export to its declared type; a type added to `src/autocomplete/index.ts` and not to `scripts/declarations/autocomplete.d.ts`, or the reverse, is not seen (KM-53). After: the test, or `check:api`, compares the names exported by the source and by the declarations, values and types.
   - Kind: fix (tooling). Migration: none.
   - S, 0.7. **Do.**

### Plugins

8. **A decoration's attribute with an invalid name is left out, not thrown.**
   - Before: `setDecorations([{ kind: 'inline', from, to, attrs: { 'a b': 'x' } }])` throws an `InvalidCharacterError` (KM-53). After: a name that is not an attribute name is left out and reported on the console, as `nodeName` is; the doc of `Decoration` says so.
   - Why: the guide says the editor never throws for a plugin; a stable contract keeps one policy of errors.
   - Kind: fix (the doc wins). Migration: none.
   - S, 0.7. **Do.**

9. **`DataProvider.connect` is a property signature.**
   - Before: `connect?(context: ProviderContext): DataProvider`. After: `connect?: (context: ProviderContext) => DataProvider`.
   - Why: method parameters are bivariant, so a provider declared with `connect(context: PluginContext)` compiles and its `context.apply()` fails at run time, the member being left out on purpose ([ADR 0012](0012-stable-plugin-and-autocomplete-apis.md), item 4); a property is checked contravariantly (probe). An object literal or a class with a `connect` method still fits.
   - Kind: fix (types). Migration: a provider that declared the wider context types it `ProviderContext` (it could not use the rest).
   - S, 0.7. **Do.**

### Components

10. **Read-only properties are read-only in the types, and have no attribute.**
    - Before: `canUndo`, `canRedo`, `pendingUploads` of `<km-block-builder>`, and `validity`, `validationMessage`, `willValidate` of both components are getters, documented read-only, but writable in `Components.*`, `HTMLKm…Element` and `JSX.*`, and `can-undo`, `can-redo`, `pending-uploads`, `validation-message`, `will-validate` are listed attributes (`elements.api.md`). After: `readonly canUndo: boolean`, no attribute, nor a member of `JSX.*Attributes`. At run time nothing changes: an assignment and the attribute are ignored today (probe).
    - Kind: fix (the doc wins). Migration: remove the assignments, which did nothing.
    - S, 0.7. **Do.**

11. **A text type cannot be named `source`.**
    - Before: `registerTextType()` accepts `source`; its class, `km-editor--source`, is the class of the source view: in the rich view an editor of that type has no class of its type (probe), and in the source view the two cannot be told apart. After: 0.7 registers it with a console warning (deprecated); 1.0 refuses it with the `TypeError` of a bad name.
    - Why: the class `km-editor--<name>` is public, and cannot tell the type from the view.
    - Kind: deprecate in 0.7, remove in 1.0; the replacement is another name, or `className` of the type. Migration: rename the type.
    - S, 0.7 and 1.0. **Do.**

### The syntax

12. **`CommentBlockRule` and `EmbedContent` are deprecated in 0.7 and removed in 1.0.**
    - Before: experimental since 0.5 (ADR 0012): no built-in type uses them, no guide documents them, and the writer does not escape `<!-- /km:text -->` in embedded text. After: 0.7 marks both `@deprecated` and warns once when a syntax with a `comment` rule is compiled; 1.0 removes the rule kind from `BlockRule` and the embedding from the engine.
    - Why: 1.0 should have no experimental member in a union that types write; freezing them freezes the first design of the builder and its bug; a type that needs embedded documents later gets a rule with the escaping of the block format, as an addition.
    - Kind: deprecate in 0.7, remove in 1.0; no replacement (none is used). Migration: a type of a host that uses the rule keeps it in a `codec`.
    - S, 0.7 and 1.0. **Do** ([decided question 1](#decided-questions)).

### Styling

13. **The custom properties are declared, and the styling docs are checked.**
    - Before: `elements.api.md` says "CSS custom properties: None"; the `--km-*` properties and the `km-` classes that the policy calls public are in the readmes only, so a rename is seen by no check. The stylesheets read three undocumented ones: `--km-column-min-width` (the columns of the static HTML, in the theme), `--km-block-builder-dock-height` and `--km-block-builder-list-start` (set by the builder). After: the stylesheet of each component declares its public properties with `@prop --km-…: description`, so docs-json and `elements.api.md` list them and `check:api` sees a removal; a test of the `styles` project fails when a `--km-*` the stylesheets read is neither declared nor internal, or when a class named in a Styling section is in no stylesheet nor render. `--km-column-min-width` is documented, the two others are said internal. The policy says which part of `scss/themes/default/` is public: `index.scss` by its path, and the `_tokens.scss` that forwards the engine, as the README has a host copy it; not the content of the partials.
    - Kind: docs and tooling. Migration: none.
    - M, 0.7. **Do.**

### The policy and the docs

14. **Say which shapes may grow, all of them.**
    - Before: [stability.md](../stability.md#shapes-that-may-grow) names `PluginContext`, `SelectionInfo`, `EditorApi`, `EditorInput` and the `origin` of an update. After: it also lists the unions a host receives that may gain members in a minor release: `EditorErrorCode` (the `code` of `kmError`), `ContentLoss['kind']`, `BlockErrorCode`, `PromptFieldKind` (in `PromptFieldDetail`), the rule kinds and the operations for a host that reads a syntax or operations, the standard vocabulary (a new standard block: a table); the interfaces a host receives: `EditorContext`, `CodecContext`, `PrintContext`, the event details, `ToolbarSpec`, `CommandState`, `ConversionReport`, `BlockModel`, and the registries (the library makes them, `RenderBlocksOptions.textTypes` takes the one of `createTextTypeRegistry()`); and what is closed: `KmNode`, `Block['kind']`, `EditorMode`, the `format` and `version` of the block JSON.
    - Why: after 1.0, a `switch` over the code of `kmError` with no `default` would break at the first new code; this is the last time to say so.
    - Kind: docs. Migration: none.
    - S, 0.7. **Do.**

15. **The limits of the block format may rise, never fall.**
    - Before: nothing says whether `MAX_BLOCKS`, `MAX_DEPTH`, `MAX_ATTRS_LENGTH` and `MAX_JSON_DEPTH` may move. After: [the block format](../blocks.md) says they may rise in a minor release and never fall: what passes a limit is kept, as text or an opaque block, so an older reader loses nothing of a newer value, while a lower limit would read stored values otherwise. The delimiters, the escape and the JSON (`version: 1`) are frozen as they are (below).
    - Kind: docs. Migration: none.
    - S, 0.7. **Do.**

16. **One page says which API reports an error how.**
    - Before: spread over the readmes and guides. After: a section of [stability.md](../stability.md) or [architecture.md](../architecture.md): a `TypeError` (or its subclasses `TextTypeDefinitionError`, `BlockTypeDefinitionError`), thrown at once, for what a host writes wrong (a definition, the options of a factory); a rejection for a method that cannot do what it is asked (`ConversionError`, the `TypeError` of `setDocument()`, the error of a command function); `kmError` for what fails later, with no caller (a type unknown or failing, content dropped); the console (`k-meleon: …`) for the code of a host that runs inside the editor (plugins, providers, renderers), which never stops it; results (`ok: false`) from the block model, which never throws on a value. With the note of item 2 on `instanceof`.
    - Kind: docs. Migration: none.
    - S, 0.7. **Do.**

17. **Docs that disagree with the code.**
    - [Content Security Policy](../integration.md#content-security-policy): "`setAssetPath()` changes" where the lazy build loads its chunks. It does not: the lazy build imports them by a path relative to its entry (`./${bundleId}.entry.js`), and `k-meleon/loader` does not export it. Serve the whole folder, and allow its origin in `script-src`.
    - [stability.md](../stability.md): `k-meleon/components` exports `getAssetPath()`, `setAssetPath()`, `setPlatformOptions()` and `SetPlatformOptions` of Stencil; k-meleon has no assets. Its public part is the re-export of `k-meleon` and `setNonce()`, as for the loader.
    - [km-toolbar](../../src/components/km-toolbar/readme.md): "a command the engine does not support yet (commands as functions, the toggle operations of marks and blocks, until their tasks) is unavailable", which the readme of km-editor and the code contradict.
    - `VERSION` says it is "raised when the contracts between the editor and the text types change"; it is the version of the package, set at each release ([Releasing](../integration.md#releasing)).
    - [plugins.md](../guides/plugins.md#keys): the `event.isComposing` advice was not checked on Safari: KM-58d checks it in WebKit or Safari with a composition, else the guide says it is a precaution.
    - Kind: docs. S, 0.7. **Do.**

### Deprecations

18. **The smallest deprecation mechanism.**
    - An internal `deprecated(name, replacement)` in `src/core/` warns once per name for the page: a `Set` on `globalThis` under a versioned `Symbol.for()` key, as the registry, so that the copies of the core in several entry points warn once. The message: `k-meleon: <name> is deprecated and is removed in 1.0.0: <replacement>.`, as the other messages of k-meleon start.
    - Each deprecated API also has `@deprecated <replacement>` in its doc comment (the reports keep the tag, so `check:api` shows it), a line in the **Deprecated** section of the CHANGELOG, and a section in `docs/migration/0.7.md`. What cannot warn at run time (a type, a custom property, a class) has the tag or the docs only.
    - Tests: a helper spies `console.warn` and checks one warning for a name, and none the second time; an internal reset clears the `Set` between tests. ESLint's `@typescript-eslint/no-deprecated` keeps k-meleon's own code off what it deprecates.
    - Kind: tooling (no public API). Migration: none.
    - S, 0.7. **Do.**

### Optional additions

19. **Named options for `setFocus()` and `readEntities()`.** `setFocus(options?: { at?: 'start' | 'end' })` and `readEntities(type, value, options?: { resolveType? })` take inline shapes, where every other options object of the API has a name (`SetContentOptions`, `ConvertOptions`, `PrintOptions`). After: `FocusOptions` and `ReadEntitiesOptions`, the same shapes. Addition, S, 0.7. **Optional; not taken** ([decided question 3](#decided-questions)): an addition in 1.x if a host asks.

20. **`k-meleon/labels/en`.** The label keys are public (the policy) but `EditorLabels` is an index signature, so no report lists them, and a translator reads `src/labels/fr.ts`. After: the English table as an entry point, typed with its keys, so that `labels-en.api.md` lists every key and `fr` is checked against it. Addition, S, 0.7. **Optional; taken** ([decided question 3](#decided-questions)).

## Kept as they are

- The entry points, their names and the two builds, what each registers ([ADR 0005](0005-packaging-and-entry-points.md)); CommonJS for `k-meleon` and `k-meleon/loader`.
- `<km-editor>`'s properties: `type` and `mode` reflected and mutable; `name`, `readonly`, `disabled`, `required` reflected; `value` an attribute, not reflected; `labels` an object or JSON; `plugins`, a property only.
- The methods of both components: asynchronous, as Stencil's are; `exec()` and `runCommand()` (two documented meanings); `getValue()` beside `value` (it waits for the component); `printLayout()` resolving `null`.
- The events: `km` and camelCase, all `bubbles` and `composed`, `kmPrompt` alone cancelable; their details; `kmFocus` and `kmBlur` with none.
- Form association, the same in both components: `name`, `value`, `validity`, `validationMessage`, `willValidate`, `checkValidity()`, `reportValidity()`, `disabled` and the fieldset, `readonly`, `required`, reset and restore (but item 10).
- `<km-block-builder>` next to the editor: its own history (`undo()`, `canUndo`, `kmHistoryChange`), `setDocument()` resolving its losses and taking JSON text, `allowedBlocks`, `upload`.
- `<km-toolbar>`: `for` or `editor`, `layout`, `mobileWidth`, `dock`; no event.
- The text type contract: `TextType` (a syntax, a codec or both), `defineTextType()` (checks, freezes), `TextTypeDefinitionError`, the registry (kebab-case names, `plain` fixed, loaders, on `globalThis` under a versioned key), `resolveTextType()`, `inputRulesOf()`, `syntaxInputRules()`; `SyntaxDefinitionError` and `SchemaDefinitionError` internal (validation reports them as issues).
- The declarative syntax: the rule kinds but `comment` (item 12), templates and `patterns`, separators, escapes, the whitespace policy, `percentEncoded`; reading never throws.
- The document model (`KmDocument`, `KmNode`, `Attrs`, `JsonValue`, `Position` a number), the standard vocabulary, `EditOperation`, `StateQuery`, `CommandSpec`, `InputRule`, `KeyBindings`, prompts.
- The block format: the delimiters, the one escape, opaque blocks, the JSON (`k-meleon/blocks`, version 1), its static HTML and classes; the model: immutable trees, operations whole or not at all with their inverses, results rather than exceptions; namespaced `registerBlockType()`, data-only `BlockRendering`, `renderBlocksToHtml()`.
- The plugin, entity and autocompletion APIs of ADR 0012 (but items 8 and 9).
- The labels: one flat table, `k-meleon/labels/fr` as a default and a named export, `AUTOCOMPLETE_LABELS`.
- The styling names: the bare state classes (`--disabled`, `--readonly`, as dot-stash's controls have them) next to the BEM ones (`km-editor--source`), `:state(user-invalid)`, `--km-color-<role>`, `.km-theme-dark`.
- ProseMirror bundled in every build, behind [ADR 0001](0001-engine-encapsulation.md).

## Experimental in 1.x

None: item 12 is taken, so `CommentBlockRule` and `EmbedContent`, the last experimental members, are deprecated in 0.7 and removed in 1.0.

## Rejected

- **Renaming `labels`**, which shadows the native `labels` of a form control (its `<label>` elements): every host that translates would change, and dot-stash's components use the same name.
- **A `readOnly` property** beside `readonly` (the platform's name, and that of `EditorContext.readOnly`): a second name for one state.
- **`km-editor--disabled` for the bare state classes**: taste, and every theme override would change.
- **Dropping CommonJS at 1.0**: Jest and the other CommonJS tooling of hosts use `require`; the cost is the size of the package, and the registry is shared across copies.
- **`canUndo`, `canRedo` and `kmHistoryChange` on `<km-editor>`**: `canExec('undo')` and the events cover it; an addition in 1.x if a host asks.
- **`setDocument()` of the editor resolving its losses**, as the builder's does: `kmError` says them, and a new return type breaks the test doubles of `EditorMethods`.
- **Removing the JSON text form of the builder's `setDocument()`**: documented, and costs nothing.
- **`dot-stash` as a peer dependency**: the code imports nothing of it at run time (item 3).
- **Exporting the helpers of `CheckedReferences`**: it would freeze the machinery of the compile-time checks (item 5).
- **Freezing the comment rule with the escaping of the block format, or keeping it experimental**: item 12.
- **Narrowing `./dist/*` in `exports` to the files the docs name**: the policy already makes the others internal, and the narrowing breaks hosts for no gain.
- **A method to retry a failed text type** (today: set `type` to another value, then back): documented; an addition later.
- **Harmonizing `null` and `undefined`** (`printLayout()` resolves `null`, `registry.get()` gives `undefined`): churn for every caller.

## Decided questions

Decided by the owner on 2027-01-01, as recommended.

1. **`CommentBlockRule` and `EmbedContent`.** Decision: deprecated in 0.7.0 (the tag, and a warning once when a syntax with a `comment` rule is compiled), removed in 1.0.0 (item 12). Nothing stays experimental in 1.x; a type that needs embedded documents later gets a rule with the escaping of the block format, as an addition.
2. **dot-stash on npm, and its range.** Decision: dot-stash is published on npm as 1.0.0 (KM-60), and k-meleon 1.0 depends on `^1.0.0`, a dependency, not a peer (item 3). A new major of dot-stash in k-meleon's dependencies is a major of k-meleon, because the public theme SCSS forwards its engine; a minor moves in a minor, with its version named under **Changed**. The `--ds-suggestions-*` properties stay outside the promise, and the CHANGELOG names the dot-stash version each release bundles.
3. **Which changes.** Decision: the 18 items marked **Do**, and item 20 (`k-meleon/labels/en`). Item 19 is not taken: named option types are an addition in 1.x if a host asks. `dist/collection` and `typesVersions` (item 3) are left out.
4. **One copy of the core (item 2) in 0.7 or 1.0.** Left to the recommendation: 1.0 with KM-61, which changes the package anyway, unless KM-58c finds that Stencil does it with a setting; the docs note goes in 0.7 either way.
5. **The tasks.** Decision: four tasks for 0.7.0, one pull request each:
   - KM-58a: the deprecation helper and the deprecations (items 18, 11 and 12, and the start of `docs/migration/0.7.md`), with the fix of the plugins (item 8).
   - KM-58b: the types and the reports (items 1, 5, 6, 7, 9 and 10).
   - KM-58c: the package (item 4, the docs note and the try of item 2, item 20).
   - KM-58d: the styling declarations and the docs (items 13 to 17, the Safari check of item 17 included).

   Then KM-59 releases 0.7.0; KM-60 publishes dot-stash 1.0.0 on npm; KM-61 removes what 0.7.0 deprecated, makes one copy of the core and the npm package of k-meleon (items 2 and 3), and writes the policy for 1.x; KM-62 releases 1.0.0.

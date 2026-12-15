# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html): while the version is 0.x, a minor version may break the API.

## [Unreleased]

### Added

- The Stencil scaffold (KM-01): the package (`k-meleon`, `km-` tag prefix) built with Stencil and based on [dot-stash](https://github.com/jezoock/dot-stash) (a dependency, installed from its release archive), with the lazy build, the standalone custom elements (`k-meleon/components/<tag>.js`) and a dev page.
- A placeholder `<km-editor>` component (light DOM, a `value` property), and `src/core/`, the framework-agnostic TypeScript the components build on.
- Tests: Vitest unit tests (Stencil's simulated DOM) and browser tests (Chromium, Playwright).
- ESLint, Prettier and Stylelint, and a CI workflow (build, format, lint, type-check, unit and browser tests).
- The architecture (KM-02): [docs/architecture.md](docs/architecture.md) and six decision records in [docs/adr/](docs/adr/README.md).
- The contracts of the core, as TypeScript types exported by `k-meleon` (KM-02): the document model (`KmDocument`), the standard vocabulary, the text type contract (`TextType`: schema, declarative `SyntaxDefinition`, codec, commands, key bindings, input rules, toolbar, clipboard, behaviours, highlighting, plugins), the editor context and plugins (`EditorPlugin`), the registry (`TextTypeRegistry`), the API and events of `<km-editor>` (`EditorApi`, `EditorEventMap`), and experimental autocompletion shapes; `CORE_COMMAND_IDS`. ESLint rules keep the core and the text types free of Stencil and ProseMirror.
- The editor core (KM-03): `<km-editor>` edits plain text with ProseMirror (a dependency, bundled in the component), behind an adapter (`src/engine/`) that compiles a text type's schema, converts documents, runs the commands and edit operations, and owns the view. `value` (the string it was set to until the first edit, then the canonical form), `type` (`plain` only: another name emits `kmError`), `getValue()`/`setValue()`, `getDocument()`/`setDocument()` (with `emit` and `addToHistory` options), `exec()`/`canExec()` (`undo`, `redo`, `select-all`), `undo()`/`redo()`, `setFocus()`; the `kmInput` and `kmError` events; undo history and key bindings (Mod-Z, Mod-Shift-Z, Mod-Y, Mod-A, Enter, Backspace); paste of rich content as text. The editor keeps its content when it is moved in the document or rendered again.
- The `plain` text type (`src/types/plain/`), data only, and the first layer of the declarative syntax engine (`src/core/format.ts`): the default block and the block separator, line ends read in any form.

### Changed

- The six open questions of the decision records were decided by the owner on 2026-12-15, as recommended (KM-03): their sections are now **Decided questions**.

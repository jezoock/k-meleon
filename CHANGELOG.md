# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html): while the version is 0.x, a minor version may break the API.

## [Unreleased]

### Added

- The Stencil scaffold (KM-01): the package (`k-meleon`, `km-` tag prefix) built with Stencil and based on [dot-stash](https://github.com/jezoock/dot-stash) (a dependency, installed from its release archive), with the lazy build, the standalone custom elements (`k-meleon/components/<tag>.js`) and a dev page.
- A placeholder `<km-editor>` component (light DOM, a `value` property), which KM-03 replaces with the real editor, and `src/core/`, the framework-agnostic TypeScript the components build on.
- Tests: Vitest unit tests (Stencil's simulated DOM) and browser tests (Chromium, Playwright).
- ESLint, Prettier and Stylelint, and a CI workflow (build, format, lint, type-check, unit and browser tests).
- The architecture (KM-02): [docs/architecture.md](docs/architecture.md) and six decision records in [docs/adr/](docs/adr/README.md).
- The contracts of the core, as TypeScript types exported by `k-meleon` (KM-02): the document model (`KmDocument`), the standard vocabulary, the text type contract (`TextType`: schema, declarative `SyntaxDefinition`, codec, commands, key bindings, input rules, toolbar, clipboard, behaviours, highlighting, plugins), the editor context and plugins (`EditorPlugin`), the registry (`TextTypeRegistry`), the API and events of `<km-editor>` (`EditorApi`, `EditorEventMap`), and experimental autocompletion shapes; `CORE_COMMAND_IDS`. ESLint rules keep the core and the text types free of Stencil and ProseMirror.

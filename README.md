# k-meleon

An advanced text editor, built as web components with [Stencil](https://stenciljs.com) and the [dot-stash](https://github.com/jezoock/dot-stash) UI library, to embed in any web application, mobile or desktop.

- **Plain text first**: the editor handles plain text; every other kind of text is a plugin, a _text type_.
- **Text types**: Markdown, basic HTML and RTF (V1), screenplay and basic code (V2), a block builder (V3), autocompletion from linked data (V4).
- **Your own text types**: a text type describes its syntax with rules (delimiters such as `**bold**`, opening and closing tags such as `<b>bold</b>`, line prefixes such as `# `), which the editor reads and writes.

## Status

Not usable yet: the project starts. The plan, split into tasks (one pull request each), is in [docs/roadmap.md](docs/roadmap.md) (in French).

## Architecture

The editor is layered: a framework-agnostic core (`src/core/`, the contracts between the editor, the text types and the plugins), text types as data (`src/types/`), an adapter around the editing engine, ProseMirror (`src/engine/`), and the Stencil components (`src/components/`). See [docs/architecture.md](docs/architecture.md), and the decisions behind it in [docs/adr/](docs/adr/README.md).

## Requirements

- Node.js 22 or later (`.nvmrc`), and npm.
- For the browser tests: Chromium, installed by Playwright (`npx playwright install chromium`).

## Install

Not published to npm yet: install from the repository.

```sh
git clone https://github.com/jezoock/k-meleon.git
cd k-meleon
npm ci
npm run build
```

`dot-stash`, the UI library the editor is built on, is a dependency, installed from its release archive. `npm start` serves a dev page (`src/index.html`) with the default theme of dot-stash.

## npm scripts

| Script                              | What it does                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `npm run build`                     | Builds `dist/` (lazy build, standalone custom elements), `loader/` and `www/` |
| `npm start`                         | Dev server (watch and serve `www/`)                                           |
| `npm run clean`                     | Removes `dist/`, `www/`, `loader/` and `.stencil/`                            |
| `npm test` / `npm run test:watch`   | Unit tests (Vitest, Stencil's simulated DOM)                                  |
| `npm run test:browser`              | Browser tests (Vitest, Chromium via Playwright; run `npm run build` first)    |
| `npm run lint` / `npm run lint:fix` | ESLint                                                                        |
| `npm run lint:css`                  | Stylelint on `src/**/*.scss`                                                  |
| `npm run typecheck`                 | TypeScript, sources and tests                                                 |
| `npm run format` / `format:check`   | Prettier, write or check                                                      |

## Project structure

```text
src/
  components/km-editor/   the <km-editor> component (a placeholder for now), its styles and tests
  core/                   framework-agnostic TypeScript (no Stencil, no ProseMirror): the contracts, for now
  index.ts                the package entry point
  index.html              the dev page
test/
  fixtures/               text types and a plugin written against the contracts (test-only)
  helpers/                helpers of the unit and browser tests
  setup/                  Vitest setup files
docs/
  architecture.md         layers, data flow, extension points
  adr/                    architecture decision records
  roadmap.md              the plan, in French
```

## Tests

- Unit tests (`src/**/*.spec.ts`) run in Stencil's simulated DOM, without a browser: `npm test`.
- Browser tests (`src/**/*.browser.ts`) run the build in Chromium: `npm run build`, then `npm run test:browser`. To use a Chromium that is already on the machine, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its path.

## License

[MIT](LICENSE)

# k-meleon

An advanced text editor, built as web components with [Stencil](https://stenciljs.com) and the [dot-stash](https://github.com/jezoock/dot-stash) UI library, to embed in any web application, mobile or desktop.

- **Plain text first**: the editor handles plain text; every other kind of text is a plugin, a _text type_.
- **Text types**: Markdown, basic HTML and RTF (V1), screenplay and basic code (V2), a block builder (V3), autocompletion from linked data (V4).
- **Your own text types**: a text type describes its syntax with rules (delimiters such as `**bold**`, opening and closing tags such as `<b>bold</b>`, line prefixes such as `# `), which the editor reads and writes.

## Status

Early: `<km-editor>` edits plain text (KM-03) and is a form field with its events, states and accessibility (KM-04); the other text types and the toolbar come next. The plan, split into tasks (one pull request each), is in [docs/roadmap.md](docs/roadmap.md) (in French).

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

## Usage

`<km-editor>` is a custom element. Its `value` is a string in the syntax of its text type; this version has one, `plain` (the default): the text, one paragraph per line.

```html
<km-editor value="Hello"></km-editor>
```

```js
const editor = document.querySelector('km-editor');
editor.addEventListener('kmInput', event => console.log(event.detail.value)); // each change by the user
await editor.setValue('First line\nSecond line'); // no kmInput, a new undo history
await editor.exec('select-all'); // also: undo, redo
console.log(editor.value, await editor.getDocument()); // the string, and the JSON document
```

See [the readme of km-editor](src/components/km-editor/readme.md) for its properties, methods, events, keys and styling.

### Forms

`<km-editor>` is a form field, as a `<textarea>`: with a `name`, its form submits its `value` (the string in the syntax of its text type). It can be `required` (an empty editor blocks the submission, with the message of the browser, or `labels.valueMissing`), `readonly` (selectable and copyable, submitted; code can still change its content, as with a native read-only field), `disabled` (or in a disabled `<fieldset>`: not editable, not focusable, not submitted), and show a `placeholder` while it is empty. A form reset gives back the value it had before the first change by the user. A `<label>` (`for` it, or around it) names it, and a click on the label focuses it.

```html
<form>
  <label for="message">Message</label>
  <km-editor id="message" name="message" required placeholder="Write here"></km-editor>
  <button>Send</button>
</form>
```

```js
editor.addEventListener('kmChange', event => save(event.detail.value)); // the focus left with another value, as a native change
editor.addEventListener('kmFocus', () => {});
editor.addEventListener('kmBlur', () => {});
editor.addEventListener('kmSelectionChange', event => console.log(event.detail.selection));
await editor.reportValidity(); // as a native control, but asynchronous
```

The classes `--disabled`, `--readonly`, `--invalid` and `--empty`, and `:state(user-invalid)`, are the hooks of the theme. Details, and the accessibility of the editor (role `textbox`, `aria-multiline`, its name), are in [the readme of km-editor](src/components/km-editor/readme.md#forms).

### With a script tag

The lazy build defines every component, and loads the code of each one when the page first uses it:

```html
<link rel="stylesheet" href="node_modules/dot-stash/dist/css/default.css" />
<script type="module" src="node_modules/k-meleon/dist/k-meleon/k-meleon.esm.js"></script>

<km-editor value="Hello"></km-editor>
```

### With a bundler

Import the components you use from `k-meleon/components` and define them; the bundler includes only those. They import the Stencil runtime (`@stencil/core`, a peer dependency to install) instead of bundling it, so that the components of several Stencil libraries share it.

```js
import { defineCustomElement } from 'k-meleon/components/km-editor.js';

defineCustomElement();
```

Or the lazy loader: `import { defineCustomElements } from 'k-meleon/loader'; defineCustomElements();`.

The editing engine, ProseMirror, is bundled in the component: an application that also uses ProseMirror gets a second copy of it, which k-meleon's never shares state with.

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
  components/km-editor/   the <km-editor> component, its styles and tests
  core/                   framework-agnostic TypeScript (no Stencil, no ProseMirror): the contracts, reading and writing values
  engine/                 the adapter of the editing engine (ProseMirror), the only code that imports it
  types/plain/            the plain text type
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

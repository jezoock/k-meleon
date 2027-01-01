# k-meleon

[Website and playground](https://jezoock.github.io/k-meleon/)

An advanced text editor, built as web components with [Stencil](https://stenciljs.com) and the [dot-stash](https://github.com/jezoock/dot-stash) UI library, to embed in any web application, mobile or desktop.

- **Plain text first**: the editor handles plain text; every other kind of text is a plugin, a _text type_.
- **Text types**: plain text and Markdown (V1), the screenplay (V2), a block builder (V3), autocompletion from linked data (V4), basic HTML and RTF. Code is on hold, and comes later.
- **Your own text types**: a text type describes its syntax with rules (delimiters such as `**bold**`, opening and closing tags such as `<b>bold</b>`, line prefixes such as `# `), which the editor reads and writes.

## Status

Early: `<km-editor>` edits plain text (KM-03), is a form field with its events, states and accessibility (KM-04), and takes its text type from a registry (KM-05); it has a toolbar (KM-07), a theme (KM-08), an integration kit (KM-09), the Markdown type (KM-11), with the consolidation (KM-17), a link dialog, a toolbar for plain text and a toolbar that docks above the on-screen keyboard, the screenplay type (KM-20), with full Fountain and printing (KM-21), the basic HTML type (KM-12) and the RTF type (KM-13). `<km-block-builder>` edits pages of blocks (KM-31 to KM-34). Plugins and linked entities (KM-40) carry autocompletion from linked data (KM-42, KM-43), stable since 0.6.0 under a [stability policy](docs/stability.md) (KM-53, KM-55). The plan, split into tasks (one pull request each), is in [docs/roadmap.md](docs/roadmap.md) (in French).

What a host can rely on from 0.6.0 is in the [stability policy](docs/stability.md); coming from 0.5, see the [migration guide](docs/migration/0.6.md), and from 0.6, the [guide to 0.7](docs/migration/0.7.md).

## Website

[jezoock.github.io/k-meleon](https://jezoock.github.io/k-meleon/) presents the project, with a live playground and the built [examples](examples/README.md). `npm run build:site` builds it into `site/dist/` (sources in `site/`, `scripts/build-site.mjs`), and `npm run test:site` opens it in Chromium; [`pages.yml`](.github/workflows/pages.yml) builds and tests it on pull requests and deploys it on pushes to `main`. Once, for the repository: Settings > Pages > Source: **GitHub Actions**.

## Integration

[docs/integration.md](docs/integration.md) is the guide to use k-meleon from plain HTML, a bundler, React 19, Vue 3 and Angular, with server-side rendering, a Content Security Policy and mobile and desktop shells (Capacitor, Electron, Tauri); [examples/](examples/README.md) has one runnable project per target.

## Architecture

The editor is layered: a framework-agnostic core (`src/core/`, the contracts between the editor, the text types and the plugins), text types as data (`src/types/`), an adapter around the editing engine, ProseMirror (`src/engine/`), and the Stencil components (`src/components/`). See [docs/architecture.md](docs/architecture.md), and the decisions behind it in [docs/adr/](docs/adr/README.md).

## Requirements

- Node.js 22 or later (`.nvmrc`), and npm.
- For the browser tests: Chromium, installed by Playwright (`npx playwright install chromium`); Firefox and WebKit to run them in those too (`npx playwright install firefox webkit`), and WebKit for `npm run test:examples`.

## Install

The package is not published to a registry. A project installs it from a release, by the address of its archive, or takes it from a built clone of the repository.

### From a release

Each release (a tag `v<version>`, see [Releasing](docs/integration.md#releasing)) has the package attached, built: the archive of `npm pack`, `k-meleon-<version>.tgz`. A project installs it by its address, which stays the same for that version:

```sh
npm install https://github.com/jezoock/k-meleon/releases/download/v0.6.0/k-meleon-0.6.0.tgz
```

npm writes the address in the `dependencies` of the project and the checksum of the archive in its lockfile. The project then imports the package as in [Integration](docs/integration.md).

### From a clone

```sh
git clone https://github.com/jezoock/k-meleon.git
cd k-meleon
npm ci
npm run build
```

`dot-stash`, the UI library the editor is built on, is a dependency, installed from its release archive. `npm start` serves a dev page (`src/index.html`) with the default theme of dot-stash.

## Usage

`<km-editor>` is a custom element. Its `value` is a string in the syntax of its text type; the package ships `plain` (the default: the text, one paragraph per line), `markdown` ([CommonMark and strikethrough](docs/types/markdown.md), with input rules while typing and a paste that reads Google Docs and Word), `html` ([a fragment of basic HTML](docs/types/html.md), safe by construction), `rtf` ([rich text as RTF](docs/types/rtf.md), read from word processors and copied to them) and `screenplay` ([a screenplay whose value is Fountain](docs/types/screenplay.md), with the Enter and Tab flow of screenwriting software, and print on A4 or US Letter with `print()`). [Text types](#text-types) says how to add others.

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
editor.addEventListener('kmPrompt', event => event.preventDefault()); // a command asks for arguments (the link): answer it yourself, through event.detail
await editor.reportValidity(); // as a native control, but asynchronous
```

The classes `--disabled`, `--readonly`, `--invalid` and `--empty`, and `:state(user-invalid)`, are the hooks of the theme. Details, and the accessibility of the editor (role `textbox`, `aria-multiline`, its name), are in [the readme of km-editor](src/components/km-editor/readme.md#forms).

### Events and their types

`<km-editor>` emits `kmInput`, `kmChange`, `kmSelectionChange`, `kmFocus`, `kmBlur`, `kmTypeChange`, `kmError` and, when a command asks the user for arguments, the cancelable `kmPrompt`. They are `CustomEvent`s that bubble and cross shadow roots. In TypeScript, `KmEditorCustomEvent<Detail>` (exported by `k-meleon`, as the other types of the contracts: `ValueChangeDetail`, `SelectionChangeDetail`, `PromptDetail`…) types a handler written outside the JSX of a framework, with the detail and the editor as `target`; `<km-toolbar>` emits no event of its own, so there is no `KmToolbarCustomEvent`.

```ts
import type { KmEditorCustomEvent, ValueChangeDetail } from 'k-meleon';

const onInput = (event: KmEditorCustomEvent<ValueChangeDetail>) => save(event.target.name, event.detail.value);
editor.addEventListener('kmInput', onInput as EventListener);
```

### Block builder

`<km-block-builder>` (V3) edits a page as a list of blocks, in the manner of WordPress Gutenberg: each text block has its own `<km-editor>`, of any text type; containers (columns) nest blocks. The user adds blocks with "+", reorders them by drag and drop or with the keyboard, and moves, duplicates, transforms and deletes them from a block toolbar ("Move to…" names each place: "Column 2 of Columns 1"). Its `value` is a string with each block between comment delimiters ([The block format](docs/blocks.md)), given back verbatim until the first change; it is a form field, as `<km-editor>` is.

```html
<km-block-builder name="page" label="Page"></km-block-builder>
```

```js
import { registerBlockType } from 'k-meleon/blocks';

registerBlockType({ name: 'acme/note', label: 'Note', text: { defaultType: 'plain' } }); // the builder brings the base blocks
builder.value = '<!-- km:acme/note -->\nRemember\n<!-- /km:acme/note -->\n<!-- km:paragraph -->\nText\n<!-- /km:paragraph -->';
builder.addEventListener('kmInput', event => console.log(event.detail.value));
```

Its `plugins` property gives every text block the same plugins (mentions, tags: [Autocompletion](docs/guides/autocomplete.md)), and `getEntities()` lists what the page mentions. See [Writing a block type](docs/guides/block-types.md) to add your own, [the readme of km-block-builder](src/components/km-block-builder/readme.md) for its actions, keys, accessibility and styling, and [ADR 0008](docs/adr/0008-block-builder.md) for its design.

### Toolbar

`<km-toolbar>` is generated from the `toolbar` of the active text type, its commands and its key bindings (WAI-ARIA toolbar pattern: one Tab stop, the arrow keys, Alt+F10 from the editor, Escape back). The editor renders it with the `toolbar` property, or put it anywhere with the id of the editor, even before the editor is in the page:

```html
<km-editor toolbar type="markdown"></km-editor>

<km-toolbar for="body"></km-toolbar>
<km-editor id="body" type="markdown" labels='{"bold": "Gras", "toolbar": "Mise en forme"}'></km-editor>
```

It follows the text type, the selection, `readonly` and `disabled`; a click runs the command and leaves the focus in the editor. Icons are those of dot-stash (the stylesheet of the page needs no change: the toolbar writes the icons it uses). `layout="auto"` (default) becomes a one-row, 44 px touch toolbar on a touch screen or when it is narrow; `layout="mobile"` and `layout="desktop"` force one. `dock="keyboard"` fixes it above the on-screen keyboard while the editor has the focus on a touch screen. The toolbar of `plain` has undo and redo; Markdown's has the link, which opens a dialog (`Mod-k` too, with or without a toolbar). See [the readme of km-toolbar](src/components/km-toolbar/readme.md) and [Prompts](src/components/km-editor/readme.md#prompts).

The English texts can be replaced by a French table that ships with the package, `import fr from 'k-meleon/labels/fr'` then `editor.labels = fr`; see [Localization](docs/guides/localization.md), which also says how to write another language.

### Source view and conversion

`mode="source"` (or the `toggle-source` command, which the toolbar of Markdown has as a button) shows the value as plain text, to edit it as typed; going back reads it, as one undo step. `plain` has no source view: its text is its source.

```js
editor.mode = 'source'; // kmModeChange
const report = await editor.convertTo('plain', { dryRun: true }); // what would be lost, nothing changes
await editor.convertTo('plain', { confirm: true }); // asks the user first when something is lost
```

`convertTo(type)` maps the content into another type and resolves a `ConversionReport` (the losses with their counts and what they became); `{ dryRun: true }` only reports, `{ confirm: true }` asks the user (or the host, through `kmPrompt`) when the conversion loses content, and an unknown type rejects with a `ConversionError`. The editor has no "Convert to…" menu: the host builds it. See [Source view](src/components/km-editor/readme.md#source-view), [Converting](src/components/km-editor/readme.md#converting) and [Clipboard](src/components/km-editor/readme.md#clipboard) (copy writes `text/plain` and a clean, safe `text/html`; paste between types reads each type's source).

### Text types

A text type says what a kind of text allows and how it is written. `type` names one; the editor finds it in the registry of the page, where the application registers it, as an object or as a loader that runs the first time an editor uses it. `plain` is always there.

To write your own, pass its definition to `defineTextType()` (exported by `k-meleon`): it checks the whole of it, lists every problem in one `TextTypeDefinitionError`, and returns it frozen. The guide, [Writing a text type](docs/guides/custom-text-types.md), goes from the smallest type to a complete one; [`examples/text-types/`](examples/text-types) has BBCode and a wiki syntax.

```js
import { registerTextType } from 'k-meleon';

// An object: there at once.
import { bbcode } from './my-types/bbcode.js';
registerTextType(bbcode);

// A loader: the module is fetched when an editor first uses the type, once for all the editors of the page.
registerTextType('markdown', () => import('k-meleon/types/markdown'));
```

```html
<km-editor type="markdown" value="# Hello"></km-editor>
```

- **Validation**: a type registered as an object is checked as `defineTextType()` does (`registerTextType()` throws a `TextTypeDefinitionError`); one given by a loader is checked when it loads (`type-load-failed`).
- **Names** are kebab-case (`markdown`, `block-builder`). Registering a name again replaces it for the editors that use it from then on (an editor keeps the type object it has until its `type` is set again); `plain` cannot be replaced, and `source` is deprecated (refused in 1.0.0: `km-editor--source` is the class of the source view). A loader gives the type itself, or a module with the type as its default export or as an export named after it (`markdown`, `blockBuilder`), and the type must have the name it was registered under.
- **The registry is the page's**: it lives on `globalThis`, so `registerTextType()` from `k-meleon` reaches the editors of the lazy build and of the standalone components alike, whichever bundle each comes from.
- **Loading**: while a type loads, the editor shows its `value` as the type it has reads it (`plain` at the start; class `--loading`, `aria-busy="true"` on the editable element) and `value` is unchanged; when the type arrives, the value is read in its syntax and `kmTypeChange` is emitted. A name nobody registered emits `kmError` (`type-unknown`), a loader that fails emits `kmError` (`type-load-failed`, `detail.cause` has the error): the editor stays on the type it has (`plain` at the start), with its value, and emits no `kmTypeChange`. So `type` names the type asked for, and the class `km-editor--<name>` the type in use. A failure is not remembered, but setting `type` to the value it already has does nothing (Stencil does not run the watcher): to try again, set `type` to another value first, or register the type and set it again. Register a type before the editors that use it load.
- **Changing `type`** on a live editor reads the current `value` in the syntax of the new type (it does not convert the content: that is `convertTo()`, see [Source view and conversion](#source-view-and-conversion)). It is a new state, not an edit: the undo history starts again, the caret goes to the start (positions do not map from one syntax to another; the focus stays in the editor), and the editor emits `kmTypeChange` (`detail.type`, `detail.previousType`), but no `kmInput` and no `kmChange`. The form value and the validity follow, and `value` stays the string it was until the user edits it.

**One entry point per text type**: `k-meleon/types/<name>` (`k-meleon/types/plain`) gives the type as its default export and as a named export (`plain`), and imports only the core. Importing it registers nothing: the application calls `registerTextType()`, so a bundler includes only the types it registers. They are built by `npm run build` into `dist/text-types/`.

**What registers what**: the lazy build (`k-meleon/loader`, `k-meleon/dist/k-meleon/k-meleon.esm.js`, the script-tag and CDN use) pre-registers its built-in types as lazy loaders, which cost nothing until an editor uses them, so `<km-editor type="markdown">` works without a call; a type the application registers under the same name wins. The standalone custom elements (`k-meleon/components`) pre-register nothing but `plain`: the application registers what it uses. The built-in types are `plain`, `markdown` ([docs/types/markdown.md](docs/types/markdown.md)), `html` ([docs/types/html.md](docs/types/html.md)), `rtf` ([docs/types/rtf.md](docs/types/rtf.md)) and `screenplay` ([docs/types/screenplay.md](docs/types/screenplay.md)); code (on hold) arrives with its task, one line in `src/built-in-types.ts`.

### Plugins and linked entities

A plugin adds code to an editor: it watches the text at the caret, decorates it, takes keys and shows an element next to the caret, as an autocompletion of mentions does. `editor.plugins = [plugin]` gives the host's; a text type can bring its own. What it inserts is a linked entity, the `entity` atom, which Markdown writes `[@Léa](km:user/42)` and HTML `<span data-km-entity="user" data-id="42">@Léa</span>`; `editor.getEntities()` and `readEntities(type, value)` (of `k-meleon`, in Node too) list them. `createAutocomplete()` of `k-meleon/autocomplete` is that autocompletion, on the list of dot-stash: `editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider }] })]`, with ready-made providers for a list (`staticSource`) and for JSON (`jsonSource`), and the character names of a screenplay (`characterNames`). See [Editor plugins](docs/guides/plugins.md) and [Autocompletion](docs/guides/autocomplete.md).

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

## Theming

k-meleon ships a theme, built with the SCSS engine of [dot-stash](https://github.com/jezoock/dot-stash). The components carry only their structure; the look (colors, borders, radii, fonts, the typography of the content, the focus ring, light and dark) is in `dist/css/k-meleon.css`.

```html
<link rel="stylesheet" href="node_modules/k-meleon/dist/css/k-meleon.css" />
```

Or from a bundler: `import 'k-meleon/dist/css/k-meleon.css';`.

- **With the theme of dot-stash**: load `dot-stash/dist/css/default.css` too, in any order. The theme reads dot-stash's tokens (`var(--ds-color-gray-dark)`, `--ds-radius-sm`, `--ds-focus-*`, the font families), so a page that changes one (`:root { --ds-color-primary-base: #0d9488 }`, or a recompiled theme) restyles the editor.
- **Without it**: the stylesheet writes the tokens it reads, on `:where(:root)` (the groups color, font, space, radius and focus; the colorset, icons and breakpoints are left out, which keeps it near 15 kB). `:where()` gives them no specificity, so the theme of dot-stash, a copy of it or any rule of the page wins, wherever it loads, and the stylesheet needs nothing else.

### Customizing

The theme sets the `--km-*` custom properties documented in [km-editor](src/components/km-editor/readme.md#styling) and [km-toolbar](src/components/km-toolbar/readme.md#styling), plus the look rules that cannot be custom properties. Its declarations have no specificity (`:where(km-editor)`): override one with a rule of your own on the element.

```css
km-editor {
  --km-editor-border-radius: 0.75rem;
  --km-content-link-color: rebeccapurple;
}
```

The colors come from roles, `--km-color-<role>` (`surface`, `surface-alt`, `text`, `text-muted`, `border`, `separator`, `hover`, `pressed`, `pressed-border`, `accent`, `caret`, `link`, `code-background`, `selection-background`, `selection-text`, `invalid`, `readonly-background`, `menu-background`, `shadow`, `scheme`), the only properties that change with the mode. Change a role in the scope where it should apply (`:root`, `.km-theme-dark`, `@media (prefers-color-scheme: dark)`).

### Dark mode

- The dark values apply when `prefers-color-scheme: dark` matches.
- A page forces a mode with a class on an ancestor of the editor (the root element, a wrapper): `.km-theme-dark` or `.km-theme-light`. The class beats the preference, and the nearest ancestor wins.
- `color-scheme` is set on the editor and the toolbar, so the scrollbars and native widgets follow.
- dot-stash has no dark tokens: the dark values are picked from its palette (darkest and darker grays, the lightest tints) in `scss/themes/default/_modes.scss`.

### Recompiling from SCSS

The package ships `scss/`. Compile `scss/themes/default/index.scss` with Dart Sass (1.107 or later) and the `node_modules` folder as a load path, as dot-stash documents for its own themes:

```sh
sass --load-path=node_modules node_modules/k-meleon/scss/themes/default/index.scss public/k-meleon.css
```

To use your own dot-stash configuration (colors, fonts, radii), copy the theme folder and forward the engine with your tokens in its `_tokens.scss`: `@forward 'dot-stash/scss/engine' with ($colors: (…) !default);`. The partials are `_modes.scss` (the colors by role), `_editor.scss`, `_toolbar.scss`, `_content.scss` (the typography of the standard blocks and marks) and `_screenplay.scss` (the page of the screenplay type).

### Accessibility

The text and placeholder of the editor have a contrast of at least 4.5:1 with their background, and its border, the focus ring and the pressed buttons at least 3:1, in both modes (checked by `scss/themes/default/theme.spec.ts`). The focus ring is dot-stash's (width, style and offset tokens) around the editor while the focus is in it or its toolbar; an outline is removed only where another focus style replaces it. With `forced-colors: active` the theme leaves the colors to the system, and keeps borders and outlines visible.

## npm scripts

| Script                              | What it does                                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                     | Builds `dist/` (lazy build, custom elements, `text-types/`, `blocks/`, `css/`), `loader/` and `www/`                               |
| `npm run build:css`                 | Compiles the theme (`scss/themes/default`) to `dist/css/k-meleon.css` (`build` runs it after Stencil)                              |
| `npm run api`                       | Builds, then writes the reports of the public API into `api/` ([architecture](docs/architecture.md#the-reports-of-the-public-api)) |
| `npm run examples`                  | Builds and packs k-meleon (`npm pack`), then installs the archive in each example (`examples/`) and builds it                      |
| `npm run test:examples`             | Opens the built examples under device emulation (Chromium: a phone, a desktop; WebKit: an iPhone)                                  |
| `npm run check:build`               | Checks that `k-meleon/types/<name>` and `k-meleon/blocks` import in Node ESM (after a build)                                       |
| `npm run check:package`             | Installs the archive of `npm pack` by its address in a new project and checks it (after a build; the release)                      |
| `npm run check:api`                 | Fails when `api/` differs from the build (after a build; CI)                                                                       |
| `npm run release:notes`             | Prints the notes of the release: the section of CHANGELOG.md for the version (`-- --tag v<version>` checks it)                     |
| `npm start`                         | Dev server (watch and serve `www/`)                                                                                                |
| `npm run clean`                     | Removes `dist/`, `www/`, `loader/` and `.stencil/`                                                                                 |
| `npm test` / `npm run test:watch`   | Unit tests (Vitest, Stencil's simulated DOM) the theme's and the scripts' (Node)                                                   |
| `npm run test:browser`              | Browser tests (Vitest via Playwright; Chromium unless `KM_BROWSERS` says more; run `npm run build` first)                          |
| `npm run lint` / `npm run lint:fix` | ESLint                                                                                                                             |
| `npm run lint:css`                  | Stylelint on `src/**/*.scss` and `scss/**/*.scss`                                                                                  |
| `npm run typecheck`                 | TypeScript, sources and tests; the type tests of the plugin and autocompletion APIs under `strict` too                             |
| `npm run format` / `format:check`   | Prettier, write or check                                                                                                           |

## Project structure

```text
src/
  components/km-editor/   the <km-editor> component, its styles and tests
  components/km-toolbar/  the <km-toolbar> component: items from the text type, icons, roving tabindex, menus, mobile layout
  components/km-block-builder/  the <km-block-builder> component: lists of blocks, keys, toolbar, renderers
  core/                   framework-agnostic TypeScript (no Stencil, no ProseMirror): the contracts, reading and writing values
  core/blocks/            the block model of the block builder (V3): k-meleon/blocks
  autocomplete/           the autocompletion plugin (V4): k-meleon/autocomplete
  engine/                 the adapter of the editing engine (ProseMirror), the only code that imports it
  types/plain/            the plain text type
  types/markdown/         the Markdown text type (data)
  types/screenplay/       the screenplay text type, its Fountain codec and its paginator
  index.ts                the package entry point
  default-registry.ts     the registry of the page and registerTextType()
  built-in-types.ts       the built-in types of the lazy build, as lazy loaders
  global.ts               the Stencil global script: registers the built-in types
  index.html              the dev page
scss/themes/default/     the theme (SCSS, shipped in the package), and the test of its contrast
scripts/                  the build of the text type entry points and of the theme, and the checks
api/                      the reports of the public API (npm run api)
test/
  fixtures/               text types and block types written against the contracts (test-only)
  blocks/                 the block model against hostile values and JSON, and its linear-time tests
  markdown/               the differential test of the Markdown type against commonmark.js (a dev dependency)
  helpers/                helpers of the unit and browser tests
  setup/                  Vitest setup files
docs/
  architecture.md         layers, data flow, extension points
  blocks.md               the value format of the block builder and k-meleon/blocks
  stability.md            the public API and the rules of its changes
  migration/              how to move from one minor version to the next
  types/                  one page per text type
  adr/                    architecture decision records
  roadmap.md              the plan, in French
```

## Tests

- Unit tests (`src/**/*.spec.ts`) run in Stencil's simulated DOM, without a browser: `npm test`.
- Browser tests (`src/**/*.browser.ts`) run the build in a browser: `npm run build`, then `npm run test:browser`. They run in Chromium; `KM_BROWSERS` chooses others, a comma-separated list of `chromium`, `firefox` and `webkit` (`KM_BROWSERS=chromium,firefox,webkit npm run test:browser`), and CI runs one job for each. To use a Chromium that is already on the machine, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its path. The assertions on the accessibility tree (`accessibleNode()`) run in Chromium only, as it is read through the Chrome DevTools Protocol: the ARIA roles, names and states are checked in every browser (`hasAccessibilityTree`, `test/helpers/browser.ts`).

## License

[MIT](LICENSE)

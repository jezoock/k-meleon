# Examples

One small, runnable project per way of using k-meleon. Each shows the same page: an editor with its toolbar and the theme, a value bound to the state of the framework (`kmInput` and the `value` property), a form submit that shows the submitted value (`<km-editor name>` is form-associated), a registered text type (`notes`: `plain` plus undo and redo buttons) and a dark mode toggle (`.km-theme-dark`).

| Folder               | Entry point                                  | Highlights                                                              |
| -------------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| [`html`](html)       | `dist/k-meleon/k-meleon.esm.js` (lazy build) | No build step, any static server                                        |
| [`vite`](vite)       | `k-meleon/components/<tag>.js`               | Vanilla TypeScript, one `defineCustomElement()` per tag                 |
| [`react`](react)     | `k-meleon/components/<tag>.js`               | React 19: `value` as a property, `onkmInput`, typed JSX                 |
| [`vue`](vue)         | `k-meleon/components/<tag>.js`               | Vue 3: `isCustomElement`, `:value` and `@kmInput`                       |
| [`angular`](angular) | `k-meleon/components/<tag>.js`               | Standalone, `CUSTOM_ELEMENTS_SCHEMA`, a copyable `ControlValueAccessor` |

The guide is [docs/integration.md](../docs/integration.md).

## Text types

[`text-types/`](text-types) is not an application: it holds two text types written with `defineTextType()`, [BBCode](text-types/bbcode.ts) and [a wiki syntax](text-types/wiki.ts), with their tests (`npm test`). The [guide](../docs/guides/custom-text-types.md) explains them, and the playground of the website offers both.

## Block types

[`blocks/`](blocks) holds a block type of the page, [a callout](blocks/callout.ts) with its [stylesheet](blocks/callout.css) and tests, which the block builder page of the website uses. The [guide](../docs/guides/block-types.md) explains it.

## Run them

Every example depends on k-meleon through the archive of `npm pack` (`file:../.pack/k-meleon.tgz`), not through source paths, as an application will install a release. From the root of the repository:

```sh
npm ci
npm run examples          # npm run build, npm pack, then npm install and npm run build in each example
npm run test:examples     # opens the built examples as a phone and as a desktop (needs Chromium and WebKit: see below)
node scripts/examples.mjs --only react,vue   # some of them; also --skip-build and --skip-pack
```

Then `cd examples/<name> && npm run dev` (`npm start` for `html` and `angular`).

`npm run test:examples` uses the devices of Playwright (`Pixel 7`, `iPhone 15` for `html`, `Desktop Chrome`) and checks that the editor renders, that the toolbar is in mobile mode (`km-toolbar--mobile`) on the phone and not on the desktop, that a tap focuses the editor, that typing updates the bound value, that the submit shows the value, that the toolbar buttons are at least 44 × 44 px on the phone, and the dark mode toggle. The iPhone runs in WebKit, the engine of iOS, the other devices in Chromium. Browsers: `npx playwright install chromium webkit`; `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome` for a Chromium of the machine, and `KM_IPHONE_BROWSER=chromium` for the iPhone in Chromium on a machine without WebKit.

## Lockfiles

The examples have no committed lockfile (`.gitignore`): the archive of k-meleon has a new checksum with every build, so a lockfile would be wrong at once, and Angular's alone is thousands of lines that every dependency bump would churn. `scripts/examples.mjs` installs without one (`--no-package-lock`), so the examples take the latest version in their ranges; CI caches `~/.npm`, keyed on the `package.json` files. The root lockfile and the root `package.json` do not know the examples: their dependencies (React, Vue, Angular…) stay in their own folders. The root `lint` and `format:check` cover their sources; `typecheck` and `lint:css` do not (each example type-checks in its own `npm run build`).

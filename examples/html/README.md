# k-meleon in plain HTML

No build step: a page, a script and the files of the package. It uses the lazy build, `dist/k-meleon/k-meleon.esm.js`, which defines `<km-editor>` and `<km-toolbar>` and loads the code of each when the page uses it. The loader (`k-meleon/loader`, `defineCustomElements()`) does the same from a script.

What it shows:

- the theme, `k-meleon/dist/css/k-meleon.css`;
- a value bound to the page with `kmInput` and the `value` property;
- a form submit: `<km-editor name>` is form-associated, so `new FormData(form)` has its value;
- a registered text type (`notes`, which is `plain` plus undo and redo buttons: `plain` has no toolbar buttons, so its `<km-toolbar>` stays hidden; see `registerTextType()`) in `types.js`;
- a dark mode toggle with `.km-theme-dark`;
- in `blocks.html`, the block builder (`<km-block-builder>`, experimental) with a block type of the page.

## Run

From the repository root, build and pack k-meleon, as a consumer would get it:

```sh
npm ci && npm run build
npm pack --pack-destination examples/.pack && mv examples/.pack/k-meleon-*.tgz examples/.pack/k-meleon.tgz
```

or let `node scripts/examples.mjs` do it (`npm run examples`). Then:

```sh
cd examples/html
npm install
npm start   # any static server works: python3 -m http.server, nginx…
```

Open http://localhost:5170. In your own project, the dependency is the release archive instead of `file:../.pack/k-meleon.tgz` (see `docs/integration.md`).

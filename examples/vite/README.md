# k-meleon on Vite (vanilla TypeScript)

Uses the standalone custom elements, `k-meleon/components/<tag>.js`: one module per tag, each with a `defineCustomElement()`, so Vite includes only the components the page uses. They import the Stencil runtime, `@stencil/core` (a peer dependency of k-meleon), instead of bundling it. Nothing is registered by importing: the app defines its tags, and registers its text types (`registerTextType()`, in the comments of `src/main.ts`).

What it shows: the theme (`import 'k-meleon/dist/css/k-meleon.css'`), a value bound to the page with `kmInput` and `value`, a form submit (`FormData`), a registered text type (`notes`, which is `plain` plus undo and redo buttons: `plain` has no toolbar buttons, so its `<km-toolbar>` stays hidden; see `registerTextType()`), and a dark mode toggle with `.km-theme-dark`. The global types `HTMLKmEditorElement` come from `k-meleon/components/km-editor.js`.

## Run

Build and pack k-meleon first (`npm run examples` from the repository root does it; see `examples/html/README.md` for the commands), then:

```sh
cd examples/vite
npm install
npm run dev     # or: npm run build && npm run preview
```

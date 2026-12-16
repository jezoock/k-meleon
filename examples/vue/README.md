# k-meleon in Vue 3

Vue 3 uses custom elements as they are, with two settings:

- `vite.config.ts`: `compilerOptions.isCustomElement: tag => tag.startsWith('km-')`, so Vue does not look for a component named `km-editor` (no "failed to resolve component" warning). Without a build step, set `app.config.compilerOptions.isCustomElement` instead.
- the binding: `:value="text"` sets the `value` property (Vue sets a prop as a property when the element has it) and `@kmInput="text = $event.detail.value"` listens to the event `kmInput`. The case is kept for a custom element, so `@kmInput` and `@kmChange` work as written. `v-model` does not, as the element has no `modelValue` prop.

What it shows: the theme, the bound value, a form submit (`FormData`: `<km-editor name>` is form-associated), a registered text type (`notes`, which is `plain` plus undo and redo buttons: `plain` has no toolbar buttons, so its `<km-toolbar>` stays hidden; see `registerTextType()`)`in the comments of`src/App.vue`), and a dark mode toggle with `.km-theme-dark`.

## Run

Build and pack k-meleon first (`npm run examples` from the repository root does it; see `examples/html/README.md` for the commands), then:

```sh
cd examples/vue
npm install
npm run dev     # or: npm run build && npm run preview
```

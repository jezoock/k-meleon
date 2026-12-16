# k-meleon in React 19

React 19 supports custom elements itself, so there is no wrapper and no ref:

- a prop is set as a **property** when the element has it once it is defined (`value`, `required`, `labels`, `readonly`…), so the elements are defined (`defineCustomElement()`) in `src/main.tsx` before the first render; otherwise it is an attribute, which works for strings and booleans too;
- a prop named `on<EventName>` listens to the event `<EventName>`, **case-sensitive**: `onkmInput` and `onkmChange` listen to `kmInput` and `kmChange`. `onKmInput` would listen to `KmInput`, which is never emitted;
- `value={text}` with `onkmInput` is a controlled value: the editor ignores a value it already has, so there is no loop and no caret jump.

`src/km-elements.d.ts` is a small typed JSX declaration for `<km-editor>` and `<km-toolbar>` (props from `Components.KmEditor`, `Components.KmToolbar`, and the `onkm*` event props); copy it into your project.

What it shows: the theme, the bound value, a form submit (`FormData`: `<km-editor name>` is form-associated), a registered text type (`notes`, which is `plain` plus undo and redo buttons: `plain` has no toolbar buttons, so its `<km-toolbar>` stays hidden; see `registerTextType()`)`in the comments of`src/App.tsx`), and a dark mode toggle with `.km-theme-dark`.

## Run

Build and pack k-meleon first (`npm run examples` from the repository root does it; see `examples/html/README.md` for the commands), then:

```sh
cd examples/react
npm install
npm run dev     # or: npm run build && npm run preview
```

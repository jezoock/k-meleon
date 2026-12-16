# k-meleon in Angular

A standalone application (Angular 22, the `application` builder, no zone.js) with the standalone custom elements, `k-meleon/components/<tag>.js`, defined in `src/main.ts`.

- `schemas: [CUSTOM_ELEMENTS_SCHEMA]` on the component lets its template use `<km-editor>` and `<km-toolbar>` (a tag with a dash, and any property on it). Without it, Angular reports an unknown element.
- `[value]="text()"` sets the property and `(kmInput)="onInput($event)"` listens to the event. The event is a `CustomEvent<ValueChangeDetail>`, but Angular types it as `Event`: cast it, as `src/app/app.ts` does.
- Reactive forms: k-meleon ships no Angular wrapper, so `src/app/km-editor-value-accessor.ts` is a copyable `ControlValueAccessor` directive (about 40 lines) for `formControlName`, `[formControl]` and `ngModel`. The example uses it on a second editor.

What it shows: the theme (`styles` of `angular.json`), the bound value, a form submit (`FormData`: `<km-editor name>` is form-associated), a registered text type (`notes`, which is `plain` plus undo and redo buttons: `plain` has no toolbar buttons, so its `<km-toolbar>` stays hidden; see `registerTextType()`)`in the comments of`src/app/app.ts`), and a dark mode toggle with `.km-theme-dark`.

## Run

Build and pack k-meleon first (`npm run examples` from the repository root does it; see `examples/html/README.md` for the commands), then:

```sh
cd examples/angular
npm install
npm start       # or: npm run build, which writes dist/k-meleon-example/browser
```

Angular 22 needs Node 22.22.3 or later (the repository asks for Node 22).

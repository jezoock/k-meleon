# Integrating k-meleon

How to install k-meleon in an application and use `<km-editor>` and `<km-toolbar>` from plain HTML, a bundler, React 19, Vue 3 or Angular, and in a mobile or desktop shell. There are no framework wrappers (ADR [0005](adr/0005-packaging-and-entry-points.md), decision D6): the components are custom elements, and the framework uses them as they are. [`examples/`](../examples/README.md) has one small, runnable project per target; each shows the same page (an editor with its toolbar, a bound value, a form submit, a registered text type and a dark mode toggle), and every one installs k-meleon from the archive of `npm pack`, as an application will.

From 0.6.0, what an application can rely on across versions is in the [stability policy](stability.md).

## Install

k-meleon is not published to a registry. Like dot-stash, it is installed from a release: each release has the package attached, built, as the archive of `npm pack`, `k-meleon-<version>.tgz`. An application installs it by the address of that file on the release page, here version 0.6.0:

```sh
npm install https://github.com/jezoock/k-meleon/releases/download/v0.6.0/k-meleon-0.6.0.tgz
npm install @stencil/core        # only for k-meleon/components, see "Choosing an entry point"
```

npm writes the address in the `dependencies` of the application and the checksum of the archive in its lockfile; nothing is built on install. To change the version, install the address of another release. The archive depends on `dot-stash` (the theme engine and the icons), which npm installs from its own release the same way. While a repository is private, GitHub serves the files of its releases to an authenticated request of the API only, which npm cannot make: download the archive first (`gh release download v<version> --repo jezoock/k-meleon --pattern 'k-meleon-*.tgz' --dir vendor`) and install the file (`npm install ./vendor/k-meleon-<version>.tgz`).

To install a version that has no release, or to try a change, build the archive from a clone, which is what `npm run examples` does for the examples:

```sh
git clone https://github.com/jezoock/k-meleon.git && cd k-meleon
npm ci && npm run build
npm pack                          # writes k-meleon-<version>.tgz
npm install ../k-meleon/k-meleon-<version>.tgz   # in your application
```

Node.js 22 or later is needed to build, not to use the archive (the Angular example needs Node.js 22.22.3 or later, as Angular does). Requirements of the browser are in [Mobile and desktop shells](#mobile-and-desktop-shells).

## Choosing an entry point

| You write                                                                                    | Entry point                                                                            | Built-in text types                 | Needs                       |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------- |
| A page with no build step                                                                    | `<script type="module" src=".../node_modules/k-meleon/dist/k-meleon/k-meleon.esm.js">` | Pre-registered, as lazy loaders     | The files of `dist/` served |
| An application with a bundler, that wants every component, loaded when used                  | `import { defineCustomElements } from 'k-meleon/loader'`                               | Pre-registered, as lazy loaders     | Nothing else                |
| An application with a bundler, that wants only some components, and a say in what it bundles | `import { defineCustomElement } from 'k-meleon/components/km-editor.js'`               | `plain` only: you register the rest | `@stencil/core` (a peer)    |

- **The lazy build** (`k-meleon/loader` and `k-meleon.esm.js`) defines every component (`km-editor`, `km-toolbar`, `km-block-builder`, and `ds-sortable` and `ds-suggestions` of dot-stash, which the builder and the autocompletion use) at once and loads the code of each when the page first uses its tag, in chunks (`p-*.js`, `*.entry.js`) that sit next to the entry. Serve the whole `dist/k-meleon/` folder. It also runs the global script that **pre-registers the built-in text types** as lazy loaders (they cost nothing until an editor uses them), so `<km-editor type="markdown">` works without a call; a type the application registers under the same name wins. The built-in types are `plain`, `markdown`, [`html`](types/html.md), [`rtf`](types/rtf.md) and `screenplay`.
- **The standalone custom elements** (`k-meleon/components/<tag>.js`) are one module per tag, each with a `defineCustomElement()`; nothing is defined by importing them. The bundler of the application bundles them, so only the components used end up in the build. They import the Stencil runtime (`@stencil/core`) instead of bundling it. They do **not** run the global script, so the built-in types are **not** pre-registered: the application registers what it uses (`plain` is always there), and the bundler includes only those. `defineCustomElement()` of `km-editor` also defines `km-toolbar`, which it renders for its `toolbar` property; the examples define both, which does no harm. The list of the autocompletion, `ds-suggestions` (with `ds-icon`) of dot-stash, is not in that code: the editor loads it with a dynamic `import()` when a plugin first shows a list, and defines it then, unless the page defined it already, so an application without autocompletion does not load it. The bundler puts it in a chunk of its own, to deploy with the others. `defineCustomElement()` of `km-block-builder` defines it at once, for its "/" menu. `k-meleon/components` (no tag) re-exports the core and the Stencil helpers, and defines nothing.
- **The core**, `import { registerTextType } from 'k-meleon'`, is the same in both: the registry of text types lives on `globalThis`, so a type registered from `k-meleon` reaches the editors of the lazy build and of the standalone components alike.
- **The autocompletion**, `import { createAutocomplete } from 'k-meleon/autocomplete'`, is an editor plugin, with ready-made sources (`staticSource`, `jsonSource`) and the character names of a screenplay (`characterNames`); the same in both builds: it imports no component. The editor loads and defines its list, `ds-suggestions`. See [Autocompletion](guides/autocomplete.md).
- **The block model**, `import { createBlockModel } from 'k-meleon/blocks'`, reads, checks and writes the values of the block builder (V3) without the components, in the browser or in Node, and writes their static HTML; it imports nothing. See [The block format](blocks.md).
- **Types for TypeScript**: `HTMLKmEditorElement`, `HTMLKmToolbarElement` and `HTMLKmBlockBuilderElement` are global once one of the entry points is imported; `Components`, `JSX` and the detail types (`ValueChangeDetail`, `EditorProperties`, `EditorEventMap`…) are exported by `k-meleon`.

The editing engine, ProseMirror, is bundled in the components: an application that also uses ProseMirror gets a second copy of it.

## Registering text types

`plain` is always registered. Any other type is registered once, before the editors that use it load, with the type object or with a loader that runs when an editor first uses it:

```js
import { registerTextType } from 'k-meleon';
import plain from 'k-meleon/types/plain'; // `k-meleon/types/<name>`: the type, importing it registers nothing

// An object: there at once. `notes` is `plain` under another name, its toolbar written out (the examples register it).
registerTextType({
  ...plain,
  name: 'notes',
  label: 'Notes',
  toolbar: [
    { command: 'undo', icon: 'undo' },
    { command: 'redo', icon: 'redo' },
  ],
});

// A loader: the module is fetched when an editor first uses the type, once for all the editors of the page.
registerTextType('markdown', () => import('k-meleon/types/markdown'));
```

```html
<km-editor type="notes"></km-editor>
```

- **Your own type**: `defineTextType()` checks a definition and lists every problem at once; `registerTextType()` applies the same rules. See [Writing a text type](guides/custom-text-types.md).
- **A text type brings its own toolbar**: the buttons of a `<km-toolbar>` are those of the type of its editor. `plain` has undo and redo; `notes`, which the examples register, writes them out to show how.
- **Without a bundler**, `dist/index.js` and `dist/text-types/plain.js` are plain ES modules with only relative imports, so a page can import them from `node_modules/k-meleon/` (`examples/html/types.js`). Put the module that registers before the script of k-meleon, as module scripts run in order.
- Names are kebab-case; a name registered again replaces the type for the editors that use it from then on; `plain` cannot be replaced. A name nobody registered emits `kmError` (`type-unknown`). The rules of the registry are in the [README](../README.md#text-types).

## The theme

The components carry only their structure; the look is in one stylesheet, `k-meleon/dist/css/k-meleon.css` (about 16 kB). Load it from the page (`<link rel="stylesheet" href="node_modules/k-meleon/dist/css/k-meleon.css">`) or from a bundler (`import 'k-meleon/dist/css/k-meleon.css'`; Angular: in the `styles` of `angular.json`). It works without the theme of dot-stash; with `dot-stash/dist/css/default.css` loaded too, a change of a `--ds-*` token restyles the editor. [Theming](../README.md#theming) in the README lists the custom properties and the SCSS build.

**Dark mode**: the dark values apply with `prefers-color-scheme: dark`; a class on an ancestor forces a mode and beats the preference: `.km-theme-dark` or `.km-theme-light`.

```js
document.documentElement.classList.toggle('km-theme-dark', dark);
```

**The screenplay font.** The [screenplay type](types/screenplay.md) is shown in Courier Prime where the page has it, else in Courier New. The package ships it with an optional stylesheet, `k-meleon/fonts/courier-prime.css` (woff2 files beside it, SIL Open Font License in `dist/fonts/OFL.txt`), which the theme does not load: `import 'k-meleon/fonts/courier-prime.css'`, or link `node_modules/k-meleon/dist/fonts/courier-prime.css` (serve the whole `dist/fonts/` folder). `--km-screenplay-font` names another font.

## Forms

`<km-editor>` is a form field, as a `<textarea>`: form-associated. With a `name`, its form submits its `value`, the string in the syntax of its text type. It can be `required` (an empty editor blocks the submission), `readonly` (submitted), `disabled` (or inside a disabled `<fieldset>`: not submitted), and a form reset gives back its first value. A `<label for>` names it and a click on the label focuses it.

```js
form.addEventListener('submit', event => {
  event.preventDefault();
  const message = new FormData(form).get('message'); // the value of <km-editor name="message">
});
```

All the examples submit this way, in each framework, so the form needs no state of its own. For a controlled value, bind `value` and `kmInput` as below. Angular's reactive forms need a `ControlValueAccessor` (below).

## The block builder

`<km-block-builder>` (V3) edits a page of blocks; its `value` is a string ([The block format](blocks.md)), and it is a form field as `<km-editor>` is (`name`, `required`, `readonly`, `disabled`, reset), with the same events (`kmInput`, `kmChange`, `kmFocus`, `kmBlur`, `kmError`, `kmPrompt`). It brings the base blocks (`paragraph`, `heading`, `list`, `quote`, `code`, `image`, `separator`, `columns`); `allowedBlocks` (`allowed-blocks`) bounds those it offers. A page registers its own block types with `registerBlockType()` before setting a value ([Writing a block type](guides/block-types.md)).

```js
import { registerBlockType } from 'k-meleon/blocks';

registerBlockType({ name: 'acme/note', label: 'Note', text: { defaultType: 'plain' } });
builder.value = stored; // given back verbatim until the user changes something
builder.addEventListener('kmInput', event => save(event.detail.value));
```

It brings its own tools: one undo history for the whole page (`undo()`, `redo()`, `canUndo`, `canRedo`, `kmHistoryChange`, Mod-z and the buttons above the blocks), "/" to choose a block in an empty one, Enter and Backspace across blocks, a settings panel for the selected block, one formatting toolbar (no `<km-toolbar>` to add), and a layout for phones that docks the tools above the keyboard. Keep `<meta name="viewport" content="width=device-width, initial-scale=1">` on the page, as for the editor. An editor of the page outside the builder is not concerned.

**Images.** Give the builder an upload to let the user bring files (picked, dropped, pasted); without one, an image takes a URL. It stores the file and resolves with its address, which is kept only when safe (`data:` and `blob:` are not):

```js
builder.upload = async (file, { signal }) => (await (await fetch('/images', { method: 'POST', body: file, signal })).json()).url;
```

**Check the files on the server.** `accept="image/*"` and the check of the builder rest on `file.type`, which the client gives: any bytes can be sent under any type, and `image/svg+xml` is an image to both. The server that stores a file decides what it takes (from its content, a list of formats), and must not serve an upload as active content from the origin of your pages: an SVG or an HTML file opened there runs its scripts with the user's session. Serve uploads from another origin, or with `Content-Disposition: attachment`, a fixed `Content-Type` and `X-Content-Type-Options: nosniff`.

While an upload is pending, the builder is invalid, so that its form is not submitted without the picture; `pendingUploads` and `kmUploadChange` say so to a page that saves otherwise.

A Content Security Policy of the page needs `img-src` for the addresses the images have.

**Showing a page without the builder.** Store the HTML beside the value: `await renderBlocksToHtml(value, { textTypes })` of `k-meleon/blocks`, run on the server from the value it stores, never HTML posted by a client ([Static HTML](blocks.md#static-html)).

It uses `ds-sortable` and `ds-suggestions` (its "/" menu) of dot-stash, which the lazy build defines with it and `defineCustomElement()` of `k-meleon/components/km-block-builder.js` defines too. `builder.plugins` gives the editor of every text block the host's plugins, an autocompletion for example ([In the block builder](guides/autocomplete.md#in-the-block-builder-plugins)), and `builder.getEntities()` lists the linked entities of the page: the keys go to an open list before the builder. Its texts come from `labels` (`k-meleon/labels/fr` has them in French). See [the readme of km-block-builder](../src/components/km-block-builder/readme.md).

## Plugins and linked entities

`plugins` (a property) gives an editor the host's plugins, before those of its text type: code that watches the text at the caret, decorates it, takes keys and shows a list in the editor's overlay layer, as an autocompletion does. Give an array of other plugin objects to change them (the same objects in a new array keep running); a plugin runs while the rich view is in the page. See [Editor plugins](guides/plugins.md).

```js
import { createAutocomplete } from 'k-meleon/autocomplete';

editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: { search: (query, { signal }) => fetchPeople(query, signal) } }] })];
```

**Autocompletion** is such a plugin, in an entry point of its own: `k-meleon/autocomplete`. Its list is `<ds-suggestions>` of dot-stash, which both builds load when a list first opens; the theme styles it. Triggers (`@`, `#`, `[[`, a pattern, a textblock type), providers (a list, a server), keys, accessibility, placement and its texts are in [Autocompletion](guides/autocomplete.md). It works in the text blocks of the block builder too, by `builder.plugins` or their text type.

What an autocompletion inserts is a linked entity (`kind`, `id`, `label`), kept in the value: `[@Léa](km:user/42)` in Markdown, `<span data-km-entity="user" data-id="42">@Léa</span>` in HTML, the label alone in the other types. On the server, list the entities of a stored value to notify the people mentioned, without a browser:

```js
import { readEntities } from 'k-meleon';
import { markdown } from 'k-meleon/types/markdown';

for (const { kind, id } of readEntities(markdown, stored)) if (kind === 'user') notify(id);
```

`editor.getEntities()` gives the same in the page. A `km:` URL is never a link, and an entity that does not fit its limits is not one ([Markdown](types/markdown.md#linked-entities), [HTML](types/html.md#linked-entities)). The overlay layer is fixed over the viewport, in the top layer where the browser has popovers; without them, `--km-editor-overlay-z-index` (1000) places it.

## Events and properties

The value is the `value` property (also an attribute, for strings). Each change by the user emits `kmInput` with the new value in `detail.value`; `kmChange` comes when the focus leaves with another value, as the native `change`. A change from code (`value = …`, `setValue()`) emits nothing, and setting the value the editor already has does nothing, so writing back the value of each `kmInput` is safe: no loop, no caret jump. The event names are camelCase and case-sensitive.

| Target     | The value in          | The event                                                 | Notes                                                |
| ---------- | --------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| JavaScript | `editor.value = text` | `editor.addEventListener('kmInput', e => e.detail.value)` |                                                      |
| React 19   | `value={text}`        | `onkmInput={e => setText(e.detail.value)}`                | Lower-case `on`, then the exact event name           |
| Vue 3      | `:value="text"`       | `@kmInput="text = $event.detail.value"`                   | `isCustomElement` for `km-` tags; no `v-model`       |
| Angular    | `[value]="text()"`    | `(kmInput)="onInput($event)"`                             | `CUSTOM_ELEMENTS_SCHEMA`; the event is typed `Event` |

### The selected text

`getSelectedValue()` gives what is selected in the syntax of the text type, and `replaceSelection()` puts a value in its place, as one undo step. Between the two the application can take its time, to translate or correct the text: the user may type, click elsewhere, or move the caret.

```js
button.addEventListener('click', async () => {
  const selection = await editor.getSelectedValue(); // { value: '**bold** text', empty: false, id: '…' }
  if (selection.empty) return;
  const proposal = await translate(selection.value); // takes a while
  if (!(await confirm(proposal))) return;
  // The same text, wherever the edits around it took it.
  const done = await editor.replaceSelection(proposal, { selection, select: true });
  if (!done) notify('The text has changed: select it again.');
});
```

- **What is read**: a part of a paragraph, a heading or a list item is its text without `# ` or `- `; several blocks are blocks. In a code block and in the source view, it is the raw text. Spaces at the ends of the selection that the syntax cannot hold are left out, and stay in the document.
- **`false`** means that nothing changed: the text is no longer there as it was read (edited, deleted, already replaced, a new `value` or type), the editor shows its other view, or the value cannot go there. The editor never replaces another text. Without `selection`, it replaces the current selection.
- **`select: true`** selects what was put in, for a look at before and after (`undo()` goes back). Otherwise the caret goes after it if that text was still selected, else the selection of the user stays.
- It emits `kmInput` as a command does, does not take the focus, and works from code in a `readonly` or `disabled` editor: check them if the user should not edit. An empty string deletes.
- `selection` is plain data: it can be stored in a state or sent, and only its `id` is needed.

To change the whole text and leave the caret where it is (a formatter), use `setValue(value, { keepSelection: true, addToHistory: true, emit: true })`.

### React 19

React 19 supports custom elements: a prop is set as a **property** when the element has it (`value`, `required`, `labels`…) and as an attribute otherwise, and a prop named `on<EventName>` adds a listener for `<EventName>`. The name is **case-sensitive**: `onkmInput` and `onkmChange` listen to `kmInput` and `kmChange`; `onKmInput` would listen to `KmInput`, which nobody emits. No ref is needed. Notes:

- **Define the elements before the first render** (`defineCustomElement()` in the entry module). A prop of an element that is not defined yet becomes an attribute: fine for a string, wrong for `labels` given as an object (`[object Object]`; give JSON, `labels={JSON.stringify(…)}`, or define first). With the lazy loader (`defineCustomElements()`, asynchronous) the first props are attributes.
- **React 18 and earlier** set every prop as an attribute and ignore `onkmInput`: use a ref, `ref.current.value = …` and `addEventListener('kmInput', …)`, in an effect.
- **Types**: React does not know the tags. `examples/react/src/km-elements.d.ts` declares `km-editor` and `km-toolbar` in `React.JSX.IntrinsicElements`, from `Components.KmEditor`, `Components.KmToolbar` and the `onkm*` props; copy it.

### Vue 3

Tell the template compiler that `km-` tags are custom elements, or Vue looks for a component and warns: `compilerOptions.isCustomElement: tag => tag.startsWith('km-')` in `@vitejs/plugin-vue` (`template.compilerOptions`), or `app.config.compilerOptions.isCustomElement` with the runtime compiler. Then `:value="text"` sets the property, and `@kmInput` listens to `kmInput` (Vue keeps the case of the event name on a custom element). `v-model` needs a `modelValue` prop and an `update:modelValue` event, which the editor has not.

### Angular

Add `schemas: [CUSTOM_ELEMENTS_SCHEMA]` to each standalone component (or module) whose template uses `<km-editor>`. `[value]` sets the property; `(kmInput)` listens to the event, typed `Event` by Angular, so cast it to `CustomEvent<ValueChangeDetail>`. The `application` builder warns once about an empty glob (`./**/*.entry.js`) in the Stencil runtime; it is harmless with the standalone elements.

For reactive forms and `ngModel`, a `ControlValueAccessor` connects the editor to a control. This one is all there is to it (`examples/angular/src/app/km-editor-value-accessor.ts`, which the example uses):

```ts
import { Directive, ElementRef, HostListener, inject } from '@angular/core';
import { NG_VALUE_ACCESSOR } from '@angular/forms';
import type { ControlValueAccessor } from '@angular/forms';
import type { ValueChangeDetail } from 'k-meleon';

@Directive({
  selector: 'km-editor[formControlName], km-editor[formControl], km-editor[ngModel]',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: KmEditorValueAccessor, multi: true }],
})
export class KmEditorValueAccessor implements ControlValueAccessor {
  private readonly editor = inject<ElementRef<HTMLKmEditorElement>>(ElementRef).nativeElement;
  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  @HostListener('kmInput', ['$event'])
  protected handleInput(event: CustomEvent<ValueChangeDetail>): void {
    this.onChange(event.detail.value);
  }

  @HostListener('kmBlur')
  protected handleBlur(): void {
    this.onTouched();
  }

  writeValue(value: string | null): void {
    this.editor.value = value ?? '';
  }
  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.editor.disabled = disabled;
  }
}
```

Import it in the component (`imports: [ReactiveFormsModule, KmEditorValueAccessor]`) and use `<km-editor [formControl]="control">`.

## Server-side rendering

Custom elements exist in the browser only, and the components have no server-side render (there is no hydrate build): a server renders `<km-editor>` as an empty element, which the browser upgrades once the page defines it. What was checked: in Node, importing `k-meleon`, `k-meleon/loader` and `k-meleon/components/km-editor.js` does not throw, `defineCustomElements()` returns without doing anything and `defineCustomElement()` is a no-op (`customElements` does not exist). The patterns below follow from that; they were not run in a Next, Nuxt or Angular SSR build here.

- **The lazy build** hides an undefined `km-editor` (`visibility: hidden` until it has the `hydrated` class), so the server HTML shows nothing and the page does not flash unstyled. Reserve its space, as the page has nothing there until the element is defined: `km-editor:not(.hydrated) { min-height: 6rem }`.
- **Next.js** (App Router): the editor with its handlers is a Client Component (`'use client'`: a Server Component cannot pass `onkmInput`). Define the elements in the browser only, in an effect: `useEffect(() => { import('k-meleon/components/km-editor.js').then(m => m.defineCustomElement()); }, [])`, or load the component with `next/dynamic(() => import('./Editor'), { ssr: false })`. Import the stylesheet in the layout.
- **Nuxt 3**: a client plugin, `plugins/k-meleon.client.ts`, that defines the elements (the `.client` suffix keeps it off the server), `vue.compilerOptions.isCustomElement` in `nuxt.config.ts`, and `<ClientOnly>` around the editor if the server must not render the tag at all.
- **Angular SSR**: define the elements in the browser only, with `afterNextRender(() => import('k-meleon/components/km-editor.js').then(m => m.defineCustomElement()))` in the component (it does not run on the server), or `isPlatformBrowser(inject(PLATFORM_ID))`; `CUSTOM_ELEMENTS_SCHEMA` as usual.
- Whatever the framework, `document`, `window` and `customElements` stay in the browser: do not call `editor.setValue()` and the other methods on the server.

## Content Security Policy

The components are in the light DOM and **inject `<style>` elements into the `<head>`** at runtime (the structure of the editor, and the icons of the toolbar, about 22 kB; the lazy build adds a tiny one that hides components until they load). A policy with `style-src 'self'` blocks them: the editor then has no structure styles. Two ways:

- give the nonce of the page to the components, with `<meta name="csp-nonce" content="<nonce>">` in the `<head>` (before they load) or `setNonce('<nonce>')`, exported by `k-meleon/loader` and `k-meleon/components`, and allow it: `style-src 'self' 'nonce-<nonce>'`. Checked in Chromium: the injected styles carry the nonce, and nothing is blocked;
- or `style-src 'self' 'unsafe-inline'`.

Nothing else needs a relaxed policy: no `eval`, no inline script, no `style` attribute written as markup (the toolbar positions its menus through the CSSOM, which CSP does not block), and no request to another origin. The optional screenplay font is served by your application (`font-src 'self'`). `script-src 'self'` is enough, plus the origin of the chunks if they are served from elsewhere (the lazy build resolves them from the URL of its entry; `setAssetPath()` changes it).

## Mobile and desktop shells

`<km-editor>` is meant to be embedded in a WebView: the toolbar switches to a one-row, 44 px touch layout on a touch screen (`(pointer: coarse)`) or when it is narrower than 480 CSS pixels, and menus fit the viewport. The page needs `<meta name="viewport" content="width=device-width, initial-scale=1">`. On a touch screen the toolbar can be docked above the on-screen keyboard (`<km-toolbar dock="keyboard">`, which follows `window.visualViewport`), and the link dialog stays inside the visual viewport. A shell with its own sheets (a native mobile shell) can answer the dialog itself: `kmPrompt` is cancelable (see [the readme of km-editor](../src/components/km-editor/readme.md#prompts)).

**What the build needs.** The build has no declared browser list; the floor is set by what the components use. Custom elements, ES modules and dynamic `import()` (Chrome 63, Safari 11.1), `ElementInternals` for the form (Chrome 77, Safari 16.4, Firefox 98: without it the editor still works but submits nothing and is not validated), `1lh` in the editor's minimum height (Chrome 109, Safari 16.4, Firefox 120: without it an empty editor collapses), `:where()` (Chrome 88, Safari 14) and `color-mix()` for the hover and pressed fills of the toolbar (Chrome 111, Safari 16.2, Firefox 113: only those fills are lost). The `:state(user-invalid)` hook (Chrome 125, Safari 17.4, Firefox 126) is optional. In practice:

| Shell                                  | Engine                                             | Minimum for the full behavior                                                  |
| -------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Capacitor, Android                     | Android System WebView (Chromium, updated by Play) | 111 (109 without the hover and pressed fills)                                  |
| Capacitor, iOS; Tauri on macOS and iOS | WKWebView (the OS version sets it)                 | iOS 16.4, macOS 13.3 (Safari 16.4)                                             |
| Electron                               | The Chromium of the Electron version               | Electron 24 (Chromium 112)                                                     |
| Tauri on Windows                       | WebView2 (evergreen Chromium)                      | Any current Runtime                                                            |
| Tauri on Linux                         | WebKitGTK                                          | 2.40 (the engine of Safari 16.4); older ones lack `1lh` and `ElementInternals` |

These numbers come from reading the components and the platform tables, not from a test on those shells: the test of the kit is device emulation, Chromium for Android and the desktop, WebKit for the iPhone (`npm run test:examples`); the browser tests of the components run in Chromium, Firefox and WebKit. A device whose WebView is older than the minimum (an Android phone that no longer gets updates, an old iOS) is not supported; check the version if your users can be on one.

**What works as is**: the examples, built for the web, run in these shells without a change: typing, selection, undo and redo, the form (it is a native form-associated element), the theme, and dark mode. Things to look at in a shell:

- **Do not load the page from `file://`**: ES modules and the chunks of the lazy build are not reliably fetched from it. Capacitor, Tauri and Electron (with `protocol.handle`, or a local server) can serve the application from an origin of its own (`capacitor://localhost`, `https://localhost`, `tauri://localhost`); keep the page on it.
- **CSP**: Tauri and Electron apps usually set a policy; see [Content Security Policy](#content-security-policy) for the styles.
- **The virtual keyboard** covers the lower part of the page on a phone: with Capacitor, the Keyboard plugin's resize mode decides whether the page shrinks or is pushed; check that the editor and its toolbar stay visible (`dock="keyboard"` keeps the toolbar above the keyboard when the page does not resize). Text input on iOS and Android is native: the editor edits an editable element, and the composition (IME) and the clipboard follow the WebView's.
- **Desktop**: a pointer is `fine`, so an `auto` toolbar is the desktop one unless the window is narrower than 480 px; `layout="mobile"` or `layout="desktop"` forces one.

## Releasing

A release is a tag `v<version>` and the archive attached to its GitHub release. Nothing is published to a registry; the workflow [`.github/workflows/release.yml`](../.github/workflows/release.yml) does the rest:

1. Bump the version to `<version>`: `version` in `package.json` and in `package-lock.json` (`npm version <version> --no-git-tag-version`, which changes nothing else), and `VERSION` in `src/core/index.ts`.
2. Move the changelog: the entries of `## [Unreleased]` become `## [<version>] - <date>`, with a short summary at the top, above a new empty `## [Unreleased]`; add the link references at the end of `CHANGELOG.md`.
3. Merge the change to `main`.
4. The owner pushes the tag: `git tag v<version> && git push origin v<version>`.

The workflow checks that the tag is `v<version>` for the version of `package.json`, and that `CHANGELOG.md` has its section (`npm run release:notes -- --tag v<version>` prints the notes). It builds and tests the package, packs it, checks the archive installed by its address (`npm run check:package`), and attaches `k-meleon-<version>.tgz` to the release `k-meleon <version>`, with the notes of the section. A version with a `-` (`0.2.0-beta.1`) is a pre-release.

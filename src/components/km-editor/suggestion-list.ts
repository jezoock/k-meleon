// ds-suggestions of dot-stash is the list of the autocompletion (`k-meleon/autocomplete`), which the plugin creates and mounts in
// the overlay layer of the editor. The editor does not depend on it statically, so that an application without autocompletion
// does not load it (docs/adr/0011-autocomplete.md):
//
// - the lazy build defines it with the other components (`<km-block-builder>` depends on it for its "/" menu), and loads its
//   code, a chunk of its own, when a list is first shown: nothing to do here;
// - in the standalone custom elements (`k-meleon/components/km-editor.js`), the editor loads it when a plugin first mounts one,
//   and defines it there, unless the page defined it already (`<km-block-builder>` does, as does a page with the one of
//   dot-stash). The import is of the module of the collection that Stencil compiles for `<km-block-builder>` too: one copy of
//   the component, with the one runtime. The import of `dot-stash/components/ds-suggestions.js` would be a second copy.
//
// Stencil takes the dependencies of a component from the tags its modules create (`h()`, `createElement()`): none of the editor
// may create this one, or it is a static dependency again.

import { BUILD } from '@stencil/core/internal/app-data';

const LIST_TAG = 'ds-suggestions';

let loading: Promise<unknown> | undefined;

/** Loads and defines the list of suggestions, when an element a plugin mounts is one, or holds one, and it is not defined. */
export const loadSuggestionList = (element: Element): void => {
  // `BUILD.lazyLoad` is a constant of the build: the lazy one is left without the import, and its extra chunk.
  if (BUILD.lazyLoad || loading || customElements.get(LIST_TAG)) return;
  if (element.localName !== LIST_TAG && !element.querySelector(LIST_TAG)) return;
  loading = import('dot-stash/dist/collection/core/suggestions/suggestions.js')
    .then(module => module.defineCustomElement())
    .catch((error: unknown) => {
      // The next one mounted tries again.
      loading = undefined;
      console.error(`k-meleon: <${LIST_TAG}> could not be loaded.`, error);
    });
};

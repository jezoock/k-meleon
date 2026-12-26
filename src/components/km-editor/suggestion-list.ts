// ds-suggestions of dot-stash, the list of the autocompletion (`k-meleon/autocomplete`), is a dependency of the editor: the lazy
// build defines it with the other components (a chunk of its own, loaded when a list is first shown), and `defineCustomElement()`
// of `k-meleon/components/km-editor.js` defines it too, so that the list is defined when a plugin creates one, in both builds,
// with the runtime of the editor (docs/adr/0011-autocomplete.md). km-editor.tsx imports it; but Stencil reads the components a
// component depends on from the tags its modules create (`h()`, `createElement()`), and the plugin creates the list, not the
// editor: this module, which km-editor imports, says it.

/** Creates a list of suggestions, as a plugin does. */
export const createSuggestionList = (document: Document): HTMLElement => document.createElement('ds-suggestions');

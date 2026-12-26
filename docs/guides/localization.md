# Localization

The editor and its toolbar are in English by default. Every text they show has a **label key** (`bold`, `heading2`, `removeLink`, `valueMissing`…), and the host application replaces texts with the `labels` property of `<km-editor>`: an object, or a JSON string as the `labels` attribute.

## How a label is resolved

For each key, the first of these that has a non-empty text wins:

1. `labels` of `<km-toolbar>`, for the texts of that toolbar;
2. `labels` of `<km-editor>`;
3. `labels` of the active text type (English);
4. the standard vocabulary (English).

A key found nowhere is written from its name (`blockType` reads "Block type"). One exception: without `labels.valueMissing`, the message of an empty `required` editor is the browser's own, in the language of the browser.

The labels are one flat table: the same key serves every text type, so a translation applies to `bold` in Markdown and in your own type alike.

## The French table

`k-meleon/labels/fr` is an entry point of its own: an application that does not import it does not download it.

```js
import fr from 'k-meleon/labels/fr';

document.querySelector('km-editor').labels = fr;
// Your own wording over it:
document.querySelector('km-editor').labels = { ...fr, valueMissing: 'Écrivez un texte.' };
```

As an attribute, give it as JSON: `editor.setAttribute('labels', JSON.stringify(fr))`.

It covers the standard vocabulary, the editor's messages, the built-in types (plain text, Markdown, HTML, screenplay) and the list of the [autocompletion](autocomplete.md#accessibility) (`autocompleteList`, `autocompleteLoading`, `autocompleteEmpty`, `autocompleteCountOne`, `autocompleteCount`, whose `{count}` is the number of suggestions; `AUTOCOMPLETE_LABELS` of `k-meleon/autocomplete` has them in English). It follows French typography: a no-break space before `:`, `;`, `?` and `!`.

Not covered: the name of a text type (`TextType.label`, "Markdown", "Screenplay"), which takes the place of `{type}` in the confirmation of a conversion, and the labels of your own types or of the examples (add their keys to the object).

## Another language

Copy the French table ([`src/labels/fr.ts`](../../src/labels/fr.ts)) and translate its values:

```ts
import type { EditorLabels } from 'k-meleon';

export const es = {
  valueMissing: 'Rellene este campo.',
  bold: 'Negrita',
  // …
} satisfies EditorLabels;
```

- Keep the keys, and keep the placeholders as they are (`{type}`).
- A missing key stays in English, so a partial table works.
- To ship a table with k-meleon, add `src/labels/<lang>.ts` with a named export of the language and a default export: the build makes `k-meleon/labels/<lang>` of it. `src/labels/fr.spec.ts` shows how to check that no key is missing.

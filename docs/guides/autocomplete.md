# Autocompletion

`createAutocomplete()` of `k-meleon/autocomplete` makes an editor plugin that suggests, while the user types a trigger (`@lé`), what to insert in its place: a linked entity (a mention, a page, a tag) or text. The list is `<ds-suggestions>` of dot-stash, next to the caret; the text is an ARIA combobox while it is open; a choice is one undo step. It works on `<km-editor>` and in the text blocks of `<km-block-builder>`. Design: [ADR 0011](../adr/0011-autocomplete.md).

**Experimental in 0.5.0**, as the [plugins](plugins.md) it is built on: the options may change in a minor release.

```js
import { createAutocomplete } from 'k-meleon/autocomplete';

const people = {
  async search(query, { signal, limit }) {
    const response = await fetch(`/api/people?q=${encodeURIComponent(query)}&limit=${limit}`, { signal });
    return response.json(); // [{ id: '42', label: 'Léa Martin', description: 'Design', image: '/avatars/42.png' }]
  },
};

editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: people }] })];
```

**An entity needs a text type that has one**: `markdown` or `html` (`<km-editor type="markdown">`), or a type of your own with the `entity` atom. The default type, `plain`, and the paragraphs of the block builder by default, have none: there an entity trigger does not open (the console says so once); use `insert: 'text'`.

Typing `@lé` shows the people whose name the server gives for `lé`; Enter (or Tab, or a click) inserts `@Léa Martin`, an entity that Markdown writes `[@Léa Martin](km:user/42)` and HTML `<span data-km-entity="user" data-id="42">@Léa Martin</span>`. `editor.getEntities()`, and `readEntities(type, value)` on a server, list them ([Entities](plugins.md#entities)).

<!-- KM-43: ready-made providers (staticSource, jsonSource), the block builder's `plugins`, the screenplay's character names and the demo go here. -->

## Entry point

`k-meleon/autocomplete` is an entry point of its own, apart from `k-meleon`, so that an application without autocompletion loads none of it (about 17 kB, 6.4 kB compressed). It is plain code on the plugin contract: it imports no component, so it works with the lazy build (`k-meleon/loader`, the script tag) and with the standalone custom elements (`k-meleon/components/km-editor.js`) alike. Its types (`AutocompleteTrigger`, `DataProvider`, `Suggestion`…) are those of `k-meleon`.

`<ds-suggestions>` is defined by the editor in both builds: the lazy build loads its code when a list first opens; `defineCustomElement()` of `km-editor` defines it with the editor, with the one Stencil runtime of the application. Nothing to import or define for it.

## Options

```ts
createAutocomplete({ triggers: AutocompleteTrigger[], name?: string }): EditorPlugin;
```

- `triggers`: what opens a list, in order (below). Where two match before the caret, the one that starts nearer to the caret wins, then the first.
- `name` (`'autocomplete'`): the name of the plugin. Two autocompletions in one editor need two names; one plugin with several triggers is simpler.

Options it cannot run (no provider, two kinds in one trigger, an entity without a `kind`, a bound out of range) throw a `TypeError` when the plugin is created, not later in the editor.

## Triggers

A trigger is one of four kinds, by the field it has:

| Kind    | Fields                         | Opens when the text before the caret…                                                   | The query is                      |
| ------- | ------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------- |
| Prefix  | `trigger: '@'`                 | has the trigger at the start of a word (after a space, a punctuation mark, or nothing)  | what follows it, up to the caret  |
| Pair    | `trigger: '[['`, `close: ']]'` | has the opening, anywhere, not closed since                                             | what follows it, up to the caret  |
| Pattern | `pattern: /:(\w+)$/`           | matches the pattern, up to the caret                                                    | its group `query`, else its first |
| Block   | `block: 'character'`           | is in a textblock of this type (a character line of a screenplay), with no trigger text | the whole text of the textblock   |

The options of a trigger:

| Option        | Default                           | What it does                                                                                                                                                            |
| ------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`    | (required)                        | Where the suggestions come from (below).                                                                                                                                |
| `insert`      | `'entity'`                        | What a choice inserts: an `entity` of `kind`; `'text'`, its label; or a function `(suggestion, match) => string \| KmNode[] \| null` (`null`: nothing, the text stays). |
| `kind`        | (required for entities)           | The `kind` of the entities: a lowercase letter, then up to 31 lowercase letters, digits and `-` (`user`, `page`).                                                       |
| `keepTrigger` | `true` for a prefix, else `false` | Whether what is inserted starts with the trigger (`@Léa`), and, for a pair, ends with its closing (`[[Projet]]`).                                                       |
| `space`       | `true`, but for a block           | Whether a space follows the choice when it ends with text or an entity (not a block an `insert()` gives), unless a space or a punctuation mark follows already.         |
| `in`          | every textblock but code          | The textblock types where it opens (`['paragraph', 'listItem']`). Never in a code block, inline code or the source view. Not for a block.                               |
| `minLength`   | `0` (`1` for a block)             | The shortest query that opens the list: `0` shows it at `@` alone.                                                                                                      |
| `maxLength`   | `50` (at most `200`)              | The longest query; a longer one closes the list. The text read before the caret is bounded by it, so a keystroke costs the same in a long paragraph.                    |
| `spaces`      | `false` for a prefix, else `true` | Whether the query may hold single spaces (`@Léa Dupont`). Two in a row, or one first, close the list.                                                                   |
| `limit`       | `8` (at most `50`)                | The most suggestions shown; passed to the provider.                                                                                                                     |
| `debounce`    | `150` ms                          | The pause before an asynchronous provider is asked again while the user types. The first query of a list is asked at once, and a synchronous provider always is.        |
| `cache`       | `{ size: 50, ttl: 300000 }`       | The answers of an asynchronous provider kept, by query, in each editor: the least recently used goes past `size`, each for `ttl` ms. `false`: none.                     |
| `tabChooses`  | `true`                            | Whether Tab chooses too, as Enter. With `false`, Tab leaves the editor as usual.                                                                                        |
| `showEmpty`   | `false`                           | Whether a query without suggestions says "No suggestions" (else nothing shows).                                                                                         |
| `label`       | the `autocompleteList` label      | The accessible name of the list ("People").                                                                                                                             |
| `onChoose`    | none                              | Called with `(suggestion, match)` once a choice is inserted: to read its `data`, to notify.                                                                             |

A pattern is matched against at most `2 × maxLength` characters before the caret, and anchored at the caret: write it so that it runs in linear time (no nested quantifiers), as it runs at each keystroke. A match that starts at the very start of what was read is not taken unless the textblock starts there. The whole match is replaced by the choice: use a lookbehind for what must precede it without being replaced (`/(?<!\S):(?<query>\w+)$/`).

## Providers

```ts
interface DataProvider {
  search(query: string, options: { signal: AbortSignal; limit: number }): readonly Suggestion[] | PromiseLike<readonly Suggestion[]>;
}

interface Suggestion {
  id: string; // 1 to 256 characters: kept in the entity
  label: string; // one line, 1 to 256 characters (with the trigger kept)
  description?: string; // a second line in the list
  image?: string; // an avatar: http:, https:, blob:, data:image/… or relative
  icon?: string; // a ds-icon type, without an image
  disabled?: boolean; // shown, never chosen
  highlight?: [number, number][]; // the parts of label to mark; default: where it holds the query, case and accents aside
  data?: JsonValue; // given back to onChoose
}
```

- **Synchronous** (a list in memory): answered at each keystroke.
- **Asynchronous** (a server): asked once the user pauses (`debounce`); the request of a query that changed, or of a list that closed, is aborted (`signal`: give it to `fetch()`), and an answer that comes after a newer one is dropped, whatever the order. Until the answer for a new query comes, the list keeps only the suggestions of the last answer whose label holds the new query (case and accents aside), so that Enter never inserts a suggestion of another query; with none left, it shows nothing (and Enter is the editor's). The list says "Loading…" only when an answer takes more than 300 ms. Answers are kept by query (`cache`).
- **What it gives is not trusted.** A suggestion whose `id` or `label` could not make an entity (empty, too long, a label of several lines) is left out; a label wrapped on several lines is made one line, as an entity reads it; the first of two with one id is kept. Every text is shown as text; the image URL and the icon are checked by `<ds-suggestions>`.
- **Errors.** A provider that throws, rejects or gives something that is no list empties the list; the console tells it once (until the provider answers again), and the editor goes on. Without `showEmpty` the list then shows nothing.

## Keys and the pointer

While the list shows something:

| Key                  | Action                                                                      |
| -------------------- | --------------------------------------------------------------------------- |
| Down Arrow, Up Arrow | The next or the previous suggestion; it stops at the ends                   |
| Page Down, Page Up   | Ten suggestions down or up                                                  |
| Enter                | Inserts the active suggestion (no new paragraph, no new block in a builder) |
| Tab                  | As Enter, unless `tabChooses: false`                                        |
| Escape               | Closes the list and keeps the text; it opens again once the query changes   |

Left and Right, Home and End and the characters stay with the text; the query follows the caret while it is in it. A click or a tap on a suggestion chooses it, and the focus stays in the text. The first suggestion is active when the list opens or its suggestions change.

The list opens on typing only: a character typed or deleted before the caret, from the trigger on, that leaves a trigger before the caret; the text of an input method (pinyin, a dead key) counts, also when it replaces what it composed. A paste, a drop, a cut, Undo, Redo, a forward Delete or a new `value` open none, and close an open one, as a move of the caret out of the query, a selection, the loss of the focus, `readonly` and `disabled` do. It never opens in the source view, where plugins do not run, nor, for an entity trigger, where the text type takes no entity.

## The choice

A choice replaces the trigger and its query (and, for a pair, a closing right after the caret) as one edit of the user: one undo step of its own, apart from the typing before it, so that Undo gives back the query as it was typed (`@lé`), and Redo the entity. In a block builder it is one step of the builder's history. `kmInput` and `kmChange` tell it as any edit. The list stays closed after it, also when what it inserted is a trigger and its query again (a text in a `block` trigger, a prefix without a space): Enter is then the editor's. What the editor refuses (a node the text type has not, an entity that does not fit) inserts nothing, and the console says once what was refused.

## Accessibility

While the list shows something, the editable element is the [editable combobox with a list](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-autocomplete-list/) of ARIA: `role="combobox"`, `aria-expanded="true"`, `aria-autocomplete="list"`, `aria-haspopup="listbox"`, `aria-controls` (the listbox) and `aria-activedescendant` (the active suggestion). The editor's own role (`textbox`, `aria-multiline`) is given back when it closes. The list is a `listbox` named "Suggestions" (`label`), and a polite live region of the list tells the number of suggestions ("3 suggestions"), the loading or the absence of result, once it has not changed for half a second.

Its texts are label keys of the editor, which `labels` translates (`k-meleon/labels/fr` has them in French):

| Key                    | English             |
| ---------------------- | ------------------- |
| `autocompleteList`     | Suggestions         |
| `autocompleteLoading`  | Loading…            |
| `autocompleteEmpty`    | No suggestions      |
| `autocompleteCountOne` | {count} suggestion  |
| `autocompleteCount`    | {count} suggestions |

## Placement

The list is in the overlay layer of the editor ([The overlay layer](plugins.md#the-overlay-layer)), placed by `<ds-suggestions>` under the start of the trigger, or above it when there is more room there. It stays within the visual viewport, which the keyboard of a phone makes smaller, and above a bar docked at the bottom of the screen: the toolbar docked over the keyboard (`dock="keyboard"`) and the bar of the block builder on a phone say so with `data-km-docked`, and so may a bar of the page. It follows the text when the page scrolls. From right to left (`dir="rtl"`), it is aligned on the right edge.

## Look

`k-meleon.css` styles the list (`ds-suggestions.km-autocomplete`) with the roles of the editor, light and dark, without the theme of dot-stash: the box, the active suggestion (the hover color, with the focus ring inside it, as the focus stays in the text), the marks of the query in bold, the descriptions and the messages. The query in the text has `.km-autocomplete-query`: the color of an entity, underlined with dots. Change them after the theme:

```css
.km-autocomplete {
  --ds-suggestions-width: 24rem;
  --ds-suggestions-active-background: #fef08a;
}
.km-editor__content .km-autocomplete-query {
  text-decoration: none;
}
```

The custom properties are those of `<ds-suggestions>` (`--ds-suggestions-max-height`, `-width`, `-background`, `-color`, `-border-color`, `-radius`, `-shadow`, `-active-background`, `-active-color`, `-description-color`, `-mark-color`, `-mark-background`, `-image-size`).

## In the block builder

A text type can bring the autocompletion (`TextType.plugins`), and so can a plugin set on the editor of a block. In a block, the keys go to the list before the builder: Enter chooses (the block is not split), Escape closes the list (the caret stays in the block), the arrows move in the list (not to the next block). While the list is open, the builder's "/" menu does not open, and closes if it was; the text is then the combobox of the plugin's list, and the menu closing never takes its attributes away. The choice is one step of the builder's history.

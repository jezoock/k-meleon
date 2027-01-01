# Autocompletion

`createAutocomplete()` of `k-meleon/autocomplete` makes an editor plugin that suggests, while the user types a trigger (`@lé`), what to insert in its place: a linked entity (a mention, a page, a tag) or text. The list is `<ds-suggestions>` of dot-stash, next to the caret; the text is an ARIA combobox while it is open; a choice is one undo step. It works on `<km-editor>` and in the text blocks of `<km-block-builder>`. Design: [ADR 0011](../adr/0011-autocomplete.md).

It is built on the [editor plugins](plugins.md). From 0.6.0 its API follows the [stability policy](../stability.md).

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

## Ready-made sources

Two providers come with the plugin, for a list in memory and for JSON. Both are exported by `k-meleon/autocomplete`.

### A list in memory: `staticSource()`

```js
import { createAutocomplete, staticSource } from 'k-meleon/autocomplete';

const people = staticSource([
  { id: '42', label: 'Léa Martin', description: 'Design', keywords: ['lea@example.org'] },
  { id: '7', label: 'Léon Durand', description: 'Sales' },
]);
const tags = staticSource(['design', 'launch']); // a string is its own id and label

editor.plugins = [
  createAutocomplete({
    triggers: [
      { trigger: '@', kind: 'user', provider: people },
      { trigger: '#', kind: 'tag', provider: tags },
    ],
  }),
];
```

- A query matches without case nor accents (`lea` finds Léa). The labels that start with it come first, then those with a word that starts with it (a word starts after a space or a punctuation mark: `luc` finds Jean-Luc), then the items whose `keywords` do. With `{ anywhere: true }` it also matches inside words, last: for languages written without spaces. Within a rank, the order of your list is kept.
- `description` is not searched (a query would match a whole team): put what must be found in `keywords`, which are never shown.
- An empty query (`@` alone) gives the first items.
- The list is read once, when the source is made: make a new source for a new list. An item without a string `label` is left out, the first of two with one `id` is kept, and a choice gets your object back (its `data` in `onChoose`).
- It answers at once, without debounce nor cache, and is meant for thousands of items: a search of 10,000 takes a few milliseconds.

### JSON: `jsonSource()`

```js
import { createAutocomplete, jsonSource } from 'k-meleon/autocomplete';

// The server filters: GET /api/people?q=l%C3%A9&limit=8
const people = jsonSource({ url: '/api/people?q={query}&limit={limit}' });

// A static file, fetched once and filtered in the page: { "pages": [{ "id": "p1", "label": "Plan" }] }
const pages = jsonSource({ url: '/data/pages.json', items: 'pages', filter: { anywhere: true } });
```

The response is a list, or holds one (`items`), of objects with `id` (a string, or a safe integer), `label`, and optionally `description` and `image`. Anything else in them is ignored; give `map` to read another shape.

Send large ids as strings: a number beyond `Number.MAX_SAFE_INTEGER` (a 64-bit id) is rounded when the JSON is read, so the item is left out rather than stored with the id of another one. A `map` of yours gets the number rounded already.

```js
const users = jsonSource({
  url: 'https://api.example.com/users?search={query}',
  items: 'data.users',
  map: user => (user.active ? { id: user.id, label: user.name, image: user.avatar } : null),
});
```

| Option        | Default         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`         | (required)      | An `http:` or `https:` URL, or a URL of the page's own origin ([below](#applications-not-served-over-http)), absolute or relative to the page. In a string, `{query}` is the query, percent-encoded, and `{limit}` the most suggestions shown. A function `(query, { limit }) => string \| URL` gets the query **percent-encoded already**: use it as it is. It returns `undefined` or `null` to send no request (the answer is then an empty list). |
| `items`       | the response    | Where the list is: a path of property names (`'data.users'`), or a function `(data) => list`.                                                                                                                                                                                                                                                                                                                                                        |
| `map`         | four strings    | `(item) => Suggestion \| null`; `null` leaves the item out. The default reads `id`, `label`, `description` and `image`.                                                                                                                                                                                                                                                                                                                              |
| `filter`      | `false`         | `true`, or the options of `staticSource()`: fetch the list once, then filter it in the page. The URL takes neither `{query}` nor `{limit}`, the list being asked for whole (a function gets `''` and `Number.MAX_SAFE_INTEGER`). A failed load is tried again at the next keystroke. The list is kept as long as the source.                                                                                                                         |
| `headers`     | none            | An object, pairs or `Headers`. `Accept: application/json` is sent with them, unless they give an `Accept`. A custom `fetch` gets them as a plain object, names in small letters.                                                                                                                                                                                                                                                                     |
| `credentials` | `'same-origin'` | `'omit'`, `'same-origin'` or `'include'`, as in `fetch()`.                                                                                                                                                                                                                                                                                                                                                                                           |
| `fetch`       | `fetch()`       | `(url, init) => Promise<Response>`, in its place: to add a fresh token, to `POST`, to use your HTTP client. It gets the URL checked and the `init` of the request (give `init.signal` to your request, so that an abort cancels it).                                                                                                                                                                                                                 |
| `maxBytes`    | `1000000`       | The longest response read, in bytes once decompressed.                                                                                                                                                                                                                                                                                                                                                                                               |
| `timeout`     | `30000`         | The longest a request and its response may take, in milliseconds. Past it the request is aborted and the search fails; the next one asks again.                                                                                                                                                                                                                                                                                                      |

Options it cannot run throw a `TypeError` when the source is made.

### Applications not served over HTTP

A URL with the scheme and the host of the page (`document.baseURI`) is taken whatever its scheme, written relative or absolute: in an application served over `capacitor://localhost/`, `tauri://localhost/` or a protocol of your own (`app://…` in Electron), `url: 'people.json'` works as on a web page. Every other URL must be `http:` or `https:`.

- The protocol must answer `fetch()`, with a JSON content type. In Electron, register it with `protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])`.
- A handler that turns the path of a URL into the name of a file keeps inside its folder. A template sends no request for a query with `/` or `\` in such a path, but the handler is asked by more than this list.

A **`file:` page** (`loadFile()` in Electron) is different: in a browser, `fetch()` cannot read `file:` URLs, so a relative URL there is refused when the source is made (at the search, for a function), and the message says so. Give an absolute `http:` or `https:` URL, or a `fetch` that reads the file. It gets the URL resolved against the page (`file:///…/people.json`) and gives back a `Response` with a JSON content type.

In Electron, the page's own `fetch()` does that: its `file:` pages may fetch their files, with the content type of the extension, as long as the [`grantFileProtocolExtraPrivileges` fuse](https://www.electronjs.org/docs/latest/tutorial/fuses) is on (it is by default; checked with Electron 45).

```js
const people = jsonSource({ url: 'people.json', filter: true, fetch: (url, init) => fetch(url, init) });
```

With the fuse off, or in another host whose `file:` pages cannot fetch, the application reads the file and makes the response:

```js
// window.files.read(url) is yours: a bridge of your preload script to the main process, which reads the file (inside the
// folder of the data only) and gives its text.
const people = jsonSource({
  url: 'people.json',
  filter: true,
  fetch: async url => new Response(await window.files.read(url), { headers: { 'content-type': 'application/json' } }),
});
```

Electron recommends a protocol of your own over `file:`, which needs none of this.

### Security

The query is whatever was typed, and a response is data from the network. `jsonSource()` guards against both:

- **The query stays a value.** It is percent-encoded, so `&`, `#`, `/` or `?` typed stay part of it. A template takes `{query}` in the path, the query string or the fragment, never in the scheme or the host (refused when the source is made), and a query that would still change the path (`..` in a segment) sends no request. Nor does a query with `/` or `\` in the path of a URL that is not `http:` or `https:`, which an application may decode into file names. A function URL is your code: it gets the query encoded, and is checked for its scheme and, in such a path, for the same separators.
- **`http:`, `https:`, or the origin of the page.** Any other URL is refused, when the source is made, or at the search for a function; `javascript:`, `data:` and `blob:` whatever the page. A `file:` URL is taken only from a `file:` page with a `fetch` of yours ([above](#applications-not-served-over-http)). There, every `file:` URL is of the origin of the page, whatever its folder (`file:///etc/passwd` included): a query cannot lead to one, but your `fetch` decides what is read, so keep it to the folder of the data.
- **The response is checked**: the status must be a success (`response.ok`), the content type JSON (`application/json`, `text/json` or a `+json` type), and the body is read as a stream and dropped past `maxBytes`. It is read with `JSON.parse()`.
- **Nothing of it is merged.** The default mapping builds a new object of four strings from the item's own properties, so `__proto__` or `constructor` keys are data like any other. With your own `map`, keep it that way: no `Object.assign()` nor spread of an item.

What it does not do: redirects are followed, and `headers` go with them as `fetch()` sends them, so the endpoint is trusted (give `fetch` with `redirect: 'error'` otherwise); and an `image` is loaded from wherever the response says (your Content Security Policy is what limits that). Your server still authorizes each request: anyone can send it.

A request or a response that is refused is a failure of the provider: the list shows nothing, the console says so once, and the editor goes on.

## A provider of your own

A provider is an object with `search()` (the contract above, [Providers](#providers)). What to see to:

- **Abort.** Give `signal` to `fetch()`, or stop your work when it aborts. A rejection after an abort is ignored: nothing is reported.
- **Errors.** Throw or reject: the plugin reports it once on the console and shows nothing until a search succeeds again. Do not answer `[]` for a failure: the answer would be cached for five minutes.
- **Caching.** The answers of an asynchronous provider are cached by query in each editor (`cache`, per trigger): with `cache: false` for results that must be fresh. A provider answering synchronously is not cached, and is asked at each keystroke: keep it fast.
- **Limit.** Give at most `limit` suggestions.

A provider that reads the editor it suggests in (the other words of the document, the attributes of its block) has `connect(context)`: it is called once per editor, before any search, with a `ProviderContext`, and what it returns is searched in that editor. `context.getDocument()` builds the whole document: read it when a list opens, keep what you need, and drop it when `context.onUpdate()` says the document changed elsewhere.

A `ProviderContext` (a type of `k-meleon` and of `k-meleon/autocomplete`) holds the reads of the [plugin context](plugins.md#the-context) and its updates: `host`, `textType`, `mode`, `readOnly`, `selection`, `getDocument()`, `textBefore()`, `textBetween()`, `is()`, `canExec()`, `canApply()`, `coordsAt()` and `onUpdate()`. It has no `apply()`, `exec()`, `setDecorations()`, `setAttributes()`, `mount()` nor `onKey()`: they would act in the name of the autocompletion. What edits, decorates or shows something is a plugin of its own, next to it.

## Character names in a screenplay

`characterNames()` is a trigger for the character lines of the [screenplay type](../types/screenplay.md): it suggests the characters the script has already.

```js
import { characterNames, createAutocomplete } from 'k-meleon/autocomplete';

const editor = document.querySelector('km-editor'); // type="screenplay"
editor.plugins = [createAutocomplete({ triggers: [characterNames({ names: ['Nora Quinn'] })] })];
```

In the flow of writing (an action line, Enter twice, the cue), the list opens at the first letter of the cue, not on the empty line, where Enter still leaves it. Enter or Tab writes the name, with no list left open: the next Enter goes to the dialogue. Once a name is typed in full there is no list either, so writing a cue out and pressing Enter works as without it.

- The names are those of the cues of the script, without extensions (`(V.O.)`, `(O.S.)`, `(CONT'D)`), the `^` of dual dialogue and the `@` of a forced cue; without case nor accents, written as they first appear. Inline notes and omitted text are not read. The most frequent come first, then the first to speak. The cue being written is not suggested to itself.
- `names` adds characters who have not spoken yet (a cast list), in capitals, after those of the script.
- A query matches the start of a name or of one of its words.
- The script is read when a cue is started, not at each keystroke, and read again after any change that reaches out of that cue: a new value, a paste, an undo, an edit of code, also one that removes later cues and leaves the caret where it was.
- In the source view there are no suggestions (plugins do not run there).

**In a block builder**, the names are those of the cues of every screenplay block of the page (the text blocks of the editor's text type, in columns and quotes too), and `names`; among names as frequent, the first to speak in the order of the page comes first. They are read from the builder's value, as `builder.getEntities()`, so a block counts whether its editor is drawn or not. A block is read once, then again when it changes: on a page of 300 screenplay blocks, about 2,700 elements together, the first list of the page takes a few milliseconds more, the next ones none to speak of. Outside a builder, an editor reads its own script only.

## In the block builder: `plugins`

`<km-block-builder>.plugins` gives plugins to the editor of every text block: those there, those added later, those in columns and quotes. A property only, as `<km-editor>.plugins`, with the same rules: assign a new array to change them, and the same plugin objects in the same order change nothing.

```js
import { characterNames, createAutocomplete, staticSource } from 'k-meleon/autocomplete';

builder.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: staticSource(people) }] })];

// Text blocks in Markdown: the default type of a paragraph, plain, takes no entity.
builder.value = '<!-- km:paragraph {"textType":"markdown"} -->\nHello\n<!-- /km:paragraph -->';

builder.addEventListener('kmChange', async () => {
  const mentioned = await builder.getEntities(); // [{ kind: 'user', id: '42', label: '@Léa Martin' }, …]
});
```

- One plugin serves every block: its state is per editor (`setup()`), and a source may be shared (`jsonSource()` with `filter` fetches its file once for all of them).
- The plugins of the host come before those of the block's text type.
- A trigger that does not suit a block does not open there, and the console says so once for the plugin, not once a block: an entity trigger in a paragraph of plain text, `characterNames()` outside a screenplay. So one autocompletion can serve a page of mixed blocks.
- `builder.getEntities()` lists the entities of the whole page, in order. It reads the value, not the editors, so it includes blocks not drawn yet; it does not read a block of a type the page does not have.

On a server, `k-meleon/blocks` and `readEntities()` of `k-meleon` do the same, without a DOM:

```js
import { readEntities } from 'k-meleon';
import { createBlockModel, createBlockTypeRegistry, registerBaseBlockTypes, walkBlocks } from 'k-meleon/blocks';
import { html } from 'k-meleon/types/html';
import { markdown } from 'k-meleon/types/markdown';

const registry = createBlockTypeRegistry();
registerBaseBlockTypes(registry); // and your own block types
const textTypes = { html, markdown };

const mentioned = [];
walkBlocks(createBlockModel({ registry }).parse(value).tree.blocks, block => {
  const type = block.kind === 'text' && textTypes[block.textType];
  if (type) mentioned.push(...readEntities(type, block.value));
});
```

## Demo

The [Autocomplete page of the site](https://jezoock.github.io/k-meleon/autocomplete/) shows mentions, tags and pages, the character names of a screenplay and the block builder with plugins; [its code](../../site/autocomplete) is short.

## Entry point

`k-meleon/autocomplete` is an entry point of its own, apart from `k-meleon`, so that an application without autocompletion loads none of it (minified, 29.5 kB, 11.0 kB compressed; 19.5 kB, 7.2 kB for an application that imports `createAutocomplete()` alone, which drops the ready-made sources). It is plain code on the plugin contract: it imports no component, so it works with the lazy build (`k-meleon/loader`, the script tag) and with the standalone custom elements (`k-meleon/components/km-editor.js`) alike. Its types (`AutocompleteTrigger`, `DataProvider`, `Suggestion`…) are those of `k-meleon`.

`<ds-suggestions>` is defined by the editor in both builds, which load its code when a list first opens, with the one Stencil runtime of the application: the lazy build with its other chunks; in the custom elements build (`k-meleon/components/km-editor.js`), by a dynamic `import()` when the plugin first mounts its list (`km-block-builder.js` defines it at once, for its "/" menu). Nothing to import or define for it. Until the code is there, Enter and Tab choose the first suggestion and Escape closes, as once it is. A page that defines `<ds-suggestions>` itself, from dot-stash, keeps its own.

So in the custom elements build, `ds-suggestions` is not defined just because `km-editor` is. A plugin of yours that uses the element gets it defined when it gives it to `context.mount()` (the element, or one that holds it): set its properties and call its methods once `customElements.whenDefined('ds-suggestions')` resolves, as what is set before is lost. Markup of your own that uses the tag defines it itself (`dot-stash/components/ds-suggestions.js`).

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

| Option        | Default                           | What it does                                                                                                                                                                                               |
| ------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`    | (required)                        | Where the suggestions come from (below).                                                                                                                                                                   |
| `insert`      | `'entity'`                        | What a choice inserts: an `entity` of `kind`; `'text'`, its label; or a function `(suggestion, match) => string \| KmNode[] \| null` (`null`: nothing, the text stays).                                    |
| `kind`        | (required for entities)           | The `kind` of the entities: a lowercase letter, then up to 31 lowercase letters, digits and `-` (`user`, `page`).                                                                                          |
| `keepTrigger` | `true` for a prefix, else `false` | Whether what is inserted starts with the trigger (`@Léa`), and, for a pair, ends with its closing (`[[Projet]]`).                                                                                          |
| `space`       | `true`, but for a block           | Whether a space follows the choice when it ends with text or an entity (not a block an `insert()` gives), unless a space or a punctuation mark follows already.                                            |
| `in`          | every textblock but code          | The textblock types where it opens (`['paragraph', 'listItem']`). Never in a code block, inline code or the source view. Not for a block.                                                                  |
| `minLength`   | `0` (`1` for a block)             | The shortest query that opens the list: `0` shows it at `@` alone.                                                                                                                                         |
| `maxLength`   | `50` (at most `200`)              | The longest query; a longer one closes the list. The text read before the caret is bounded by it, so a keystroke costs the same in a long paragraph.                                                       |
| `spaces`      | `false` for a prefix, else `true` | Whether the query may hold single spaces (`@Léa Dupont`). Two in a row, or one first, close the list.                                                                                                      |
| `limit`       | `8` (at most `50`)                | The most suggestions shown; passed to the provider.                                                                                                                                                        |
| `debounce`    | `150` ms (at most `5000`)         | The pause before an asynchronous provider is asked again while the user types. The first query of a list is asked at once, and a synchronous provider always is.                                           |
| `cache`       | `{ size: 50, ttl: 300000 }`       | The answers of an asynchronous provider kept, by query, in each editor: at most `size` (up to `500`), the least recently used going first, each for `ttl` ms (`1` to `86400000`, 24 hours). `false`: none. |
| `tabChooses`  | `true`                            | Whether Tab chooses too, as Enter. With `false`, Tab leaves the editor as usual.                                                                                                                           |
| `showEmpty`   | `false`                           | Whether a query without suggestions says "No suggestions" (else nothing shows).                                                                                                                            |
| `label`       | the `autocompleteList` label      | The accessible name of the list ("People").                                                                                                                                                                |
| `onChoose`    | none                              | Called with `(suggestion, match)` once a choice is inserted: to read its `data`, to notify.                                                                                                                |

A pattern is matched against at most `2 × maxLength` characters before the caret, and anchored at the caret: write it so that it runs in linear time (no nested quantifiers), as it runs at each keystroke. A match that starts at the very start of what was read is not taken unless the textblock starts there. The whole match is replaced by the choice: use a lookbehind for what must precede it without being replaced (`/(?<!\S):(?<query>\w+)$/`).

## Providers

```ts
interface DataProvider {
  search(query: string, options: { signal: AbortSignal; limit: number }): readonly Suggestion[] | PromiseLike<readonly Suggestion[]>;
  connect?(context: ProviderContext): DataProvider; // for a provider that reads its editor (below)
}

interface Suggestion {
  id: string; // 1 to 256 characters: kept in the entity
  label: string; // one line, 1 to 256 characters (with the trigger kept)
  description?: string; // a second line in the list
  image?: string; // an avatar: http:, https:, blob:, data:image/… or relative
  icon?: string; // a ds-icon type, without an image
  disabled?: boolean; // shown, never chosen
  highlight?: [number, number][]; // the parts of label to mark; default: where it holds the query, case and accents aside
  data?: unknown; // given back to onChoose as it is: never read, copied nor serialized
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

A text inserted (`insert: 'text'`) follows the whitespace rule of the text type, as typed text does: in the `html` type, whose value collapses white space as HTML renders it, two spaces in a row (`'a  b'`) are written as one, and read back so ([HTML](../types/html.md)).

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

The custom properties are those of `<ds-suggestions>` (`--ds-suggestions-max-height`, `-width`, `-background`, `-color`, `-border-color`, `-radius`, `-shadow`, `-active-background`, `-active-color`, `-description-color`, `-mark-color`, `-mark-background`, `-image-size`). They belong to the `<ds-suggestions>` of dot-stash and follow the versions of dot-stash, while the classes `.km-autocomplete` and `.km-autocomplete-query` are k-meleon's ([Stability](../stability.md)).

## Keys in the block builder

The autocompletion reaches the blocks by `builder.plugins` ([above](#in-the-block-builder-plugins)) or by their text type (`TextType.plugins`). In a block, the keys go to the list before the builder: Enter chooses (the block is not split), Escape closes the list (the caret stays in the block), the arrows move in the list (not to the next block). While the list is open, the builder's "/" menu does not open, and closes if it was; the text is then the combobox of the plugin's list, and the menu closing never takes its attributes away. The choice is one step of the builder's history.

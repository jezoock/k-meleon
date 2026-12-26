# The HTML text type

`<km-editor type="html">` edits a fragment of basic HTML: the features of the [Markdown type](markdown.md), written with tags, and underline. The type is data (`src/types/html/index.ts`), read and written by the declarative syntax engine ([ADR 0004](../adr/0004-declarative-syntax.md)); it is a built-in type of the lazy build, and `k-meleon/types/html` is its entry point.

```html
<km-editor type="html" value="<p>Some <strong>bold</strong> text.</p>"></km-editor>
```

```ts
import { registerTextType } from 'k-meleon';
import { html } from 'k-meleon/types/html';
registerTextType(html);
```

## Supported

This table is the whole allow-list: what the editor writes has these elements and these attributes, and no other.

| HTML read                                          | Document                          | Written as                                          |
| -------------------------------------------------- | --------------------------------- | --------------------------------------------------- |
| `<p>`, and text outside any block                  | `paragraph`                       | `<p>`                                               |
| `<h1>` to `<h6>`                                   | `heading` (`level`)               | `<h1>` to `<h6>`                                    |
| `<blockquote>`                                     | `blockquote`                      | `<blockquote>`                                      |
| `<ul>`, `<ol start="3">`, `<li>`, nested           | `bulletList`, `orderedList`       | the same; `start` only when it is not 1             |
| `<li><input type="checkbox" checked>` (task lists) | `listItem` with `checked`         | `<li><p><input type="checkbox" checked disabled> …` |
| `<pre><code class="language-js">`, `<pre>`         | `codeBlock` (`language`)          | `<pre><code class="language-js">`                   |
| `<hr>`                                             | `horizontalRule`                  | `<hr>`                                              |
| `<strong>`, `<b>`; `<em>`, `<i>`                   | `bold`; `italic`                  | `<strong>`; `<em>`                                  |
| `<u>`                                              | `underline`                       | `<u>`                                               |
| `<s>`, `<del>`, `<strike>`                         | `strike`                          | `<s>`                                               |
| `<code>`                                           | `code` (excludes the other marks) | `<code>`                                            |
| `<a href="…" title="…">`                           | `link`                            | `<a href="…" title="…">`                            |
| `<img src="…" alt="…" title="…">`                  | `image` atom                      | `<img src="…" alt="…" title="…">`                   |
| `<br>`                                             | `hardBreak`                       | `<br>`                                              |
| `<span data-km-entity="user" data-id="42">@Léa`    | `entity` atom                     | the same span, its two attributes and its text      |

Text is written with `&`, `<` and `>` as references, attribute values with `"` too, and a carriage return as `&#13;`. Character references are read: all of them in a browser, the numeric ones and about 250 common names by the engine's own parser.

A task list item is one whose first content, or that of its first paragraph, is a checkbox, as GFM and GitHub render it. Any other `<input>` is dropped. In the rich view a task has a checkbox that a click checks; the commands and keys are those of the [Markdown task lists](markdown.md#task-lists).

The language of a code block is **one token** of ASCII letters, digits, `_`, `+`, `#`, `.` and `-`: the first `language-` class gives it, cut before any other character, so that no other class of a page comes in through it. The same holds for a document, a command, a paste and a drop. The type has no `info` (the rest of a Markdown fence's info string): converting Markdown to HTML drops it and reports the loss, and a `data-km-info` of pasted HTML is ignored.

## Unwrapped and dropped

Everything else is one of two things.

**Unwrapped** (the element goes, its content stays): every element that is not in the table and not in the list below, such as `div`, `span` (but the span of an entity), `section`, `article`, `font`, `center`, `table` and its cells, `dl`, `figure`, `details`, `form`, `label` or a custom element. A block-level one ends the paragraph around it, so that two table cells are two paragraphs.

**Dropped with its content**: `script`, `style`, `template`, `iframe`, `frameset`, `object`, `applet`, `noscript`, `noembed`, `noframes`, `xmp`, `plaintext`, `title`, `head`, `button`, `select`, `datalist`, `optgroup`, `option`, `textarea`, `svg`, `math`, and comments, CDATA sections and processing instructions. The elements that have no content (`meta`, `link`, `base`, `embed`, `frame`, `input` other than a task checkbox) are dropped too.

**Attributes**: only those of the table. `on*` handlers, `style`, `class` (but the language of a code block), `id`, `data-*` (but the two of an entity), `srcdoc`, `srcset`, `formaction`, `xlink:href` and all the others are never read, so never written.

## Linked entities

A mention, a tag or any other reference to a record of the application is an `entity` atom (`kind`, `id`, `label`, [ADR 0006](../adr/0006-plugins-and-entities.md)), written as a span with two attributes, and its label as text:

```html
<p>Ask <span data-km-entity="user" data-id="42">@Léa</span> about it.</p>
```

- **`data-km-entity`**, the kind: 1 to 32 characters, `a` to `z`, digits and `-`, starting with a letter. **`data-id`**: 1 to 256 characters, any but control characters (escaped as attribute values are). **The text**: the label, 1 to 256 characters on one line, without control characters (they are removed, a tab is a space); markup inside the span is read as its text (`<b>@</b>Léa` is the label `@Léa`).
- Only that span is an entity: a span without both attributes, or whose values do not fit, is unwrapped (its content stays), and its other attributes (`class`, `style`, handlers) are never read. It is one piece in the editor, written back as the same span; a document given with one that does not fit is written with its label only.
- Copy writes it as that span, so pasting between editors keeps it; pasted HTML from elsewhere keeps only the exact span. The Markdown form is `[@Léa](km:user/42)` ([Markdown](markdown.md#linked-entities)), and converting between the two keeps entities without a loss; to `plain`, `rtf` or `screenplay` an entity becomes its label, and the report says so.
- `getEntities()` of the editor and `readEntities(html, value)` of `k-meleon` list them; an autocompletion plugin inserts them ([Editor plugins](../guides/plugins.md)).

## URLs

`href` and `src` go through the safety check of every type (`isSafeUrl()`, [ADR 0003](../adr/0003-text-type-contract.md)): only relative URLs, `#fragments`, `http`, `https`, `mailto` and `tel`. A link to anything else (`javascript:`, `data:`, `vbscript:`, `file:`…), however it is spelled (case, whitespace and control characters, character references, percent-escapes), keeps its text and loses its link; an image becomes its alt text (nothing without one). An image without `src` is nothing. `data:` images are refused too: an application that needs them gives the images an address.

## Safety

A value is never put in the page as HTML. It is read into the document of the editor, with the parser of the platform (`DOMParser`, which runs no script and loads nothing) or, where there is none, with the engine's own tolerant parser, and the editor renders that document element by element. What the editor writes is written from the document, never copied from the source, so its safety does not depend on how a parser read hostile markup: there is nothing in the document to hold a script, a handler, a style or an unsafe URL. The tests run a corpus of attacks and random hostile HTML through both parsers, and paste, drop and set it in the editor.

**`value` is the string it was set to until the first edit** ([ADR 0002](../adr/0002-document-model-and-value.md)): the editor shows the safe document at once, but `value`, `getValue()` and a form submission give back the string of the application, unchanged, as for every text type. So loading a stored value and saving it unedited does not clean it. To get what the editor holds, written from the document:

```js
await editor.setDocument(await editor.getDocument());
const safe = editor.value;
```

The same holds for the source view: its `value` is the text as typed, until the next edit in the rich view. And whatever a browser sends, a server that stores HTML and shows it to others must sanitise it itself: the editor is not there to stop a request made without it.

## Paste, drop and copy

- **Pasted HTML** is read as a value is, by the rules above. Before that, what word processors and Google Docs write as styles becomes tags (`font-weight`, `font-style`, `text-decoration` of a `span`; Google Docs' `<b style="font-weight:normal">` wrapper is not bold), Word's list paragraphs become lists, and an image with an unsafe source becomes its alt text. HTML dragged and dropped is read by the editing engine into the same schema, so only what the table lists can come out of it.
- **Pasted plain text** is text: `<b>` stays those three characters.
- **In a code block**, the text is inserted as it is. **A URL pasted over selected text** makes it a link, when the URL is safe.
- **Copy and cut** write the text of the selection as `text/plain` and its HTML, as the value would have it, as `text/html`.

## Commands and keys

Those of the Markdown type, and `underline` (`Mod-u`), which the toolbar has next to italic. The type has no input rules: typing `# ` or `**` types them.

## Limits

- A value is read and written again in a canonical form once edited: one block per line, `<strong>` for `<b>`, a list item's text in a `<p>`. Attributes that the table does not have are lost.
- White space is collapsed as HTML renders it: several spaces typed in a row are written as one.
- There are no tables, no alignment, no colors or fonts, and no loose or tight lists (every item has its paragraphs).
- `code` excludes the other marks: a link around code keeps the code, not the link.
- The engine's own parser (where there is no `DOMParser`) is not the HTML parsing algorithm: on broken markup it can group text differently from a browser. What is written is safe either way.

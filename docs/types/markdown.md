# The Markdown text type

`<km-editor type="markdown">` edits [CommonMark](https://spec.commonmark.org/0.31.2/) (a subset) with GFM strikethrough. The type is data (`src/types/markdown/index.ts`), read and written by the declarative syntax engine ([ADR 0004](../adr/0004-declarative-syntax.md)); it is a built-in type of the lazy build, and `k-meleon/types/markdown` is its entry point.

```html
<km-editor type="markdown" value="# Hello&#10;&#10;Some **bold** text."></km-editor>
```

```ts
import { registerTextType } from 'k-meleon';
import { markdown } from 'k-meleon/types/markdown';
registerTextType(markdown);
```

## Supported

| Markdown                                         | Document                              | Written as                                          |
| ------------------------------------------------ | ------------------------------------- | --------------------------------------------------- |
| ATX headings, levels 1 to 6 (`## Title ##`)      | `heading` (`level`)                   | `## Title`                                          |
| Setext headings (`Title` then `===` or `---`)    | `heading`                             | read only: written as ATX                           |
| Paragraphs, soft breaks                          | `paragraph`                           | a soft break is read as a space                     |
| Hard breaks (backslash, or two spaces)           | `hardBreak`                           | backslash and line end                              |
| `*em*`, `_em_`, `**strong**`, `__strong__`       | `italic`, `bold`                      | `*em*`, `**strong**`                                |
| `~~strike~~` (GFM)                               | `strike`                              | `~~strike~~`                                        |
| `` `code` ``                                     | `code`                                | the shortest backtick run that fits                 |
| `[text](url "title")`                            | `link` (`href`, `title`)              | `[text](url)`; `[text](<url with spaces> "t")`      |
| `<https://example.com>`                          | `link`                                | read only: written as an inline link                |
| `![alt](src "title")`                            | `image` atom (`src`, `alt`, `title`)  | `![alt](src "title")`                               |
| `-`, `*`, `+` lists; `1.` and `1)` lists, nested | `bulletList`, `orderedList` (`start`) | `- item`, `3. item`; adjacent lists alternate marks |
| Block quotes, with lazy continuation lines       | `blockquote`                          | `> text`                                            |
| Fenced code, with an info string                 | `codeBlock` (`language`)              | ` ```lang `, a longer fence when the code needs it  |
| Indented code                                    | `codeBlock`                           | read only: written fenced                           |
| Thematic breaks (`***`, `---`, `___`)            | `horizontalRule`                      | `---`                                               |
| Backslash escapes, `&amp;`, `&#35;` references   | text                                  | escaped only where the text would read as syntax    |

Named character references are read from a table of about 250 common names (Latin-1, Greek, punctuation, arrows, mathematics) and all numeric ones; another name stays literal text.

A list item holds blocks, and the first may be any block (`- # Title`).

## Not supported

These are not read as their syntax: they are text, and they are written back as they were read, so a value that uses them is not damaged.

- **Raw HTML**, blocks and inline (`<div>`, `<span>`, comments): it is literal text, never rendered as HTML. Markdown inside an HTML block is still read.
- **Reference links and definitions** (`[text][id]`, `[id]: /url`).
- **Tables** (GFM) and **task lists** (`- [ ]`): a table is paragraphs, a task item an item that starts with `[ ]`.
- Email autolinks (`<name@example.com>`), and autolinks with a scheme that is not safe (below).
- Links and images whose text has nested brackets, links inside links, and a destination and title spread over several lines or separated by several spaces.

The differences from CommonMark, with their reasons, are listed in `test/markdown/differences.ts`.

## Values

The value stays the string that was set until the first edit; after that it is written in the canonical form above. Writing then reading gives the same document (the tests check it on every case of the differential test), and what the syntax cannot say (text that would read as syntax) is escaped.

`commonmark` (the reference implementation) is a development dependency of the tests only: `test/markdown/commonmark.spec.ts` reads about 390 examples from the sections of the specification in scope with both k-meleon and commonmark.js and compares the structures. It is never imported from `src/` (ESLint enforces it) nor bundled.

## Typing

The input rules apply in the rich view, in a paragraph, and follow the type. A conversion is one undo step, and Backspace right after it undoes it (the typed text comes back).

| Typed                                                                   | Result                                        |
| ----------------------------------------------------------------------- | --------------------------------------------- |
| `# ` to `###### `                                                       | a heading of that level                       |
| `- `, `* `, `+ `                                                        | a bullet list (joins the list before it)      |
| `1. `, `7) `                                                            | an ordered list that starts at that number    |
| `> `                                                                    | a block quote                                 |
| ` ``` ` or `~~~`, optionally with an info string, then Enter or a space | a code block, with its language               |
| `**bold**`, `__bold__`, `*em*`, `_em_`, `~~strike~~`                    | the mark, when the closing delimiter is typed |

A `*` typed inside a `**` that is still being typed does not close an emphasis. Nothing converts in a code block or in inline code, and `snake_case_names` keep their underscores.

## Paste

- **HTML** (other sites, Google Docs, Word) is fitted to the schema: headings, paragraphs, lists, quotes, code, links and images are kept; `<b>`, `<strong>`, `font-weight: 700`, `<i>`, `font-style: italic`, `<s>`, `<del>` and `text-decoration: line-through` become marks (Google Docs' `<b style="font-weight:normal">` wrapper is not bold); Word's list paragraphs become lists. Unknown elements are dropped and their text kept; styles, classes, scripts and comments are dropped.
- **Plain text** is read as Markdown source (`# Title` is a heading).
- **In a code block**, the text is inserted as it is.
- **A URL pasted over selected text** makes the selection a link, when the URL is safe.

## Links and the link button

The toolbar has a link button, bound to the `link` command. There is no link dialog yet (a separate task): the command toggles the `link` mark and needs its `href`, so a click without one does nothing and the button is disabled. To make a link, paste a URL over selected text, type `[text](url)`, or call `exec('link', { href: 'https://example.com' })`.

## URLs

Links, images and autolinks go through one safety check (`isSafeUrl()`, [ADR 0003](../adr/0003-text-type-contract.md)): only relative URLs, `#fragments`, `http`, `https`, `mailto` and `tel`. A link to another scheme (`javascript:`, `data:`, `vbscript:`, `file:`…), however it is spelled (case, whitespace and control characters, character references, percent-escapes), is read as its text; an image is read as its alt text.

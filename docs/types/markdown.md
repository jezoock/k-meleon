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
| Paragraphs                                       | `paragraph`                           | the text, with a blank line between paragraphs      |
| Soft breaks (a line end in a paragraph)          | `softBreak` atom                      | a line end, where it was                            |
| Hard breaks (backslash, or two spaces)           | `hardBreak`                           | backslash and line end                              |
| `*em*`, `_em_`, `**strong**`, `__strong__`       | `italic`, `bold`                      | `*em*`, `**strong**`                                |
| `~~strike~~` (GFM)                               | `strike`                              | `~~strike~~`                                        |
| `` `code` ``                                     | `code`                                | the shortest backtick run that fits                 |
| `[text](url "title")`                            | `link` (`href`, `title`)              | `[text](url)`; `[text](<url with spaces> "t")`      |
| `<https://example.com>`                          | `link`                                | read only: written as an inline link                |
| `<name@example.com>`                             | `link` to `mailto:name@example.com`   | `<name@example.com>`                                |
| `![alt](src "title")`                            | `image` atom (`src`, `alt`, `title`)  | `![alt](src "title")`                               |
| `-`, `*`, `+` lists; `1.` and `1)` lists, nested | `bulletList`, `orderedList` (`start`) | `- item`, `3. item`; adjacent lists alternate marks |
| Loose lists (blank lines between items)          | a list with `tight: false`            | a blank line between items                          |
| `- [ ] a`, `- [x] a` (GFM task lists)            | `listItem` with `checked`             | `- [ ] a`, `- [x] a`                                |
| Block quotes, with lazy continuation lines       | `blockquote`                          | `> text`                                            |
| Fenced code, with an info string                 | `codeBlock` (`language`)              | ` ```lang `, a longer fence when the code needs it  |
| Indented code                                    | `codeBlock`                           | read only: written fenced                           |
| Thematic breaks (`***`, `---`, `___`)            | `horizontalRule`                      | `---`                                               |
| Backslash escapes, `&amp;`, `&#35;` references   | text                                  | escaped only where the text would read as syntax    |

Named character references are read from a table of about 250 common names (Latin-1, Greek, punctuation, arrows, mathematics) and all numeric ones; another name stays literal text.

A list item holds blocks, and the first may be any block (`- # Title`).

## Soft line breaks

A line end inside a paragraph (CommonMark's soft line break) is kept where it is: a paragraph wrapped over several lines stays wrapped after editing. In the document it is the `softBreak` atom. The rich view breaks the line, with a faint `↵` at its end where the text can be edited, which tells it from a hard break (`Shift-Enter`); read-only, it is only the line break.

Everywhere the source is rendered, a soft break is a space, as in CommonMark: the HTML of a copy, and `convertTo()` another type (except `plain`, where it is a line end, as in the plain text of a copy). A line after a soft break that would start a block (`# `, `- `, `1. `, `>`, a fence) is escaped, so that it stays in its paragraph. A block cannot start or end with a soft break: `Enter` next to one splits the paragraph there, a hard break typed before one takes its place, and `Backspace` after one removes it, joining the two lines. A paragraph that becomes a code block keeps its lines.

## The language of a code block

The language of a fenced block is **one token** of ASCII letters, digits, `_`, `+`, `#`, `.` and `-` (`js`, `c++`, `objective-c`), as the rich view and the HTML of a copy put it in a class. The first one of the info string is the language (` ```js title="a" ` is `js`, `~~~ {.haskell}` is `.haskell`), and the rest of the info string is not kept once the value is edited.

## Tight and loose lists

A list whose items are separated by blank lines, or whose item holds two blocks with a blank line between them, is loose, as in CommonMark: the list has `tight: false` and is written with a blank line between its items. The rich view spaces its items apart, a new item (`Enter`) keeps it loose, and a list that changes kind keeps its looseness. The lists that the toolbar and the input rules make are tight. Converting to a type without loose lists loses nothing that is content, so it reports no loss.

## Task lists

A list item, bulleted or numbered, whose first paragraph starts with `[ ]`, `[x]` or `[X]` and a space, a tab or a line end is a task, as in GFM: its `listItem` has `checked` `false` or `true` (`null` is a plain item), and the marker is not part of its text. It is written `[ ]` or `[x]`. After a marker on a line of its own, the text starts on the next line (and a line there that could not interrupt a paragraph, `2. b` say, starts a block, as on GitHub). Anything else is text: `[]`, `[ x]`, a marker with nothing after it in its paragraph, outside a list item, or before a block that is not a paragraph (`- [ ] # a`). The text of a plain item that would read as a marker is escaped (`- \[ ] a`). A task whose first block is not a paragraph (a heading made from the toolbar) is written with the marker on a line of its own.

In the rich view a task has a checkbox in place of its bullet (a numbered one keeps its number). A click or a tap checks or unchecks it, as one undo step, and the caret stays where it is. The keyboard does the same with `toggle-task` (`Mod-Alt-Enter`) at the caret or on the selected tasks, and `task-list-item` (`Mod-Shift-9`, **Task list** in the block type menu) makes the items at the selection tasks, or plain items when they all are tasks; outside a list, it makes the selected paragraphs a bulleted list of tasks. `Enter` in a task makes a new unchecked one; in an empty task it ends the list, as in any item (an empty nested task becomes a task of the list around). A read-only or disabled editor shows the checkboxes disabled. The checkbox is a native one, named by the `taskCompleted` label and the first words of its item (`Completed, buy milk`); it is not a stop of the `Tab` key, which nests list items, and `Space` checks it when it has the focus (a screen reader can activate it).

A copy writes `<li><input type="checkbox" disabled checked>` in HTML, as GFM renders it, and the marker in plain text; the checkboxes of pasted HTML (GitHub's, say) make tasks. Converting to a type without task lists drops the checkbox, keeps the text, and reports the loss (`listItem.checked`, or the list itself when the type has none).

## Email autolinks

`<name@example.com>`, with the address grammar of CommonMark, is a link to `mailto:name@example.com` whose text is the address. A link that is just that (its `href` is `mailto:` and its text, with no title and no mark on a part of it) is written back so, whatever it was read or made from; any other link is written `[text](url)`. An address without brackets is text.

## Not supported

These are not read as their syntax: they are text, and they are written back as they were read, so a value that uses them is not damaged.

- **Raw HTML**, blocks and inline (`<div>`, `<span>`, comments): it is literal text, never rendered as HTML. Markdown inside an HTML block is still read.
- **Reference links and definitions** (`[text][id]`, `[id]: /url`).
- **Tables** (GFM): a table is paragraphs.
- Bare URLs and email addresses (without `<` and `>`), and autolinks with a scheme that is not safe (below): they are text, with their brackets.
- Links and images whose text has nested brackets, links inside links, and a destination and title spread over several lines or separated by several spaces.

The differences from CommonMark, with their reasons, are listed in `test/markdown/differences.ts`.

## Values

The value stays the string that was set until the first edit; after that it is written in the canonical form above. What the syntax cannot say (text that would read as syntax) is escaped, and an ordered list starts at an integer from 0 to 999999999 (anything else is written as the nearest one).

Writing then reading does not always give the same document. It does for the document of any source that is in the canonical form, and the tests check that every case of the differential test is stable once written, but a document is not always written as it is:

- **A mark that Markdown cannot express where it is** is dropped on writing, and its text kept. Emphasis needs a delimiter that can open and close where it is: `**` right after a word character and before punctuation (bold on `(bar)` in `foo(bar)`), around quotes (`"quoted"`), emoji or other punctuation that touches a word, is not read back as bold. The writer first tries more escapes, then writes the text without the mark.
- **Looseness needs something to separate.** A list of one item with one block is written tight. A blank line that only CommonMark's rules require inside an item (between two paragraphs, say) makes its list loose.
- **A link inside a link** is not supported: a text holds one link, so in `[foo [bar](/u1)](/u2)` the inner link wins on `bar` and the outer one stays on `foo `.
- **Spaces** at the ends of a line are not kept: they are not content.
- **A heading is one line**: the soft breaks of a setext heading of several lines are written as spaces.

What is kept: link text that starts with a bracket (`[\[x\]](/u)`), a character reference written as text in a URL or a title (`&amp;` stays `&amp;`), a horizontal rule that starts a list item (`- ***`), and an autolink with a scheme that is not safe (`<irc://x>` stays text, brackets included).

`commonmark` (the reference implementation) is a development dependency of the tests only: `test/markdown/commonmark.spec.ts` reads about 390 examples from the sections of the specification in scope with both k-meleon and commonmark.js and compares the structures. It is never imported from `src/` (ESLint enforces it) nor bundled.

## Typing

The input rules apply in the rich view, in a paragraph, and follow the type. A conversion is one undo step, and Backspace right after it undoes it (the typed text comes back).

| Typed                                                                   | Result                                        |
| ----------------------------------------------------------------------- | --------------------------------------------- |
| `# ` to `###### `                                                       | a heading of that level                       |
| `- `, `* `, `+ `                                                        | a bullet list (joins the list before it)      |
| `1. `, `7) `                                                            | an ordered list that starts at that number    |
| `> `                                                                    | a block quote                                 |
| `[ ] ` or `[x] ` at the start of a list item                            | a task, unchecked or checked                  |
| ` ``` ` or `~~~`, optionally with an info string, then Enter or a space | a code block, with its language               |
| `**bold**`, `__bold__`, `*em*`, `_em_`, `~~strike~~`                    | the mark, when the closing delimiter is typed |

A `*` typed inside a `**` that is still being typed does not close an emphasis. Nothing converts in a code block or in inline code, and `snake_case_names` keep their underscores: an underscore does not close an emphasis before a word character (`_a|b`, typed in the middle of a word). A no-break space (which Chrome types where a space would collapse) triggers a block rule as a space does.

## Paste

- **HTML** (other sites, Google Docs, Word) is fitted to the schema: headings, paragraphs, lists, quotes, code, links and images are kept; `<b>`, `<strong>`, `font-weight: 700`, `<i>`, `font-style: italic`, `<s>`, `<del>` and `text-decoration: line-through` become marks (Google Docs' `<b style="font-weight:normal">` wrapper is not bold); Word's list paragraphs become lists. Unknown elements are dropped and their text kept; styles, classes, scripts and comments are dropped.
- **Plain text** is read as Markdown source (`# Title` is a heading).
- **In a code block**, the text is inserted as it is.
- **A URL pasted over selected text** makes the selection a link, when the URL is safe.

## Copy

Copy and cut write `text/plain`, the Markdown source of the selection, and `text/html`, the rendering of the rich view cleaned to the safe elements and attributes (no class, style or script; a soft break is a space; `data-pm-slice`, the `language-*` class of a code block, `start` of an ordered list, the checkboxes of task lists (disabled) and the `href`, `title`, `src` and `alt` of links and images stay). Pasting that into another Markdown editor keeps the marks, the links, the headings, the lists and the code with its language; into `plain`, it is the Markdown source; Markdown source pasted as plain text into a Markdown editor is read as Markdown. In the source view, copy and paste are plain text only.

## Source view

`mode="source"` (or the `toggle-source` button of the toolbar) shows the Markdown source as plain text, in monospace, to edit it as typed: no input rule converts there, and `value` is the text as typed, not the canonical form (`__a__` stays `__a__`). Going back to the rich view reads it with the rules above (a source that is not valid Markdown is text, never an error), as one undo step, and the caret stays at the same place of the text (in bold or linked text, after an escape, a prefix or a repeated word). `value` stays the text as typed until the next edit in the rich view, which writes the canonical form. See [the readme of km-editor](../../src/components/km-editor/readme.md#source-view).

## Links and the link button

The toolbar has a link button (`link`) and a button that removes a link (`unlink`); `Mod-k` runs `link` and `Alt-Shift-k` (`⌥⇧K` on a Mac) runs `unlink`. The `link` command **sets** the `link` mark with the arguments it is given (`href`, `title`), replacing the link that is there, and from a caret inside a link, or at either end of one, it acts on the whole link; `unlink` removes it. A caret between two adjacent links acts on the one after the caret; a selection that covers only part of a link edits or unlinks that part only (`extend` applies to a caret). With nothing selected and the caret outside a link, the command inserts a linked text: its argument `text` when it is not blank, else the URL (the `insert` of the `addMark` operation); the dialog asks for the text too. It cannot be used in code. From the interface, without arguments, the command asks for them in a dialog (the `prompt` of the command, see [the readme of km-editor](../../src/components/km-editor/readme.md#prompts)), which shows the `href` and `title` of the link under the selection, checks the URL (`isSafeUrl()`), offers **Remove link**, and can be replaced by the host (`kmPrompt`). From code, `exec('link', { href: 'https://example.com', title: 'Example' })` runs it directly, and without `href` returns `false`. Pasting a URL over selected text, or typing `[text](url)`, make a link too.

## URLs

Links, images and autolinks go through one safety check (`isSafeUrl()`, [ADR 0003](../adr/0003-text-type-contract.md)): only relative URLs, `#fragments`, `http`, `https`, `mailto` and `tel`. A link to another scheme (`javascript:`, `data:`, `vbscript:`, `file:`…), however it is spelled (case, whitespace and control characters, character references, percent-escapes), is read as its text; an image is read as its alt text.

A URL has at most **8,192 characters** (`MAX_URL_LENGTH`, the limit of every type), counted on the URL and not on how it is written: a URL full of characters that are escaped (`\[`, `\"`) or written in angle brackets is read and written up to the same length, and so is one of non-ASCII characters. A link or an autolink whose URL is longer is read as text, and an image as text too, brackets included; a document that holds one (from `setDocument()`, a paste of HTML, a command or another type) is written with the link's text only, and the image's alt text. A title or an alt text has at most 4,096 characters as written: a link with a longer title is read as text, and a document's link with one is written without its title; an image whose alt text is longer is written as its alt text.

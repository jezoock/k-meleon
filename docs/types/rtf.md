# The RTF text type

`<km-editor type="rtf">` edits rich text whose value is an RTF document, the format that word processors exchange: paragraphs, headings, bulleted and numbered lists, bold, italic, underline, strike, line breaks and links. It is a built-in type of the lazy build, and `k-meleon/types/rtf` is its entry point.

```html
<km-editor type="rtf" value="{\rtf1\ansi Some {\b bold} text.\par}"></km-editor>
```

```ts
import { registerTextType } from 'k-meleon';
import { rtf } from 'k-meleon/types/rtf';
registerTextType(rtf);
```

## Declarative and codec

The type is data and code (`src/types/rtf/`, [ADR 0004](../adr/0004-declarative-syntax.md)).

- **Declarative** (`index.ts`): the schema, the commands, keys and toolbar, and the syntax of the inline content of a paragraph. Its marks are templates (`{\b …}`, `{\i …}`, `{\ul …}`, `{\strike …}`), a line break is `\line`, and its escapes write `\`, `{` and `}` with a backslash, a tab as `\tab` and every character above ASCII as `\uN?`.
- **Codec, writing** (`writer.ts`): the header, the font table, the stylesheet, the list tables, the properties of each paragraph, which depend on where it is in the document, and links, as `HYPERLINK` fields: a template of the syntax takes a URL of a few thousand characters at most, and a link may have one of up to 8,192. The rest of the inline content of each paragraph is written by the declarative syntax (`CodecContext.syntax`), and its `\uN?` are then given the fallback of old readers. The writer never throws and does not recurse: a document nested however deep is written.
- **Codec, reading** (`reader.ts`): RTF as Word, LibreOffice, TextEdit, WordPad and Google Docs write it. No rule can read it: properties are toggled by control words (`\b0`), scoped by groups, inherited from styles and list tables, and most of a file is destinations that are not content. The reader is one pass over the source, with a stack of group states.

## Written

What the editor writes, once a value is edited, is canonical RTF:

```rtf
{\rtf1\ansi\ansicpg1252\deff0\uc1
{\fonttbl{\f0\froman\fcharset0 Times New Roman;}}
{\stylesheet{\s0\snext0 Normal;}{\s1\sbasedon0\snext0\outlinelevel0\sb240\sa120\keepn\b\fs36 heading 1;}…}
{\*\listtable …}
{\*\listoverridetable …}
\pard\plain\s1\outlinelevel0\sb240\sa120\keepn\b\fs36 Title\par
\pard\plain Some {\b bold} and {\field{\*\fldinst{HYPERLINK "https://example.com/"}}{\fldrslt{a link}}}.\par
\pard\plain\fi-360\li720\tx720\ls1\ilvl0{\listtext \u8226\'95\tab}An item\par
}
```

| Document                    | Written as                                                                                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paragraph`                 | `\pard\plain …\par`                                                                                                                                                                                                                                                             |
| `heading` (`level` 1 to 6)  | the style `\sN` of the stylesheet (`heading N`, with `\outlinelevel`), its properties repeated on the paragraph                                                                                                                                                                 |
| `bulletList`, `orderedList` | `\lsN\ilvlD` of the list tables, with the marker as `{\listtext …}` for readers without list tables; nested up to 9 levels                                                                                                                                                      |
| other blocks of a list item | a paragraph indented as the item (`\liN`)                                                                                                                                                                                                                                       |
| `bold`, `italic`            | `{\b …}`, `{\i …}`; bold is not written in a heading, whose style is bold                                                                                                                                                                                                       |
| `underline`, `strike`       | `{\ul …}`, `{\strike …}`                                                                                                                                                                                                                                                        |
| `link`                      | `{\field{\*\fldinst{HYPERLINK "url"}}{\fldrslt{…}}}`, the URL escaped as text, a `"` of it as `%22`; a link to an unsafe URL or one longer than 8,192 characters is its text                                                                                                    |
| `hardBreak`                 | `\line`                                                                                                                                                                                                                                                                         |
| text                        | `\\`, `\{`, `\}`, `\tab`; above ASCII `\uN` and a fallback: the Windows-1252 byte, else the letter without accent, else `?`; astral characters as two `\u` (UTF-16); a line end (CR, LF, U+2028) as `\line`; the other control characters are dropped, as the reader drops them |

The list table has one list for the bulleted lists and one for the numbered ones. Each list, bulleted or numbered, is an entry of its own in the list override table, so that two lists in a row read back as two; a numbered one starts at its number by its entry (`{\lfolevel\listoverridestartat\levelstartatN}` at its level), as Word writes a numbering that restarts. An item that starts with a list, not with text, is written with an empty first paragraph, its marker. What is written is printable ASCII only.

## Read

The reader takes what is in the table above, however a word processor writes it:

- **Character properties**: `\b`, `\i`, `\ul` and its kinds (`\uldb`, `\ulwave`…), `\strike`, `\striked`; turned off with `0` (`\b0`), `\ulnone`, `\plain`, and at the end of the group.
- **Paragraphs**: `\par` ends one; `\sect`, `\page`, `\column`, `\cell` and `\row` end one that has text; a backslash before a line end is a `\par` (TextEdit). `\pard` resets the paragraph properties, which otherwise carry over to the next paragraph. `\line`, `\softline` and the line separator U+2028 (TextEdit's Shift-Return, `\u8232`) are line breaks.
- **Headings**: by `\outlinelevelN` of the paragraph or of its style (0 to 5 are headings 1 to 6; 6 to 8 are headings 6; 9 is body text), else by the name of its style: `heading N` and its names in French, German, Italian, Spanish, Portuguese, Dutch, Polish, Swedish, Danish, Norwegian, Finnish, Czech, Hungarian, Turkish, Russian, Japanese, Chinese and Korean. Bold, and the marks the heading's style gives all its text, are the heading's.
- **Lists**: of the list tables (`\listtable`, `\listoverridetable`, `\lsN`, `\ilvlN`), bulleted or numbered by the format of the level (`\levelnfc`), from `\levelstartat` or `\listoverridestartat`; of the old numbering (`\pn`, `\pnlvlblt`, `\pnlvlbody`, `\pnlvlN`, `\pnstart`, `\pnlvlcont`); and, without either, of the marker (`{\listtext 3.\tab}`, `{\pntext …}`). A level is nested at most one below the list above it. A paragraph without list that is indented as an item (`\li`) continues that item.
- **Text**: `\uN`, negative or not, with its fallback skipped as `\ucN` says (in the group where it is set); surrogate pairs; `\'hh` in the code page of the document (`\ansicpg`, `\mac`) or of the font (`\fcharsetN` of the font table, `\cpgN`), double-byte code pages included (Shift_JIS, GBK, Big5, Korean), through `TextDecoder`; as Windows-1252 when `TextDecoder` does not have the code page (the DOS code pages of `\pc` and `\pca`, which the Encoding Standard does not have); `\~`, `\_`, `\tab`, `\emdash`, `\endash`, `\bullet`, quotes and spaces of their control words.
- **Fields**: the result is text, a `HYPERLINK` field a link (with `\l` as a `#fragment`), the instruction never. The link is on the text of the first result of the field, in the paragraph where that result starts: a result that goes on past `\par` is text from there on. A field in the result of a link, a `PAGEREF` or another `HYPERLINK`, keeps the link around it.

**Not content, and not read**: the font, colour and style tables, `\info`, pictures (`\pict`, `\shppict`, `\nonshppict`), objects (`\object`, `\objdata`), shapes, `\themedata`, `\datastore`, `\colorschememapping`, `\latentstyles`, headers and footers, footnotes, annotations, bookmarks, index and table of contents entries, revision tables, form fields, the instruction of every field, hidden text (`\v`), deleted text (`\deleted`), every `{\* …}` destination the reader does not know, and binary data (`\binN`). **Dropped, keeping the text**: tables (each cell is a paragraph), colours, fonts, sizes, alignment, spacing, superscript, and everything else that is not in the schema.

A value that does not start with `{\rtf` is read as plain text, one paragraph a line.

## URLs

A link's URL goes through the safety check of every type (`isSafeUrl()`, [ADR 0003](../adr/0003-text-type-contract.md)): only relative URLs, `#fragments`, `http`, `https`, `mailto` and `tel`. A `HYPERLINK` to anything else (`javascript:`, `data:`, `file:`…) keeps its text and is no link. A URL is at most **8,192 characters**, so that long signed URLs are kept: a longer one, or one in a field instruction longer than 16,384 characters, is no link, and its text is kept. Controls in a URL (a `\tab`, a line end of the source) are dropped. A URL can change when it is read again: a `"` is written as `%22`, and spaces around it are trimmed.

A link that word processors underline and colour (`\ul` with `\cfN` or a character style `\csN`) is a link, not underlined text; underline without them, or around the field, is the text's.

## Safety

A value is never put in the page: it is read into the document of the editor, which renders it element by element. What the editor writes is written from the document, never copied from the source, so nothing of a picture, an object, a field instruction, hidden text or a hidden destination can come out of it.

The reader never throws, is linear in the size of the source and does not recurse: groups are a stack, at most 1,024 deep (deeper groups share the state of the deepest), and skipped destinations are counted, not parsed. `\binN` skips at most what remains of the source; numbers are clamped (a list start to 0–32,767); field instructions are bounded at 16,384 characters, URLs at 8,192, list markers at 64, style names at 256, and the heading level of a style and the URL of a field are found once. What is written is not much longer than what was read: a link is on one run of text, so a URL read once is written once, and a value is at most about twelve times its source, past the header and the list tables (a list item of 16 characters, `\pard\ls2 a\par`, written with its marker, its properties and its entry of the list override table; a character outside the BMP as `\u-10179?\u-8704?`). The tests run a corpus of attacks and thousands of random hostile documents through the type, check what is written against an allow-list of control words and destinations, check that what is written reads back as the same document, time hostile shapes against linear growth, and bound what is written against the source. 100,000 nested groups read without overflowing the stack.

**`value` is the string it was set to until the first edit** ([ADR 0002](../adr/0002-document-model-and-value.md)): the editor shows the document at once, but `value`, `getValue()` and a form submission give back the RTF of the application, unchanged, with whatever it holds. To get what the editor holds, written from the document:

```js
await editor.setDocument(await editor.getDocument());
const written = editor.value;
```

## Paste, drop and copy

- **Copy and cut** write the selection three times: its text as `text/plain`, its rich view as `text/html` (cleaned as for every type) and its RTF as `text/rtf`.
- **Paste** reads `text/rtf` when the clipboard has it, then `text/html` (by the rules of the editing engine, as for every rich type), then `text/plain` as text. Pasted RTF is read as a value is.
- **Other types** do not read `text/rtf`: a paste from an RTF editor into a Markdown or plain editor takes the HTML or the text, which the clipboard always has with it.

What a browser puts on the clipboard depends on the browser and the system, and is not all tested: the tests dispatch their own clipboard events in Chromium, Firefox and WebKit.

- **Chromium** (Chrome, Edge) gives a page the `text/rtf` that another application put on the clipboard, on Windows and macOS. What a page writes as `text/rtf` is, as far as we know, kept as data of the browser: another page of Chromium can paste it, a word processor gets the HTML.
- **Firefox** knows `text/rtf` as a clipboard format of the system on Windows, macOS and Linux; whether a page's `text/rtf` reaches a word processor, and whether a paste from one gives `text/rtf`, depends on its version.
- **Safari** gives a page only text, HTML, URLs and files: RTF from another application arrives as HTML, which the editor reads. What a page writes as `text/rtf` stays among the pages of the same site.

So a paste from a word processor always works, from RTF or from HTML, and a copy into one gives at least its HTML.

## Commands and keys

Those of the HTML type for what the type has: `bold` (`Mod-b`), `italic` (`Mod-i`), `underline` (`Mod-u`), `strike` (`Mod-Shift-x`), `link` (`Mod-k`), `unlink`, `paragraph`, `heading-1` to `heading-3`, `bullet-list`, `ordered-list`, `hard-break` (`Shift-Enter`) and list indentation (`Tab`, `Shift-Tab`). There is no code, quote, code block, rule or task list. The type has no input rules. The source view shows the RTF.

## Limits

- A value is written again in the canonical form once edited: its fonts, colours, sizes, alignment, tables, pictures and the rest are lost.
- A heading in a list is read as a heading, after the list. An item that starts with a list is read back with an empty first paragraph. A heading is bold: bold cannot be removed from part of it.
- A paragraph without list between two items of a list ends the list; the numbers of the list go on after it.
- Whether an indented paragraph continues a list item is guessed from its indent (`\li`); two lists in a row with the same list override (`\lsN`) read as one.
- Numbering formats (roman, letters) are read as numbers; numbering that restarts by `\lfolevel` overrides other than a start is not read.
- Footnotes, comments, headers and footers are dropped with their text.

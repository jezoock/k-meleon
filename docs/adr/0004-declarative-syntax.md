# 0004. The declarative syntax definition

- Status: Accepted, amended by KM-10 (see [Amendments](#amendments-km-10)); decided question 1 is settled by [0007](0007-block-model.md) (KM-31); `percentEncoded` stable since 0.6.0, the `comment` rule and `EmbedContent` still experimental ([0012](0012-stable-plugin-and-autocomplete-apis.md))
- Date: 2026-12-15
- Task: KM-02 (requirement 6)

## Context

Integrators must be able to create their own text type and configure its syntax: opening and closing tags as in HTML (`<b>…</b>`) or RTF (`{\b …}`), or text formatting as in Markdown (`**…**`, `# `). Markdown, HTML and RTF themselves should be built on the same mechanism, so that it is proven by real use. A grammar language (PEG, regular expressions per construct) would be powerful but hard to write, to validate and to make reversible: a syntax must be both read and written.

## Decision

A `SyntaxDefinition` (`src/core/syntax.ts`) is data: rules per node, which one generic engine (KM-10) reads and writes.

- **Rule kinds**, each naming the `block`, `mark` or `atom` of the schema it writes:
  - `prefix` (blocks): a line prefix, `# ` with `repeat` (`### ` is level 3), `> ` with `continuation` lines and block content, `- ` and `{n}. ` with an implicit `container` (the list) and `numbering` (`start`);
  - `fence` (blocks): ` ``` ` with an `info` attribute;
  - `tag` (blocks, marks, atoms): a markup element, tag name with placeholders (`h{level}`), `alternatives` (`b` for `strong`), `attrMap` (with a value `prefix`: `class="language-js"`), an `inner` element (`<pre><code>`), `void` elements, an attribute written as the element's `text`;
  - `template` (blocks, marks, atoms): literal `open`/`close` (or one `template` for atoms) with `{attr}` placeholders and value `patterns`: `[b]…[/b]`, `[…]({href})`, `{\b …}`, `[{label}]({kind}:{id})`;
  - `delimiter` (marks): the same delimiter on both sides, CommonMark flanking by default;
  - `comment` (blocks, V3, experimental): `<!-- ns:name {json} -->…<!-- /ns:name -->`, around the markup of the other rules or an embedded document of another type.
- **Write one form, read many**: each rule writes its first form and reads its `alternatives` too. When writing a node, the first rule that matches its name and fixed `attrs` is used; reading tries rules by `priority`, then by list order.
- **Templates**: `{name}` is an attribute; any other brace is literal, so RTF needs no escaping; `{n}` and `{code}` are reserved.
- **Around the rules**: `defaultBlock` (text no rule matches), `blockSeparator` (string, or write form + read regular expression, optionally terminating: RTF `\par`), `document` wrapper (`{\rtf1 … }`), `escapes` per context (`text`, `attribute`, `raw`: prefix character, replacements, Unicode codes such as `\u233?`), `whitespace` (collapse, ignored newlines, soft breaks, newline written), `markup` (`html`: tag rules are read with `DOMParser`, so real HTML is parsed as browsers do; `xml`).
- **Input rules for free**: `prefix`, `fence` and `delimiter` rules with `inputRule: true` also convert while typing.
- **Escape hatch**: a type's `codec` implements `parse` and/or `serialize` in code, and may call the declarative engine for its syntax (`CodecContext.syntax`): RTF from word processors (font tables, `\*` destinations, `\b0` toggles), Fountain's context rules.

## Consequences

- The fixtures (`test/fixtures/text-types/`) express a Markdown subset, basic HTML, an RTF subset, BBCode, block comments and mention entities as data; the BBCode type is a short object that survives JSON.
- The engine owns hard parts that rules only name: CommonMark flanking, list nesting by indentation, escaping only where needed, attribute quoting.
- What it will not do: full CommonMark (lazy continuation, reference links, HTML blocks inside Markdown), real-world RTF reading, context-dependent formats. Those use codecs. KM-11 states the Markdown subset.
- The shapes may change while KM-10 builds the engine; each change amends this record.

## Alternatives

- **A grammar language (PEG, Lezer)**: powerful, but one-way (parsing only), hard for integrators, and heavy to ship.
- **Per-type hand-written parsers and serializers**: what codecs are; as the only mechanism it fails requirement 6.
- **Regular expressions per construct**: simple for reading, but not reversible and fragile with nesting.
- **Reusing markdown-it / remark plugins**: Markdown only; HTML and RTF would need other mechanisms.

## Decided questions

Decided by the owner on 2026-12-15, as recommended.

1. **What is between the comment delimiters of a block-builder document (V3).** Decision: the block's HTML, as WordPress Gutenberg does (`<!-- km:heading {"level":2} --><h2>Title</h2><!-- /km:heading -->`), so a saved document displays without k-meleon; a text block of a non-HTML type (Markdown) holds its own source, since its HTML would not read back losslessly. The alternative was to hold every block's source, simpler to read back but not displayable. KM-31 settles the details with the block model; the `comment` rule supports both (`inner`).

## Amendments (KM-10)

The engine (`src/core/syntax/`) made one change of shape and settled how the rules read where the record left a choice. A definition the engine cannot honour fails when the type is first used, with a `SyntaxDefinitionError` naming the type, the rule (`blocks[2] (prefix rule of "listItem")`) and the reason; `<km-editor>` reports it as `kmError` `type-load-failed` and keeps its type.

1. **`separator` on `prefix` and `template` block rules** (shape): with block content, what separates the child blocks; default `blockSeparator`. Markdown list items use `'\n'`, so that a nested list follows its paragraph on the next line. It is the only change of shape.
2. **Markup or text, not both**: a syntax with a `tag` rule is markup, read with an HTML parser (`DOMParser` where there is one, a tolerant parser of the engine elsewhere: Node, workers) or the XML one; `prefix`, `fence`, `delimiter` and `template` rules then fail the definition. `comment` rules work in both.
3. **Delimiters are one character**, repeated or not (`**`, `_`, `~~`); the forms of a raw delimiter (`` ` ``) share one character, which cannot also be an emphasis delimiter. Emphasis follows CommonMark's delimiter run algorithm (flanking, the rule of three); a code span closes on a run of the same length.
4. **Placeholders**: a `patterns` entry is a regular expression source, checked when the definition compiles; without one, a placeholder ends at the next literal of the template. Templates are matched within 4096 characters of their opening, so that reading stays linear (a bound on each value since KM-38).
5. **Lines**: a block prefix may be indented by up to three spaces; an info string holding the fence character does not open a fence (CommonMark's rule); an unclosed fence runs to the end. A container (`bulletList` around `- `) groups items separated by its own separator only. A separator inside an atom whose text is a line end (`\` then a newline, a hard break) does not separate blocks. Nesting stops at 48 levels of blocks (256 elements in markup): deeper content is read as text.
6. **Comment rules** split only the outermost blocks; `name: '*'` takes any block of the schema; the attributes in the JSON win over those read from the enclosed markup; an embedded document of another type is read with that type's syntax when the editor can resolve its name (the registry), else as plain lines; so is one nested deeper than 8 embedded documents, or of a type whose syntax the engine cannot honour.
7. **Writing**: each node is written with the first form of its rule; text is escaped only where it would read as syntax, which the writer checks by reading back what it wrote (block starts first, then what could read as syntax, then every escapable character). A mark that cannot read back where it is (an emphasis that would not flank) is dropped from the value rather than written as text that reads differently; text a syntax cannot escape (BBCode) is written as it is. Reading never throws: what no rule reads is text of the default block. Nor does writing: blocks nested deeper than reading allows are written as the blocks they hold.

## Amendments (KM-11)

The Markdown type needed more of CommonMark than the first rule kinds said. Every addition is a generic, declarative capability: the engine knows nothing of Markdown, and the type is still data. They are optional fields and new rule kinds (`src/core/syntax.ts`); a definition that does not use them reads and writes as before.

1. **`readOnly` on any rule**: it is read, never used to write (setext headings, autolinks, indented code). Writing takes the first rule that is not read only.
2. **New block rule kinds**:
   - `underline`: a line of underline characters after the lines of a paragraph, each character giving a value to an attribute (`=` is level 1, `-` level 2);
   - `line`: a leaf block written as one line, with a `read` pattern for the other spellings (`***`, `_ _ _`), and `alternatives` to write after a list marker (`- ***`, as `- ---` is a thematic break);
   - `indent`: raw lines that are indented, with blank lines between them; it cannot interrupt a paragraph.
3. **`prefix` block rules**:
   - `indentToContent`: the continuation lines are indented as far as the content of the first line (a list item: two spaces after `- `, three after `1. `);
   - `lazy`: a line without the continuation continues the text of the block when it starts no block (a quote's lazy line);
   - `interrupt`: a regular expression telling when the rule may start a block in the middle of a paragraph (a list item that is not empty, a list that starts at 1);
   - `closing`: a closing run of a character that is not content (`## Title ##`);
   - `container.byForm`: the items of a container share one form of the prefix, another form starts a new container, and two adjacent containers are written with different forms so that they read back as two.
     A bare marker with nothing after it (`>`) is read, and up to three spaces of indentation precede a marker.
4. **`Separator.tight`**: what is written between a paragraph and a block that starts with block syntax that ends a paragraph (a nested list under its item's text), instead of a blank line.
5. **`template` marks and atoms**: `alternatives` may carry `patterns` of their own, and **when writing, the first form that can be filled** (the values match its patterns) is written, so that a later form is a fallback (a link destination in `<>` when it has spaces). `textAttr` makes the text between the delimiters an attribute (an autolink).
6. **`escapes`**: `prefix.read` lists characters that are read after the escape character but never written escaped (CommonMark reads any ASCII punctuation as escaped); `entities` (`'html'` or `'numeric'`) reads character references. The named references come from a table of about 250 names in the engine (`src/core/syntax/entities.ts`, not the 2,000 of HTML): the others stay text. What is written escapes a `&` that would start a reference.
7. **`whitespace.trimLines`**: spaces and tabs at the start and the end of a line, and before a line end, are not content, but those of a hard break.
8. **Input rules**: `inputRule: true` on `prefix`, `fence` and `delimiter` rules is now compiled (`src/core/input-rules.ts` derives the `InputRule` data, `src/engine/input-rules.ts` compiles it into ProseMirror's). A prefix gives `setBlock` (with `repeat`: the level is the length of the match), or `wrap` with the container and its number; a fence gives a rule triggered by a space and one by Enter (`InputRule.trigger`, [ADR 0003](0003-text-type-contract.md)); a delimiter gives a `mark` rule that is not preceded by its own character, so that a `*` does not close inside a `**`. Rules apply in the default block only, never in raw blocks or marks; a read only rule gives none.
9. **Writing escapes the closing run of a heading**: a text that ends with `#` after a space is written with the first `#` escaped, so that it is not a closing sequence.

Limits that stay: the engine is line and regular-expression based, so it does not implement everything of CommonMark. What differs from `commonmark.js` is listed with a reason in `test/markdown/differences.ts`, which the differential test pins: the named entity table, a link text with nested brackets, links inside links, a link or image spread over several lines, reference links, and the effect of URL safety (e-mail autolinks are read since KM-26).

## Amendments (KM-26)

1. **`whitespace.softBreak: { atom }`**: a line end inside a textblock reads as the atom named, and the atom is written as a line end, so that each line stays where it was. The reader adds a rule of its own (the template `\n`), so no rule of the atom is written in `atoms`. The writer treats the line after it as a line start (what would start a block is escaped), writes a space where the content must stay on one line, and never writes an empty line: a soft break at the start or the end of a textblock, after another line break, or in a raw span is left out, and with `trimLines` the spaces around one are too. The atom must be in the schema with a default for each attribute, the block separator must not read a single line end, and tag syntaxes (markup) cannot use it.
2. **`container.tightness: { attr, loose }`** on a `prefix` rule: the boolean attribute of the container (default `true`) is read as `false` when a blank line separates two items, or two blocks of one item (not one in an unclosed fence), and `loose` is written between the items of a container where it is. In the items of such a container the writer puts no blank line between blocks where the text reads the same without one (the separator needs a `tight` form), so that writing does not turn a tight list loose; where it cannot be left out, the list is written loose.
3. **`textPrefix` on a `template` mark rule with `textAttr`**, and writing such a rule: the attribute is the prefix then the text (`mailto:` for CommonMark's email autolinks), and a rule that is not read only writes a run of the mark as its text where that says all of it (same other marks over the run, no other attribute but its default, the pattern holds) and reads back; else the mark is written by its other rules.
4. **`checkbox: { attr, unchecked, checked, alternatives }`** on a `prefix` rule with block content (GFM's task lists): a marker followed by a space or a tab (or by a line end that the paragraph goes on after) at the start of the content gives the boolean attribute `attr` of the block (default `null`) and are not part of the content, when a paragraph follows (or nothing: an empty one). Written, the marker goes before the text of the first paragraph, or on a line of its own; the first line of a block without the attribute that would read as a marker is escaped. The reader decides from the first two lines, without reading the content twice. With `inputRule`, typing a marker and a space sets the attribute (a `setWrapper` input rule).

## Amendments (KM-12)

The HTML type (`src/types/html`) is data on tag rules; [docs/types/html.md](../types/html.md) says what it reads and writes. Safety needs no new rule: what is written is written from the document, so the tag rules of a type are its allow-list, and `format: 'url'` its URL policy. The additions:

1. **`checkbox: { attr }` on a `tag` block rule** with block content, in HTML (task lists): an `<input type="checkbox">` that is the first content of the element, or of its first element of the default block, sets the boolean attribute `attr` (default `null`) to `true` with `checked`, else `false`, and is taken out. It is written `<input type="checkbox" disabled>` (with `checked`) in the first block where that is the default one, else before the blocks.
2. **Dropped with their content, in HTML**: `applet`, `datalist`, `frameset`, `noembed`, `noframes`, `optgroup`, `option`, `plaintext` and `xmp` join `script`, `style` and the others, in the text of a code block too. XML is as before.
3. **The parser of the engine follows the browser** in HTML where the difference changes what is content: a tag that no `>` ends is dropped with what follows; CDATA, `<!-->`, `--!>` and `</ x>` are comments; `</scripts>` does not end a `script`; `plaintext` never ends; a `script` follows the script data states (between `<!--` and `-->`, a `<script>` takes the next `</script>`); an end tag does not close past an `object`, `applet` or `template`; only a quote after `=` starts a quoted value, and an unquoted value may hold quotes and `=`; NUL characters; numeric references of any length, and the named ones of the engine's table (with their semicolon). It is still not the HTML parsing algorithm.
4. **Pasted HTML read as `source`** by a type on HTML tag rules (without comment rules) is cleaned first, and the styles of word processors that are marks become `strong`, `em`, `s` and `u` (`src/engine/paste.ts`).

## Amendments (KM-13)

The RTF type (`src/types/rtf`, [docs/types/rtf.md](../types/rtf.md)) is the case of the escape hatch, with no new rule. Its syntax is data for the inline content of a paragraph: template marks (`{\b …}`), `\line`, a terminating `\par` separator, and the escapes (`\`, `{`, `}` with a backslash, a tab as `\tab`, `\uN?` above ASCII, signed UTF-16). Its codec writes the document (header, stylesheet, list tables, the properties of each paragraph) and links, as `HYPERLINK` fields, and calls `CodecContext.syntax.serialize` for the rest of the inline content of each paragraph. A link is not a template of the syntax: a template is read and checked in a window of 4,096 characters (`TEMPLATE_WINDOW`), which a long URL, escaped, does not fit in, and the writer would drop the link; it reads real-world RTF in code (group state, `\ucN`, code pages, styles and list tables), as the Consequences said it would.

## Amendments (KM-37)

1. **`infoRest` on a `fence` rule** (shape): with `info`, the info string is split in two attributes, `info` taking its first word and `infoRest` what follows. Both are string attributes with a default, different ones; another definition fails to compile. A rule without `infoRest` reads and writes as before.
   - The info string is read after its escapes and references (those of `escapes.attribute`) and made one line.
   - Where `info` is a token (`format: 'token'`), it takes the first token of the info string, and where the first word is not that token, `infoRest` takes the **whole** info string. So it does where what follows the first word starts with the same token (`x x`).
   - Writing puts them together: the value of `infoRest` alone where there is no `info`, or where `info` is a token and `infoRest` starts with it; else `info`, a space and `infoRest`. The result is split and put together again before it is written, so that writing what is read gives the same text.
   - Only what would read as an escape or a reference is escaped, so quotes and brackets stay as they are. Where every fence of the rule has its character in the info string, the fence written is the first and its character is a numeric reference (`&#96;`), or is left out when the escapes read no references.
   - An input rule sets `info` only.
2. **Markdown** uses `info: 'language', infoRest: 'info'`, with `info` of `format: 'line'` ([ADR 0003](0003-text-type-contract.md) amendments). This replaces the loss that KM-12 left: the rest of an info string is kept.

````js
{ kind: 'fence', block: 'codeBlock', fence: '```', alternatives: ['~~~'], info: 'language', infoRest: 'info' }
````

## Amendments (KM-38)

A template matched within 4,096 characters of its opening (amendment 4 of KM-10) dropped long links: a Markdown link to a signed URL was read as text, and one that a document held was written, failed the check of the writer, which reads back what it wrote, and was dropped while the editor showed it. The window is now a bound on each value, and a URL has its own:

1. **Bounds by value.** A placeholder value spans at most 4,096 characters of the source (`TEMPLATE_WINDOW`). A placeholder of an attribute of `format: 'url'` holds at most `MAX_URL_LENGTH` (8,192) characters once read, the limit of every type ([architecture](../architecture.md#input-rules-paste-and-url-safety)), and its source may be as long as writing that many characters can make it (twice as long with a backslash escape, ten times with `\uN?`). The bound assumes the writing of the syntax: a source written by hand with longer forms than the writer's (`&amp;` for `&`) can hold fewer characters. A match spans its literals and the bounds of its values. An autolink's text (`textAttr` of `format: 'url'`) has the same limit. A longer value is not read (the template is text), never a shorter one: a pattern runs within its bound and one character more, and a match that takes that character is no match. A longer value is not written either: `fill()` refuses it, so that the writer drops the mark (an atom is written as its text) instead of failing its check; the check reads with the same bounds, so the reader and the writer agree.
2. **A pattern sees its value only.** It runs from where the value starts to its bound, not from the opening of the template: a lookbehind cannot see the text before the value, and `^` and `\b` match at its start as at the start of a text. A URL's pattern runs within 4,097 characters first, and again within its bound when that match does not end before the literal that follows the value; a pattern that only matches once it sees the end of a longer value (`\S+\.pdf`) reads no URL of more than 4,096 characters.
3. **Linear reading.** The literals of a template are found once per source, as before, and an opening whose literals are not all within the ordinary bounds (4,096 characters for each value) is read on the budget of point 4 only. A value after another value (an image's URL after its alt text) is found once for each place it starts, so that openings that share where it starts (`![![![…](url x)`) do not each run its pattern; values are read (unescaped) once the whole template matches, after the literal that follows each value is found where the value ends. What is found is kept by where it starts, for one read (`readScope()`), and dropped when it ends: a compiled syntax keeps nothing of what it read.
4. **A budget for long URLs.** What goes past the ordinary bounds is charged to a budget of 8 characters per character of the source (`WIDE_BUDGET`): a URL's pattern past 4,097 characters, the reading of a URL of more than 4,096 characters, and all the work of an opening whose literals lie past the ordinary bounds. A long link costs about twice its length, so that a document made of long links spends less than half of it. Once a source has spent it, the rest of it is read with the ordinary bounds: a URL of more than 4,096 characters is text. So the worst case is that of the window of KM-10 plus the budget: a pattern that runs over the openings of its own template (`[^\]]+` after `[url=`, which `[url=` matches) runs over up to 4,096 characters at each opening whose closing literal is that close, and the budget once (8 characters per character of the source) for all the others. On the inputs of the review, 400 KB of such openings read in about the time they did before KM-38 (20 to 30 ms), where they took seconds with a bound by value alone. A pattern should still leave out the first character of the opening where the value allows it (`[^\][]+`).

The RTF codec writes its links as before (amendment of KM-13), now with the core's `MAX_URL_LENGTH`; a template could take them.

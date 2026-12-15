# 0004. The declarative syntax definition

- Status: Accepted (KM-10 may amend the rule shapes while it builds the engine)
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

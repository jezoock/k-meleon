# Writing a text type

A _text type_ tells `<km-editor>` how a kind of text works: what it may contain (the schema), how it is written as a string (the syntax), how it is edited (commands, keys, input rules) and what its toolbar offers. It is mostly data: you do not write an editor, and you never touch the editing engine. The contract is `TextType` (`import type { TextType } from 'k-meleon'`), decided in [ADR 0003](../adr/0003-text-type-contract.md) and [ADR 0004](../adr/0004-declarative-syntax.md).

Two complete types come with this guide, with their tests: [BBCode](../../examples/text-types/bbcode.ts) and [a wiki syntax](../../examples/text-types/wiki.ts). You can try both in the playground of the website.

- [The smallest type](#the-smallest-type)
- [The schema](#the-schema)
- [Syntax: delimiters](#syntax-delimiters) and [syntax: tags](#syntax-tags)
- [When rules are not enough: `codec`](#when-rules-are-not-enough-codec)
- [Commands, toolbar and keys](#commands-toolbar-and-keys), [input rules](#input-rules), [prompts](#prompts-links)
- [`sourceView`](#sourceview)
- [Conversion between types](#conversion-between-types)
- [Security](#security)
- [Registering and lazy loading](#registering-and-lazy-loading)
- [Validation errors](#validation-errors)
- [Example: BBCode](#example-bbcode) and [example: a wiki syntax](#example-a-wiki-syntax)

## The smallest type

```ts
import { defineTextType, registerTextType } from 'k-meleon';

export const notes = defineTextType({
  name: 'notes', // kebab-case: what `<km-editor type="notes">` names
  label: 'Notes',
  schema: { blocks: { paragraph: {} }, marks: { bold: {} } },
  syntax: { marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '**' }] },
});

registerTextType(notes);
```

```html
<km-editor type="notes" value="Plain text with **bold**." toolbar></km-editor>
```

`defineTextType()` checks the whole definition and returns a frozen copy of it, so that what was checked cannot change: every array and plain object is copied and frozen, those of `codec`, `plugins` and `highlight` included (a `push()` into the list of commands or a new chord in the keymap of a plugin throws a `TypeError`). Functions and instances of classes (a `Map`, an object of your own class) are kept as they are: state that changes belongs there, or in a closure, not in a property of a plain object. A definition with problems throws one [`TextTypeDefinitionError`](#validation-errors) that lists all of them. `registerTextType()` applies the same rules to an object that was not made by `defineTextType()`, so a type cannot skip them; in TypeScript, `defineTextType()` also makes a misspelled command, mark or block name a compile error.

The name `source` is deprecated and refused in 1.0.0: `km-editor--source`, the class it would give an editor, is the class of the source view ([Migrating to 0.7](../migration/0.7.md#a-text-type-named-source)).

This type has no toolbar buttons yet, so `<km-toolbar>` stays hidden.

## The schema

`schema.blocks`, `schema.marks` and `schema.atoms` declare what a document may hold. The first block is the default one.

```ts
schema: {
  blocks: {
    paragraph: {}, // inline content by default
    heading: { attrs: { level: { type: 'number', default: 1, values: [1, 2, 3] } } },
    blockquote: { content: 'block+' }, // holds blocks
    codeBlock: { code: true }, // raw text
  },
  marks: {
    bold: {},
    link: { attrs: { href: { type: 'string', format: 'url' } }, inclusive: false },
  },
  atoms: { hardBreak: { text: '\n' } }, // `text`: what it becomes where it cannot be kept
},
```

Block, mark and atom names are camelCase and shared by the three. Use the names of the standard vocabulary (`paragraph`, `heading`, `blockquote`, `codeBlock`, `bulletList`, `orderedList`, `listItem`, `horizontalRule`, `hardBreak`, `softBreak`, `bold`, `italic`, `underline`, `strike`, `code`, `link`, `image`) where they mean the same: they look right without more work, and [conversion](#conversion-between-types) keeps them. An attribute without a `default` is required.

## Syntax: delimiters

For a lightweight markup, say what surrounds or starts each thing:

````ts
syntax: {
  defaultBlock: 'paragraph', // the block of a line that no rule matches
  blockSeparator: '\n\n',
  blocks: [
    // `## Title`: the first character repeats `level` times
    { kind: 'prefix', block: 'heading', prefix: '# ', repeat: { attr: 'level', max: 3 }, inputRule: true },
    // `> quoted`, on every line of the quote
    { kind: 'prefix', block: 'blockquote', prefix: '> ', content: 'blocks', continuation: '> ' },
    { kind: 'fence', block: 'codeBlock', fence: '```' },
  ],
  marks: [
    { kind: 'delimiter', mark: 'bold', delimiter: '**', inputRule: true },
    { kind: 'delimiter', mark: 'italic', delimiter: '_' },
    // `[label](https://…)`: literal text with a `{href}` placeholder
    { kind: 'template', mark: 'link', open: '[', close: ']({href})' },
  ],
},
````

`{name}` in a template is the attribute `name`. A delimiter opens and closes where CommonMark would let it (`2 * 3 * 4` has no emphasis); `flanking: 'none'` lifts that. The other block rules (`line`, `underline`, `indent`) and the options of each are documented on the types of `SyntaxDefinition` ([`src/core/syntax.ts`](../../src/core/syntax.ts)). [`docs/types/markdown.md`](../types/markdown.md) and [`src/types/markdown/`](../../src/types/markdown) show a large syntax.

### The info string of a fence

A `fence` rule reads what follows the opening fence into one attribute (`info`). Add `infoRest` to keep its first word apart from the rest:

```js
schema: {
  blocks: {
    paragraph: {},
    codeBlock: {
      code: true,
      attrs: {
        language: { type: 'string', default: null, format: 'token' },
        meta: { type: 'string', default: null, format: 'line' },
      },
    },
  },
},
syntax: {
  blocks: [{ kind: 'fence', block: 'codeBlock', fence: ':::', info: 'language', infoRest: 'meta' }],
},
```

`:::js title="a"` gives `language: 'js'` and `meta: 'title="a"'`. Both must be string attributes with a default. Where `info` is a token and the first word is not one (`:::{.r}`), `info` takes the first token and `infoRest` the whole info string, so that nothing is lost; it is then written alone. `format: 'line'` keeps `infoRest` one line of at most 1,024 characters.

A type made from `markdown` that replaces its `codeBlock` declares `info` too, or changes its fence rule.

### A mark that is its own text

A `template` mark rule with `content: 'raw'` and `textAttr` reads the text between `open` and `close` as an attribute too (`<https://…>`), with `textPrefix` before it in the attribute (`mailto:` for `<name@example.com>`); `patterns` restricts the texts. Unless it is `readOnly`, it also writes a mark whose text is its attribute, as it is, without escapes. Give the mark another rule for the other texts.

### Line ends inside a paragraph

`whitespace.softBreak` says what a single line end inside a textblock is: `'newline'` (the default) keeps it in the text, `'space'` reads it as a space, and `{ atom: 'softBreak' }` reads it as that atom and writes the atom as a line end, so that a paragraph wrapped over several lines stays wrapped. Declare the atom in the schema (`atoms: { softBreak: { text: '\n' } }`) and use a block separator that does not read a single line end (Markdown's blank line). The standard name `softBreak` also gives the rich view its rendering, and makes [conversion](#conversion-between-types) take it as a space.

### Spaced lists

A `prefix` rule with a `container` (`bulletList` around `- `) may say how a list is spaced: `container.tightness: { attr: 'tight', loose: '\n\n' }` reads the boolean attribute `tight` of the container (declare it with `default: true`) as `false` when a blank line separates two items or two blocks of an item, and writes `loose` between the items then. Give the rule's `separator` a `tight` form (`'\n'`), used wherever a blank line is not needed, so that a tight list stays tight.

### Checkboxes

A `prefix` rule with block content may give its block a checkbox, as GFM's task list items do: `checkbox: { attr: 'checked', unchecked: '[ ]', checked: '[x]', alternatives: { checked: ['[X]'] } }` reads a marker and a space (or a line end) before the first paragraph into the boolean attribute `checked` of the block (declare it with `default: null`, which is a block without a checkbox), and writes it back. With `inputRule: true` the typed marker makes the checkbox. A `listItem` with that attribute gets the checkbox in the rich view; give the type a command to check it (`{ op: 'toggleAttr', block: 'listItem', attr: 'checked', on: true, off: false }`) and one to make a task (`on: false, off: null`, and `wrap: 'bulletList'` to make one of a plain paragraph).

### The comment rule (deprecated)

The `comment` block rule (`CommentBlockRule`: block comment delimiters with JSON attributes) and `EmbedContent` (a block whose content is a document of another type) are deprecated in 0.7.0 and removed in 1.0.0, with no replacement in the declarative syntax: keep such a format in a [`codec`](#when-rules-are-not-enough-codec). A syntax that has a `comment` rule still works in 0.7, and says once on the console that it is deprecated ([Migrating to 0.7](../migration/0.7.md#the-comment-rule-and-embedcontent)). One reason: the writer of the rule does not escape its closing delimiter in embedded text ([ADR 0013](../adr/0013-public-api-for-1.0.md#the-syntax)).

## Syntax: tags

For an HTML-like syntax, `kind: 'tag'` rules are read with the HTML parser of the platform (`markup: 'html'`, the default; `'xml'` for well-formed markup only): attributes in any order, unknown ones dropped.

```ts
syntax: {
  defaultBlock: 'paragraph',
  blockSeparator: '\n',
  blocks: [
    { kind: 'tag', block: 'paragraph', tag: 'p' },
    { kind: 'tag', block: 'heading', tag: 'h{level}' },
    { kind: 'tag', block: 'blockquote', tag: 'blockquote', content: 'blocks' },
  ],
  marks: [
    { kind: 'tag', mark: 'bold', tag: 'strong', alternatives: ['b'] },
    { kind: 'tag', mark: 'link', tag: 'a', attrMap: { href: 'href' } },
  ],
  escapes: {
    text: { replace: { '&': '&amp;', '<': '&lt;', '>': '&gt;' } },
    attribute: { replace: { '&': '&amp;', '"': '&quot;' } },
  },
  whitespace: { collapse: true },
},
```

For brackets and other literal forms (BBCode, RTF), use `kind: 'template'`, for blocks and marks:

```ts
{ kind: 'template', block: 'blockquote', open: '[quote]', close: '[/quote]', content: 'blocks' }
{ kind: 'template', mark: 'link', open: '[url={href}]', close: '[/url]' }
```

`alternatives` are read but not written, `readOnly: true` rules too, and `patterns` restricts the values a placeholder reads. A value spans at most 4,096 characters of the source; a longer one is no value (the template is read as text), never a shorter one. A value of an attribute of `format: 'url'` holds up to 8,192 characters (`MAX_URL_LENGTH`) once read, however it is escaped.

A pattern runs from where its value starts and sees nothing before it: a lookbehind, `^` and `\b` see the start of the value. Make it stop at what ends the value, and leave out the first character of the opening where the value allows it: `[^\][]+` after `[url=` stops at `]` and at the next `[url=`, while `[^\]]+` runs over the openings that follow, and the template is tried again at each of them. Such a pattern costs up to 4,096 characters at each opening; what goes past that (a URL of more than 4,096 characters, an opening whose closing literal lies farther) shares a budget of 8 characters per character of the source, of which a document made of long links uses less than half. Once a source has spent it, its URLs of more than 4,096 characters are read as text. A URL's pattern runs within 4,097 characters first: a pattern that only matches once it sees the end of a longer value (`\S+\.pdf`) reads no URL longer than that.

### Linked entities

A type that keeps mentions and other references ([Editor plugins](plugins.md#entities)) declares the standard `entity` atom and writes it with a rule. Percent-encode the id with `percentEncoded`, so that any id reads back whatever characters it has, and restrict the kind to what an entity allows (`ENTITY_KIND` of `k-meleon`, the source of that pattern); a `km:` URL is never a link, so a link rule cannot take it:

```ts
import { ENTITY_KIND } from 'k-meleon';

// In the text type:
schema: {
  atoms: { entity: { attrs: { kind: { type: 'string' }, id: { type: 'string' }, label: { type: 'string' } }, text: '{label}', label: 'entity' } },
},
syntax: {
  atoms: [
    {
      kind: 'template',
      atom: 'entity',
      template: '[mention={kind}/{id}]{label}[/mention]',
      patterns: { kind: ENTITY_KIND, id: '[A-Za-z0-9%._~-]+', label: '[^\\[\\]\\n]+' },
      percentEncoded: ['id'],
    },
  ],
},
```

The editor checks the attributes of an `entity` (a kind of `[a-z][a-z0-9-]{0,31}`, an id and a one-line label of 1 to 256 characters): one that does not fit is not read as an entity, and a document's one is written as its label. A type without the atom keeps the label as text, and a conversion to it reports the loss. With `kind: 'tag'`, map the attributes as HTML does (`attrMap: { kind: 'data-km-entity', id: 'data-id' }, text: 'label'`).

## When rules are not enough: `codec`

A format that rules cannot describe (tags read whatever their case, lists nested by repeating a marker) has a `codec`: `parse(source, context)` returns a `KmDocument`, `serialize(document, context)` a string. Implement one direction or both; the `syntax` does the other, and `context.syntax` lets a codec pre- or post-process what the rules read and write.

```ts
codec: {
  parse: (source, context) => context.syntax!.parse(source.replace(/\[(\/?)B\]/g, '[$1b]')),
},
```

A codec is code: keep it total (any string must give a document) and linear (it runs on every value and paste), and test that `serialize(parse(x))` is stable.

## Commands, toolbar and keys

A command is a list of operations (`toggleMark`, `toggleBlock`, `toggleWrap`, `setBlock`, `insertNode`, `addMark`, `removeMark`, `sink`, `lift`, `toggleAttr`…), applied as one undo step, or a function on the `EditorContext`. Its button is pressed and enabled according to the operations; `isActive` and `isEnabled` override that. A command that changes nothing (print, export) says `keepsContent: true`: its button stays available in a read-only editor and in the source view. `undo`, `redo`, `select-all` and `toggle-source` exist in every type.

```ts
commands: [
  { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
  { id: 'heading-2', label: 'heading2', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 2 } }] },
],
keymap: { 'Mod-b': 'bold', 'Mod-Alt-2': 'heading-2' }, // Mod is Cmd on Apple platforms, Ctrl elsewhere
toolbar: [
  { command: 'bold', icon: 'bold' },
  { label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'heading-2' }] },
  'separator',
  { command: 'undo', icon: 'undo' },
  { command: 'toggle-source', icon: 'source-code' },
],
labels: { bold: 'Bold', heading2: 'Heading 2', blockType: 'Block type' },
```

Icons are the names of the dot-stash icon set; a button without a known icon shows its label. `labels` are the English texts of the label keys; the application translates them with the `labels` property of the editor or the toolbar.

Keep the commands inside `defineTextType({ … })` (or `as const`) to have TypeScript check the names that refer to them: an array typed `CommandSpec[]` elsewhere has lost them, and only the check at run time applies.

## Input rules

Input rules convert while typing in the rich view; Backspace right after undoes the conversion. Rules of the syntax marked `inputRule: true` give some for free; add the others with `inputRules`:

```ts
inputRules: [
  { match: '^\\*[ \\u00a0]', wrap: 'bulletList', in: ['paragraph'] }, // `* ` starts a list
  { match: '^(={2,6})[ \\u00a0]', setBlock: 'heading', attrs: { level: { group: 1, as: 'length' } } },
  { match: '--', text: '—' },
],
```

`match` is a regular expression source tested against the text before the caret. Chrome types a no-break space (`\u00a0`) after some characters, so accept both. A `setWrapper` rule gives attributes to the block around the textblock (a list item), at the start of its first textblock. A `setBlock` rule with `keep: true` keeps the matched text and changes the block only; `atEnd: true` applies a rule only where nothing follows the caret.

## Behaviours

`behaviors` turns on editing behaviours as data ([ADR 0003](../adr/0003-text-type-contract.md#amendments-km-20)): `blockFlow` says where Enter and Tab lead from each block, and `uppercase` names the blocks whose text is stored in capitals. The [screenplay type](../types/screenplay.md) uses both. A type whose Tab changes blocks lets the keyboard leave the editor with Escape, then Tab.

```ts
behaviors: {
  blockFlow: { heading: { enter: 'paragraph', tab: 'paragraph' } },
  uppercase: ['heading'],
},
```

## Prompts (links)

A command that needs a value declares a `prompt`. Run from the toolbar, a key or `runCommand()` without it, the editor opens a dialog (or the host answers the `kmPrompt` event); `exec()` never prompts.

```ts
{
  id: 'link',
  label: 'link',
  // `extend`: at a caret in a link, edit all of it. `insert`: at a caret outside one, insert `text` (else the URL) as a link.
  run: [{ op: 'addMark', mark: 'link', extend: true, insert: { text: 'text', fallback: 'href' } }],
  isActive: { mark: 'link' },
  prompt: {
    fields: [
      { name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } },
      { name: 'text', label: 'text', kind: 'text', atCaretOutside: 'link' }, // asked only where text is inserted
    ],
    remove: { command: 'unlink', label: 'removeLink' },
  },
},
{ id: 'unlink', label: 'removeLink', run: [{ op: 'removeMark', mark: 'link', extend: true }] },
```

`name` is the argument, which fills the attribute of the same name; `from` says where the current value is read. A `url` field refuses an unsafe URL.

## `sourceView`

By default the editor can show the value as plain text (`mode="source"`, the `toggle-source` command). Set `sourceView: false` for a type whose rich view already is its source, as `plain` does; a `toggle-source` button in its toolbar is then a definition error.

## Conversion between types

Two things look alike and are not:

- **Setting `type`** on a live editor reads the current `value`, as a string, in the syntax of the new type. Nothing is converted: `**bold**` read as BBCode is text with asterisks.
- **`convertTo(type)`** converts the document. It is mapped by name: a block, mark or atom the target also has is kept. Otherwise a block that holds blocks gives its blocks, another one becomes the default block with its text; a mark is dropped and its text kept; an atom becomes its `text`; an attribute the target does not declare is dropped. Every loss is reported (`dryRun`, `confirm`: see the [readme of the editor](../../src/components/km-editor/readme.md#converting)).

So shared names are what makes a conversion keep things. Writing is then the job of the target: a node its syntax has no rule for is written as text, so give every node of the schema a rule (or a codec that writes it).

## Security

The value of an editor often comes from someone else.

- Give every attribute that holds a URL `format: 'url'` (`link.href`, `image.src`, and your own). `isSafeUrl()` then refuses `javascript:`, `data:` and the like, however they are encoded, everywhere a value enters: reading, paste, `setDocument()`, commands. An unsafe link is dropped and its text kept, and so is a link whose URL is longer than `MAX_URL_LENGTH` (8,192 characters) in a template. **The check is opt-in**: without `format: 'url'`, only the default rendering of `link` and `image` still checks.
- Give an attribute that you render in a class (`class: 'note-{kind}'`) `format: 'token'`, or a list of `values`: a token is one word of letters, digits, `_`, `+`, `#`, `.` and `-`, so a value cannot add classes of your page. `codeBlock.language` is one already.
- Give a free text attribute that is written on a line of your syntax `format: 'line'`: no line end or control character, at most 1,024 characters.
- `render` cannot produce scripts, frames, forms, `on*` attributes or unsafe URLs.
- A `codec` is your code: its documents go through the same attribute checks, but whatever else you do with the source (`innerHTML`, `eval`) is yours to secure.
- k-meleon writes the value in your syntax; it does not make it safe to display. Sanitize, or render from a parsed document, on the side that shows it.

## Registering and lazy loading

`registerTextType()` takes the type, or its name and a loader that runs when an editor first uses it:

```js
import { registerTextType } from 'k-meleon';

registerTextType('bbcode', () => import('./text-types/bbcode.js'));
```

The loader resolves the type, or a module with it as its default export or as an export named after it (`blockBuilder` for `block-builder`). A loaded type is validated like a registered one; if it fails, the editor emits `kmError` (`type-load-failed`) and keeps the type it has.

To ship a type as its own entry point, put it in a module of its own that exports it and registers nothing, and import `defineTextType` from `k-meleon`. With a bundler, the dynamic `import()` above already makes a separate chunk. In a package that publishes types, build each one as an ES module with `k-meleon` external, so that the application keeps one copy of it (k-meleon builds its own types that way: [`scripts/build-text-types.mjs`](../../scripts/build-text-types.mjs)). A page without a bundler needs an import map for the specifier `k-meleon`.

## Validation errors

A definition with problems throws a `TextTypeDefinitionError` (a `TypeError`). Its `issues` hold `{ textType, path, message }`, and its `message` lists them all:

```text
The definition of the text type "My Markup" has 9 problems:
  1. name: "My Markup" is not a name for a text type. Use kebab-case (markdown, my-markup).
  2. schema.blocks.heading.attrs.level.default: "two" must be a number. Give a default the attribute allows, or remove it (the attribute is then required).
  3. schema.blocks.paragraph.content: "inline* | blok" names "blok", which is no node or group of the schema. Use names of blocks or atoms, or groups ("block", "inline"), with | ( ) * + ? {n,m}.
  4. syntax.marks[0]: the delimiter rule of "bolt": the schema has no mark "bolt". Add it to the schema, or fix the name in the syntax.
  5. syntax.marks[1]: the template rule of "link": a mark template must start with literal text, opening and closing. Fix that part of the syntax.
  6. commands[0].run[0].mark: the schema has no mark "strong". Add it to schema.marks, or use one of: "bold", "link".
  7. commands[1].prompt.fields[0].from: the mark "link" has no attribute "url". Name one of its attributes in "attr".
  8. toolbar[0].command: the command "blod" does not exist. Declare it in "commands", or use one of: "undo", "redo", "select-all", "toggle-source", "bold", "link".
  9. inputRules[0]: the rule "(" is not a valid regular expression. Fix the rule or add the missing node.
```

## Example: BBCode

[`examples/text-types/bbcode.ts`](../../examples/text-types/bbcode.ts) reads and writes `[b]`, `[i]`, `[u]`, `[s]`, `[url=…]…[/url]`, `[url]…[/url]`, `[quote]`, `[code]`, `[list]` and `[list=1]` with `[*]` items. It shows a tag syntax made of `template` rules, `patterns`, `readOnly` forms and a small `codec.parse` that normalizes what rules cannot express (the case of tags, block tags in the middle of a line).

- Tags are read in any case and written in lowercase, block tags on their own lines.
- `[url]https://…[/url]` is read, and written as `[url=https://…]https://…[/url]`.
- A link with an unsafe URL keeps its text and loses the link.
- A backslash escapes: `\[b]` is the text `[b]`, and `\\[b]` a backslash before a bold tag. `escapes.text` of the syntax reads it, and writes a `\` or `[` as such where it must; the small `codec.serialize` escapes all the text that looks like a known tag, as the rules alone do not know that the codec reads tags in any case and block tags in the middle of a line. In `[code]` nothing is escaped, so code cannot hold the text `[/code]`.

Keys: `Mod-b`, `Mod-i`, `Mod-u`, `Mod-Shift-x` (strike), `Mod-k` (link), `Alt-Shift-k` (remove link), `Mod-Shift-b` (quote), `Mod-Alt-c` (code), `Mod-Shift-8` and `Mod-Shift-7` (lists), `Tab` and `Shift-Tab` (list items).

## Example: a wiki syntax

[`examples/text-types/wiki.ts`](../../examples/text-types/wiki.ts) is MediaWiki-like: `'''bold'''`, `''italic''`, `== headings ==` (levels 2 to 6), `*` and `#` lists (repeated to nest), `[[Page]]`, `[[Page|label]]`, `[https://… label]`, `----` and paragraphs. The marks and external links are rules; the blocks are a `codec`, which gives each line of text to the rules.

An internal link is an ordinary link whose URL is a base followed by the title, spaces as `_`: with the default base, `[[Main Page]]` links to `/wiki/Main_Page`, and a link whose URL starts with the base is written `[[…]]`. Choose the base with `createWiki`:

```ts
import { registerTextType } from 'k-meleon';
import { createWiki } from './text-types/wiki';

registerTextType(createWiki({ linkBase: 'https://wiki.example.com/' }));
```

Text that would read as markup is written with character references (`&#91;`), as wiki text does. The lines of a paragraph are joined by a space. Templates, tables, images and the other features of MediaWiki are not supported: they stay text.

Keys: `Mod-b`, `Mod-i`, `Mod-k` (link), `Alt-Shift-k` (remove link), `Mod-Alt-0` (paragraph), `Mod-Alt-2` and `Mod-Alt-3` (headings), `Mod-Shift-8` and `Mod-Shift-7` (lists), `Tab` and `Shift-Tab` (list items).

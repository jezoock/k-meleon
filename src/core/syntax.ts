// The declarative syntax of a text type (requirement 6, docs/adr/0004-declarative-syntax.md): rules that say how each
// block, mark and atom of the schema is written, which one generic engine (KM-10) reads and writes. It is data, so an
// integrator can describe a syntax without code; a format it cannot describe has a codec (`TextCodec`) instead.

import type { Attrs, JsonValue } from './document';

/**
 * Literal text with placeholders: `{name}` is the attribute `name` of the node (`<a href="{href}">`, `[{label}](km:{kind}/{id})`,
 * `h{level}`). A placeholder is a `{`, a name (a letter, then letters, digits, `_` or `-`) and a `}`: any other brace is
 * literal, so RTF's `{\b ` needs no escaping. Reserved names: `{n}`, the number of a list item (`{n}. `), and `{code}`, the
 * character code of a Unicode escape. A value is escaped with the `attribute` escapes of the syntax when written.
 */
export type Template = string;

/**
 * What separates two consecutive items (blocks, list items): a string, written and read as is, or `write` (the string
 * written) with `read`, a regular expression source that matches every accepted form (`'\\n\\s*\\n'`: one or more blank
 * lines). With `terminates`, the separator also follows the last item (RTF's `\par`). With `tight`, this is written instead
 * between a paragraph (a default block) and a block that starts with block syntax that ends a paragraph (`- a` then `  - b`, a
 * nested list right under its item's paragraph), which reads back as two blocks all the same.
 */
export type Separator = string | { write: string; read?: string; terminates?: boolean; tight?: string };

/** How the content of a block or mark is read and written: inline content, child blocks, or raw text (no syntax inside). */
export type ContentMode = 'inline' | 'blocks' | 'raw';

/** Options of every rule. */
interface RuleBase {
  /**
   * The order in which rules are tried, highest first; rules of the same priority are tried in the order of their list.
   * When writing a node, the first rule (in the same order) that matches its name and `attrs` is used. Default 0.
   */
  priority?: number;
  /** Fixed attributes: the rule only writes nodes that have them, and gives them to the nodes it reads (`{ level: 1 }`). */
  attrs?: Attrs;
  /** The rule is only read, never used to write (CommonMark's setext headings, autolinks, indented code). Default `false`. */
  readOnly?: boolean;
}

/**
 * The constraints a value of a placeholder must meet to be read, by attribute: a regular expression source (`{ kind: '[a-z]+' }`
 * so that only lowercase kinds are read as entities). It applies to the text of the source, escaped.
 */
export type PlaceholderPatterns = Readonly<Record<string, string>>;

/**
 * How a node attribute maps to an attribute of a markup tag: the tag attribute name (`'href'`), or a name with a `prefix`
 * that the value carries in the markup (`{ name: 'class', prefix: 'language-' }` for `<code class="language-js">`).
 */
export type AttrMapping = string | { name: string; prefix?: string };

// Blocks

/**
 * A block written as a line prefix: `# ` (heading), `> ` (blockquote), `- ` and `1. ` (list items). Reading stops at the
 * end of the line for inline content, or at the first line without `continuation` for block content.
 */
/**
 * A checkbox at the start of a block's content (GFM's task list items, `- [ ] a`): a marker followed by a space or a tab,
 * before the text of the first paragraph. Read, it gives the attribute and is not part of the text; before anything else
 * than a paragraph (`- [ ] # a`), it is text. Written, the marker and a space go before the first paragraph (on a line of
 * their own where the block does not start with one, or starts with an empty one). The text of a block without the
 * attribute that would read as a marker is escaped.
 */
export interface BlockCheckbox {
  /** A boolean attribute of the block, `null` by default: `null` for a block without a checkbox. */
  attr: string;
  /** The marker written for `false` (`'[ ]'`). */
  unchecked: string;
  /** The marker written for `true` (`'[x]'`). */
  checked: string;
  /** Other markers read (`[X]`). */
  alternatives?: { unchecked?: readonly string[]; checked?: readonly string[] };
}

/** Whether the items of a container are spaced apart (CommonMark's tight and loose lists). */
export interface ContainerTightness {
  /**
   * A boolean attribute of the container, `true` by default: read as `false` when a blank line separates two of its items, or
   * two blocks of one item.
   */
  attr: string;
  /** What is written between the items of a container whose attribute is `false`: a blank line (`'\n\n'`). */
  loose: string;
}

export interface PrefixBlockRule extends RuleBase {
  kind: 'prefix';
  block: string;
  /** The prefix written; `{n}` is the number of a list item. */
  prefix: Template;
  /** Other prefixes read as the same block (`* `, `+ `). */
  alternatives?: readonly Template[];
  /** The first character of `prefix` is written `attrs[attr]` times (`### ` for level 3), and read back as that attribute. */
  repeat?: { attr: string; min?: number; max?: number };
  /** Default `'inline'` (one line). `'blocks'`: the block holds blocks, on the lines that follow with `continuation`. */
  content?: 'inline' | 'blocks';
  /** What starts the lines that continue the block: `'> '` for a blockquote, two spaces for a list item. */
  continuation?: string;
  /**
   * With block content: what separates its child blocks (`'\n'` in a list item, so that a nested list follows its paragraph
   * on the next line). Default: the `blockSeparator` of the syntax.
   */
  separator?: Separator;
  /**
   * The container that consecutive blocks of this rule form, which has no syntax of its own: `bulletList` around `- ` items.
   * `numbering` names the container attribute that holds the first `{n}` (`start` of an ordered list). With `byForm`, the
   * items of a container all use the same form of the prefix (`-`, `*` or `+`; `.` or `)`): an item with another form starts
   * a new container, and a container that follows another of the same rule is written with the next form, so that the two read
   * back as two (CommonMark's lists).
   */
  container?: { block: string; attrs?: Attrs; separator?: Separator; numbering?: string; byForm?: boolean; tightness?: ContainerTightness };
  /**
   * The continuation lines are indented as far as the content of the first line starts, the marker included (CommonMark's
   * list items: `- a` continues with two spaces, `10. a` with four). Replaces `continuation`, which is then only the
   * indentation written when it is shorter. Up to four spaces after the marker belong to the indentation; more are content.
   */
  indentToContent?: boolean;
  /**
   * A line without the continuation that follows a line of text of the block continues it when the line itself starts no
   * block (a quote's lazy continuation line: `> a` then `b`). Default `false`.
   */
  lazy?: boolean;
  /**
   * A regular expression source tested against the line (from the marker, after the indentation): when it does not match, the
   * rule does not start a block in the middle of a paragraph, only at the start of a block. CommonMark's list items:
   * `'[-*+][ \\t]+\\S'` and `'1[.)][ \\t]+\\S'` (only a list that starts at 1, and not an empty item, can interrupt a paragraph).
   */
  interrupt?: string;
  /**
   * With inline content: a closing run of this character at the end of the line, preceded by a space, is not content
   * (ATX headings: `## foo ##`).
   */
  closing?: string;
  /**
   * With block content: a checkbox before the content (GFM's task list items). With `inputRule`, its marker and a space typed
   * at the start of the block's first paragraph make the checkbox.
   */
  checkbox?: BlockCheckbox;
  /** Also applies while typing in the rich view: `## ` at the start of a paragraph makes a heading. */
  inputRule?: boolean;
}

/**
 * A block of inline content that a line of underline characters follows (CommonMark's setext headings: the text, then `===`
 * or `---`). The block takes the lines of the paragraph above the underline; the character says an attribute. Usually `readOnly`:
 * another rule writes the block.
 */
export interface UnderlineBlockRule extends RuleBase {
  kind: 'underline';
  block: string;
  /** The underline characters, and the value each gives to `attr` (`{ '=': 1, '-': 2 }`). */
  chars: Readonly<Record<string, JsonValue>>;
  attr: string;
}

/**
 * A leaf block (no content) written as one line: CommonMark's thematic break, `---` written, and `***` or `_ _ _` read.
 */
export interface LineBlockRule extends RuleBase {
  kind: 'line';
  block: string;
  /** The line written. */
  line: string;
  /**
   * Other lines it may be written as, in order: where the first line of a list item would read as the block itself, not as the
   * item that holds it (`- ---` is a thematic break, `- ***` is an item that holds one). Each must be read as the block too.
   */
  alternatives?: readonly string[];
  /**
   * A regular expression source that matches every whole line read as the block (after up to three spaces of indentation),
   * the written one included. Default: the written line only.
   */
  read?: string;
}

/**
 * A block of raw lines that are indented (CommonMark's indented code): every line starts with `indent`, or is blank; blank
 * lines between two indented lines belong to it. It cannot interrupt a paragraph. Usually `readOnly`: a fence writes the block.
 */
export interface IndentBlockRule extends RuleBase {
  kind: 'indent';
  block: string;
  /** The indentation (`'    '`); a tab counts as four spaces. */
  indent: string;
}

/** A fenced block: a line with the fence and an info string, raw lines, a closing fence (Markdown code blocks). */
export interface FenceBlockRule extends RuleBase {
  kind: 'fence';
  block: string;
  /** The fence written (` ``` `). */
  fence: string;
  /** Other fences read (`~~~`). A block closes with the fence that opened it. */
  alternatives?: readonly string[];
  /** The attribute that the info string after the opening fence is read into and written from (`language`). */
  info?: string;
  /**
   * With `info`, splits the info string in two: `info` takes its first word, and this attribute what follows it. Both are
   * string attributes with a default. Where `info` is a token (`format: 'token'`) and the first word is not one, `info` takes
   * the first token and this attribute the whole info string, so that nothing is lost; so does a rest that starts with the
   * same token as the first word (`x x`). It is written as `info`, a space and the rest, or as the rest alone where it starts
   * with the token of `info`. An input rule sets `info` only. Give it `format: 'line'` to bound it.
   */
  infoRest?: string;
  inputRule?: boolean;
}

/**
 * A block written as a markup element: `<p>`, `<h{level}>`, `<blockquote>`. Tag rules are read as markup (see
 * `SyntaxDefinition.markup`): attributes in any order and quoting, unknown attributes dropped.
 */
export interface TagBlockRule extends RuleBase {
  kind: 'tag';
  block: string;
  /** The tag name written; it may hold placeholders (`h{level}`). */
  tag: Template;
  /** Other tag names read as the same block. */
  alternatives?: readonly string[];
  /** Node attributes, by name, and the tag attribute each one maps to. */
  attrMap?: Readonly<Record<string, AttrMapping>>;
  /** A child element that the content goes into (`<pre><code>`), with its own attribute mappings. */
  inner?: { tag: string; attrMap?: Readonly<Record<string, AttrMapping>> };
  /** Default `'inline'`. */
  content?: ContentMode;
  /**
   * With block content, in HTML: a checkbox of a task list item, as GFM renders one. `attr` is a boolean attribute of the
   * block, `null` by default (no checkbox). An `<input type="checkbox">` that starts the element, or its first element of
   * the default block, sets it (`true` with `checked`); it is written `<input type="checkbox" disabled>` there.
   */
  checkbox?: { attr: string };
}

/** A block between a literal opening and closing text: BBCode `[quote]…[/quote]`, RTF `{\pard …\par}`. */
export interface TemplateBlockRule extends RuleBase {
  kind: 'template';
  block: string;
  open: Template;
  close: Template;
  /** Other forms read as the same block. */
  alternatives?: readonly { open: Template; close: Template }[];
  patterns?: PlaceholderPatterns;
  /** Default `'inline'`. */
  content?: ContentMode;
  /** With block content: what separates its child blocks. Default: the `blockSeparator` of the syntax. */
  separator?: Separator;
}

/**
 * The content of a block that is a document of another text type (V3: a block of the block builder holds an editor of any
 * type): `typeAttr` names its text type, `documentAttr` (a `json` attribute) holds its document, written in that type.
 * @deprecated Removed in 1.0.0, with the `comment` rule that takes it: read and write a document embedded in a block in a
 * `codec`.
 */
export interface EmbedContent {
  typeAttr: string;
  documentAttr: string;
}

/**
 * Block comment delimiters with JSON attributes (V3, as WordPress Gutenberg): `<!-- km:heading {"level":2} -->…<!-- /km:heading -->`,
 * and `<!-- km:horizontalRule /-->` for a leaf. The attributes of the comment are the node's, all of them (they win over
 * the inner markup when reading).
 * @deprecated Removed in 1.0.0: keep the format in a `codec`. Embedded text is written without escaping the closing
 * delimiter (`<!-- /km:text -->`).
 */
export interface CommentBlockRule extends RuleBase {
  kind: 'comment';
  /** The block it applies to, or `'*'` for every block of the schema. */
  block: string;
  /** The prefix of the block name in the comment (`km`). */
  namespace: string;
  /** Between the delimiters: `'markup'` (default), the block as the other rules write it, or an embedded document. */
  inner?: 'markup' | { embed: EmbedContent };
}

/** A rule for a block. */
export type BlockRule = PrefixBlockRule | FenceBlockRule | UnderlineBlockRule | LineBlockRule | IndentBlockRule | TagBlockRule | TemplateBlockRule | CommentBlockRule;

// Marks

/**
 * A mark written with the same delimiter on both sides: `**bold**`, `` `code` ``. With `flanking: 'markdown'` (default) a
 * delimiter opens or closes only where CommonMark's flanking rules allow (`2 * 3 * 4` has no emphasis).
 */
export interface DelimiterMarkRule extends RuleBase {
  kind: 'delimiter';
  mark: string;
  /** The delimiter written. */
  delimiter: string;
  /** Other delimiters read (`__`). */
  alternatives?: readonly string[];
  flanking?: 'markdown' | 'none';
  /** Default `'inline'`; `'raw'`: no syntax inside (inline code). */
  content?: 'inline' | 'raw';
  /** Also applies while typing in the rich view: `**bold**` becomes bold when the closing delimiter is typed. */
  inputRule?: boolean;
}

/** A mark written as a markup element: `<strong>`, `<a href="…">`. */
export interface TagMarkRule extends RuleBase {
  kind: 'tag';
  mark: string;
  tag: string;
  /** Other tag names read (`b` for `strong`). */
  alternatives?: readonly string[];
  attrMap?: Readonly<Record<string, AttrMapping>>;
}

/** A mark between a literal opening and closing text: `[b]…[/b]`, `[…]({href})`, RTF `{\b …}`. */
export interface TemplateMarkRule extends RuleBase {
  kind: 'template';
  mark: string;
  open: Template;
  close: Template;
  /**
   * Other forms, read; with `patterns` of their own, which replace those of the rule for the placeholders they name. When
   * writing, the first form that can be filled (the values match its patterns) is the one written, so that later forms
   * can be fallbacks (a link destination in `<>` when it has spaces).
   */
  alternatives?: readonly { open: Template; close: Template; patterns?: PlaceholderPatterns }[];
  patterns?: PlaceholderPatterns;
  content?: 'inline' | 'raw';
  /**
   * With `content: 'raw'`: the attribute that takes the text between the open and close (an autolink, `<` and `>`: the text
   * is the `href`). It is the text of the mark too. The `patterns` entry of this attribute says which texts are read. A rule
   * that is not `readOnly` also writes: the marked text as it is, where it is the attribute (and no other mark or attribute
   * of the mark would be lost); another rule of the mark writes the other cases.
   */
  textAttr?: string;
  /** With `textAttr`: what the attribute has before the text (`mailto:` for an email autolink, `<name@example.com>`). */
  textPrefix?: string;
}

/** A rule for a mark. */
export type MarkRule = DelimiterMarkRule | TagMarkRule | TemplateMarkRule;

// Atoms

/** An inline atom written as a template: a hard break (`'\\\n'`), an entity (`[{label}](km:{kind}/{id})`). */
export interface TemplateAtomRule extends RuleBase {
  kind: 'template';
  atom: string;
  template: Template;
  /** Other forms, read: a template, or one with `patterns` of its own. When writing, the first form that can be filled is written. */
  alternatives?: readonly (Template | { template: Template; patterns?: PlaceholderPatterns })[];
  patterns?: PlaceholderPatterns;
  /**
   * Placeholders whose value is percent-encoded in the source, as in a URL (the `id` of `km:{kind}/{id}`): written in UTF-8,
   * every character but ASCII letters, digits and `-._~` as `%XX` (`a/b` → `a%2Fb`), so that the value holds no character of
   * the syntax; read, the escapes are decoded (either case of hexadecimal digits). A malformed escape (`%zz`, bytes that are
   * no UTF-8) is no value: the template is not read there. `patterns` apply to the encoded text.
   */
  percentEncoded?: readonly string[];
}

/** An inline atom written as a markup element: `<br>`, `<img src="…">`, `<span data-km-entity="user" data-id="42">@Léa</span>`. */
export interface TagAtomRule extends RuleBase {
  kind: 'tag';
  atom: string;
  tag: string;
  attrMap?: Readonly<Record<string, AttrMapping>>;
  /** The attribute written as the text of the element (`label`). Without it, the element is empty. */
  text?: string;
  /** An element without a closing tag (`<br>`). */
  void?: boolean;
}

/** A rule for an inline atom. */
export type AtomRule = TemplateAtomRule | TagAtomRule;

// Escaping and whitespace

/** How text is escaped in one context of a syntax. Reading undoes what writing does. */
export interface EscapeRules {
  /**
   * Characters written after an escape character (Markdown `\*`, RTF `\{`). `when: 'needed'` (default) escapes a character
   * only where it would otherwise be read as syntax; `'always'` escapes every occurrence. `read`: more characters that are
   * read after the escape character but never written (CommonMark reads every ASCII punctuation character as escaped).
   */
  prefix?: { char: string; chars: string; when?: 'needed' | 'always'; read?: string };
  /** Characters written as a sequence (`'<'` → `'&lt;'`). */
  replace?: Readonly<Record<string, string>>;
  /**
   * Characters above a code written as a code: RTF `'\\u{code}?'`, HTML `'&#{code};'`. `units: 'utf16'` writes each UTF-16
   * code unit (two for a character outside the BMP), `signed` as a signed 16-bit number (RTF); default the code point.
   */
  unicode?: { above: number; template: Template; units?: 'codepoint' | 'utf16'; signed?: boolean };
  /**
   * Reads character references: `&#123;`, `&#x1F600;` and the named ones of `html` (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`,
   * `&nbsp;`, `&copy;`, and the others of the engine's table: Latin-1 letters and symbols, Greek letters, typographic punctuation).
   * Only read: what is written is escaped with `prefix` where a `&` would read as a reference. `'numeric'`: the numeric ones only.
   */
  entities?: 'html' | 'numeric';
}

/** The whitespace policy of a syntax. */
export interface WhitespacePolicy {
  /** Runs of whitespace in inline content read as one space (HTML). Default `false`. */
  collapse?: boolean;
  /** Line ends in the source are not content (RTF: paragraphs are control words). Default `false`. */
  ignoreNewlines?: boolean;
  /**
   * A single newline inside a textblock (Markdown soft break) reads as a space, stays a newline, or reads as the atom named
   * (`{ atom: 'softBreak' }`), which keeps each line where it is: the atom is written as a newline, and as a space where
   * the content must stay on one line (a heading). A soft break that would be an empty line (at the start or the end of
   * the content, or after another line break) is not written; with `trimLines`, the spaces around one are not either. The
   * atom must be in the schema, and the block separator must not read a single line end. Text rules only. Default `'newline'`.
   */
  softBreak?: 'space' | 'newline' | { atom: string };
  /**
   * Spaces and tabs at the start of a line, at the end of the content, and before a line end (but those of a hard break: an atom
   * whose form starts with spaces) are not content (CommonMark's paragraphs). Default `false`.
   */
  trimLines?: boolean;
  /** The newline written. Reading accepts `\n`, `\r\n` and `\r`. Default `'\n'`. */
  newline?: '\n' | '\r\n';
}

/**
 * The syntax of a text type: how its document is written as a string. Every node name it uses must be in the schema of
 * the type. Text that no rule matches is text of a `defaultBlock`.
 */
export interface SyntaxDefinition {
  /** The textblock of text that no block rule matches. Default `'paragraph'`. */
  defaultBlock?: string;
  /** What separates two top-level blocks: `'\n'` (plain), a blank line (Markdown), `\par` (RTF). Default `'\n'`. */
  blockSeparator?: Separator;
  blocks?: readonly BlockRule[];
  marks?: readonly MarkRule[];
  atoms?: readonly AtomRule[];
  /** Text written around the whole document (RTF `{\rtf1 … }`); reading requires it and drops it. */
  document?: { open: Template; close: Template };
  /** Escapes in text, in placeholder values (`attribute`), and in raw content (`raw`). */
  escapes?: { text?: EscapeRules; attribute?: EscapeRules; raw?: EscapeRules };
  whitespace?: WhitespacePolicy;
  /**
   * How tag rules are read: `'html'` (default) with the platform's HTML parser (`DOMParser`): case-insensitive, entities
   * decoded, malformed markup repaired as browsers do; `'xml'`: well-formed markup only, case-sensitive.
   */
  markup?: 'html' | 'xml';
}

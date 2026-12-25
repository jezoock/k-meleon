# The screenplay text type

`<km-editor type="screenplay">` edits a screenplay whose value is [Fountain](https://fountain.io/syntax). The type is `src/types/screenplay/`; it is a built-in type of the lazy build, and `k-meleon/types/screenplay` is its entry point.

```html
<km-editor type="screenplay" value="INT. HOUSE - DAY&#10;&#10;JUNE&#10;Hello."></km-editor>
```

```ts
import { registerTextType } from 'k-meleon';
import { screenplay } from 'k-meleon/types/screenplay';
registerTextType(screenplay);
```

The document is a flat list of blocks, one per element, so that Enter and Tab can turn one into another. Fountain's elements depend on their context, which the rules of the [declarative syntax](../adr/0004-declarative-syntax.md) cannot say: a codec (`fountain.ts`) reads and writes the blocks, and gives each line to the syntax of the type for its emphasis, inline notes and escapes. Both directions are linear in the size of the value.

## Supported

| Element       | Block            | Read from                                                                                                                                    | Written as                                  |
| ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Title page    | `titleField`     | `Key: value` lines at the very start, the lines of a longer value indented (below)                                                           | the same, values of several lines indented  |
| Scene heading | `sceneHeading`   | after a blank line, `INT`, `EXT`, `EST`, `INT./EXT`, `INT/EXT` or `I/E` followed by `.` or a space, in any case; or `.` forces it (not `..`) | the text; `.` first when it is needed       |
| Scene number  | attr `number`    | `#1#`, `#1A#`, `#I-2.#` at the end of a scene heading (letters, digits, `.` and `-`)                                                         | ` #number#`                                 |
| Action        | `action`         | any line that is nothing else; `!` forces it                                                                                                 | the text; `!` first when it is needed       |
| Character     | `character`      | after a blank line, a line in capitals with a line of text after it; or `@` forces it. `(V.O.)`, `(O.S.)`, `(CONT'D)` are part of its text   | the name; `@` first when it is needed       |
| Dual dialogue | attr `dual`      | `^` after the name of the second character (`BRICK ^`)                                                                                       | ` ^`                                        |
| Parenthetical | `parenthetical`  | a line in parentheses after a character                                                                                                      | `(…)`; parentheses are added if it has none |
| Dialogue      | `dialogue`       | the other lines after a character, up to the blank line                                                                                      | the lines, under their character            |
| Lyrics        | `lyrics`         | lines that start with `~`, alone or in a speech (attr `inSpeech`)                                                                            | `~` before each line                        |
| Transition    | `transition`     | a line in capitals that ends in `TO:`, alone between blank lines; or `>` forces it                                                           | the text; `> ` first when it is needed      |
| Centered      | `centered`       | `> text <`                                                                                                                                   | `> text <`                                  |
| Section       | `section`        | `#` to `######` and a text; attr `level`                                                                                                     | `# text`                                    |
| Synopsis      | `synopsis`       | `= text`                                                                                                                                     | `= text`                                    |
| Page break    | `pageBreak`      | a line of three `=` or more                                                                                                                  | `===`                                       |
| Note          | `note`           | `[[…]]` on its own line or lines                                                                                                             | the same, an empty line as two spaces       |
| Boneyard      | `boneyard`       | `/* … */` on its own lines, blank lines included                                                                                             | the same                                    |
| Inline note   | `inlineNote`     | `[[…]]` within a line (a mark)                                                                                                               | the same                                    |
| Omitted text  | `inlineBoneyard` | `/* … */` within a line (a mark)                                                                                                             | the same                                    |
| Emphasis      | marks            | `*italic*`, `**bold**`, `***both***`, `_underline_`; `\*`, `\_`, `\[` escapes; never over two lines                                          | the same                                    |
| Line break    | `hardBreak`      | a line of the same element                                                                                                                   | a new line; an empty one as two spaces      |

"Capitals" is: at least one capital letter and no lower-case one (extensions in parentheses aside, for a character). A name with no capital (`23`, or a script without case such as Chinese) takes `@`.

### Title page

One block per field, with the key as an attribute (`key`) and the value as its content, so that each value is edited like any other line, with emphasis, and Shift+Enter adds a line to it. The editor shows the key before the value. The first lines of the value are a title page when they are `Key: value` lines (and their indented lines) and one of the keys is known: `Title`, `Credit`, `Author`, `Authors`, `Source`, `Draft date`, `Date`, `Contact`, `Notice`, `Notes`, `Copyright`, `Revision`. Other keys of a title page are kept. The toolbar has a "Title page" menu that turns the current block into a field.

### Notes and boneyard

- A note or a boneyard **on its own lines** is a block. It opens where an element starts (after a blank line, or a one-line element) and closes at the end of a line. The text of a note or a boneyard block is verbatim: no emphasis, no element is read inside. In a boneyard block, Enter adds a line; Mod+Enter leaves the block.
- **Within a line**, they are marks (`inlineNote`, `inlineBoneyard`), shown with their brackets; the two cannot be on the same text. A note on its own line inside a speech is part of the dialogue, as an inline note.
- A boneyard is closed by the **first** `*/`, which must end its line for a block. An opening whose first closing is elsewhere is text, or omitted text within its line.
- Text that would open or close one, such as a literal `[[` in action, is escaped (`\[[`, `/\*`).

### Lyrics and notes after a speech

A lyric line written **inside** a speech (no blank line) is part of it: the `lyrics` block has the attribute `inSpeech`, and is written without a blank line. Lyrics **apart** from the speech (a blank line before them) have `inSpeech: false`: they stay apart, written with the blank line and printed after it. `inSpeech` is `true` by default, so that a document that does not say (stored before the attribute, or made by `apply()`) is one speech. In the editor, `~` typed in action, and the "Lyrics" command outside a speech, make lyrics apart. Lyrics right under a cue or its parentheticals, or with more dialogue after them, are part of the speech whatever the attribute says, or the character would lose what it says.

A note block after a speech is apart, with its blank line, unless more is said after it: then it is one of the lines of the speech. A note on a line of its own inside a speech, in the source, reads as an inline note of the dialogue.

### Dual dialogue

The blocks stay flat: the second character has the attribute `dual`. The editor shows the two speeches one under the other, with a `^` mark after the second name; print sets them side by side. The command "Dual dialogue" turns the mark on and off.

## Writing

The value stays the string that was set until the first edit; after that it is written in this canonical form:

- one blank line between elements; none between a character, its parentheticals and its dialogue, nor between the fields of the title page;
- a forcing mark only where the line alone would read as something else (a name with lower-case letters gets `@`, an action line that looks like a scene heading gets `!`, a character with nothing to say gets `@`);
- an empty block is not written (a page break and a field of the title page are); consecutive dialogue blocks are one dialogue, their lines under each other;
- spaces at the end of a line are dropped; the lines of a dialogue lose their leading spaces, those of action keep them (and their tabs).

Multi-line action and dialogue are one block with line breaks (Shift+Enter). A scene heading, a character, a parenthetical, a transition, a section and a synopsis are one line: a line break in one (from a conversion) is written as a space.

**Impossible sequences.** Fountain cannot say that a line is a dialogue or a parenthetical without a character before it. The editor allows such a block while you write (Tab and the picker can make one), and sets it apart; it is **written as action**, so it reads back as action. In the same way, a field of the title page that is not at the start is written as action (`Key: value`), and a line of dialogue that is wholly in parentheses reads back as a parenthetical. No text is lost, only the element.

## Deliberate differences from Fountain

- A scene heading does not need a blank line after it, and a `>` transition, a section, a synopsis or a page break takes its line only: what follows is read as after a blank line, and written with the blank line.
- A `.` or `@` mark is dropped from the text even where the line would have been that element without it.
- A note or a boneyard block opens only where an element starts and closes at the end of a line; elsewhere it is within its line. A note or boneyard over several lines in the middle of a paragraph is text (it is left out in print all the same).
- The title page is recognised by its keys (above), not by any `key:` line.
- A note or a boneyard with nothing in it (`[[]]`, `/**/`, or a note of spaces on its own line) is dropped.
- A section has at most six `#`; `#` or `=` alone, with no text, are action.
- Emphasis follows the flanking rules of CommonMark: `_` inside a word (`snake_case`) is text.
- Tabs in action are kept as tabs, not turned into spaces.
- A space at an end of a note or of omitted text that has emphasis around it may move out of the emphasis when it is written.

## Typing

Enter and Tab work as in screenwriting software. The flow is data on the type (`behaviors.blockFlow`, [ADR 0003](../adr/0003-text-type-contract.md#amendments-km-20)).

| Element                     | Enter at its end | Enter when empty | Tab           | Shift+Tab     |
| --------------------------- | ---------------- | ---------------- | ------------- | ------------- |
| Scene heading               | action           | action           | action        | action        |
| Action                      | action           | character        | character     | transition    |
| Character                   | dialogue         | action           | transition    | action        |
| Parenthetical               | dialogue         | action           | dialogue      | dialogue      |
| Dialogue                    | action           | action           | parenthetical | parenthetical |
| Transition                  | scene heading    | action           | action        | character     |
| Lyrics                      | lyrics           | action           | dialogue      | dialogue      |
| Section                     | action           | action           | synopsis      | action        |
| Synopsis                    | action           | action           | action        | section       |
| Centered, note, title field | action           | action           | action        | action        |
| Boneyard                    | (a new line)     | (a new line)     | action        | action        |

In the middle of a block, Enter splits it in two of the same element. **At the start** of a block with text, Enter puts an empty block of the same element before it, so that nothing of another kind comes between a character and what it says. **With a selection**, the selection is deleted first, then Enter does what it does at the caret.

| Typed                                                                    | Result                           |
| ------------------------------------------------------------------------ | -------------------------------- |
| `INT. ` (`EXT. `, `EST. `, `INT./EXT. `, `I/E. `) at the start of action | a scene heading, with what typed |
| `#1A#` at the end of a scene heading                                     | its scene number                 |
| a line in capitals that ends in `TO:`, in action                         | a transition                     |
| `(` in an empty dialogue                                                 | a parenthetical                  |
| `# `, `## `, `### ` at the start of action                               | a section                        |
| `= ` at the start of action                                              | a synopsis                       |
| `===` in an empty action                                                 | a page break                     |
| `~` at the start of action or dialogue                                   | lyrics                           |
| `**bold**`, `*italic*`, `_underline_`, `[[note]]`, `/*omitted*/`         | the mark                         |

Backspace right after a conversion undoes it.

**Capitals.** Scene headings, characters and transitions are in capitals as you write them: what you **type**, **paste** or drop into one, and the text of a block you turn into one (Tab, a shortcut, the picker, an input rule), is stored in capitals (`behaviors.uppercase`), not only shown so. Turning it back into action keeps the capitals (undo restores the text). `ß` becomes `ẞ`.

A paste counts as writing, as in screenwriting software, which capitalizes a pasted cue: text pasted into a cue, a heading or a transition is put in capitals. The elements a paste of Fountain brings in **whole** keep their case where only a mark allows it (`@McCLANE`, `.the ocean`, `> Fade out.`), and so do the extensions of a cue, so that a scene copied and pasted does not change (`clipboard.keepsCase`); `int. house`, which needs no mark, takes capitals.

What **code** writes keeps its case: the `value` and `setValue()`, `setDocument()`, `apply()` (`insertText`, `replace`, `setBlock`…) and the text a command inserts. `McCLANE` stays `@McCLANE`. A command run by `exec()` that turns a block into one of these capitalizes it, as the same command from the toolbar does.

## Keys

| Key                  | Does                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| Mod+1 to Mod+6       | scene heading, action, character, parenthetical, dialogue, transition |
| Mod+B, Mod+I, Mod+U  | bold, italic, underline                                               |
| Shift+Enter          | a new line in action, dialogue, lyrics, centered, note or title field |
| Tab, Shift+Tab       | the next or previous element (above)                                  |
| **Escape, then Tab** | **leave the editor** (Shift+Tab: backwards)                           |

Mod is Cmd on Apple platforms, Ctrl elsewhere. Mod+1 to Mod+6 replace the tab shortcuts of the browser while the editor has the focus.

**Leaving the editor with the keyboard.** Because Tab changes the element, press Escape first: the next Tab or Shift+Tab moves the focus, as usual. Any other key gives Tab back to the editor. The editable element says so to assistive technologies (`aria-description`, label key `leaveEditorHint`). In a read-only editor, Tab moves the focus at once. An application that puts the editor in a dialog that closes on Escape should know that this Escape reaches the dialog too.

## Toolbar, copy and paste

The toolbar has the element picker (a menu that shows the current element: the elements, the page break, dual dialogue, the scene number, inline note and omitted text), the "Title page" menu, bold, italic, underline, undo, redo, the source view (the Fountain itself) and the "Print…" menu (US Letter or A4). "Print…" stays available in a read-only editor and in the source view (it prints the typed source); only a disabled editor disables it.

| Command                                                                                                               | Does                                                |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `scene-heading`, `action`, `character`, `parenthetical`, `dialogue`, `transition`, `lyrics`, `centered`, `synopsis`   | turns the block into the element                    |
| `section-1`, `section-2`, `section-3`, `note`, `boneyard`                                                             | the same                                            |
| `title-title`, `title-credit`, `title-author`, `title-source`, `title-draft-date`, `title-contact`, `title-copyright` | turns the block into that field of the title page   |
| `page-break`                                                                                                          | inserts a page break                                |
| `dual-dialogue`                                                                                                       | the `^` of the current character                    |
| `scene-number`                                                                                                        | asks for the number of the scene heading (`number`) |
| `inline-note`, `inline-boneyard`, `bold`, `italic`, `underline`                                                       | the mark, on the selection                          |
| `print-letter`, `print-a4`                                                                                            | prints                                              |

Copy writes `text/plain` as Fountain, and `text/html` for other applications. A **part of one line of a block**, with no emphasis, note or character that needs an escape, is copied as its text alone, without the mark of its element (`.`, `@`, `>`, `!`, `~`) (`clipboard.plainWithinBlock`). Anything else is Fountain: a whole block (`.EXT HOUSE`, `@McCLANE`), several lines, a selection with marks, or one that spans blocks. Paste reads the plain text as Fountain: a scene pasted into an empty block keeps its elements. HTML is not read, since it does not say which element is which.

**Pasting into an empty character cue, parenthetical or dialogue** keeps the flow (`clipboard.pasteIntoEmpty`):

- **One line** is the text of the block, even where it would read as another element elsewhere (`INT. HOUSE`, `CUT TO:`). The forcing mark of the block's own element is dropped (`@McCLANE` into a cue), a note or omitted text is the mark, and a `~` line makes lyrics in a parenthetical or a dialogue.
- **Several lines** (of the plain text, else of the blocks of the HTML) are read as Fountain. Up to the first character cue, scene heading or other element that ends a speech, what reads as action is what the character says: a line in parentheses is a parenthetical, the others are dialogue. So the cue stays, and the speech does not turn into action. From that element on, everything keeps its element.
- In an empty **character cue**, the first line is the cue and the lines after it are what it says; text that starts with another element takes the place of the block, as elsewhere.

## The selected text as a value

`getSelectedValue()` gives Fountain, or, for a part of one element, its text alone (`ROOM` of a scene heading); `replaceSelection()` reads the start of a value by the element it goes in, as a paste does: in dialogue, a line of text is what the character says, whatever it would read as elsewhere. A selection replaced with its own value changes nothing, but for two that Fountain cannot write, when they span several elements:

- one that starts or ends **within a parenthetical**: it is written closed, `(low)`, so the parenthesis is doubled where the text goes back;
- one that starts **after the cue of a speech and ends after the speech**: without its cue, dialogue that follows a parenthetical, a line that is only a note, or lyrics are read as elements of their own.

## Printing

```ts
await editor.print({ paper: 'a4', sceneNumbers: 'auto', continued: true });
```

`print()` lays the screenplay out in pages, puts them in the document (out of sight on screen), opens the print dialog of the browser and takes them out when it closes (on `afterprint`; where a browser does not say, at the next press or key, so that Ctrl+P then prints the page). Only the pages are printed, and one `print()` of the page is pending at a time. `printLayout(options)` gives the same pages without printing, for a preview or a host that prints its own way: `pages` (lines of runs of text), `css` (with the `@page` rule), `paper`, and `fragment`, the pages as elements (`div.km-print` > `section.km-print__page` > `div.km-print__line`; text nodes and classes only). Neither changes the document, the value or the history. In the source view, what is printed is the typed text.

| Option         | Values                                                                                             | Default    |
| -------------- | -------------------------------------------------------------------------------------------------- | ---------- |
| `paper`        | `'letter'` (8.5 × 11 in), `'a4'` (210 × 297 mm)                                                    | `'letter'` |
| `sceneNumbers` | `'keep'`: the numbers of the value; `'auto'`: every scene, a number of the value winning; `'none'` | `'keep'`   |
| `continued`    | `(CONT'D)` when the same character speaks again in a scene after action                            | `false`    |

With `'auto'`, the count goes on from a number of the value: `#7#` is followed by 8, `#7A#` by 8 too. The paginator is `paginate.ts`, a pure function of the document: it counts characters and lines, and never measures the page in the browser.

**Page.** Courier 12 pt: 10 characters per inch, 6 lines per inch. Margins: 1.5 in left, 1 in top and bottom, 1 in right on US Letter. The text area is 60 characters wide, and 54 lines high on US Letter, 58 on A4. The page number (`2.`) is at the top right from the second page; scene numbers are in both margins.

| Element               | Column (characters)            | Width |
| --------------------- | ------------------------------ | ----- |
| Action, scene heading | 0                              | 60    |
| Character             | 22                             | 38    |
| Parenthetical         | 16                             | 28    |
| Dialogue, lyrics      | 10                             | 35    |
| Transition            | ends at 60                     | 60    |
| Centered              | centred in 60                  | 60    |
| Dual dialogue         | two columns of 29, at 0 and 31 | 29    |

**Rules.**

- Words wrap at spaces; a word longer than the line is cut. Columns are counted by grapheme cluster: East Asian wide and fullwidth characters and emoji take two, combining marks and zero-width characters none. Where a line is full between two wide characters, it breaks there.
- One blank line before an element, two before a scene heading, none within a speech or at the top of a page.
- A scene heading is never the last thing on a page: it goes with what follows it.
- A transition is never the first thing on a page: the last lines before it go with it, two at least (a speech is split with `(MORE)` and `(CONT'D)`; a block too short to be split, and dual dialogue, go whole). After a `===`, it is where it was put.
- A character cue is never alone at the foot of a page. A speech that goes over a page ends it with `(MORE)` and starts the next with the cue and `(CONT'D)`, with at least two lines on each side, and never a parenthetical before `(MORE)`.
- Action splits between lines, with at least two on each side, after the end of a sentence where one is in the last five lines.
- Dual dialogue is side by side on one page. A pair taller than a page is printed one speech after the other, each with its cue, `(MORE)` and `(CONT'D)`. Transitions are not split.
- A character cue of more than four lines (with its `(CONT'D)`) is no name: it and what it says are laid out as action.
- `===` starts a new page; no page is empty.
- Notes, omitted text, sections and synopses are not printed. Lyrics are in italics.
- The title page is a page of its own, without a number: `Title`, `Credit`, `Author`, `Source` centred a third of the way down; `Contact`, `Copyright`, `Notice`, `Notes` at the bottom left; `Draft date`, `Date`, `Revision` at the bottom right. Other keys are not printed.
- A dialogue or a parenthetical without a character prints as action.

**Differences from the trade, and limits.**

- A4 uses the same 60 characters as US Letter, so that the lines break at the same places on both: its right margin is about 0.77 in.
- Wide characters (CJK, emoji) take two columns, but the fonts that draw them are seldom exactly that wide: what is after them on a line, or aligned by them (a transition, centred text), may be off by a little. There are no East Asian line-breaking rules (a line may start with a closing punctuation), and characters of ambiguous width take one column. A font other than a 10 pitch monospace one moves the margins.
- Scene headings and transitions are printed as they are stored (no forced capitals).
- A browser may add its own header and footer to a printed page: the margin of `@page` is 0, which removes them in Chromium and Firefox unless the reader changes the margins in the print dialog. Chromium, Firefox and Safari differ in their support of `@page { size }`: choose the same paper in the dialog.

**Font and CSP.** The pages use the font of the editor (`--km-screenplay-font`): load `k-meleon/fonts/courier-prime.css` to print in Courier Prime, or the reader's Courier is used. The stylesheet of the pages is a constructed stylesheet (`document.adoptedStyleSheets`) and the pages have no inline style attribute or event handler, so printing needs no `'unsafe-inline'`.

## Labels

The labels of the type are English. The French table of the package has them all ([localization](../guides/localization.md)):

```js
import fr from 'k-meleon/labels/fr';

editor.labels = fr;
```

`more` and `continued` are printed on the pages (`(À SUIVRE)` and `(SUITE)` in French): `print()` takes them from the `labels` of the editor. An application can replace any of them: `editor.labels = { ...fr, sceneHeading: 'En-tête de scène' }`.

## Look

With the theme (`k-meleon/dist/css/k-meleon.css`), the content is a page 60 characters wide, in a monospace font, with the margins of a screenplay: a character starts at 22 characters, a parenthetical at 16 (25 wide), dialogue at 10 (35 wide); transitions are at the right; one blank line separates elements, two come before a scene heading. The margins are proportions of the line, so they shrink on a narrow screen without horizontal scroll. The outline, notes and omitted text are greyed, a page break is a dashed rule, the key of a title field and the scene number are shown. The elements have the classes `km-screenplay__<element>` (`scene-heading`, `action`, `character`, `parenthetical`, `dialogue`, `transition`, `lyrics`, `centered`, `section`, `synopsis`, `note`, `boneyard`, `page-break`, `title-field`), and the marks `km-screenplay__inline-note` and `__inline-boneyard`.

**Font.** `var(--km-screenplay-font, 'Courier Prime', 'Courier New', courier, monospace)`. Set `--km-screenplay-font` on the editor or an ancestor to change it. The package ships Courier Prime (SIL Open Font License 1.1, `fonts/OFL.txt`) with a stylesheet of its own, which **nothing loads by default** (a font is a download, and a Content Security Policy must allow it):

```js
import 'k-meleon/fonts/courier-prime.css';
```

```html
<link rel="stylesheet" href="node_modules/k-meleon/dist/fonts/courier-prime.css" />
```

It has the Latin and Latin Extended faces (regular, italic, bold, bold italic); the browser downloads those it needs, from the origin of the stylesheet (`font-src 'self'`).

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

The document is a flat list of blocks, one per element, so that Enter and Tab can turn one into another. Fountain's elements depend on their context, which the rules of the [declarative syntax](../adr/0004-declarative-syntax.md) cannot say: a codec (`fountain.ts`) reads and writes the blocks, and gives each line to the syntax of the type for its emphasis and escapes. Both directions are linear in the size of the value.

## Supported

| Element       | Block           | Read from                                                                                                                                    | Written as                                  |
| ------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Scene heading | `sceneHeading`  | after a blank line, `INT`, `EXT`, `EST`, `INT./EXT`, `INT/EXT` or `I/E` followed by `.` or a space, in any case; or `.` forces it (not `..`) | the text; `.` first when it is needed       |
| Action        | `action`        | any line that is nothing else; `!` forces it                                                                                                 | the text; `!` first when it is needed       |
| Character     | `character`     | after a blank line, a line in capitals with a line of text after it; or `@` forces it. `(V.O.)`, `(O.S.)`, `(CONT'D)` are part of its text   | the name; `@` first when it is needed       |
| Parenthetical | `parenthetical` | a line in parentheses after a character                                                                                                      | `(…)`; parentheses are added if it has none |
| Dialogue      | `dialogue`      | the other lines after a character, up to the blank line                                                                                      | the lines, under their character            |
| Transition    | `transition`    | a line in capitals that ends in `TO:`, alone between blank lines; or `>` forces it                                                           | the text; `> ` first when it is needed      |
| Emphasis      | marks           | `*italic*`, `**bold**`, `***both***`, `_underline_`, `\*` and `\_` escapes; never over two lines                                             | the same                                    |
| Line break    | `hardBreak`     | a line of the same element                                                                                                                   | a new line; an empty one as two spaces      |

"Capitals" is: at least one capital letter and no lower-case one (extensions in parentheses aside, for a character). A name with no capital (`23`, or a script without case such as Chinese) takes `@`.

## Writing

The value stays the string that was set until the first edit; after that it is written in this canonical form:

- one blank line between elements; none between a character, its parentheticals and its dialogue;
- a forcing mark only where the line alone would read as something else (a name with lower-case letters gets `@`, an action line that looks like a scene heading gets `!`, a character with nothing to say gets `@`);
- an empty block is not written; consecutive dialogue blocks are one dialogue, their lines under each other;
- spaces at the end of a line are dropped; the lines of a dialogue lose their leading spaces, those of action keep them (and their tabs).

Multi-line action and dialogue are one block with line breaks (Shift+Enter). A scene heading, a character, a parenthetical and a transition are one line: a line break in one (from a conversion) is written as a space.

**Impossible sequences.** Fountain cannot say that a line is a dialogue or a parenthetical without a character before it. The editor allows such a block while you write (Tab and the picker can make one), and sets it apart; it is **written as action**, so it reads back as action. No text is lost, only the element. In the same way, a line of dialogue that is wholly in parentheses reads back as a parenthetical.

## Not supported yet (KM-21)

Title page, notes `[[…]]`, boneyard `/* … */`, sections `#`, synopses `=`, page breaks `===`, lyrics `~`, centered text `> … <`, dual dialogue `^`, scene numbers `#1#`, print layout. They are **not lost**: they are text, and are written back as they are.

- Lines that start with `~`, `#`, `=`, `[[` or `/*`, and `> centered <`, are action.
- A **title page** (the first lines of the value, if the first one is `Title:`, `Credit:`, `Author:`, `Draft date:`…) and a **boneyard** (from a line that starts with `/*` after a blank line to a line that ends with `*/`, blank lines included) are one action block each, their text as it is: no emphasis, no forcing marks, nothing read inside.
- `^` stays in the name of the character, `#1#` in the scene heading, lyrics in the dialogue.

## Deliberate differences from Fountain

- A scene heading does not need a blank line after it, and a `>` transition takes its line only: what follows is read as after a blank line, and written with the blank line.
- A `.` or `@` mark is dropped from the text even where the line would have been that element without it.
- A boneyard is recognised only where `/*` starts a line after a blank line and `*/` ends a line. Elsewhere (inside a line, or in the middle of an element) they are text.
- The title page is recognised by its keys (above), not by any `key:` line.
- Emphasis follows the flanking rules of CommonMark: `_` inside a word (`snake_case`) is text.
- Tabs in action are kept as tabs, not turned into spaces.

## Typing

Enter and Tab work as in screenwriting software. The flow is data on the type (`behaviors.blockFlow`, [ADR 0003](../adr/0003-text-type-contract.md#amendments-km-20)).

| Element       | Enter at its end | Enter when empty | Tab           | Shift+Tab     |
| ------------- | ---------------- | ---------------- | ------------- | ------------- |
| Scene heading | action           | action           | action        | action        |
| Action        | action           | character        | character     | transition    |
| Character     | dialogue         | action           | transition    | action        |
| Parenthetical | dialogue         | action           | dialogue      | dialogue      |
| Dialogue      | action           | action           | parenthetical | parenthetical |
| Transition    | scene heading    | action           | action        | character     |

Enter in the middle of a block splits it in two of the same element.

| Typed                                                                    | Result                           |
| ------------------------------------------------------------------------ | -------------------------------- |
| `INT. ` (`EXT. `, `EST. `, `INT./EXT. `, `I/E. `) at the start of action | a scene heading, with what typed |
| a line in capitals that ends in `TO:`, in action                         | a transition                     |
| `(` in an empty dialogue                                                 | a parenthetical                  |
| `**bold**`, `*italic*`, `_underline_`                                    | the mark                         |

Backspace right after a conversion undoes it.

**Capitals.** Scene headings, characters and transitions are in capitals: what you type or paste into one, and the text of a block you turn into one, is stored in capitals (`behaviors.uppercase`), not only shown so. Turning it back into action keeps the capitals (undo restores the text). A value that is read, or set by code, keeps its case: `McCLANE` stays `@McCLANE`. `ß` becomes `ẞ`.

## Keys

| Key                  | Does                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| Mod+1 to Mod+6       | scene heading, action, character, parenthetical, dialogue, transition |
| Mod+B, Mod+I, Mod+U  | bold, italic, underline                                               |
| Shift+Enter          | a new line in action or dialogue                                      |
| Tab, Shift+Tab       | the next or previous element (above)                                  |
| **Escape, then Tab** | **leave the editor** (Shift+Tab: backwards)                           |

Mod is Cmd on Apple platforms, Ctrl elsewhere. Mod+1 to Mod+6 replace the tab shortcuts of the browser while the editor has the focus.

**Leaving the editor with the keyboard.** Because Tab changes the element, press Escape first: the next Tab or Shift+Tab moves the focus, as usual. Any other key gives Tab back to the editor. The editable element says so to assistive technologies (`aria-description`, label key `leaveEditorHint`). In a read-only editor, Tab moves the focus at once. An application that puts the editor in a dialog that closes on Escape should know that this Escape reaches the dialog too.

## Toolbar, copy and paste

The toolbar has the element picker (a menu that shows the current element), bold, italic, underline, undo, redo and the source view (the Fountain itself).

Copy writes `text/plain` as Fountain, and `text/html` for other applications. Paste reads the plain text as Fountain: a scene pasted into an empty block keeps its elements. HTML is not read, since it does not say which element is which.

## Labels

The labels of the type are English. An application translates them with the `labels` property of the editor (or of the toolbar). In French:

```js
editor.labels = {
  element: 'Élément',
  sceneHeading: 'Intitulé de scène',
  action: 'Action',
  character: 'Personnage',
  parenthetical: 'Didascalie',
  dialogue: 'Dialogue',
  transition: 'Transition',
  bold: 'Gras',
  italic: 'Italique',
  underline: 'Souligné',
  hardBreak: 'Saut de ligne',
  formatting: 'Mise en forme',
  undo: 'Annuler',
  redo: 'Rétablir',
  toggleSource: 'Code source',
  leaveEditorHint: 'Appuyez sur Échap, puis Tab pour quitter l’éditeur.',
};
```

## Look

With the theme (`k-meleon/dist/css/k-meleon.css`), the content is a page 60 characters wide, in a monospace font, with the margins of a screenplay: a character starts at 22 characters, a parenthetical at 16 (25 wide), dialogue at 10 (35 wide); transitions are at the right; one blank line separates elements, two come before a scene heading. The margins are proportions of the line, so they shrink on a narrow screen without horizontal scroll. The elements have the classes `km-screenplay__scene-heading`, `__action`, `__character`, `__parenthetical`, `__dialogue` and `__transition`.

**Font.** `var(--km-screenplay-font, 'Courier Prime', 'Courier New', courier, monospace)`. Set `--km-screenplay-font` on the editor or an ancestor to change it. The package ships Courier Prime (SIL Open Font License 1.1, `fonts/OFL.txt`) with a stylesheet of its own, which **nothing loads by default** (a font is a download, and a Content Security Policy must allow it):

```js
import 'k-meleon/fonts/courier-prime.css';
```

```html
<link rel="stylesheet" href="node_modules/k-meleon/dist/fonts/courier-prime.css" />
```

It has the Latin and Latin Extended faces (regular, italic, bold, bold italic); the browser downloads those it needs, from the origin of the stylesheet (`font-src 'self'`).

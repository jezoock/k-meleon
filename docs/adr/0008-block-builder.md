# 0008. The block builder component

- Status: Accepted; "Renderers" and open question 1 are settled by [0010](0010-custom-block-types.md)
- Date: 2026-12-24
- Task: KM-32 and KM-32b (V3)

## Context

ADR 0007 gives the block builder its model: immutable trees of typed blocks, operations with their inverses, and a value that stays the string it was until the first change. KM-32 builds the component on it, `<km-block-builder>`: a text block edited by its own `<km-editor>`, containers as nested lists, insertion, reordering with dot-stash's `ds-sortable` (0.6.0), a block toolbar, the keyboard, forms and accessibility. KM-32b adds one history for every change, Enter and Backspace across blocks, the "/" menu, the settings panel of a block, one formatting toolbar, and the phone layout; the base blocks (headings, lists, images, columns…) and their renderings are KM-33.

Three things had to be decided: how the component and `ds-sortable` share the DOM of a list, how the keyboard and the focus work across blocks, editors and toolbars, and how the block types that are not text get drawn.

## Decision

### The component

- Light DOM, as `<km-editor>`: the theme styles it from the page. It is form-associated (`name`, `required`, `readonly`, `disabled`, a disabled `<fieldset>`, reset and restore), with `value` (the string), `getDocument()` and `setDocument()` (the JSON form, which reports its losses), `labels`, and the events of `<km-editor>`: `kmInput`, `kmChange`, `kmFocus`, `kmBlur`, `kmError` (`content-dropped`), `kmPrompt`.
- **One model per builder**, over the registry of the page (`getBlockTypeRegistry()`), in which the builder registers its own `paragraph` when the page has no type of that name. One model is what the trust of inverses asks (0007: trust is per model instance and per copy of the bundle), and the builder only applies operations to trees its model made (`parse()`, `fromJSON()`, `emptyTree()`, `apply()`).
- **Every change is an operation** through `apply()`; typing in a text block is a `setText` from the editor's `kmInput`, which changes the tree without drawing the builder again. The builder keeps the history of all of them (below).
- **Opaque blocks** are shown as text in an "Unknown block" box, never as markup; they can be moved, duplicated and deleted, not edited nor transformed.

### History

**One history, the builder's**, as Gutenberg has: every change (typing, a command of an editor's toolbar, an insertion, a move, a transform, a setting…) is an entry, undone and redone strictly in the order the changes were made, by `undo()` and `redo()`, the two buttons above the blocks, and Mod-z, Mod-Shift-z and Mod-y. The inner editors' own histories are not used in the builder: the builder takes the history keys (and `beforeinput` `historyUndo`/`historyRedo`, the "Undo" of a context menu or of a phone keyboard) before the editors, also when it has nothing left to undo, and their toolbars show no undo and redo of their own. The editors of a host that keeps the history (`data-km-history="host"`) do not undo at all, by their keys, the browser or `exec()`, so that a key the builder did not see cannot break the order. On a layout with no Latin letter at Z and Y (Cyrillic, Greek…), the keys are those of the same positions, as the keymap of an editor reads them. So the most recent typing in the focused editor is what Mod-z takes back first, as an editor on its own would, and an older run of typing comes after the changes made since it.

The alternatives were:

- **The editor's history first, then the builder's** (Mod-z goes to the focused editor while it can undo). Its groups are not the builder's: an editor group can span a move of its block, so an undo would take back text typed before the move and leave the move, and the same key would undo in another order according to where the focus is. An editor made anew (a block deleted and restored, or moved into a column) has an empty history, so what could be undone would depend on how the block got where it is.
- **The builder's history only for structure, each editor's for its text** (two histories, two sets of keys or a focus rule): the order is then not chronological at all, and undoing the deletion of a block is only possible from outside an editor.

The model:

- Each change is an entry `{ operations, inverse, before, tree, merge, time, size, undo, redo }`: the tree before it and the tree it gave, the operations, the inverse list `apply()` returned (untouched), and where the focus goes when it is undone and redone. **Undo and redo are by snapshot** (`before`, then `tree`): 0007's recommendation, which the keyed render draws cheaply and no check can refuse. The inverses are kept, as 0007 asks, but not needed.
- **A run of typing is one entry**: steps with the same `merge` key (`text:<id>`), each within 500 ms of the last. It ends at a pause, when the caret is moved or a selection typed over, at any other change, and at an undo or a redo. A command (a button of the formatting toolbar, a shortcut), a paste, a cut and a drop are entries of their own, which the typing after them does not join either (the editor's port says which its last change was). A merged entry keeps the first step's `before` and `inverse` and the last step's `tree` and `operations`: two texts of the block however long the run (concatenating the inverses of the steps would keep one text per keystroke).
- **Editors follow the tree.** Stencil sets an editor's `value` only when it differs from what it set last, and typing sets nothing: after an undo, the builder gives each editor whose block changed its text (`value`, as a change of code, without `kmInput`) and, to the one the history goes back to, the selection it had, through an internal **port** of `<km-editor>` (`src/components/km-editor/port.ts`: a DOM event the editor answers with methods on its engine; no public API). An editor made anew gets its block's text from `value`.
- **Ids are kept** by the snapshots, so each step finds the blocks of the one before; a block deleted or moved across containers comes back with its text.
- **Bounds**: at most 500 entries, and at most 5 million characters of the text they hold beside the tree; the oldest go first, the last change can always be undone. A content set by code (`value`, `setDocument()`, a form reset) starts a new history, as in `<km-editor>`. Once every change is undone, `value` is the string set again, verbatim. The 5 million characters count the texts and attributes, not the index of its blocks that each snapshot shown keeps (`indexTree()`): about 53 MB more for 500 edits of 1,000 blocks.
- `canUndo` and `canRedo` are read-only properties, as the `validity` of `<km-editor>`, and `kmHistoryChange` says when they change (`<km-editor>` has no such event: its toolbar reads the editor's state on every selection change, which a host of the builder does not have). `undo()` and `redo()` work from code while `readonly` or disabled, as `<km-editor>`'s do; the keys and buttons do not.
- **Focus**: by the keys and by a pointer, to the block concerned (the block, its editor with the caret, or the "+" of an emptied list); a history button used with the keyboard keeps the focus, so it can be pressed again; `undo()` from code moves the focus only when it is in the builder. The live region says what was undone or redone.

### Lists: the vdom and ds-sortable

Each list of blocks (the top level, the children of each container) is a `<ds-sortable>` whose children Stencil draws, keyed by block id; `drag` drags by a handle (`[data-sortable-handle]`), never from an editor, a button or a field. `ds-sortable` moves its items in the DOM itself (as the pointer or the arrows move them) and emits `orderChange` once, on the drop. Stencil's keyed diff takes the DOM for what it drew last, so on `orderChange` the builder:

1. puts the items back in the order of the tree (`restoreOrder()`: the fewest `insertBefore` calls, the parts of the list, its instructions and live region, left where they are);
2. applies the `move` to the tree (one container: `orderChange` gives the index the block has once it has left its place, the index `move` takes);
3. draws, and Stencil moves the element to its new place; the focus is given back to the block (or its editor, if it was there).

Both steps happen before the next frame, so nothing flickers; the browser tests check that the page, what Stencil drew and the tree agree after a drag, and that later operations land where they should. A `move` the rules refuse leaves the items as they were.

The alternatives were: letting `ds-sortable` own the order and reading the tree from the DOM (two sources of truth, and an editor's `kmInput` racing a drop); drawing the items without keys and rebuilding the list after each drop (every editor of the list would be recreated, losing its selection and its history); and keeping a copy of the order apart from the tree (it can drift). Restoring the order the vdom drew keeps the tree the only source, and costs a few DOM moves.

### Focus and keys

- **Each block is a tab stop**, and so is each editor: `ds-sortable` gives each of its items a `tabindex` and the keys that pick it up (Space, Enter), move it (the arrows) and drop it, so a roving tabindex over the blocks would fight it. Up, Down, Home and End on a block go to the previous, next, first and last block in reading order (a container, then what it holds); Up on the first line and Down on the last line of an editor go to the neighbouring block's editor (its end, its start), or to the block itself when it has none; Escape in an editor goes to its block (ProseMirror prevents Escape for nothing of its own; the builder takes it all the same).
- **The block toolbar** belongs to the selected block (the one that has or holds the focus), is one tab stop (a roving tabindex: the last button used), and is reached with Tab from the block or Alt+F10 from the block or its editor; Left and Right go along it, Escape back to the block. Its menus ("Move to…", "Transform to…", "Add a block after") are `menu`s with their arrow keys, Escape and Tab.
- **A block picked up with the keyboard** is dropped where it is when the focus leaves it (Tab, Alt+F10, a click elsewhere): the move is applied, and the focus stays where it went, given back once the move is drawn when it is in the builder (the toolbar), left alone outside. Locking the builder puts a block picked up back. In a row, Up and Down on a block picked up do nothing (the list moves it with Left and Right).
- **The focus is never lost** by an action: each action says where it goes (the block, its editor, a button, an inserter) and the builder gives it there once it has drawn. A polite live region tells what the toolbar and the menus did; `ds-sortable` tells the moves of its lists.

### Enter, Backspace and "/" across blocks

The builder takes these keys before the editor only when the editor would do nothing with them, which the port tells (`caretContext()` of the engine): else they are the text type's.

- **Enter** (unmodified, not while composing; also `beforeinput` `insertParagraph`) at the very end of the content makes a new paragraph after the block, of its text type when the paragraph takes it, and goes there: when the caret is in a plain textblock at the top of the document (not a list, a quote, a table nor code), the type has no `blockFlow` (screenplay) nor `indentation` (code), binds Enter to nothing of its own, and no input rule of Enter applies (a fence being typed). Shift-Enter stays in the block: a new line in plain text, a hard break elsewhere. In plain text, a block no longer takes several lines by Enter at its end: Shift-Enter does.
- **Backspace** at the very start of such a textblock (no input rule to take back, no binding of the type): an empty block is deleted and the focus goes to the end of the block before it in reading order (at the top of the page, see below); else the text joins the text block just before it in the same list, when both have the same text type, the attributes of the block that goes are all their defaults (they would be lost: a heading of the default level into a paragraph is allowed) or those of the block before, of its type, and the two can be one value (`joinWith()`, KM-44: the two documents merged at the seam, written by the type, not one string glued to the other; where there is no textblock to merge, the strings as they are, with a line end or a blank line between them; none where neither reads back, nor where a string that reads as nothing, such as an HTML comment, would be left out); else only the focus moves. Code never joins. The block before keeps its type and attributes.
- **"/"** typed in an empty block opens a list of the block types that may take its place (else go after it), filtered by what follows (by label or name, without case and accents). The block's editable element takes the roles of the combobox pattern while the list shows (`combobox`, `aria-expanded`, `aria-controls`, `aria-activedescendant`), the focus stays in it, arrows move the active option, Enter or Tab (or a tap) choose, Escape closes it for good on that text; a filter that matches nothing hides it, and the text stays as typed. `ds-combo` was not used: it is a select-only combobox with its own button and field.

Each is one entry of the history. Splitting a block in two at the caret (Enter in the middle) was left out of KM-32b and added by KM-44: it splits the document, not the markup ([0009](0009-base-blocks.md), "Splitting").

**Amended (KM-47): the keys typed before the draw.** The tree changes with the key, but the new block is drawn, and its editor loaded, frames later; the focus stayed in the editor the key was pressed in, and what was typed meanwhile landed there. That editor now **stands in** for the block the caret goes to (`stand-in.ts`): at the first key, it takes the content of that block, caret where it goes, and what it takes is the text of that block; once the editor of the block can have the focus (and no input method is composing), it gets the document, the caret and the focus, and the stand-in its own content back. Without a key in between, nothing shows. A block that the key took out of the tree (an empty item that leaves its list) stays drawn, out of sight, while its editor stands in. A real editor takes the keys, so that input methods, on-screen keyboards and the input rules work as anywhere else. After a Backspace, where the block the caret goes to has its editor, the focus goes there at once. _Rejected: buffering the keys and playing them again_ (every key, `beforeinput` and composition would have to be imitated, and a composition cannot be cancelled), _waiting for the draw_ (the keys are lost all the same).

**Amended (KM-47): at the top of the page**, an empty first block of a container, with no block before it, is deleted by Backspace as any empty block, the caret going to the start of the block after it; where the rules keep it (`min`), only the focus moves. _Rejected: lifting it out before the container_ (a block would appear where the user asked to delete one).

### Tools

- **One formatting toolbar**: a `<km-toolbar>` above the blocks, connected to the editor of the selected text block (`editor`), hidden while the builder is locked; one per block would repeat the same buttons under a page of blocks. The editors are told their history is the host's (`data-km-history="host"`), so their toolbars leave undo and redo out. With the history buttons it makes a bar that stays in sight while the page scrolls (`position: sticky`). Alt+F10 goes from a block or its editor to the block toolbar, and again to the formatting toolbar.
- **Settings**: a panel for the selected block with a field for each attribute of its type (from its `AttrSpec`: an enumeration is a list, a boolean a box, a number and a URL text fields with the right keyboard, `json` its text) and, for a text block, its text type (converted by its editor, asking first when content is lost). A field is committed when it changes (Enter or leaving it): one `setAttrs` entry; what the model would refuse (`isSafeUrl`, the bounds of a value) is refused in the field, with why. It is a non-modal `dialog`, a column beside the blocks on a wide builder (640 px), a sheet at the bottom on a narrow one or a touch screen; Escape closes it. `ds-sidebar` is a drawer of the viewport's height, `ds-modal` a focus trap that moves its content out of the builder, `ds-panel` a tabs and accordion component: none is a panel beside a part of a page that follows a selection.
- **Phones** (`(pointer: coarse)`): while the focus is in the builder, the block toolbar, the history and the formatting toolbar are fixed at the bottom of the visual viewport, above the on-screen keyboard (as `<km-toolbar dock="keyboard">`), their rows scrolling sideways; targets are at least 44 px; menus open above the dock; columns wrap. There is no "+" in the gap before a block: at 44 px it covered the text, and the block toolbar has "Add a block before". With a fine pointer it is in the margin above the handle, never over text, and takes no click while unseen.

### Renderers

How a block that is not text is drawn is a **renderer**, internal for now (`src/components/km-block-builder/renderers.ts`): `setBlockRenderer(name, renderer)` sets one per block type name, read at each render.

```ts
interface BlockRenderer {
  leaf?(context: BlockRenderContext<LeafBlock>): VNode | VNode[] | string | null; // the body of a leaf; default: the label of its type
  orientation?: 'vertical' | 'horizontal'; // the list of a container's children (columns side by side)
  container?(context: BlockRenderContext<ContainerBlock>, list: VNode): VNode | VNode[] | string | null; // the body around the list
  classes?(context: BlockRenderContext): readonly string[]; // more classes on the element of the block
}
// context: { block, type, label (translated), readonly, text(key, fallback) }
```

- A renderer draws the body of its block only: the builder keeps the element of the block, its handle, its toolbar, its "+" and, for a container, the list of its children, which the renderer must place once, at the same place on each render (else Stencil would draw the children, and their editors, anew).
- Renderers are pure functions of the block; the settings of a block (its attributes) are edited in the settings panel, through `setAttrs`, not by the renderer.
- KM-33 sets the renderers of its blocks there. Whether block types written outside k-meleon get a public way to set theirs (and in what shape: functions of the vdom tie them to Stencil) is decided with KM-34.

The alternatives were: a `render` function on the block type (it would put code of the component in the model, which `k-meleon/blocks` keeps free of the DOM and of Stencil, and in values read by a server); a custom element per block type (`<km-block-image>`: an element per block costs a component each, and the builder would have to pass the block and get back the changes through properties and events); and slots filled by the page (the page would have to follow every change of the tree). An internal table of functions keeps the model data only, costs nothing, and can become public once KM-33 and KM-34 have used it.

## Consequences

- The builder is keyed by block id in each list: an operation draws it again, and Stencil keeps every block's element and editor (its content, selection and undo history), also through a reorder within a list; typing draws nothing. Stencil's keys are per parent, so a block moved to another container ("Move to…") is drawn anew there, with a new editor: moving the element across lists by hand would put the DOM apart from what Stencil drew. The builder's history does not depend on the editors' histories, so nothing is lost. Opening 200 text blocks takes about 0.2 s, 1,000 about 1.3 s, each with a live editor (the component readme, "Performance"); virtualization is not needed for now.
- The custom elements build (`k-meleon/components/*.js`) defines `ds-sortable` with the builder. Stencil writes a module for every component of the dot-stash collection there; the build removes those nothing imports (`scripts/prune-components.mjs`), and the lazy build defines only `ds-sortable` (`excludeUnusedDependencies`).
- The French texts of the builder are in `k-meleon/labels/fr`, its keys prefixed with `block` so that one table translates the builder, its editors and their toolbars.

## Open questions

1. **Renderers for block types written outside k-meleon.** Recommendation: decide with KM-34, once KM-33's renderers show what a renderer needs; until then the table stays internal.
2. **Splitting a block at the caret**, and joining blocks of different containers or text types. Recommendation: wait for a need; "Transform to…" and the settings' text type cover changing types.
3. **The labels of attributes and of their values** in the settings panel: a host translates an attribute with the label of its name, or of `type.name` (`heading.level`); the values of an enumeration are shown as they are. Recommendation: let KM-33 decide whether block types describe their attributes (`label`, `description`) in the model.
4. **A public way to say "the history is the host's"** to a `<km-editor>` that another component builds on. Recommendation: keep `data-km-history` and the port internal until such a component exists outside k-meleon.

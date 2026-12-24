# 0008. The block builder component

- Status: Accepted (experimental until KM-35)
- Date: 2026-12-24
- Task: KM-32 (V3)

## Context

ADR 0007 gives the block builder its model: immutable trees of typed blocks, operations with their inverses, and a value that stays the string it was until the first change. KM-32 builds the component on it, `<km-block-builder>`: a text block edited by its own `<km-editor>`, containers as nested lists, insertion, reordering with dot-stash's `ds-sortable` (0.6.0), a block toolbar, the keyboard, forms and accessibility. The "/" menu, the settings panel of a block, the global undo history and the mobile layout are KM-32b; the base blocks (headings, lists, images, columns…) and their renderings are KM-33.

Three things had to be decided: how the component and `ds-sortable` share the DOM of a list, how the keyboard and the focus work across blocks, editors and toolbars, and how the block types that are not text get drawn.

## Decision

### The component

- Light DOM, as `<km-editor>`: the theme styles it from the page. It is form-associated (`name`, `required`, `readonly`, `disabled`, a disabled `<fieldset>`, reset and restore), with `value` (the string), `getDocument()` and `setDocument()` (the JSON form, which reports its losses), `labels`, and the events of `<km-editor>`: `kmInput`, `kmChange`, `kmFocus`, `kmBlur`, `kmError` (`content-dropped`), `kmPrompt`.
- **One model per builder**, over the registry of the page (`getBlockTypeRegistry()`), in which the builder registers its own `paragraph` when the page has no type of that name. One model is what the trust of inverses asks (0007: trust is per model instance and per copy of the bundle), and the builder only applies operations to trees its model made (`parse()`, `fromJSON()`, `emptyTree()`, `apply()`).
- **Every change is an operation** through `apply()`; typing in a text block is a `setText` from the editor's `kmInput`, which changes the tree without drawing the builder again. The builder keeps a history (below). It has no undo of its own: KM-32b builds it.
- **Opaque blocks** are shown as text in an "Unknown block" box, never as markup; they can be moved, duplicated and deleted, not edited nor transformed.

### History

Each change is an entry `{ before, tree, operations, inverse, merge }`: the tree before it and the tree it gave, the operations, and the inverse list `apply()` returned, untouched. Undo by snapshot gives back `before` (0007's recommendation: the tree itself, which the keyed render draws cheaply, and no check); the inverse is applied whole, by the builder's one model, to `tree`, where the model trusts it.

The steps of typing in one block are one entry, so that it holds two texts of the block however long the run: each step with the same `merge` key (`text:<id>`) replaces the entry's `tree` and `operations` (its last `setText`, which gives `tree` from `before`), and keeps its `before` and its `inverse` (the first step's). Concatenating the inverse lists of the steps, newest first, would keep them all trusted (0007), but it keeps one `setText` with the whole text of the block per keystroke: typing 2,000 characters in a block of 10,000 would hold 2,000 strings of 10,000 characters, each step copying the lists before it. The first step's inverse is still the list `apply()` returned; applied to the tree after the run, a state the model did not record for it, it is checked as any operation, which a `setText` passes in any tree the builder shows. Undo by snapshot needs no check at all. A step after another change (a move between two runs of typing in a block) starts a new entry.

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
- **Enter at the end of a text block** does not make a new block: in each text type Enter splits a paragraph of the text (a block can hold several), and taking Enter at the end of the last paragraph would mean reading the editor's selection and its type's structure. The "/" menu and the keys that split and join blocks are KM-32b.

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
- Renderers are pure functions of the block; the settings of a block (its attributes) are edited in the settings panel of KM-32b, through `setAttrs`, not by the renderer.
- KM-33 sets the renderers of its blocks there. Whether block types written outside k-meleon get a public way to set theirs (and in what shape: functions of the vdom tie them to Stencil) is decided with KM-34.

The alternatives were: a `render` function on the block type (it would put code of the component in the model, which `k-meleon/blocks` keeps free of the DOM and of Stencil, and in values read by a server); a custom element per block type (`<km-block-image>`: an element per block costs a component each, and the builder would have to pass the block and get back the changes through properties and events); and slots filled by the page (the page would have to follow every change of the tree). An internal table of functions keeps the model data only, costs nothing, and can become public once KM-33 and KM-34 have used it.

## Consequences

- The builder is keyed by block id in each list: an operation draws it again, and Stencil keeps every block's element and editor (its content, selection and undo history), also through a reorder within a list; typing draws nothing. Stencil's keys are per parent, so a block moved to another container ("Move to…") is drawn anew there, with a new editor whose own undo history starts with the move: moving the element across lists by hand would put the DOM apart from what Stencil drew. KM-32b's global undo is what undoes across blocks. Opening 200 text blocks takes about 0.2 s, 1,000 about 1.3 s, each with a live editor (the component readme, "Performance"); virtualization is not needed for now.
- The custom elements build (`k-meleon/components/*.js`) defines `ds-sortable` with the builder. Stencil writes a module for every component of the dot-stash collection there; the build removes those nothing imports (`scripts/prune-components.mjs`), and the lazy build defines only `ds-sortable` (`excludeUnusedDependencies`).
- The French texts of the builder are in `k-meleon/labels/fr`, its keys prefixed with `block` so that one table translates the builder, its editors and their toolbars.

## Open questions

1. **Renderers for block types written outside k-meleon.** Recommendation: decide with KM-34, once KM-33's renderers show what a renderer needs; until then the table stays internal.
2. **Enter and Backspace across blocks.** Recommendation: KM-32b, with the "/" menu: Enter at the end of the last paragraph of a text block, in the types whose blocks do not flow with Enter, makes a paragraph after it; Backspace at the start joins two text blocks of the same text type.

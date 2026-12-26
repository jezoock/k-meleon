# 0010. Block types written outside k-meleon

- Status: Accepted
- Date: 2026-12-25
- Task: KM-34 (V3)

## Context

ADR 0007 announces a public `registerBlockType()` over the registry of the page and asks other names than those of k-meleon for a namespace. ADR 0008 (open question 1) and ADR 0009 (open question 2) left to this task how a block type written outside k-meleon is drawn, in the builder and in the static HTML. Until now it was a `<div>` around its text or its blocks, and a leaf of it was a label in the builder and nothing in the HTML. This record settles both questions, and amends 0008 ("Renderers") where it kept a `render` off the block type.

## Decision

### Registration

`registerBlockType(type)` of `k-meleon/blocks` checks the definition as `defineBlockType()` does, then registers it in the registry of the page. It refuses, with a `BlockTypeDefinitionError`, a name without a namespace (so every base name) and a name already registered, even with the same object: two types under one name are a mistake that shows at once rather than by what loads last. A page that means to replace a base type keeps `getBlockTypeRegistry().register()` (ADR 0009: its type then gets nothing of the base one).

_Rejected: replacing silently, as `registerTextType()` does_ (a value holds the attributes and children of its block types: another type under the name loses them) and _exporting it from `k-meleon` too_ (all that a type needs is in `k-meleon/blocks`, and the root would carry the block model for one function).

**No lazy loader.** A block type is a small object, and reading a value needs it: an unknown type is an opaque block, which keeps its source. A loader would make reading asynchronous, and the builder's `value` with it. What is heavy, the text types of text blocks, is already lazy.

**A type registered after the builder.** `registerBlockType()` tells the builders on the page (through a list on `globalThis`: the bundle of the page is another than the builder's). Their menus read the registry as they open. A builder with nothing to undo or redo also reads its value again: the unknown blocks of the type become blocks, the `value` stays the same string, the other blocks, their ids, editors and focus stay. A builder the user has changed keeps its unknown blocks until another value is set: its history holds trees read without the type, and undo would bring the unknown blocks back. _Rejected: rewriting the trees of the history_ (a second way to change a tree, beside the operations) and _reading again in every builder_ (it drops the history). `register()` of the registry itself tells nobody.

### Rendering is data, on the block type

```ts
render?: {
  html?({ attrs, content?, inline? }): BlockHtml;   // static HTML
  preview?({ attrs }): BlockHtml;                    // builder: a leaf's body, or above a container's blocks
  classes?({ attrs }): readonly string[];            // builder: classes on the element of the block
  orientation?: 'vertical' | 'horizontal';           // builder: a container's blocks
}
```

`BlockHtml` is a plain structure, `{ tag, attrs?, children? }`, texts, numbers and lists of them: never a string of markup. `content` and `inline` are placeholders for what the block holds.

It is an optional member of the definition: pure functions of the attributes, without the DOM or Stencil, so `k-meleon/blocks` stays what it was. One object gives the server and the page the same HTML, and one call registers it. ADR 0008 rejected a `render` on the type as code of the component in the model: this one is not of the component, it is a description the component reads.

_Rejected:_

- _A separate `registerBlockRenderer()`_: a second table on `globalThis`, a second call that a server or a page forgets, and two names to keep in step.
- _Functions returning Stencil vnodes_ (the internal renderers): they tie a type to Stencil and to the structure of the builder, and do nothing on a server.
- _A custom element per block type_, and _slots filled by the page_: as in 0008.
- _A `toHTML()` string_: each type would be an injection to audit (ADR 0009).
- _Settings of the keys_ on the type: the one behaviour a container needs, being left, holds for all of them (below).

### What a renderer returns is checked

The function is the page's code, trusted; what it renders is made of untrusted values, and it may be wrong.

- Its attributes are read again against the type: every one declared, with an allowed value or the default, also for a tree made by hand.
- Its result is copied within bounds (1,000 nodes, 32 levels, 1,000,000 characters of texts and attributes, per block), each property read once.
- The copy goes to the one writer of the static HTML (0009): allow-listed elements and attributes, checked URLs, everything escaped. The builder makes elements of the same structure through the same filter, never through `innerHTML`; there a link, a `<details>` and a `<summary>` are plain elements, so a preview does nothing.
- What a block holds is written once, however many times its placeholder is there: else each level of nesting would double the output.
- **A renderer that fails** (throws, returns something else, passes a bound, or gives no place to what the block holds) is set aside for that block: the block is written as one of a type without renderers, and listed in `losses` (`fallback: 'generic'`; a leaf as any leaf left out). The builder shows the label of the type, and warns once. No content is lost by a renderer.
- Classes are plain tokens outside the namespaces of k-meleon and dot-stash (`km-`, `ds-`, `--`): on the element of a block, in the preview and in the static HTML, where the page loads the same stylesheet. An untrusted value put in a class could otherwise lay the block over the page or pass for a part of the builder. `classes()` returns a list.

### Keys and focus

A container of a page behaves as a quote where that loses nothing. A new one takes the focus in its first text, else on itself. Enter in its empty last block leaves it (a paragraph, else the first text type offered, after the container) when it keeps another block: with one, the container would be replaced, and its attributes with it unseen. Where it cannot be left (its `min`, or nothing may follow it), Enter adds a block, and so it now does in a list or a quote that cannot be left. Backspace in its only block, empty, turns it into a paragraph, as for a quote, when its attributes say nothing (all their defaults); one with a title or a tone is kept, and only the focus moves (KM-44).

The base blocks keep their internal renderers: theirs need the upload of an image, keys and columns, which the public shape does not have.

## Consequences

- A type of a page can look like itself in the builder and in the HTML with a definition of a few lines ([the callout](../../examples/blocks/callout.ts), [guide](../guides/block-types.md)).
- A renderer gets attributes only: not the number of children, the language of the builder, nor the other blocks. A preview cannot translate a text of its own.
- The values of an enumeration are labelled in the settings by `labels`, as attribute names are: `<type>.<attribute>.<value>`, else `<attribute>.<value>`, else the value (KM-44). Nothing is added to the definition of a type.
- A server registers the types too, or the values keep them as unknown blocks, and its HTML leaves them out.

## Open questions

1. **Translated previews.** Enumeration values are translated (above); a text of its own in a preview is not. Recommendation: wait for a need.

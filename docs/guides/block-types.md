# Writing a block type

A _block type_ tells the block builder about a kind of block: what it holds, its attributes, where it may go, and how it is drawn. It is data and a few pure functions: you write no component. The whole API is in `k-meleon/blocks`, which imports nothing and runs in Node, so one module serves your page and your server. The decisions are in [ADR 0007](../adr/0007-block-model.md) (the model) and [ADR 0010](../adr/0010-custom-block-types.md) (types of your own).

The example is [a callout](../../examples/blocks/callout.ts), an "encadré" with a tone and a title, with [its stylesheet](../../examples/blocks/callout.css) and [tests](../../examples/blocks/callout.spec.ts). The [block builder page](../../site/blocks) of the website uses it.

- [Defining a type](#defining-a-type)
- [Registering it](#registering-it)
- [Drawing it](#drawing-it)
- [What your server must check](#what-your-server-must-check)
- [In the builder, with a type of your own](#in-the-builder-with-a-type-of-your-own)
- [A page with script tags](#a-page-with-script-tags)
- [The callout, whole](#the-callout-whole)

## Defining a type

```ts
import { defineBlockType } from 'k-meleon/blocks';

export const stat = defineBlockType({
  name: 'acme/stat',
  label: 'Statistic',
  attrs: { value: { type: 'number', default: 0 }, unit: { type: 'string', format: 'line', default: '' } },
});
```

`defineBlockType()` checks the whole definition and throws a `BlockTypeDefinitionError` that lists every problem.

| Property      | What it is                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------ |
| `name`        | Kebab-case with your namespace: `acme/stat`. It is written in every value: choose it once. |
| `label`       | The name in the menus, in English.                                                         |
| `description` | An optional sentence about it.                                                             |
| `attrs`       | Its attributes (below).                                                                    |
| `text`        | A text block: `{ defaultType, types? }`.                                                   |
| `container`   | A container: `{ types?, groups?, min?, max? }`.                                            |
| `groups`      | The groups it belongs to, which containers name. Default `['content']`.                    |
| `parents`     | The containers it may be in; `root` is the top level. Default: anywhere that takes it.     |
| `render`      | How it is drawn ([below](#drawing-it)).                                                    |

**The kinds.** A type with `text` is one text, edited by its own `<km-editor>`; one with `container` holds blocks; one with neither is a leaf, attributes only.

**Attributes** are `AttrSpec`s, as in [text types](custom-text-types.md): a `type` (`string`, `number`, `boolean`, `json`), a `default` (without one the attribute is required), `values` (an enumeration, shown as a list in the settings) and, for strings, a `format`: `url` (no `javascript:` or `data:`), `token` (one word, safe in a class) or `line` (one line). Give every string a format when you can. `textType` is not a name for one. The settings panel of the builder has a field for each, so you write no form.

**Where it goes.** A container takes the block types it names (`types`) and those of its `groups`; a block with `parents` only goes in those. `min` and `max` bound the children, and a new block is filled with `min` blocks of its first type.

```ts
container: { types: ['paragraph', 'heading', 'list'], min: 1 } // texts only
container: { groups: ['content'] }                             // any content
parents: ['acme/slides']                                       // only in that container
```

**Text types.** `text: { defaultType: 'markdown', types: ['markdown', 'plain'] }`: a new block is Markdown, and the settings offer both. The text types must be registered (`registerTextType()`), as for any editor.

**Labels.** `label` is the English name. To translate, give `labels` to the builder: `blockType.<name>` for the label of a type, `<name>.<attribute>` (or the attribute's name alone) for a setting. The values of an enumeration (`values`) are labelled the same way, `<name>.<attribute>.<value>` for your type, else `<attribute>.<value>` for every type with that attribute; without a label, a value shows as it is. Give them in the labels of your type, so that a host gets them with the rest.

```js
import fr from 'k-meleon/labels/fr';

builder.labels = { ...fr, 'blockType.acme/stat': 'Statistique', 'acme/stat.value': 'Valeur', 'acme/stat.unit': 'Unité' };
// An attribute with `values: ['up', 'down']`: 'acme/stat.trend.up': 'En hausse', 'acme/stat.trend.down': 'En baisse'.
```

## Registering it

```ts
import { registerBlockType } from 'k-meleon/blocks';

registerBlockType(stat); // every <km-block-builder> of the page, and renderBlocksToHtml()
```

- The name needs a namespace: names without one are the blocks of k-meleon (`paragraph`, `image`…). A name already registered is refused too. Both are a `BlockTypeDefinitionError`. `getBlockTypeRegistry().has(name)` says whether a name is taken.
- To replace a base block on purpose, `getBlockTypeRegistry().register(…)` does it; your type then has nothing of the base one ([The block format](../blocks.md#the-base-block-types)).
- There is no lazy loader: reading a value needs its types.
- Register before you set a value, when you can. **A value read without a type keeps its blocks as they are**: each is shown as an "Unknown block", with its source, and written back unchanged. When the type is registered afterwards, a builder the user has not changed reads them as blocks, with the same `value`. A builder with changes offers the type in its menus, and reads those blocks once another value is set.

## Drawing it

Without `render`, a text or container block is a `<div class="km-block-acme-stat">` around its text or blocks, and a leaf shows its label in the builder and is left out of the HTML. `render` says more, with **data**: an element is `{ tag, attrs?, children? }`, a string is a text. Never markup: a string holding `<b>` shows `<b>`.

```ts
render: {
  html: ({ attrs }) => ({
    tag: 'p',
    attrs: { class: 'stat' },
    children: [{ tag: 'strong', children: [String(attrs.value)] }, ' ', String(attrs.unit)],
  }),
  preview: ({ attrs }) => ({ tag: 'p', children: [`${attrs.value} ${attrs.unit}`] }),
  classes: () => ['stat'],
}
```

**Static HTML** (`render.html`, used by `renderBlocksToHtml()`):

- `content` is what a container holds, or the text of a text block as blocks (`<p>`, lists…). Put it where it goes, among `children`. It is a placeholder: it is written once, and you cannot look into it. It is `undefined` when there is nothing.
- `inline` is the text of a text block as inline content, for an element that holds text only: `{ tag: 'h3', children: [inline] }`.
- A block that holds something and whose renderer places neither is drawn as if it had no renderer.

**In the builder:**

- `preview` is inert: the body of a leaf, or what a container shows above its blocks. When it returns nothing, the label of the type shows. A text block has its editor, and no preview.
- `classes` (a list) go on the element of the block, so your stylesheet can reach it: `.km-block-builder__block.stat > .km-block-builder__body`. Classes that start with `km-`, `ds-` or `--` are those of k-meleon and dot-stash: they are dropped, here, in the preview and in the static HTML. Use your own prefix.
- `orientation: 'horizontal'` puts a container's blocks side by side.
- The attributes are edited in the settings panel, one change of the history each. Undo and redo need nothing from you.

**What is written.** The same allow-list for both: structural and inline elements (`div`, `p`, `aside`, `section`, `figure`, lists, tables, `a`, `img`…), with `class`, and `href` and `title` on a link, `src`, `alt`, `title`, `width` and `height` on an image, `start` on an ordered list. URLs are checked, texts and attributes escaped. There is no `style`, no `id`, no `data-*`, no event handler, no `script` or `svg`: an element that is not allowed leaves what it holds.

**When a renderer fails** (it throws, returns something else, more than 1,000 nodes, 32 levels or a million characters, or loses what the block holds), that block is drawn without it, and the rest of the page is written. `losses` lists it: `{ kind: 'block', name, count, fallback: 'generic' }` for a text or container block, written in its `<div>`; a leaf is left out as any leaf without `html` (no `fallback`, or `'text'` with `unknown: 'text'`). Keep the functions pure and quick: they run for each block, at each drawing.

## In the builder, with a type of your own

- **A new block takes the focus** in its first text, when its first block is one (a new callout: its paragraph).
- **Enter in the middle** of a text block of yours splits it in two blocks of your type, with its attributes, where the builder offers the type and the rules take another one there.
- **Backspace** in the only block of your container, empty, turns the container into a paragraph when its attributes are all their defaults; with a title or a tone of its own it stays.
- **Enter** in the empty last block of your container leaves it: a paragraph after the container. Not when it is its only block (the container, its title and its tone would go), nor when the container would go under its `min` or nothing may follow it: Enter then adds a block, as anywhere.
- **Registered late.** A builder whose value was not changed reads the unknown blocks at once. One with a history does not, and assigning the same `value` again does nothing: `await builder.setDocument(await builder.getDocument())` reads them (it starts a new history). Menus that are open are refreshed.

## A page with script tags

Without a bundler, import `registerBlockType` from the module of the block model, in a module script; it shares the registry of the page with the components:

```html
<script type="module" src="https://your.host/k-meleon/dist/k-meleon/k-meleon.esm.js"></script>
<script type="module">
  import { registerBlockType } from 'https://your.host/k-meleon/dist/blocks/index.js';

  registerBlockType({ name: 'acme/note', label: 'Note', text: { defaultType: 'plain' } });
</script>
```

## What your server must check

A posted value is whatever the client chose to send. On the server, register the same types, then:

```ts
import { createBlockModel, createBlockTypeRegistry, registerBaseBlockTypes, renderBlocksToHtml } from 'k-meleon/blocks';
import { callout } from './blocks/callout.js';

const registry = createBlockTypeRegistry();
registry.register(callout);
registerBaseBlockTypes(registry);
const { tree, losses } = createBlockModel({ registry }).parse(posted);
const { html } = await renderBlocksToHtml(posted, { registry, textTypes });
```

- **Bound the size** of what you accept.
- **Look at what was read.** Reading never fails: `losses` lists attributes that were refused, and a block the model could not read is in the tree as `kind: 'opaque'` (an unknown type, a block where it may not be). Refuse those you do not want, and the block types you do not offer: `allowed-blocks` bounds the menus of the builder, not the values.
- **Write the HTML yourself**, from the value you store. Never store HTML a client posts.
- **Your own rules** are yours: that a `url` is of your domain, that a required title is not blank. The attribute formats check shapes, not meaning.
- Check uploaded files ([Integration](../integration.md#the-block-builder)).

## The callout, whole

A container of texts with a `tone` (`info`, `warning`, `danger`) and a `title`, written `<aside class="acme-callout acme-callout--danger">`. This is [examples/blocks/callout.ts](../../examples/blocks/callout.ts):

```ts
import { defineBlockType } from 'k-meleon/blocks';

const classes = (tone: unknown): string[] => ['acme-callout', `acme-callout--${tone}`];
const heading = (title: unknown) => Boolean(title) && { tag: 'p', attrs: { class: 'acme-callout__title' }, children: [String(title)] };

export const callout = defineBlockType({
  name: 'acme/callout',
  label: 'Callout',
  description: 'A boxed note, warning or danger',
  attrs: {
    tone: { type: 'string', values: ['info', 'warning', 'danger'], default: 'info' },
    title: { type: 'string', format: 'line', default: '' },
  },
  container: { types: ['paragraph', 'heading', 'list'], min: 1 },
  render: {
    html: ({ attrs, content }) => ({
      tag: 'aside',
      attrs: { class: classes(attrs.tone).join(' ') },
      children: [heading(attrs.title), content],
    }),
    preview: ({ attrs }) => heading(attrs.title),
    classes: ({ attrs }) => classes(attrs.tone),
  },
});

export const calloutLabelsFr = {
  'blockType.acme/callout': 'Encadré',
  'acme/callout.tone': 'Ton',
  'acme/callout.title': 'Titre',
  'acme/callout.tone.info': 'Information',
  'acme/callout.tone.warning': 'Avertissement',
  'acme/callout.tone.danger': 'Danger',
};
```

```js
import { registerBlockType } from 'k-meleon/blocks';
import { callout } from './callout.js';
import './callout.css';

registerBlockType(callout);
```

The stylesheet serves both the builder, where the classes are on the element of the block, and the page:

```css
aside.acme-callout,
.km-block-builder__block.acme-callout > .km-block-builder__body {
  border-inline-start: 0.25rem solid var(--acme-callout-color, #2563eb);
  padding-inline-start: 0.75rem;
}

.acme-callout--warning {
  --acme-callout-color: #b45309;
}

.acme-callout--danger {
  --acme-callout-color: #b91c1c;
}

.acme-callout__title {
  font-weight: 600;
}
```

Its value:

```html
<!-- km:acme/callout {"tone":"danger","title":"Stop"} -->
<!-- km:paragraph -->
Take care.
<!-- /km:paragraph -->
<!-- /km:acme/callout -->
```

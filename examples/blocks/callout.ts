// A callout ("encadré" in French): a box of texts with a tone and an optional title. An example of a block type of your own:
// a container, two attributes, and how it is drawn, in the static HTML and in the builder, as data (no markup string, no
// DOM, no framework), so that the same module serves the page and the server that stores its values. Register it once:
//
//   import { registerBlockType } from 'k-meleon/blocks';
//   registerBlockType(callout);
//
// Its stylesheet is callout.css. Guide: docs/guides/block-types.md

import { defineBlockType } from 'k-meleon/blocks';

/** The class of the box, the same in the static HTML and on the block in the builder: one stylesheet for both. */
const classes = (tone: unknown): string[] => ['acme-callout', `acme-callout--${tone}`];

/** The title, when there is one: a text, whatever it holds. */
const heading = (title: unknown) => Boolean(title) && { tag: 'p', attrs: { class: 'acme-callout__title' }, children: [String(title)] };

export const callout = defineBlockType({
  name: 'acme/callout',
  label: 'Callout',
  description: 'A boxed note, warning or danger',
  attrs: {
    // An enumeration: the settings show a list, and no other value reaches a block.
    tone: { type: 'string', values: ['info', 'warning', 'danger'], default: 'info' },
    // One line, without control characters.
    title: { type: 'string', format: 'line', default: '' },
  },
  // Texts only: no image, no columns, no callout in a callout. A new one starts with a paragraph (`min`).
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

/** The French texts of the type, to merge into the `labels` of the builder: `{ ...fr, ...calloutLabelsFr }`. */
export const calloutLabelsFr = {
  'blockType.acme/callout': 'Encadré',
  'acme/callout.tone': 'Ton',
  'acme/callout.title': 'Titre',
  // The values of the tone, as the settings list them.
  'acme/callout.tone.info': 'Information',
  'acme/callout.tone.warning': 'Avertissement',
  'acme/callout.tone.danger': 'Danger',
};

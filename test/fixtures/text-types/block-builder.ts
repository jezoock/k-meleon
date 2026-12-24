// The HTML serialization of a block-builder document (V3), as a syntax: the HTML subset, each block wrapped in comment
// delimiters with its attributes as JSON, as WordPress Gutenberg does:
//
//   <!-- km:heading {"level":2} --><h2>Title</h2><!-- /km:heading -->
//   <!-- km:text {"textType":"markdown"} -->Some **Markdown**<!-- /km:text -->
//
// A `text` block holds a document of any text type, written in that type between its delimiters. This was the first
// idea of the block builder (KM-02). The builder has its own block model instead (src/core/blocks/, ADR 0007); this
// fixture stays as the test of the `comment` rule and of embedded documents, which a text type may use. Data only.

import type { TextType } from '../../../src/core';
import { html } from './html';

export const blockBuilder = {
  name: 'block-builder-html',
  label: 'Blocks (HTML)',
  mimeType: 'text/html',
  schema: {
    ...html.schema,
    blocks: {
      ...html.schema.blocks,
      text: {
        content: '',
        attrs: { textType: { type: 'string', default: 'plain' }, document: { type: 'json', default: null } },
        label: 'text',
      },
    },
  },
  syntax: {
    ...html.syntax,
    blocks: [
      { kind: 'comment', block: 'text', namespace: 'km', inner: { embed: { typeAttr: 'textType', documentAttr: 'document' } }, priority: 1 },
      { kind: 'comment', block: '*', namespace: 'km' },
      ...html.syntax.blocks,
    ],
  },
  labels: { ...html.labels, text: 'Text' },
} satisfies TextType;

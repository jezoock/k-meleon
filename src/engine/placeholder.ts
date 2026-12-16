// The placeholder: a decoration on the empty default block, so that the view draws it (a `data-placeholder` attribute the
// stylesheet shows) without putting anything in the document. Decorations are not content: they are not in the value.

import type { Node, NodeType } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

/** The class of the empty block that shows the placeholder. */
export const PLACEHOLDER_CLASS = 'km-editor__placeholder';

/** Whether a document is empty: one block, the default one, with nothing in it. */
export const isEmptyDocument = (doc: Node, defaultBlock: NodeType): boolean =>
  doc.childCount === 1 && doc.firstChild !== null && doc.firstChild.type === defaultBlock && doc.firstChild.content.size === 0;

/** A plugin that decorates the empty block with the text `getText()` gives (nothing while it is empty or undefined). */
export const placeholderPlugin = (getText: () => string | undefined, defaultBlock: NodeType): Plugin =>
  new Plugin({
    props: {
      decorations: ({ doc }) => {
        const text = getText();
        if (!text || !isEmptyDocument(doc, defaultBlock) || !doc.firstChild) return null;
        return DecorationSet.create(doc, [Decoration.node(0, doc.firstChild.nodeSize, { 'class': PLACEHOLDER_CLASS, 'data-placeholder': text })]);
      },
    },
  });

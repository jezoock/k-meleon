// Converting a document to another text type (`convertTo()`): the document of the source type mapped into the schema of the
// target (docs/adr/0002-document-model-and-value.md), and what it cost.

import type { ContentLoss, KmDocument, TextType } from '../core';
import { mergeLosses, prepareConversion } from '../core/conversion';
import { fromEngineDocument, toEngineDocument } from './document';
import { schemaOf } from './editor';

/** A document converted to a text type: the document the target holds, and what was lost to make it fit. */
export interface Conversion {
  document: KmDocument;
  losses: ContentLoss[];
}

/**
 * Maps a document of the `source` type into the schema of the `target` type. An unknown block becomes the default block of the
 * target, its text kept; an unknown mark is dropped; an unknown atom becomes its text; an attribute the target does not declare is
 * dropped. Nothing is changed: the result is a new document, and the losses are counted by kind and name.
 */
export const convertDocument = (source: TextType, target: TextType, document: KmDocument): Conversion => {
  const prepared = prepareConversion(source, target, document);
  const { node, losses } = toEngineDocument(schemaOf(target), prepared.document);
  return { document: fromEngineDocument(node), losses: mergeLosses(prepared.losses, losses) };
};

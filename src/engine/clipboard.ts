// The clipboard of a text type (`ClipboardSpec`): what copy writes as plain text, and which format paste reads, and as
// what. A paste that the type does not read as HTML inserts text only, whatever the clipboard holds.

import { Slice } from 'prosemirror-model';
import type { Fragment, Schema } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import type { ClipboardContent, KmDocument, TextType } from '../core';
import { defaultBlockOf, readValue, writeValue } from '../core/format';
import { toEngineDocument } from './document';

/** The default of a type without a clipboard spec: its rich content as HTML, else its text. */
const DEFAULT_READ: readonly { format: string; as: ClipboardContent }[] = [
  { format: 'text/html', as: 'html' },
  { format: 'text/plain', as: 'text' },
];

/** A slice of the content of a document, open as deep as it goes on both sides, so that it joins the text around it. */
const sliceOf = (schema: Schema, document: KmDocument): Slice => Slice.maxOpen(toEngineDocument(schema, document).node.content);

/** Text as a document: one default block per line. */
const textDocument = (type: TextType, text: string): KmDocument => {
  const block = defaultBlockOf(type);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return { type: 'doc', content: lines.map(line => (line ? { type: block, content: [{ type: 'text', text: line }] } : { type: block })) };
};

/** What a paste of some content inserts: a document, or `undefined` to let the engine read it (HTML). */
const pasted = (type: TextType, content: ClipboardContent, data: string): KmDocument | undefined => {
  if (content === 'html') return undefined;
  if (content === 'source') return readValue(type, data);
  // 'text', and another type's syntax (not read yet: as text).
  return textDocument(type, data);
};

/** The plugin of a text type's clipboard. */
export const clipboardPlugin = (type: TextType, schema: Schema): Plugin => {
  const read = type.clipboard?.read ?? DEFAULT_READ;
  const readsHtml = read.some(entry => entry.as === 'html');
  const writeText = type.clipboard?.write?.['text/plain'] ?? 'text';

  return new Plugin({
    props: {
      handlePaste(view, event, slice) {
        const data = event.clipboardData;
        let document: KmDocument | undefined;
        const entry = data && read.find(({ format }) => data.types.includes(format));
        if (entry && data) {
          document = pasted(type, entry.as, data.getData(entry.format));
          if (!document) return false;
        } else if (readsHtml) {
          return false;
        } else {
          // None of the formats it reads: the text of what the engine read.
          document = textDocument(type, slice.content.textBetween(0, slice.content.size, '\n'));
        }
        view.dispatch(view.state.tr.replaceSelection(sliceOf(schema, document)).scrollIntoView().setMeta('uiEvent', 'paste'));
        return true;
      },
      // Copy and cut: the plain text of the selection, as the type writes it.
      clipboardTextSerializer(slice) {
        const document: KmDocument = { type: 'doc', content: fragmentJSON(slice.content) };
        if (writeText === 'source') return writeValue(type, document);
        return slice.content.textBetween(0, slice.content.size, '\n');
      },
    },
  });
};

const fragmentJSON = (fragment: Fragment): KmDocument['content'] => (fragment.toJSON() as KmDocument['content'] | null) ?? [];

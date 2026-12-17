// The clipboard of a text type (`ClipboardSpec`): what copy writes as plain text, and which format paste reads, and as
// what. A paste that the type does not read as HTML inserts text only, whatever the clipboard holds.

import { Fragment, Slice } from 'prosemirror-model';
import type { Schema } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import type { ClipboardContent, KmDocument, TextType } from '../core';
import { defaultBlockOf, readValue, writeValue } from '../core/format';
import { SyntaxDefinitionError } from '../core/syntax/errors';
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

/**
 * What reading or writing with a type gives, or `undefined` when the engine cannot honour its syntax (another type's,
 * broken): the clipboard then goes on with text, rather than make the paste or the copy throw.
 */
const withoutBrokenSyntax = <T>(run: () => T): T | undefined => {
  try {
    return run();
  } catch (error) {
    if (error instanceof SyntaxDefinitionError) return undefined;
    throw error;
  }
};

/** What a paste of some content inserts: a document, or `undefined` to let the engine read it (HTML). */
const pasted = (type: TextType, content: ClipboardContent, data: string, resolveType: ResolveType): KmDocument | undefined => {
  if (content === 'html') return undefined;
  if (content === 'source') return withoutBrokenSyntax(() => readValue(type, data, { resolveType })) ?? textDocument(type, data);
  // Another type's syntax: read with that type (what this one does not allow is dropped later); unknown, as text.
  const other = content === 'text' ? undefined : resolveType?.(content);
  if (other) return withoutBrokenSyntax(() => readValue(other, data, { resolveType })) ?? textDocument(type, data);
  return textDocument(type, data);
};

/** Finds a registered text type by name (for the content of another type's syntax, and embedded documents). */
export type ResolveType = ((name: string) => TextType | undefined) | undefined;

/** The plugin of a text type's clipboard. */
export const clipboardPlugin = (type: TextType, schema: Schema, resolveType?: ResolveType): Plugin => {
  const read = type.clipboard?.read ?? DEFAULT_READ;
  const readsHtml = read.some(entry => entry.as === 'html');
  const writeText = type.clipboard?.write?.['text/plain'] ?? 'text';
  // How plain text is read: as the type says for text/plain, else as text.
  const plainText = read.find(entry => entry.format === 'text/plain')?.as ?? 'text';
  const readPlainText = (text: string): KmDocument => pasted(type, plainText, text, resolveType) ?? textDocument(type, text);

  return new Plugin({
    props: {
      handlePaste(view, event, slice) {
        const data = event.clipboardData;
        let document: KmDocument | undefined;
        const entry = data && read.find(({ format }) => data.types.includes(format));
        if (entry && data) {
          const text = data.getData(entry.format);
          document = entry.format === 'text/plain' ? readPlainText(text) : pasted(type, entry.as, text, resolveType);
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
      // Plain text that the engine reads itself (a drop, a paste without clipboard data): as a paste of text/plain reads
      // it, so that both keep the lines. In a `code` block, the text as it is.
      clipboardTextParser(text, $context) {
        if ($context.parent.type.spec.code) return text ? new Slice(Fragment.from(schema.text(text)), 0, 0) : Slice.empty;
        return sliceOf(schema, readPlainText(text));
      },
      // Copy and cut: the plain text of the selection, as the type writes it.
      clipboardTextSerializer(slice) {
        const document: KmDocument = { type: 'doc', content: fragmentJSON(slice.content) };
        const other = writeText === 'source' ? type : writeText === 'text' || writeText === 'html' ? undefined : resolveType?.(writeText);
        const written = other && withoutBrokenSyntax(() => writeValue(other, document, { resolveType }));
        return written ?? slice.content.textBetween(0, slice.content.size, '\n');
      },
    },
  });
};

const fragmentJSON = (fragment: Fragment): KmDocument['content'] => (fragment.toJSON() as KmDocument['content'] | null) ?? [];

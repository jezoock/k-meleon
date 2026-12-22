// The clipboard of a text type (`ClipboardSpec`): what copy and cut write, by format (`write`: plain text as the type says, HTML
// from the rich view through the safety of the schema, src/engine/copy.ts), and which format paste reads, and as what. A paste
// that the type does not read as HTML inserts text only, whatever the clipboard holds.

import { Fragment, Slice } from 'prosemirror-model';
import type { Schema } from 'prosemirror-model';
import { Plugin, Selection, TextSelection } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { ClipboardContent, KmDocument, TextType } from '../core';
import { defaultBlockOf, readValue, writeValue } from '../core/format';
import { SyntaxDefinitionError } from '../core/syntax/errors';
import { isSafeUrl } from '../core/url';
import { clipboardSerializer } from './copy';
import { toEngineDocument } from './document';
import { cleanPastedHtml } from './paste';

/** The default of a type without a clipboard spec: its rich content as HTML, else its text. */
const DEFAULT_READ: readonly { format: string; as: ClipboardContent }[] = [
  { format: 'text/html', as: 'html' },
  { format: 'text/plain', as: 'text' },
];

/** What copy writes when the type says nothing: its plain text and the HTML of its rich view. */
const DEFAULT_WRITE: Readonly<Record<string, ClipboardContent>> = { 'text/plain': 'text', 'text/html': 'html' };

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

/** A URL that a paste makes a link of: one word that starts with a scheme, and is safe (`https://…`, `mailto:…`; not `javascript:`). */
const pastedUrl = (text: string): string | undefined => {
  const url = text.trim();
  return /^[a-z][a-z0-9+.-]*:\S+$/i.test(url) && isSafeUrl(url) ? url : undefined;
};

/** A URL pasted over selected text: the selection becomes a link (nothing is inserted), when the schema has links and the text can have them. */
const linkSelection = (state: EditorState, url: string): Transaction | undefined => {
  const { selection } = state;
  const link = state.schema.marks.link;
  if (!link || !(selection instanceof TextSelection) || selection.empty || !selection.$from.sameParent(selection.$to)) return undefined;
  if (!selection.$from.parent.type.allowsMarkType(link) || selection.$from.parent.type.spec.code) return undefined;
  if (!link.spec.attrs || !('href' in link.spec.attrs)) return undefined;
  try {
    return state.tr
      .removeMark(selection.from, selection.to, link)
      .addMark(selection.from, selection.to, link.create({ href: url }))
      .scrollIntoView()
      .setMeta('uiEvent', 'paste');
  } catch {
    // An attribute the mark does not take.
    return undefined;
  }
};

/** Whether a slice of a selection lies within one textblock: it is open on both sides of the only block it holds. */
const isWithinBlock = ({ content, openStart, openEnd }: Slice): boolean => openStart > 0 && openEnd > 0 && content.childCount === 1 && !!content.firstChild?.isTextblock;

/** The plugin of a text type's clipboard. */
export const clipboardPlugin = (type: TextType, schema: Schema, resolveType?: ResolveType): Plugin => {
  const read = type.clipboard?.read ?? DEFAULT_READ;
  const readsHtml = read.some(entry => entry.as === 'html');
  // The formats copy and cut write: those the type lists (and plain text, which every copy has), else the default.
  const write: Readonly<Record<string, ClipboardContent>> = { 'text/plain': 'text', ...(type.clipboard?.write ?? DEFAULT_WRITE) };
  const writeText = write['text/plain'];
  /** The selection as the syntax of a type writes it (`source`: this type, else the name of another one), `undefined` when it cannot. */
  const written = (content: ClipboardContent, slice: Slice): string | undefined => {
    const document: KmDocument = { type: 'doc', content: fragmentJSON(slice.content) };
    const other = content === 'source' ? type : content === 'text' || content === 'html' ? undefined : resolveType?.(content);
    return other && withoutBrokenSyntax(() => writeValue(other, document, { resolveType }));
  };
  const textOf = (slice: Slice) => slice.content.textBetween(0, slice.content.size, '\n');

  /**
   * Copy and cut, as ProseMirror does them, with the formats of the type: its HTML is not written unless the type asks for it
   * (the source view, `plain`, copy plain text only). `false` where the engine does what it does by default (no selection, no
   * clipboard data, a cut that cannot edit).
   */
  const copyOrCut = (view: EditorView, event: ClipboardEvent, cut: boolean): boolean => {
    const data = event.clipboardData;
    if (!data || view.state.selection.empty || (cut && !view.editable)) return false;
    const { dom, text, slice } = view.serializeForClipboard(view.state.selection.content());
    event.preventDefault();
    data.clearData();
    for (const [format, content] of Object.entries(write)) {
      if (format === 'text/plain') continue;
      const value = content === 'html' ? dom.innerHTML : content === 'text' ? textOf(slice) : written(content, slice);
      if (value !== undefined) data.setData(format, value);
    }
    data.setData('text/plain', text);
    if (cut) view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
    return true;
  };
  // How plain text is read: as the type says for text/plain, else as text.
  const plainText = read.find(entry => entry.format === 'text/plain')?.as ?? 'text';
  const readPlainText = (text: string): KmDocument => pasted(type, plainText, text, resolveType) ?? textDocument(type, text);

  /**
   * Puts a pasted document in. In a type whose blocks flow into one another (screenplay), blocks pasted into an empty one take
   * its place, so that they keep their types; one block of the default type is its text, which the empty block takes.
   */
  const insert = (state: EditorState, read: KmDocument, text: string): Transaction => {
    const { $from, empty } = state.selection;
    const intoEmpty = !!type.behaviors?.blockFlow && empty && $from.depth === 1 && !$from.parent.content.size;
    const { name } = $from.parent.type;
    const document = (intoEmpty && type.clipboard?.pasteIntoEmpty?.(read, { block: name, attrs: $from.parent.attrs, text })) || read;
    const content = document.content as KmDocument['content'];
    if (intoEmpty && (content.length > 1 || content[0]?.type !== defaultBlockOf(type))) {
      const tr = state.tr.replaceWith($from.before(), $from.after(), toEngineDocument(schema, document).node.content);
      return tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map($from.after())), -1));
    }
    return state.tr.replaceSelection(sliceOf(schema, document));
  };

  return new Plugin({
    props: {
      handleDOMEvents: {
        copy: (view, event) => copyOrCut(view, event as ClipboardEvent, false),
        cut: (view, event) => copyOrCut(view, event as ClipboardEvent, true),
      },
      clipboardSerializer: clipboardSerializer(schema),
      handlePaste(view, event, slice) {
        const data = event.clipboardData;
        const { selection } = view.state;
        // In a code block: the text as it is (never markup, never read as Markdown).
        if (selection.$from.parent.type.spec.code) {
          const raw = (data?.getData('text/plain') || slice.content.textBetween(0, slice.content.size, '\n')).replace(/\r\n?/g, '\n');
          view.dispatch(view.state.tr.insertText(raw).scrollIntoView().setMeta('uiEvent', 'paste'));
          return true;
        }
        // A URL over selected text: the text becomes a link.
        const url = data && pastedUrl(data.getData('text/plain'));
        const linked = url ? linkSelection(view.state, url) : undefined;
        if (linked) {
          view.dispatch(linked);
          return true;
        }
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
        view.dispatch(
          insert(view.state, document, data?.getData('text/plain') ?? '')
            .scrollIntoView()
            .setMeta('uiEvent', 'paste'),
        );
        return true;
      },
      // The HTML of a paste, cleaned before the schema reads it (src/engine/paste.ts).
      transformPastedHTML: cleanPastedHtml,
      // Plain text that the engine reads itself (a drop, a paste without clipboard data): as a paste of text/plain reads
      // it, so that both keep the lines. In a `code` block, the text as it is.
      clipboardTextParser(text, $context) {
        if ($context.parent.type.spec.code) return text ? new Slice(Fragment.from(schema.text(text)), 0, 0) : Slice.empty;
        return sliceOf(schema, readPlainText(text));
      },
      // Copy and cut: the plain text of the selection, as the type writes it.
      clipboardTextSerializer(slice) {
        if (type.clipboard?.plainWithinBlock && isWithinBlock(slice)) return textOf(slice);
        return written(writeText, slice) ?? textOf(slice);
      },
    },
  });
};

const fragmentJSON = (fragment: Fragment): KmDocument['content'] => (fragment.toJSON() as KmDocument['content'] | null) ?? [];

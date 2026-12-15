// Reading and writing the value of a text type: its codec where it implements a direction, else its declarative syntax.
// The syntax engine here is the first layer of the one KM-10 completes: the document as top-level blocks separated by the
// `blockSeparator`, text that no rule matches as text of the `defaultBlock`, line ends normalized on reading and written
// as the `whitespace` policy says. That is all the syntax of `plain`; a syntax with rules (or another feature this layer
// does not read yet) is refused with an error that says so, instead of being read wrongly.

import type { Attrs, JsonValue, KmDocument, KmElementNode, KmNode } from './document';
import type { Separator, SyntaxDefinition, Template } from './syntax';
import type { CodecContext, TextType } from './text-type';

/** A feature of a text type that this version of k-meleon does not implement yet (a syntax rule before KM-10). */
export class NotSupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotSupportedError';
  }
}

/**
 * The default block of a text type: the `defaultBlock` of its syntax (`paragraph` by default), or, for a type without a
 * syntax (a codec), the first block of its schema.
 */
export const defaultBlockOf = (type: TextType): string => (type.syntax ? (type.syntax.defaultBlock ?? 'paragraph') : (Object.keys(type.schema.blocks)[0] ?? 'paragraph'));

/** The written form of a separator, and the regular expression that reads it (every accepted form). */
const separatorForms = (separator: Separator = '\n'): { write: string; read: RegExp; terminates: boolean } => {
  if (typeof separator === 'string') return { write: separator, read: new RegExp(escapeRegExp(separator)), terminates: false };
  return { write: separator.write, read: new RegExp(separator.read ?? escapeRegExp(separator.write)), terminates: !!separator.terminates };
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The parts of a syntax this layer does not read nor write yet, by name: empty for a syntax it handles fully. */
const unsupportedParts = (syntax: SyntaxDefinition): string[] => {
  const parts: string[] = [];
  if (syntax.blocks?.length) parts.push('block rules');
  if (syntax.marks?.length) parts.push('mark rules');
  if (syntax.atoms?.length) parts.push('atom rules');
  if (syntax.document) parts.push('a document wrapper');
  if (syntax.escapes) parts.push('escapes');
  const { collapse, ignoreNewlines, softBreak } = syntax.whitespace ?? {};
  if (collapse || ignoreNewlines || softBreak === 'space') parts.push('this whitespace policy');
  return parts;
};

const assertSupported = (syntax: SyntaxDefinition) => {
  const parts = unsupportedParts(syntax);
  if (parts.length) throw new NotSupportedError(`The declarative syntax engine does not read nor write ${parts.join(', ')} yet.`);
};

/**
 * Fills the placeholders of a template with attributes (`'{label}'` → `'@Léa'`). A placeholder without a value is
 * written empty; any other brace is literal.
 */
export const fillTemplate = (template: Template, attrs: Attrs = {}): string =>
  template.replace(/\{([A-Za-z][\w-]*)\}/g, (_match, name: string) => {
    const value: JsonValue | undefined = attrs[name];
    return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  });

/** Reads a string with a syntax: one `defaultBlock` per item between separators. The empty string is one empty block. */
export const parseSyntax = (syntax: SyntaxDefinition, source: string): KmDocument => {
  assertSupported(syntax);
  const block = syntax.defaultBlock ?? 'paragraph';
  const separator = separatorForms(syntax.blockSeparator);
  // Reading accepts every line end (WhitespacePolicy.newline).
  let text = source.replace(/\r\n?/g, '\n');
  if (separator.terminates) text = text.replace(new RegExp(`(?:${separator.read.source})$`), '');
  const items = text.split(separator.read);
  return { type: 'doc', content: items.map(item => (item ? { type: block, content: [{ type: 'text', text: item }] } : { type: block })) };
};

/** The plain text of inline content: text, and inline atoms as their `text` template (nothing without one). */
const inlineText = (nodes: readonly KmNode[] | undefined, type: TextType): string =>
  (nodes ?? [])
    .map(node => {
      if (node.type === 'text') return (node as { text: string }).text;
      const atom = type.schema.atoms?.[node.type];
      if (atom) return atom.text === undefined ? '' : fillTemplate(atom.text, (node as KmElementNode).attrs);
      // An element that is not an atom of the schema: its text.
      return inlineText((node as KmElementNode).content, type);
    })
    .join('');

/** The textblocks of a list of blocks, in order: blocks holding blocks are flattened. */
const textblocks = (nodes: readonly KmNode[], type: TextType): KmElementNode[] =>
  nodes.flatMap(node => {
    const element = node as KmElementNode;
    const holdsBlocks = (element.content ?? []).some(child => child.type in type.schema.blocks);
    return holdsBlocks ? textblocks(element.content ?? [], type) : [element];
  });

/** Writes a document with a syntax: the text of each textblock, separators between them (and after the last, if terminating). */
export const serializeSyntax = (type: TextType, syntax: SyntaxDefinition, document: KmDocument): string => {
  assertSupported(syntax);
  const separator = separatorForms(syntax.blockSeparator);
  const newline = syntax.whitespace?.newline ?? '\n';
  const lines = textblocks(document.content, type).map(block => inlineText(block.content, type));
  let text = lines.join(separator.write);
  if (separator.terminates) text += separator.write;
  return newline === '\n' ? text : text.replace(/\n/g, newline);
};

/** The context of a codec of a type. */
const codecContext = (type: TextType, warn: (message: string) => void): CodecContext => ({
  textType: type,
  syntax: type.syntax && {
    parse: source => parseSyntax(type.syntax as SyntaxDefinition, source),
    serialize: document => serializeSyntax(type, type.syntax as SyntaxDefinition, document),
  },
  warn,
});

/** Reads a value of a text type into a document: its codec's `parse`, else its syntax. */
export const readValue = (type: TextType, source: string, warn: (message: string) => void = () => undefined): KmDocument => {
  if (type.codec?.parse) return type.codec.parse(source, codecContext(type, warn));
  return parseSyntax(type.syntax as SyntaxDefinition, source);
};

/** Writes a document as a value of a text type: its codec's `serialize`, else its syntax. */
export const writeValue = (type: TextType, document: KmDocument, warn: (message: string) => void = () => undefined): string => {
  if (type.codec?.serialize) return type.codec.serialize(document, codecContext(type, warn));
  return serializeSyntax(type, type.syntax as SyntaxDefinition, document);
};

// Reading and writing the value of a text type: its codec where it implements a direction, else its declarative syntax,
// read and written by the syntax engine (src/core/syntax/, KM-10).

import type { Attrs, JsonValue, KmDocument } from './document';
import type { SyntaxDefinition, Template } from './syntax';
import { SyntaxWriteCache, compileSyntax, readSyntax, writeSyntax, writeSyntaxCached } from './syntax/index';
import type { SyntaxOptions } from './syntax/index';

export { SyntaxWriteCache };
import type { CodecContext, TextType } from './text-type';
import { SchemaDefinitionError, hasPlaceholder, isDangerousTag, isTagName } from './render';
import { sanitizeDocument } from './sanitize';
import { checkInputRules } from './input-rules';

/**
 * The default block of a text type: the `defaultBlock` of its syntax (`paragraph` by default), or, for a type without a
 * syntax (a codec), the first block of its schema.
 */
export const defaultBlockOf = (type: TextType): string => (type.syntax ? (type.syntax.defaultBlock ?? 'paragraph') : (Object.keys(type.schema.blocks)[0] ?? 'paragraph'));

/**
 * Fills the placeholders of a template with attributes (`'{label}'` → `'@Léa'`). A placeholder without a value is
 * written empty; any other brace is literal.
 */
export const fillTemplate = (template: Template, attrs: Attrs = {}): string =>
  template.replace(/\{([A-Za-z][\w-]*)\}/g, (_match, name: string) => {
    const value: JsonValue | undefined = attrs[name];
    return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  });

/**
 * Checks that the syntax engine can honour the syntax of a type (it compiles it, once per type): throws a
 * `SyntaxDefinitionError` that names the type, the rule and the reason when it cannot. A type without a syntax passes.
 */
export const checkSyntax = (type: TextType): void => {
  if (type.syntax) compileSyntax(type, type.syntax);
};

/** The options of reading and writing a value. */
export interface ValueOptions extends SyntaxOptions {
  /** Reports content a codec could not read or write. */
  warn?: (message: string) => void;
}

/**
 * Reads a string with a syntax: the document the type's schema allows that the string stands for. Never throws on user
 * input; throws a `SyntaxDefinitionError` for a definition the engine cannot honour.
 */
export const parseSyntax = (type: TextType, syntax: SyntaxDefinition, source: string, options: SyntaxOptions = {}): KmDocument =>
  sanitizeDocument(type.schema, readSyntax(type, syntax, source, options));

/** Writes a document with a syntax, escaping what would read back as syntax. */
export const serializeSyntax = (type: TextType, syntax: SyntaxDefinition, document: KmDocument, options: SyntaxOptions = {}): string =>
  writeSyntax(type, syntax, document, options);

/** The context of a codec of a type. */
const codecContext = (type: TextType, options: ValueOptions): CodecContext => ({
  textType: type,
  syntax: type.syntax && {
    parse: source => parseSyntax(type, type.syntax as SyntaxDefinition, source, options),
    serialize: document => serializeSyntax(type, type.syntax as SyntaxDefinition, document, options),
  },
  warn: options.warn ?? (() => undefined),
});

/**
 * Reads a value of a text type into a document: its codec's `parse`, else its syntax. What the document holds in attributes
 * of `format: 'url'` is safe (`isSafeUrl()`): a link whose URL is not loses its mark, an image becomes its alt text.
 */
export const readValue = (type: TextType, source: string, options: ValueOptions = {}): KmDocument => {
  if (type.codec?.parse) return sanitizeDocument(type.schema, type.codec.parse(source, codecContext(type, options)));
  return parseSyntax(type, type.syntax ?? {}, source, options);
};

/** A node or mark whose fixed render tag a type may not use, and why. */
export interface RenderTagProblem {
  kind: 'block' | 'mark' | 'atom';
  name: string;
  reason: string;
}

/**
 * Every fixed tag of a `RenderSpec` that is not an element name, or is an element that runs code, loads a document or takes
 * input (`script`, `iframe`, `form`…). A tag filled from attributes is not known yet: the engine falls back to a `div` or
 * a `span` for one that is not on its list of safe elements.
 */
export const renderTagProblems = (type: TextType): RenderTagProblem[] => {
  const kinds = [
    ['block', type.schema.blocks],
    ['mark', type.schema.marks],
    ['atom', type.schema.atoms],
  ] as const;
  const problems: RenderTagProblem[] = [];
  for (const [kind, specs] of kinds) {
    for (const [name, spec] of Object.entries(specs ?? {})) {
      const tag = (spec as { render?: { tag?: string } } | undefined)?.render?.tag;
      if (typeof tag !== 'string' || hasPlaceholder(tag)) continue;
      // A fixed tag is a plain element name: ProseMirror reads `namespace name` (a space) as an element of that namespace.
      if (!isTagName(tag.trim().toLowerCase()) || tag !== tag.trim())
        problems.push({ kind, name, reason: `renders as <${tag.trim()}>, which is not an element name (no spaces, namespaces or other characters).` });
      else if (isDangerousTag(tag))
        problems.push({ kind, name, reason: `renders as <${tag.trim()}>, an element a text type may not render (scripts, frames, forms and the like).` });
    }
  }
  return problems;
};

/**
 * Checks that the schema of a type renders safely (`renderTagProblems()`) and that its input rules hold
 * (`checkInputRules()`). Throws a `SchemaDefinitionError` that names the type and the node, or the rule, for the first that does not.
 */
export const checkSchema = (type: TextType): void => {
  const [problem] = renderTagProblems(type);
  if (problem) throw new SchemaDefinitionError(type.name, `${problem.kind} "${problem.name}"`, problem.reason);
  checkInputRules(type);
};

/** Writes a document as a value of a text type: its codec's `serialize`, else its syntax. */
export const writeValue = (type: TextType, document: KmDocument, options: ValueOptions = {}): string => {
  if (type.codec?.serialize) return type.codec.serialize(document, codecContext(type, options));
  return serializeSyntax(type, type.syntax ?? {}, document, options);
};

/**
 * Writes a document as `writeValue()` does (the same string), writing again only the blocks that `cache` has not seen, by
 * object: for an editor, which writes its document after each edit and keeps the JSON of the blocks that did not change.
 * The cache is for one type; the blocks must not be changed once written.
 */
export const writeValueCached = (type: TextType, document: KmDocument, cache: SyntaxWriteCache, options: ValueOptions = {}): string => {
  if (type.codec?.serialize) return writeValue(type, document, options);
  return writeSyntaxCached(type, type.syntax ?? {}, document, cache) ?? writeValue(type, document, options);
};

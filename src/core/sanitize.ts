// Documents with attributes of a `format` (`AttrSpec`): what enters the editor must be safe. A URL (`'url'`) is checked with
// `isSafeUrl()`: a mark whose URL is not safe is dropped, its text kept; an atom is replaced by its text (an image: its alt
// text); a block gets the default of the attribute. A token (`'token'`) is cut to its first one, and a line (`'line'`) made one, else it takes its default.
// An entity that is not one (src/core/entity.ts: a kind, an id, a label that do not fit) is replaced by its text, as an unsafe atom.
// Used on what the readers of a type give (`readValue()`: syntax and codecs); the engine does the same for documents given
// to it (src/engine/document.ts).

import { attrSpecsOf, formatterOf, withFormats } from './attrs';
import { ENTITY, isEntity, normalizeEntity } from './entity';
import type { Attrs, JsonValue, KmDocument, KmElementNode, KmMark, KmNode, KmTextNode } from './document';
import type { AttrSpec, TextTypeSchema } from './schema';
import { isSafeUrl } from './url';

/** The URL attributes of a kind of node, by name. */
type UrlAttrs = ReadonlyMap<string, readonly string[]>;

/** The attribute specs of the nodes or marks that have a format that changes a value (a token, a line), by name. */
type FormattedAttrs = ReadonlyMap<string, Readonly<Record<string, AttrSpec>>>;

/** The attributes with a `format`, by node or mark name; `null` when the schema has none. */
interface FormatTable {
  blocks: UrlAttrs;
  marks: UrlAttrs;
  atoms: UrlAttrs;
  formatted: { blocks: FormattedAttrs; marks: FormattedAttrs; atoms: FormattedAttrs };
  /** Whether the schema has the standard `entity` atom, whose attributes are checked as one. */
  entity: boolean;
}

type Specs = Readonly<Record<string, { attrs?: Readonly<Record<string, AttrSpec>> }>> | undefined;

const urlNames = (specs: Specs): UrlAttrs =>
  new Map(
    Object.entries(specs ?? {})
      .map(([name, spec]) => [name, Object.entries(spec.attrs ?? {}).flatMap(([attr, attrSpec]) => (attrSpec.format === 'url' ? [attr] : []))] as const)
      .filter(([, attrs]) => attrs.length),
  );

const formattedSpecs = (kind: 'blocks' | 'marks' | 'atoms', specs: Specs): FormattedAttrs =>
  new Map(
    Object.entries(specs ?? {}).flatMap(([name, spec]) => {
      const attrs = attrSpecsOf(kind, name, spec.attrs);
      return attrs && Object.values(attrs).some(formatterOf) ? [[name, attrs] as const] : [];
    }),
  );

const tables = new WeakMap<TextTypeSchema, FormatTable | null>();

const formatTable = (schema: TextTypeSchema): FormatTable | null => {
  let table = tables.get(schema);
  if (table === undefined) {
    const found: FormatTable = {
      blocks: urlNames(schema.blocks),
      marks: urlNames(schema.marks),
      atoms: urlNames(schema.atoms),
      formatted: { blocks: formattedSpecs('blocks', schema.blocks), marks: formattedSpecs('marks', schema.marks), atoms: formattedSpecs('atoms', schema.atoms) },
      entity: !!schema.atoms && Object.prototype.hasOwnProperty.call(schema.atoms, ENTITY),
    };
    const sizes = [found.blocks, found.marks, found.atoms, found.formatted.blocks, found.formatted.marks, found.formatted.atoms].map(map => map.size);
    table = sizes.some(Boolean) || found.entity ? found : null;
    tables.set(schema, table);
  }
  return table;
};

/** The plain text of an atom: its `text` template filled with its attributes (an image's alt text). */
const atomText = (schema: TextTypeSchema, name: string, attrs: Attrs | undefined): string => {
  const template = schema.atoms?.[name]?.text;
  if (!template) return '';
  return template.replace(/\{([A-Za-z][\w-]*)\}/g, (_match, key: string) => {
    const value = attrs?.[key];
    return value === undefined || value === null || typeof value === 'object' ? '' : String(value);
  });
};

const unsafe = (attrs: Attrs | undefined, names: readonly string[]): boolean => names.some(name => attrs?.[name] !== undefined && attrs[name] !== null && !isSafeUrl(attrs[name]));

/** Whether the attributes of a node or mark, of the given kind and name, hold a URL that is not safe. */
export const hasUnsafeUrl = (schema: TextTypeSchema, kind: 'blocks' | 'marks' | 'atoms', name: string, attrs: Attrs | undefined): boolean => {
  const names = formatTable(schema)?.[kind].get(name);
  return !!names && unsafe(attrs, names);
};

/** What a document becomes: the same document, or a copy without what is not safe and with its tokens cut and its lines cleaned. */
export const sanitizeDocument = (schema: TextTypeSchema, document: KmDocument): KmDocument => {
  const table = formatTable(schema);
  if (!table) return document;

  const marksOf = (marks: KmMark[] | undefined): KmMark[] | undefined => {
    let changed = false;
    const kept = marks?.flatMap(mark => {
      if (unsafe(mark.attrs, table.marks.get(mark.type) ?? [])) {
        changed = true;
        return [];
      }
      const attrs = withFormats(table.formatted.marks.get(mark.type), mark.attrs);
      if (attrs === mark.attrs) return [mark];
      changed = true;
      return [{ ...mark, attrs }];
    });
    if (!changed) return marks;
    return kept?.length ? kept : undefined;
  };

  /** A node, or what replaces it (`null`: nothing). Unchanged nodes are returned as they are. */
  const node = (child: KmNode): KmNode | null => {
    if (child.type === 'text') {
      const text = child as KmTextNode;
      const marks = marksOf(text.marks);
      return marks === text.marks ? child : { type: 'text', text: text.text, ...(marks ? { marks } : {}) };
    }
    const given = child as KmElementNode;
    // An entity whose label is wrapped over lines is the entity with its label on one line, as every reader makes it.
    const normal = table.entity && given.type === ENTITY && given.attrs ? normalizeEntity(given.attrs) : given.attrs;
    const element: KmElementNode = normal === given.attrs ? given : { ...given, attrs: normal };
    const marks = marksOf(element.marks);
    const atomNames = table.atoms.get(element.type);
    if ((atomNames && unsafe(element.attrs, atomNames)) || (table.entity && element.type === ENTITY && !isEntity(element.attrs))) {
      const text = atomText(schema, element.type, element.attrs);
      return text ? { type: 'text', text, ...(marks ? { marks } : {}) } : null;
    }
    // Of a block or an atom: they share their names.
    let attrs = withFormats(table.formatted.blocks.get(element.type) ?? table.formatted.atoms.get(element.type), element.attrs);
    const blockNames = table.blocks.get(element.type);
    if (blockNames && unsafe(attrs, blockNames)) {
      const reset: Record<string, JsonValue> = { ...attrs };
      for (const name of blockNames) reset[name] = schema.blocks[element.type].attrs?.[name]?.default ?? '';
      attrs = reset;
    }
    const content = element.content ? many(element.content) : element.content;
    if (element === given && content === element.content && marks === element.marks && attrs === element.attrs) return child;
    const result: KmElementNode = { type: element.type };
    if (attrs) result.attrs = attrs;
    if (content) result.content = content;
    if (marks) result.marks = marks;
    return result;
  };

  /** Children, or a copy with what replaces them: the copy is made at the first child that changes (most do not). */
  const many = (children: readonly KmNode[]): KmNode[] => {
    let result: KmNode[] | undefined;
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      const replaced = node(child);
      if (replaced === child) {
        result?.push(child);
        continue;
      }
      result ??= children.slice(0, index);
      if (replaced) result.push(replaced);
    }
    return result ?? (children as KmNode[]);
  };

  const content = document.content ? many(document.content) : document.content;
  return content === document.content ? document : { ...document, content: content as KmDocument['content'] };
};

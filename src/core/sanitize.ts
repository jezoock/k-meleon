// Documents with attributes of `format: 'url'` (`AttrSpec`): what enters the editor must be safe (`isSafeUrl()`). A mark
// whose URL is not safe is dropped, its text kept; an atom is replaced by its text (an image: its alt text); a block gets the
// default of the attribute. Used where documents enter: the readers of the syntax, `setDocument()`, JSON.

import type { Attrs, JsonValue, KmDocument, KmElementNode, KmMark, KmNode, KmTextNode } from './document';
import type { AttrSpec, TextTypeSchema } from './schema';
import { isSafeUrl } from './url';

/** The URL attributes of a kind of node, by name. */
type UrlAttrs = ReadonlyMap<string, readonly string[]>;

/** The names of the attributes with `format: 'url'`, by node or mark name; empty when the schema has none. */
interface UrlTable {
  blocks: UrlAttrs;
  marks: UrlAttrs;
  atoms: UrlAttrs;
}

const urlNames = (specs: Readonly<Record<string, { attrs?: Readonly<Record<string, AttrSpec>> }>> | undefined): UrlAttrs =>
  new Map(
    Object.entries(specs ?? {})
      .map(([name, spec]) => [name, Object.entries(spec.attrs ?? {}).flatMap(([attr, attrSpec]) => (attrSpec.format === 'url' ? [attr] : []))] as const)
      .filter(([, attrs]) => attrs.length),
  );

const tables = new WeakMap<TextTypeSchema, UrlTable | null>();

const urlTable = (schema: TextTypeSchema): UrlTable | null => {
  let table = tables.get(schema);
  if (table === undefined) {
    const found = { blocks: urlNames(schema.blocks), marks: urlNames(schema.marks), atoms: urlNames(schema.atoms) };
    table = found.blocks.size || found.marks.size || found.atoms.size ? found : null;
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
  const names = urlTable(schema)?.[kind].get(name);
  return !!names && unsafe(attrs, names);
};

/** What a document becomes: the same document, or a copy without what is not safe. */
export const sanitizeDocument = (schema: TextTypeSchema, document: KmDocument): KmDocument => {
  const table = urlTable(schema);
  if (!table) return document;

  const marksOf = (marks: KmMark[] | undefined): KmMark[] | undefined => {
    if (!marks?.some(mark => unsafe(mark.attrs, table.marks.get(mark.type) ?? []))) return marks;
    const kept = marks.filter(mark => !unsafe(mark.attrs, table.marks.get(mark.type) ?? []));
    return kept.length ? kept : undefined;
  };

  /** A node, or what replaces it (`null`: nothing). Unchanged nodes are returned as they are. */
  const node = (child: KmNode): KmNode | null => {
    if (child.type === 'text') {
      const text = child as KmTextNode;
      const marks = marksOf(text.marks);
      return marks === text.marks ? child : { type: 'text', text: text.text, ...(marks ? { marks } : {}) };
    }
    const element = child as KmElementNode;
    const marks = marksOf(element.marks);
    const atomNames = table.atoms.get(element.type);
    if (atomNames && unsafe(element.attrs, atomNames)) {
      const text = atomText(schema, element.type, element.attrs);
      return text ? { type: 'text', text, ...(marks ? { marks } : {}) } : null;
    }
    let attrs = element.attrs;
    const blockNames = table.blocks.get(element.type);
    if (blockNames && unsafe(attrs, blockNames)) {
      const reset: Record<string, JsonValue> = { ...attrs };
      for (const name of blockNames) reset[name] = schema.blocks[element.type].attrs?.[name]?.default ?? '';
      attrs = reset;
    }
    const content = element.content ? many(element.content) : element.content;
    if (content === element.content && marks === element.marks && attrs === element.attrs) return child;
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

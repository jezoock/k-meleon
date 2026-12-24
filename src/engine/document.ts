// KmDocument ⇄ ProseMirror nodes. The JSON is shaped like ProseMirror's, so a valid document converts directly
// (`Node.fromJSON`, `toJSON`). A document that the schema does not allow is converted leniently: what does not fit is
// dropped, its text kept where it can be, and each loss is reported.

import { Fragment, Mark, Node, Schema } from 'prosemirror-model';
import type { MarkType, NodeType } from 'prosemirror-model';
import type { Attrs, ContentLoss, KmDocument, KmElementNode, KmMark, KmNode } from '../core';
import { withFormats } from '../core/attrs';
import { fillTemplate } from '../core/format';
import { SOFT_BREAK } from '../core/vocabulary';
import { splitLines } from './lines';

/** Counts what a conversion dropped. */
class Losses {
  private counts = new Map<string, ContentLoss>();

  add(kind: ContentLoss['kind'], name: string, fallback?: string) {
    const key = `${kind}:${name}:${fallback ?? ''}`;
    const loss = this.counts.get(key);
    if (loss) loss.count++;
    else this.counts.set(key, { kind, name, count: 1, ...(fallback ? { fallback } : {}) });
  }

  list(): ContentLoss[] {
    return [...this.counts.values()];
  }
}

/** The attributes of a node or mark of a document given, with its tokens and lines as the schema wants them: what is changed is a loss. */
const attrsFor = (type: NodeType | MarkType, attrs: Attrs | undefined, losses: Losses): Attrs | null => {
  const result = withFormats(type.spec.kmAttrs as Parameters<typeof withFormats>[0], attrs);
  if (result && result !== attrs) {
    for (const name of Object.keys(attrs as Attrs)) if (result[name] !== (attrs as Attrs)[name]) losses.add('attr', `${type.name}.${name}`);
  }
  return result ?? null;
};

/** The plain text of a JSON node: its text, else the text of an atom (its `text` template: an image's alt text), else its `label` (an entity). */
const textOf = (schema: Schema, node: KmNode): string => {
  if (node.type === 'text') return (node as { text: string }).text;
  const { content, attrs } = node as KmElementNode;
  if (content) return content.map(child => textOf(schema, child)).join('');
  const template = schema.nodes[node.type]?.spec.kmText as string | undefined;
  if (template) return fillTemplate(template, attrs);
  // A soft break the schema does not have: a space, as it renders.
  if (node.type === SOFT_BREAK) return ' ';
  return typeof attrs?.label === 'string' ? attrs.label : '';
};

/** The marks of a node that the schema has, and that the parent allows; the others are lost. */
const convertMarks = (schema: Schema, marks: readonly KmMark[] | undefined, parent: NodeType, losses: Losses): readonly Mark[] => {
  let result: readonly Mark[] = Mark.none;
  for (const json of marks ?? []) {
    const type = schema.marks[json.type];
    if (!type || !parent.allowsMarkType(type)) {
      losses.add('mark', json.type);
      continue;
    }
    try {
      result = type.create(attrsFor(type, json.attrs, losses)).addToSet(result);
    } catch {
      losses.add('mark', json.type);
    }
  }
  return result;
};

/** The inline content of a textblock: text and the atoms the schema has; other nodes become their text. */
const convertInline = (schema: Schema, nodes: readonly KmNode[] | undefined, parent: NodeType, losses: Losses): Node[] => {
  const result: Node[] = [];
  for (const json of nodes ?? []) {
    if (json.type === 'text') {
      const text = (json as { text: string }).text;
      if (text) result.push(schema.text(text, convertMarks(schema, json.marks, parent, losses)));
      continue;
    }
    const type = schema.nodes[json.type];
    if (type?.isInline && !type.isText) {
      try {
        result.push(type.create(attrsFor(type, (json as KmElementNode).attrs, losses), null, convertMarks(schema, json.marks, parent, losses)));
        continue;
      } catch {
        // An atom with attributes it does not allow: lost, as an unknown one.
      }
    }
    const text = textOf(schema, json);
    if (json.type !== SOFT_BREAK || type) losses.add(type?.isBlock ? 'block' : 'atom', json.type, text ? 'text' : undefined);
    if (text) result.push(schema.text(text));
  }
  return result;
};

/** A block of the default type holding a text, for content that does not fit. */
const defaultBlockWith = (schema: Schema, text: string): Node => {
  const type = schema.topNodeType.contentMatch.defaultType ?? (Object.values(schema.nodes).find(node => node.isTextblock) as NodeType);
  return type.create(null, text ? schema.text(text) : null);
};

/**
 * The blocks a parent accepts, in order: a block it does not accept there becomes the default block with its text, or
 * is dropped when that does not fit either.
 */
const fitBlocks = (schema: Schema, parent: NodeType, blocks: Node[], losses: Losses): Node[] => {
  const result: Node[] = [];
  let match = parent.contentMatch;
  for (const block of blocks) {
    let next = match.matchType(block.type);
    let node = block;
    if (!next) {
      node = defaultBlockWith(schema, block.textContent);
      next = match.matchType(node.type);
      losses.add('block', block.type.name, next ? node.type.name : undefined);
    }
    if (!next) continue;
    result.push(node);
    match = next;
  }
  return result;
};

/** Whether a JSON node holds blocks: a child that is neither text nor an inline node of the schema. */
const holdsBlocks = (schema: Schema, json: KmNode): boolean => ((json as KmElementNode).content ?? []).some(child => child.type !== 'text' && !schema.nodes[child.type]?.isInline);

/**
 * Converts a block. One that does not fit its schema becomes its child blocks when it holds blocks (an unknown list or
 * quote), else the default block, with its text.
 */
const convertBlock = (schema: Schema, json: KmNode, losses: Losses): Node[] => {
  const type = json.type === 'text' ? undefined : schema.nodes[json.type];
  const element = json as KmElementNode;
  if (type?.isBlock) {
    try {
      const content = type.isTextblock
        ? convertInline(schema, element.content, type, losses)
        : fitBlocks(
            schema,
            type,
            (element.content ?? []).flatMap(child => convertBlock(schema, child, losses)),
            losses,
          );
      const node = type.createAndFill(attrsFor(type, element.attrs, losses), Fragment.from(content));
      if (node) return [node];
    } catch {
      // Attributes it does not allow: as an unknown block.
    }
  }
  if (!type && holdsBlocks(schema, json)) {
    losses.add('block', json.type);
    return (element.content ?? []).flatMap(child => convertBlock(schema, child, losses));
  }
  // A textblock (or a leaf) of another type, or text out of a textblock: the default block, with its inline content.
  const fallbackType = defaultBlockWith(schema, '').type;
  if (json.type === 'text') return [fallbackType.create(null, convertInline(schema, [json], fallbackType, losses))];
  losses.add('block', json.type, fallbackType.name);
  return [fallbackType.create(null, convertInline(schema, element.content, fallbackType, losses))];
};

/** A document whose textblocks hold no line end: text with line ends becomes one block per line (see lines.ts). */
const withoutLineEnds = (node: Node): Node => splitLines(node)[0];

/**
 * Converts a document into a ProseMirror document of a schema. A valid document converts as it is; otherwise what does
 * not fit is dropped (unknown marks), or kept as text (unknown atoms) or as default blocks (unknown blocks), and listed.
 */
export const toEngineDocument = (schema: Schema, document: KmDocument): { node: Node; losses: ContentLoss[] } => {
  try {
    const node = schema.nodeFromJSON(document);
    node.check();
    // Only a whole document: a block given as the document is converted below, as the content of one.
    if (node.type === schema.topNodeType) return { node: withoutLineEnds(node), losses: [] };
  } catch {
    // Not valid as it is: converted leniently below.
  }
  const losses = new Losses();
  // A node other than a document (a paragraph) is the only block of one.
  const content: readonly KmNode[] = (document as { type: string }).type === 'doc' ? (document.content ?? []) : [document as unknown as KmNode];
  const blocks = fitBlocks(
    schema,
    schema.topNodeType,
    content.flatMap(block => convertBlock(schema, block, losses)),
    losses,
  );
  const node = schema.topNodeType.createAndFill(null, Fragment.from(blocks)) ?? schema.topNodeType.createAndFill();
  return { node: withoutLineEnds(node as Node), losses: losses.list() };
};

/** The JSON of a ProseMirror document: a copy, which the caller may change. */
export const fromEngineDocument = (node: Node): KmDocument => {
  const json = JSON.parse(JSON.stringify(node.toJSON())) as KmDocument;
  json.content ??= [];
  return json;
};

/**
 * The JSON of documents as `fromEngineDocument()` gives it, with the JSON of each block kept, by node: the blocks an edit
 * did not change are the same nodes, and get the same JSON objects back. For the writers that change nothing (the syntax
 * engine), which keep what they wrote by object: not to give out (`getDocument()` gives a copy).
 */
export class BlockJsonCache {
  private readonly blocks = new WeakMap<Node, KmNode>();

  documentOf(doc: Node): KmDocument {
    // A document with attributes or marks of its own: its JSON as a whole (the documents of the schemas have none).
    if (Object.keys(doc.attrs).length || doc.marks.length) return fromEngineDocument(doc);
    const content: KmNode[] = [];
    doc.forEach(child => {
      let json = this.blocks.get(child);
      if (!json) this.blocks.set(child, (json = JSON.parse(JSON.stringify(child.toJSON())) as KmNode));
      content.push(json);
    });
    return { type: doc.type.name, content } as KmDocument;
  }
}

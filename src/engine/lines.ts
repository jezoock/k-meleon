// Line ends in text. A textblock that is not `code` holds no line end: a line end separates two blocks, as the syntaxes
// write them (`plain`: one paragraph per line). Text with line ends, from a document or an edit, is split into blocks, so
// that the value it writes reads back as the same structure.

import { Fragment, Slice } from 'prosemirror-model';
import type { Mark, Node, NodeType, Schema } from 'prosemirror-model';

const LINE_END = /\r\n?|\n/;

/** Whether a text has a line end (`\n`, `\r\n` or `\r`). */
export const hasLineEnd = (text: string): boolean => /[\r\n]/.test(text);

/** The default textblock of a schema: the one ProseMirror fills a document with. */
const defaultBlockType = (schema: Schema): NodeType => schema.topNodeType.contentMatch.defaultType ?? (Object.values(schema.nodes).find(type => type.isTextblock) as NodeType);

/** The marks of a list that a block allows. */
const allowedMarks = (type: NodeType, marks: readonly Mark[]): readonly Mark[] => marks.filter(mark => type.allowsMarkType(mark.type));

/** The inline content of a textblock, as lines: split at the line ends of its text. */
const splitInline = (block: Node): Node[][] => {
  const lines: Node[][] = [[]];
  block.forEach(node => {
    if (!node.isText || !hasLineEnd(node.text as string)) {
      lines[lines.length - 1].push(node);
      return;
    }
    (node.text as string).split(LINE_END).forEach((part, index) => {
      if (index) lines.push([]);
      if (part) lines[lines.length - 1].push(node.type.schema.text(part, node.marks));
    });
  });
  return lines;
};

/**
 * A node with its textblocks split at line ends: a textblock that is not `code` becomes one block per line, the first of
 * its own type, the others default blocks. A container whose content would not allow the split is kept as it is.
 */
export const splitLines = (node: Node): Node[] => {
  if (node.isTextblock) {
    if (node.type.spec.code) return [node];
    const lines = splitInline(node);
    if (lines.length === 1) return [node];
    const defaultType = defaultBlockType(node.type.schema);
    return lines.map((line, index) => {
      const type = index ? defaultType : node.type;
      const content = line.map(inline => inline.mark(allowedMarks(type, inline.marks)));
      return index ? type.create(null, content) : type.create(node.attrs, content, node.marks);
    });
  }
  if (node.isLeaf || node.inlineContent) return [node];
  let changed = false;
  const children: Node[] = [];
  node.forEach(child => {
    const parts = splitLines(child);
    if (parts.length !== 1 || parts[0] !== child) changed = true;
    children.push(...parts);
  });
  if (!changed) return [node];
  const content = Fragment.from(children);
  return node.type.validContent(content) ? [node.copy(content)] : [node];
};

/**
 * Text with line ends as a slice of default blocks, one per line, open on both sides: inserted, its first line joins the
 * text before, its last line the text after. The marks are those typed text would get, where the blocks allow them.
 */
export const linesSlice = (schema: Schema, text: string, marks: readonly Mark[] = []): Slice => {
  const type = defaultBlockType(schema);
  const blocks = text.split(LINE_END).map(line => type.create(null, line ? schema.text(line, allowedMarks(type, marks)) : null));
  return Slice.maxOpen(Fragment.from(blocks));
};

/**
 * Nodes to insert in a block, as a slice: blocks with their textblocks split at line ends; inline content with line ends
 * in its text, outside a `code` block, as lines of default blocks open on both sides.
 */
export const nodesSlice = (nodes: readonly Node[], parent: Node): Slice => {
  const hasLines = nodes.some(node => node.isText && hasLineEnd(node.text as string));
  if (hasLines && !parent.type.spec.code && nodes.every(node => node.isInline)) {
    const type = defaultBlockType(parent.type.schema);
    const block = type.create(
      null,
      nodes.map(node => node.mark(allowedMarks(type, node.marks))),
    );
    return Slice.maxOpen(Fragment.from(splitLines(block)));
  }
  return new Slice(Fragment.from(nodes.flatMap(splitLines)), 0, 0);
};

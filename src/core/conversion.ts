// Converting a document to another text type (`convertTo()`): what the target schema cannot hold. The engine maps the blocks
// and the marks (src/engine/document.ts: an unknown block becomes the default block with its text, an unknown mark is
// dropped); this module does what is data only: the atoms the target does not have become their text, and the attributes it
// does not declare are dropped, and the two are counted, with the losses the engine reports, in a list.

import type { ContentLoss, EditorErrorCode } from './editor';
import type { JsonValue, KmDocument, KmElementNode, KmMark, KmNode } from './document';
import { fillTemplate } from './format';
import type { AttrSpec } from './schema';
import type { TextType } from './text-type';
import { LAYOUT_ATTRIBUTES, SOFT_BREAK } from './vocabulary';

/**
 * Why `convertTo()` could not start: the target type is not registered (`type-unknown`) or fails to load (`type-load-failed`).
 * The editor and its content are untouched.
 */
export class ConversionError extends Error {
  constructor(
    readonly code: Extract<EditorErrorCode, 'type-unknown' | 'type-load-failed'>,
    message: string,
    readonly textType: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'ConversionError';
  }
}

/** Adds up losses of the same kind, name and fallback, in order of first appearance. */
export const mergeLosses = (...lists: readonly (readonly ContentLoss[])[]): ContentLoss[] => {
  const merged = new Map<string, ContentLoss>();
  for (const loss of lists.flat()) {
    const key = `${loss.kind}:${loss.name}:${loss.fallback ?? ''}`;
    const known = merged.get(key);
    if (known) known.count += loss.count;
    else merged.set(key, { ...loss });
  }
  return [...merged.values()];
};

const isEmpty = (value: JsonValue | undefined): boolean => value === undefined || value === null;

/**
 * The document in terms the target can read, and what it cost: an atom the target does not have becomes text (its `text`
 * template in the source type: a hard break is a line end, an image its alt text), and an attribute the target does not declare
 * is dropped, when it held something that was not the default of the source (`image.title` of a title, not the `1` of a list)
 * and is content (not the `tight` of a list).
 * The blocks and marks are left for the engine.
 */
export const prepareConversion = (source: TextType, target: TextType, document: KmDocument): { document: KmDocument; losses: ContentLoss[] } => {
  const counts = new Map<string, ContentLoss>();
  const count = (kind: ContentLoss['kind'], name: string, fallback?: string) => {
    const key = `${kind}:${name}:${fallback ?? ''}`;
    const known = counts.get(key);
    if (known) known.count++;
    else counts.set(key, { kind, name, count: 1, ...(fallback ? { fallback } : {}) });
  };

  /** The attributes of a node or mark of the source that the target does not declare, counted. */
  const dropAttributes = (
    name: string,
    attrs: Readonly<Record<string, JsonValue>> | undefined,
    from: Readonly<Record<string, AttrSpec>> | undefined,
    to: Readonly<Record<string, AttrSpec>> | undefined,
  ) => {
    for (const [attr, value] of Object.entries(attrs ?? {})) {
      if ((to && attr in to) || LAYOUT_ATTRIBUTES[name]?.includes(attr)) continue;
      const spec = from?.[attr];
      const isDefault = !!spec && 'default' in spec && JSON.stringify(spec.default) === JSON.stringify(value);
      if (!isEmpty(value) && value !== '' && !isDefault) count('attr', `${name}.${attr}`);
    }
  };

  const marksOf = (marks: KmMark[] | undefined) => {
    for (const mark of marks ?? []) {
      const to = target.schema.marks?.[mark.type];
      if (to) dropAttributes(mark.type, mark.attrs, source.schema.marks?.[mark.type]?.attrs, to.attrs);
    }
  };

  const nodes = (children: readonly KmNode[]): KmNode[] => {
    const result: KmNode[] = [];
    for (const child of children) {
      if (child.type === 'text') {
        marksOf(child.marks);
        result.push(child);
        continue;
      }
      const element = child as KmElementNode;
      // A soft break the target does not keep is what it renders as, a space: no loss. In plain text, it is a line end.
      if (element.type === SOFT_BREAK && !target.schema.atoms?.[SOFT_BREAK]) {
        marksOf(element.marks);
        result.push({ type: 'text', text: target.mimeType === 'text/plain' ? '\n' : ' ', ...(element.marks?.length ? { marks: element.marks } : {}) });
        continue;
      }
      const atom = source.schema.atoms?.[element.type];
      if (atom && !target.schema.atoms?.[element.type]) {
        const text = atom.text === undefined ? '' : fillTemplate(atom.text, element.attrs);
        count('atom', element.type, text ? 'text' : undefined);
        if (text) result.push({ type: 'text', text, ...(element.marks?.length ? { marks: element.marks } : {}) });
        continue;
      }
      if (atom) {
        const to = target.schema.atoms?.[element.type];
        if (to) dropAttributes(element.type, element.attrs, atom.attrs, to.attrs);
        marksOf(element.marks);
        result.push(child);
        continue;
      }
      const block = target.schema.blocks[element.type];
      if (block) dropAttributes(element.type, element.attrs, source.schema.blocks[element.type]?.attrs, block.attrs);
      result.push(element.content ? { ...element, content: nodes(element.content) } : element);
    }
    return result;
  };

  const content = nodes(document.content ?? []);
  return { document: { ...document, content: content as KmDocument['content'] }, losses: [...counts.values()] };
};

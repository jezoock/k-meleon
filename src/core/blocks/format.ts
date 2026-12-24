// The string value of the block builder (docs/adr/0007-block-model.md): blocks between HTML comment delimiters, as
// Gutenberg writes them.
//
//   <!-- km:columns -->
//   <!-- km:column -->
//   <!-- km:paragraph {"textType":"markdown"} -->
//   Some **Markdown** source
//   <!-- /km:paragraph -->
//   <!-- /km:column -->
//   <!-- /km:columns -->
//   <!-- km:separator /-->
//
// Reading has two passes, each linear in the length of the value. The first (`readDelimiters()`) knows no block type: it
// finds the delimiters and nests them, closing what is left open where its parent closes. The second (`buildChildren()`)
// reads the blocks with their types: text, children, attributes, and what it cannot read as an opaque block that keeps its
// source. Neither throws, and every character of the value is kept somewhere in the tree.
//
// The source of an opaque block is self-contained: read alone, it is that one block, closed, with every delimiter in it
// live. Delimiters that were text where it was read (a closing delimiter that closed nothing, blocks too deep) are escaped
// in it, and the blocks left open get their closing delimiters. So it reads the same wherever it goes, and an opaque block
// never changes the blocks around it (docs/adr/0007-block-model.md).

import type { ContentLoss } from '../editor';
import { attrsToWrite, delimiterJson, readBlockAttrs } from './attrs';
import type { LossReport, RawAttrs } from './attrs';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, isBlockTypeName, isPlainObject } from './limits';
import { admits, containerBlock, isMade, kindOf, leafBlock, newBlockId, opaqueBlock, textBlock } from './tree';
import type { Block, BlockTree, BlockType, BlockTypeRegistry, ContainerBlock, OpaqueBlock } from './types';

/** What reading and writing a value need: the block types, and the block (and text type) of text outside delimiters. */
export interface FormatContext {
  registry: BlockTypeRegistry;
  /** The text block type of text outside any delimiter. */
  defaultBlock: string;
  /** The text type of that text; default: the default of that block type. */
  defaultTextType?: string;
}

// ----- Escaping -----

/** What could read as a delimiter in content: `<!--`, backslashes, whitespace, then `km:` or `/km:`. */
const ESCAPED = /<!--(\\*)([ \t\n\r\f]+\/?km:)/g;
const UNESCAPE = /<!--\\(\\*)([ \t\n\r\f]+\/?km:)/g;

/**
 * Content as it is written between delimiters: one more backslash after each `<!--` that whitespace and `km:` or `/km:`
 * follow, so that no content reads as a delimiter. Nothing else changes.
 */
export const escapeContent = (content: string): string => content.replace(ESCAPED, '<!--\\$1$2');

/** Content as it was before `escapeContent()`: one backslash less after each such `<!--`. */
export const unescapeContent = (content: string): string => content.replace(UNESCAPE, '<!--$1$2');

/** The line end that follows content: a CRLF after a content that ends with a CR, so that reading does not take that CR. */
const frameEnd = (value: string): string => (value.endsWith('\r') ? '\r\n' : '\n');

/** Content without the line end after its opening delimiter and the one before its closing delimiter. */
const unframe = (content: string): string => {
  let start = content.startsWith('\r\n') ? 2 : content.startsWith('\n') ? 1 : 0;
  let end = content.length;
  if (end - start >= 2 && content.endsWith('\r\n')) end -= 2;
  else if (end - start >= 1 && content.endsWith('\n')) end -= 1;
  if (end < start) start = end;
  return content.slice(start, end);
};

// ----- Writing -----

export const opening = (name: string, json: string, selfClosing = false): string => `<!-- km:${name}${json ? ` ${json}` : ''} ${selfClosing ? '/-->' : '-->'}`;
export const closing = (name: string): string => `<!-- /km:${name} -->`;

/** A text block as it is written: its source, escaped, on lines of its own between its delimiters. */
export const writeText = (name: string, json: string, value: string): string => `${opening(name, json)}\n${escapeContent(value)}${frameEnd(value)}${closing(name)}`;

/** A leaf as it is written: self-closing. */
export const writeLeaf = (name: string, json: string): string => opening(name, json, true);

/** A block that holds no blocks, as it is written; an opaque one as it was read. */
const writeSingle = (registry: BlockTypeRegistry, block: Block): string => {
  const type = registry.get(block.type);
  switch (block.kind) {
    case 'text':
      return writeText(block.type, delimiterJson(attrsToWrite(type, block.attrs, block.textType)), block.value);
    case 'leaf':
      return writeLeaf(block.type, delimiterJson(attrsToWrite(type, block.attrs)));
    case 'opaque':
      return block.source;
    default:
      return '';
  }
};

/**
 * Writes a block into a list of parts: a container's delimiters on lines of their own, its children one per line between
 * them. Without recursion, and each part written once, so that writing is linear in the size of the value at any depth.
 */
const writeInto = (registry: BlockTypeRegistry, block: Block, out: string[]): void => {
  const stack: [ContainerBlock, number][] = [];
  const start = (item: Block): boolean => {
    if (item.kind !== 'container') {
      out.push(writeSingle(registry, item));
      return true;
    }
    out.push(opening(item.type, delimiterJson(attrsToWrite(registry.get(item.type), item.attrs))), '\n');
    stack.push([item, 0]);
    return false;
  };
  start(block);
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top[1] < top[0].children.length) {
      if (start(top[0].children[top[1]++])) out.push('\n');
      continue;
    }
    stack.pop();
    out.push(closing(top[0].type));
    if (stack.length) out.push('\n');
  }
};

/** A block as it is written; an opaque one as it was read. */
export const serializeBlock = (registry: BlockTypeRegistry, block: Block): string => {
  const out: string[] = [];
  writeInto(registry, block, out);
  return out.join('');
};

/** A tree as it is written: its blocks one per line. Deterministic: the same tree gives the same string. */
export const serializeTree = (registry: BlockTypeRegistry, tree: BlockTree): string => {
  const out: string[] = [];
  tree.blocks.forEach((block, i) => {
    if (i) out.push('\n');
    writeInto(registry, block, out);
  });
  return out.join('');
};

// ----- Reading, first pass: the delimiters -----

/** A block as the delimiters give it, before its type is known. Positions are indices in the value. */
export interface RawBlock {
  name: string;
  attrs: RawAttrs;
  /** The start of its opening delimiter. */
  start: number;
  /** The end of its opening delimiter. */
  innerStart: number;
  /** The start of its closing delimiter, or where it was closed without one. */
  innerEnd: number;
  /** The end of its closing delimiter, or where it was closed without one. */
  end: number;
  /** Whether it has its closing delimiter (or closes itself). */
  closed: boolean;
  selfClosing: boolean;
  children: RawBlock[];
}

/** The blocks of a value as the delimiters nest them, under a root that spans the value. */
export interface RawRoot extends RawBlock {
  /** Where the delimiters that were read as text start, in order: closing ones that closed nothing, and those too deep. */
  inert: number[];
}

interface Delimiter {
  kind: 'open' | 'close' | 'void';
  name: string;
  attrs: RawAttrs;
  start: number;
  end: number;
}

const isSpace = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
const isNameCode = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45;

/** Without the HTML whitespace at its ends. */
const trimSpace = (text: string): string => {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text.charCodeAt(start))) start++;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
};

/** Whether a text holds more than HTML whitespace. */
const hasContent = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (!isSpace(text.charCodeAt(i))) return true;
  return false;
};

/**
 * The delimiters of a value, in order. A delimiter is `<!--`, whitespace, `km:` or `/km:`, a name, optionally a JSON object
 * (with whitespace around), an optional `/` (self-closing), and the first `-->` that follows; there is no `<!--` between.
 * Anything else is text. Each character is looked at a bounded number of times: the next `<!--` and the next `-->` are
 * searched from where the last search ended.
 */
const delimiters = function* (source: string): Generator<Delimiter> {
  let open = source.indexOf('<!--');
  let end = -2;
  while (open !== -1) {
    const next = source.indexOf('<!--', open + 4);
    let j = open + 4;
    if (!isSpace(source.charCodeAt(j))) {
      open = next;
      continue;
    }
    while (isSpace(source.charCodeAt(j))) j++;
    const isClose = source.charCodeAt(j) === 47; // '/'
    if (isClose) j++;
    if (!source.startsWith('km:', j)) {
      open = next;
      continue;
    }
    j += 3;
    const nameStart = j;
    while (isNameCode(source.charCodeAt(j)) && j - nameStart < 256) j++;
    // A namespace: `acme/pricing-table`.
    if (source.charCodeAt(j) === 47 && source.charCodeAt(j + 1) >= 97 && source.charCodeAt(j + 1) <= 122) {
      j++;
      while (isNameCode(source.charCodeAt(j)) && j - nameStart < 256) j++;
    }
    const name = source.slice(nameStart, j);
    if (end !== -1 && end < j) end = source.indexOf('-->', j);
    // No `-->` after this one: none after any later one either.
    if (end === -1) return;
    if (!isBlockTypeName(name) || (next !== -1 && next < end)) {
      open = next;
      continue;
    }
    let body = trimSpace(source.slice(j, end));
    const selfClosing = body.endsWith('/');
    if (selfClosing) body = trimSpace(body.slice(0, -1));
    let attrs: RawAttrs;
    if (body) {
      if (isClose || body[0] !== '{' || !body.endsWith('}')) {
        open = next;
        continue;
      }
      attrs = 'invalid';
      if (body.length <= MAX_ATTRS_LENGTH) {
        try {
          const parsed: unknown = JSON.parse(body);
          if (isPlainObject(parsed)) attrs = parsed;
        } catch {
          // Not JSON: the delimiter stands, its attributes are lost.
        }
      }
    }
    if (isClose && selfClosing) {
      open = next;
      continue;
    }
    yield { kind: isClose ? 'close' : selfClosing ? 'void' : 'open', name, attrs, start: open, end: end + 3 };
    open = next;
  }
};

/**
 * The blocks of a value as its delimiters nest them, under a root that spans the value. A closing delimiter closes the
 * nearest open block of its name, and the blocks opened inside it that are still open, which end where it starts; one
 * that closes nothing is text. What is open at the end ends there. Blocks deeper than `maxDepth` are text. The delimiters
 * read as text are listed in `inert`.
 */
export const readDelimiters = (source: string, maxDepth = MAX_DEPTH): RawRoot => {
  const root: RawRoot = {
    name: '',
    attrs: undefined,
    start: 0,
    innerStart: 0,
    innerEnd: source.length,
    end: source.length,
    closed: true,
    selfClosing: false,
    children: [],
    inert: [],
  };
  const stack: RawBlock[] = [root];
  // How many blocks of each name are open, so that a closing delimiter knows at once whether it closes one.
  const open = new Map<string, number>();
  for (const delimiter of delimiters(source)) {
    const top = stack[stack.length - 1];
    if (delimiter.kind === 'close') {
      if (!open.get(delimiter.name)) {
        root.inert.push(delimiter.start);
        continue;
      }
      for (;;) {
        const block = stack.pop() as RawBlock;
        open.set(block.name, (open.get(block.name) as number) - 1);
        block.innerEnd = delimiter.start;
        if (block.name === delimiter.name) {
          block.end = delimiter.end;
          block.closed = true;
          break;
        }
        block.end = delimiter.start;
      }
      continue;
    }
    if (stack.length > maxDepth) {
      root.inert.push(delimiter.start);
      continue;
    }
    const block: RawBlock = {
      name: delimiter.name,
      attrs: delimiter.attrs,
      start: delimiter.start,
      innerStart: delimiter.end,
      innerEnd: delimiter.end,
      end: delimiter.end,
      closed: delimiter.kind === 'void',
      selfClosing: delimiter.kind === 'void',
      children: [],
    };
    top.children.push(block);
    if (delimiter.kind === 'open') {
      stack.push(block);
      open.set(block.name, (open.get(block.name) ?? 0) + 1);
    }
  }
  while (stack.length > 1) {
    const block = stack.pop() as RawBlock;
    block.innerEnd = block.end = source.length;
  }
  return root;
};

/** How many levels a block of the first pass spans: 1 without children. */
const rawHeight = (raw: RawBlock): number => {
  let height = 0;
  const stack: [RawBlock, number][] = [[raw, 1]];
  while (stack.length) {
    const [block, level] = stack.pop() as [RawBlock, number];
    if (level > height) height = level;
    for (const child of block.children) stack.push([child, level + 1]);
  }
  return height;
};

/** The first index of a sorted list whose value is at least `value`. */
const lowerBound = (list: readonly number[], value: number): number => {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (list[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
};

/**
 * The source of a block of the first pass, self-contained: its text, with a backslash after the `<!--` of each delimiter in
 * it that was read as text (as content is escaped), and the closing delimiters of the blocks it leaves open, the innermost
 * first. Read alone, it is that one block, closed, and nothing in it is text that could become a delimiter elsewhere.
 */
const selfContained = (source: string, inert: readonly number[], raw: RawBlock): string => {
  const parts: string[] = [];
  let position = raw.start;
  for (let i = lowerBound(inert, raw.start); i < inert.length && inert[i] < raw.end; i++) {
    parts.push(source.slice(position, inert[i] + 4), '\\');
    position = inert[i] + 4;
  }
  parts.push(source.slice(position, raw.end));
  const open: string[] = [];
  for (let block: RawBlock | undefined = raw; block && !block.closed; block = block.children[block.children.length - 1]) open.push(block.name);
  for (let i = open.length - 1; i >= 0; i--) parts.push('\n', closing(open[i]));
  return parts.join('');
};

// ----- Reading, second pass: the blocks -----

/** What the second pass shares: the value, its first pass, the context, the losses, and how many blocks were made. */
interface Reading extends FormatContext {
  source: string;
  inert: readonly number[];
  report: LossReport;
}

/** A loss report that adds to a list, one entry per kind and name. */
export const lossCollector = (): { losses: ContentLoss[]; report: LossReport } => {
  const losses: ContentLoss[] = [];
  const index = new Map<string, ContentLoss>();
  return {
    losses,
    report: (kind, name, fallback) => {
      const key = `${kind}\u0000${name}`;
      const known = index.get(key);
      if (known) known.count++;
      else {
        const loss: ContentLoss = fallback === undefined ? { kind, name, count: 1 } : { kind, name, count: 1, fallback };
        index.set(key, loss);
        losses.push(loss);
      }
    },
  };
};

/** The text type of text outside delimiters, for a block type. */
const defaultTextTypeOf = (reading: FormatContext, type: BlockType | undefined): string | undefined => {
  const wanted = reading.defaultTextType;
  if (!type?.text) return wanted;
  return wanted !== undefined && (!type.text.types || type.text.types.includes(wanted)) ? wanted : type.text.defaultType;
};

/**
 * Text outside delimiters, as a block of the default type: a text block where the parent takes one, else an opaque block
 * whose source is that text between delimiters of the default type, so that it stays one block.
 */
const textOutside = (reading: FormatContext, text: string, parent: BlockType | null): Block => {
  const type = reading.registry.get(reading.defaultBlock);
  const textType = defaultTextTypeOf(reading, type);
  if (type?.text && admits(parent, type)) {
    const { attrs, missing } = readBlockAttrs(type, undefined, () => {});
    if (!missing.length) return textBlock(newBlockId(), type.name, attrs, textType as string, text);
  }
  const json = textType !== undefined && textType !== type?.text?.defaultType ? delimiterJson({ textType }) : '';
  return opaqueBlock(newBlockId(), reading.defaultBlock, writeText(reading.defaultBlock, json, text));
};

/** Text between blocks, without the blank lines before it and the whitespace after it. */
const trimOutside = (text: string): string => {
  let start = 0;
  for (let i = 0; i < text.length && isSpace(text.charCodeAt(i)); i++) if (text.charCodeAt(i) === 10) start = i + 1;
  let end = text.length;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
};

/** How a block of the first pass reads with its type in a parent at a depth: a block of its kind, or opaque. */
interface Reads {
  opaque: boolean;
  kind?: 'text' | 'container' | 'leaf';
  type?: BlockType;
  attrs?: ReturnType<typeof readBlockAttrs>;
}

/**
 * How a block reads, the one rule for reading a value and for checking where an opaque block may go. Opaque: a type that is
 * not registered or that the parent does not take, a required attribute missing, a leaf with content, a container whose
 * content would be deeper than blocks nest.
 */
const readsAs = (
  registry: BlockTypeRegistry,
  raw: { name: string; attrs: RawAttrs; selfClosing: boolean; hasChildren: boolean; hasContent: boolean },
  parent: BlockType | null,
  depth: number,
  report: LossReport,
): Reads => {
  const type = registry.get(raw.name);
  if (!type || !admits(parent, type)) return { opaque: true };
  const attrs = readBlockAttrs(type, raw.attrs, report);
  if (attrs.missing.length) return { opaque: true };
  const kind = kindOf(type);
  const full = !raw.selfClosing && (raw.hasChildren || raw.hasContent);
  if (kind === 'leaf' && full) return { opaque: true };
  // A container at the last level: what it holds would be deeper than blocks nest.
  if (kind === 'container' && full && depth >= MAX_DEPTH) return { opaque: true };
  return { opaque: false, kind, type, attrs };
};

/** A block of the first pass, read with its type in a parent, at a depth (1: the top level). */
const buildBlock = (reading: Reading, raw: RawBlock, parent: BlockType | null, depth: number): Block => {
  const { source, registry } = reading;
  const inner = () => source.slice(raw.innerStart, raw.innerEnd);
  // The losses of a block that ends up opaque are none: it keeps its source.
  const pending: [ContentLoss['kind'], string, string | undefined][] = [];
  const reads = readsAs(
    registry,
    { name: raw.name, attrs: raw.attrs, selfClosing: raw.selfClosing, hasChildren: raw.children.length > 0, hasContent: !raw.selfClosing && hasContent(inner()) },
    parent,
    depth,
    (kind, name, fallback) => pending.push([kind, name, fallback]),
  );
  if (reads.opaque) return opaqueBlock(newBlockId(), raw.name, selfContained(source, reading.inert, raw));
  const type = reads.type as BlockType;
  const attrs = reads.attrs as ReturnType<typeof readBlockAttrs>;
  let block: Block;
  if (reads.kind === 'text') block = textBlock(newBlockId(), type.name, attrs.attrs, attrs.textType as string, raw.selfClosing ? '' : unescapeContent(unframe(inner())));
  else if (reads.kind === 'container') block = containerBlock(newBlockId(), type.name, attrs.attrs, raw.selfClosing ? [] : buildChildren(reading, raw, type, depth + 1));
  else block = leafBlock(newBlockId(), type.name, attrs.attrs);
  for (const [kind, name, fallback] of pending) reading.report(kind, name, fallback);
  return block;
};

/** The children of a block of the first pass (or of its root), read in it at their depth: its blocks, and the text between them, with where each starts. */
const buildItems = (reading: Reading, raw: RawBlock, parent: BlockType | null, depth: number): { start: number; block: Block }[] => {
  const items: { start: number; block: Block }[] = [];
  let position = raw.innerStart;
  const outside = (end: number) => {
    const text = reading.source.slice(position, end);
    if (hasContent(text)) items.push({ start: position, block: textOutside(reading, trimOutside(text), parent) });
  };
  for (const child of raw.children) {
    outside(child.start);
    items.push({ start: child.start, block: buildBlock(reading, child, parent, depth) });
    position = child.end;
  }
  outside(raw.innerEnd);
  return items;
};

const buildChildren = (reading: Reading, raw: RawBlock, parent: BlockType | null, depth: number): Block[] => buildItems(reading, raw, parent, depth).map(item => item.block);

/** How many blocks a block is: itself and what it holds. */
export const sizeOf = (block: Block): number => {
  let size = 0;
  const stack: Block[] = [block];
  while (stack.length) {
    const item = stack.pop() as Block;
    size++;
    if (item.kind === 'container') for (const child of item.children) stack.push(child);
  }
  return size;
};

/**
 * Reads a value into blocks, in a parent (`null`: the top level) at a depth. Never throws; linear in the length of the
 * value. A value without any delimiter is one block of the default type holding all of it, as it is; one of whitespace
 * only, no block. At most `limit` blocks: from the first block of the top level that would pass it, the rest of the value
 * is one block of the default type, holding it as text, and each block it held is reported.
 */
export const parseBlocks = (context: FormatContext, value: string, parent: BlockType | null = null, depth = 1, report: LossReport = () => {}, limit = MAX_BLOCKS): Block[] => {
  const source = typeof value === 'string' ? value : '';
  const root = readDelimiters(source, MAX_DEPTH - depth + 1);
  if (!root.children.length) return hasContent(source) && limit > 0 ? [textOutside(context, source, parent)] : [];
  // The losses of each block of the top level are held until it is known to be kept.
  let held: [ContentLoss['kind'], string, string | undefined][] = [];
  const reading: Reading = { ...context, source, inert: root.inert, report: (kind, name, fallback) => held.push([kind, name, fallback]) };
  const items = buildItems(reading, root, parent, depth);
  const blocks: Block[] = [];
  let count = 0;
  for (let i = 0; i < items.length; i++) {
    const size = sizeOf(items[i].block);
    const losses = held;
    held = [];
    if (count + size < limit || (count + size === limit && i === items.length - 1)) {
      count += size;
      blocks.push(items[i].block);
      for (const [kind, name, fallback] of losses) report(kind, name, fallback);
      continue;
    }
    // Past the bound: the rest is text, in one block.
    for (let j = i; j < items.length; j++) for (const block of collect(items[j].block)) report('block', block.type, context.defaultBlock);
    if (count < limit) blocks.push(textOutside(context, trimOutside(source.slice(items[i].start, root.innerEnd)), parent));
    break;
  }
  return blocks;
};

/** A block and what it holds, in document order. */
const collect = (block: Block): Block[] => {
  const list: Block[] = [];
  const stack: Block[] = [block];
  while (stack.length) {
    const item = stack.pop() as Block;
    list.push(item);
    if (item.kind === 'container') for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i]);
  }
  return list;
};

/**
 * The self-contained form of a source, as `parseBlocks()` would give it for one opaque block (inert delimiters escaped, open
 * blocks closed), or `undefined` when the source is not one block (with whitespace around it).
 */
export const selfContainedSource = (source: string): string | undefined => {
  const root = readDelimiters(source);
  if (root.children.length !== 1) return undefined;
  const raw = root.children[0];
  if (hasContent(source.slice(0, raw.start)) || hasContent(source.slice(raw.end))) return undefined;
  return selfContained(source, root.inert, raw);
};

// ----- Where an opaque block may be -----

/** What an opaque block's source is, read alone: whether it is self-contained, and what decides how it reads. */
interface OpaqueShape {
  selfContained: boolean;
  name: string;
  attrs: RawAttrs;
  selfClosing: boolean;
  hasChildren: boolean;
  hasContent: boolean;
  /** How many levels its blocks span. */
  height: number;
}

const shapes = new WeakMap<OpaqueBlock, OpaqueShape>();

const shapeOf = (block: OpaqueBlock): OpaqueShape => {
  let shape = shapes.get(block);
  if (shape) return shape;
  const source = typeof block.source === 'string' ? block.source : '';
  const root = readDelimiters(source);
  const raw = root.children[0];
  shape = {
    selfContained: !!raw && root.children.length === 1 && !root.inert.length && raw.start === 0 && raw.end === source.length && raw.closed && raw.name === block.type,
    name: raw?.name ?? '',
    attrs: raw?.attrs,
    selfClosing: !!raw?.selfClosing,
    hasChildren: !!raw?.children.length,
    hasContent: !!raw && !raw.selfClosing && hasContent(source.slice(raw.innerStart, raw.innerEnd)),
    height: raw ? rawHeight(raw) : 0,
  };
  // Only a block this module made cannot change: the shape of another is read each time.
  if (isMade(block)) shapes.set(block, shape);
  return shape;
};

/**
 * The depths at which an opaque block in a parent reads back as itself, `[lowest, highest]`, or `undefined` when it reads
 * as something else everywhere there: its source must be self-contained and name its type, and read in that parent it must
 * be opaque (its type not registered or not taken there, a required attribute missing, a leaf with content, a container
 * with content at the last level), with what it holds no deeper than blocks nest.
 */
export const opaqueDepths = (registry: BlockTypeRegistry, block: OpaqueBlock, parent: BlockType | null): [number, number] | undefined => {
  const shape = shapeOf(block);
  if (!shape.selfContained) return undefined;
  const highest = MAX_DEPTH - shape.height + 1;
  if (!readsAs(registry, shape, parent, 1, () => {}).opaque) {
    // Only the last level makes it opaque: a container with content.
    return readsAs(registry, shape, parent, MAX_DEPTH, () => {}).opaque && shape.height === 1 ? [MAX_DEPTH, MAX_DEPTH] : undefined;
  }
  return highest >= 1 ? [1, highest] : undefined;
};

/** How many levels the blocks of an opaque block's source span (1 for one that holds none). */
export const opaqueHeight = (block: OpaqueBlock): number => Math.max(1, shapeOf(block).height);

/** Whether an opaque block in a parent, at a depth, reads back as itself. */
export const staysOpaque = (context: FormatContext, block: OpaqueBlock, parent: BlockType | null, depth: number): boolean => {
  const depths = opaqueDepths(context.registry, block, parent);
  return !!depths && depth >= depths[0] && depth <= depths[1];
};

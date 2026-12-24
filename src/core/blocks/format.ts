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

import type { ContentLoss } from '../editor';
import { attrsToWrite, delimiterJson, readAttrs } from './attrs';
import type { LossReport, RawAttrs } from './attrs';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, isBlockTypeName, isPlainObject } from './limits';
import { admits, containerBlock, kindOf, leafBlock, newBlockId, opaqueBlock, textBlock } from './tree';
import type { Block, BlockTree, BlockType, BlockTypeRegistry, OpaqueBlock } from './types';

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

const opening = (name: string, json: string, selfClosing = false): string => `<!-- km:${name}${json ? ` ${json}` : ''} ${selfClosing ? '/-->' : '-->'}`;
const closing = (name: string): string => `<!-- /km:${name} -->`;

/** A text block as it is written: its source, escaped, on lines of its own between its delimiters. */
export const writeText = (name: string, json: string, value: string): string => `${opening(name, json)}\n${escapeContent(value)}${frameEnd(value)}${closing(name)}`;

/** A container as it is written: its children one per line between its delimiters. */
export const writeContainer = (name: string, json: string, children: readonly string[]): string =>
  `${opening(name, json)}\n${children.length ? `${children.join('\n')}\n` : ''}${closing(name)}`;

/** A leaf as it is written: self-closing. */
export const writeLeaf = (name: string, json: string): string => opening(name, json, true);

/** A block as it is written; an opaque one as it was read. */
export const serializeBlock = (registry: BlockTypeRegistry, block: Block): string => {
  const type = registry.get(block.type);
  switch (block.kind) {
    case 'text':
      return writeText(block.type, delimiterJson(attrsToWrite(type, block.attrs, block.textType)), block.value);
    case 'container':
      return writeContainer(
        block.type,
        delimiterJson(attrsToWrite(type, block.attrs)),
        block.children.map(child => serializeBlock(registry, child)),
      );
    case 'leaf':
      return writeLeaf(block.type, delimiterJson(attrsToWrite(type, block.attrs)));
    default:
      return block.source;
  }
};

/** A tree as it is written: its blocks one per line. Deterministic: the same tree gives the same string. */
export const serializeTree = (registry: BlockTypeRegistry, tree: BlockTree): string => tree.blocks.map(block => serializeBlock(registry, block)).join('\n');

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
 * that closes nothing is text. What is open at the end ends there. Blocks deeper than `maxDepth`, and past `maxBlocks`,
 * are text.
 */
export const readDelimiters = (source: string, maxDepth = MAX_DEPTH, maxBlocks = MAX_BLOCKS): RawBlock => {
  const root: RawBlock = { name: '', attrs: undefined, start: 0, innerStart: 0, innerEnd: source.length, end: source.length, closed: true, selfClosing: false, children: [] };
  const stack: RawBlock[] = [root];
  // How many blocks of each name are open, so that a closing delimiter knows at once whether it closes one.
  const open = new Map<string, number>();
  let blocks = 0;
  for (const delimiter of delimiters(source)) {
    const top = stack[stack.length - 1];
    if (delimiter.kind === 'close') {
      if (!open.get(delimiter.name)) continue;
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
    if (blocks >= maxBlocks || stack.length > maxDepth) continue;
    blocks++;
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

// ----- Reading, second pass: the blocks -----

/** What the second pass shares: the value, the context, and the losses so far. */
interface Reading extends FormatContext {
  source: string;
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
const textOutside = (reading: Reading, text: string, parent: BlockType | null): Block => {
  const type = reading.registry.get(reading.defaultBlock);
  const textType = defaultTextTypeOf(reading, type);
  if (type?.text && admits(parent, type)) {
    const { attrs, missing } = readAttrs(type, undefined, () => {});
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

/** A block of the first pass, read with its type in a parent, at a depth (1: the top level). */
const buildBlock = (reading: Reading, raw: RawBlock, parent: BlockType | null, depth: number): Block => {
  const { source, registry } = reading;
  const opaque = () => opaqueBlock(newBlockId(), raw.name, source.slice(raw.start, raw.end) + (raw.closed ? '' : `\n${closing(raw.name)}`));
  const type = registry.get(raw.name);
  if (!type || !admits(parent, type)) return opaque();
  // The losses of a block that ends up opaque are none: it keeps its source.
  const pending: [ContentLoss['kind'], string, string | undefined][] = [];
  const { attrs, textType, missing } = readAttrs(type, raw.attrs, (kind, name, fallback) => pending.push([kind, name, fallback]));
  if (missing.length) return opaque();
  const inner = () => source.slice(raw.innerStart, raw.innerEnd);
  let block: Block;
  switch (kindOf(type)) {
    case 'text':
      block = textBlock(newBlockId(), type.name, attrs, textType as string, raw.selfClosing ? '' : unescapeContent(unframe(inner())));
      break;
    case 'container':
      // Its children would be deeper than blocks nest: the first pass read them as text, which stays its own.
      if (depth >= MAX_DEPTH && !raw.selfClosing && (raw.children.length || hasContent(inner()))) return opaque();
      block = containerBlock(newBlockId(), type.name, attrs, raw.selfClosing ? [] : buildChildren(reading, raw, type, depth + 1));
      break;
    default:
      if (!raw.selfClosing && (raw.children.length || hasContent(inner()))) return opaque();
      block = leafBlock(newBlockId(), type.name, attrs);
  }
  for (const [kind, name, fallback] of pending) reading.report(kind, name, fallback);
  return block;
};

/** The children of a block of the first pass (or of its root), read in it at their depth: its blocks, and the text between them. */
const buildChildren = (reading: Reading, raw: RawBlock, parent: BlockType | null, depth: number): Block[] => {
  const blocks: Block[] = [];
  let position = raw.innerStart;
  const outside = (end: number) => {
    const text = reading.source.slice(position, end);
    if (hasContent(text)) blocks.push(textOutside(reading, trimOutside(text), parent));
  };
  for (const child of raw.children) {
    outside(child.start);
    blocks.push(buildBlock(reading, child, parent, depth));
    position = child.end;
  }
  outside(raw.innerEnd);
  return blocks;
};

/**
 * Reads a value into blocks, in a parent (`null`: the top level). Never throws; linear in the length of the value. A value
 * without any delimiter is one block of the default type holding all of it, as it is; one of whitespace only, no block.
 */
export const parseBlocks = (context: FormatContext, value: string, parent: BlockType | null = null, depth = 1, report: LossReport = () => {}): Block[] => {
  const source = typeof value === 'string' ? value : '';
  const root = readDelimiters(source, MAX_DEPTH - depth + 1);
  const reading: Reading = { ...context, source, report };
  if (!root.children.length) return hasContent(source) ? [textOutside(reading, source, parent)] : [];
  return buildChildren(reading, root, parent, depth);
};

/** Whether an opaque block reads as the same opaque block in a parent, at a depth: it can be there, and written back as it is. */
export const staysOpaque = (context: FormatContext, block: OpaqueBlock, parent: BlockType | null, depth: number): boolean => {
  if (typeof block.source !== 'string' || !block.source.startsWith('<!--')) return false;
  const read = parseBlocks(context, block.source, parent, depth);
  return read.length === 1 && read[0].kind === 'opaque' && read[0].source === block.source;
};

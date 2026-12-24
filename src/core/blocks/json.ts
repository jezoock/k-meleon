// The JSON form of a tree (docs/adr/0007-block-model.md): `toJSON()` writes it, `fromJSON()` reads it from untrusted input,
// checking every block against its type, never throwing, in time linear in the size of the input.

import type { JsonValue } from '../document';
import { attrsToWrite, delimiterJson, isTextTypeName, jsonProblem, readBlockAttrs } from './attrs';
import type { LossReport, RawAttrs } from './attrs';
import { closing, lossCollector, opening, parseBlocks, selfContainedSource, sizeOf, writeLeaf, writeText } from './format';
import type { FormatContext } from './format';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, TEXT_TYPE_KEY, hasOwn, isBlockTypeName, isPlainObject } from './limits';
import { admits, containerBlock, kindOf, leafBlock, newBlockId, textBlock, treeOf } from './tree';
import type { Block, BlockDocumentJson, BlockJson, BlockJsonResult, BlockTree, BlockType, BlockTypeRegistry } from './types';

export const JSON_FORMAT = 'k-meleon/blocks';
export const JSON_VERSION = 1;

/** A block in the JSON form. */
const blockToJson = (registry: BlockTypeRegistry, block: Block): BlockJson => {
  if (block.kind === 'opaque') return { type: block.type, source: block.source };
  const attrs = attrsToWrite(registry.get(block.type), block.attrs);
  const head = Object.keys(attrs).length ? { type: block.type, attrs } : { type: block.type };
  if (block.kind === 'text') return { ...head, textType: block.textType, value: block.value };
  if (block.kind === 'container') return { ...head, children: block.children.map(child => blockToJson(registry, child)) };
  return head;
};

/** The JSON form of a tree: `{ format, version, blocks }`, without ids, attributes equal to their default left out. */
export const treeToJson = (registry: BlockTypeRegistry, tree: BlockTree): BlockDocumentJson => ({
  format: JSON_FORMAT,
  version: JSON_VERSION,
  blocks: tree.blocks.map(block => blockToJson(registry, block)),
});

interface JsonReading extends FormatContext {
  report: LossReport;
  /** How many blocks were read. */
  count: number;
}

/** The name of an entry for a loss: its type, or `(invalid)`. */
const nameOf = (entry: unknown): string => (isPlainObject(entry) && isBlockTypeName(entry.type) ? entry.type : '(invalid)');

/** Attributes of an entry as `readAttrs()` takes them. */
const rawAttrsOf = (entry: Record<string, unknown>): RawAttrs => {
  if (!hasOwn(entry, 'attrs') || entry.attrs === undefined) return undefined;
  return isPlainObject(entry.attrs) ? entry.attrs : 'invalid';
};

/** The JSON of the delimiter of an entry written as it is: its attributes when they are plain JSON (else none, reported). */
const headOf = (reading: JsonReading, entry: Record<string, unknown>): string => {
  const name = entry.type as string;
  let attrs: Record<string, JsonValue> = {};
  if (isPlainObject(entry.attrs) && !jsonProblem(entry.attrs)) attrs = { ...(entry.attrs as Record<string, JsonValue>) };
  else if (entry.attrs !== undefined) reading.report('attr', `${name}.*`);
  delete attrs[TEXT_TYPE_KEY];
  if (typeof entry.value === 'string' && isTextTypeName(entry.textType)) attrs = { [TEXT_TYPE_KEY]: entry.textType, ...attrs };
  const json = delimiterJson(attrs);
  if (json.length <= MAX_ATTRS_LENGTH) return json;
  reading.report('attr', `${name}.*`);
  return '';
};

/**
 * The source of an entry the model cannot read as a block (of a type that is not registered, where it may not be, without
 * a required attribute, with content its kind does not have), in the string format: what it holds written as it is, not
 * read, without recursion, into one list of parts. A text entry keeps its value, not its children; the source of an opaque
 * entry in it is kept when it is one block. What is left out is reported.
 */
const sourceOf = (reading: JsonReading, entry: Record<string, unknown>, depth: number): string => {
  const out: string[] = [];
  const stack: { name: string; items: readonly unknown[]; index: number; depth: number }[] = [];
  /** Writes an entry, or opens it when it has children; whether it is written whole. */
  const start = (item: Record<string, unknown>, at: number): boolean => {
    const name = item.type as string;
    if (typeof item.value === 'string') {
      if (Array.isArray(item.children)) for (const child of item.children) reading.report('block', nameOf(child));
      out.push(writeText(name, headOf(reading, item), item.value));
      return true;
    }
    if (!Array.isArray(item.children)) {
      out.push(writeLeaf(name, headOf(reading, item)));
      return true;
    }
    out.push(opening(name, headOf(reading, item)), '\n');
    stack.push({ name, items: item.children, index: 0, depth: at });
    return false;
  };
  start(entry, depth);
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.index >= top.items.length) {
      stack.pop();
      out.push(closing(top.name));
      if (stack.length) out.push('\n');
      continue;
    }
    const item = top.items[top.index++];
    if (!isPlainObject(item) || !isBlockTypeName(item.type) || top.depth + 1 > MAX_DEPTH || (hasOwn(item, 'source') && typeof item.source !== 'string')) {
      reading.report('block', nameOf(item));
      continue;
    }
    if (typeof item.source === 'string') {
      const source = selfContainedSource(item.source);
      if (source === undefined) reading.report('block', item.type);
      else out.push(source, '\n');
    } else if (start(item, top.depth + 1)) out.push('\n');
  }
  return out.join('');
};

/** The blocks a source reads as where it is, as the string format reads it, within the bound of the tree. */
const readSource = (reading: JsonReading, source: string, parent: BlockType | null, depth: number, name: string): Block[] => {
  const limit = MAX_BLOCKS - reading.count;
  if (limit <= 0) {
    reading.report('block', name);
    return [];
  }
  const blocks = parseBlocks(reading, source, parent, depth, reading.report, limit);
  for (const block of blocks) reading.count += sizeOf(block);
  return blocks;
};

/** The blocks of an entry, read in a parent at a depth: one, none (dropped, and reported), or those of a source. */
const readEntry = (reading: JsonReading, entry: unknown, parent: BlockType | null, depth: number): Block[] => {
  if (depth > MAX_DEPTH || reading.count >= MAX_BLOCKS || !isPlainObject(entry) || !isBlockTypeName(entry.type)) {
    reading.report('block', nameOf(entry));
    return [];
  }
  if (hasOwn(entry, 'source')) {
    if (typeof entry.source !== 'string') {
      reading.report('block', entry.type);
      return [];
    }
    // An opaque block: its source, read where it is, as the string format reads it (it may read as a block now).
    return readSource(reading, entry.source, parent, depth, entry.type);
  }
  const type = reading.registry.get(entry.type);
  // What the model cannot read as a block is written in the string format and read so: an opaque block, mostly.
  const opaque = () => readSource(reading, sourceOf(reading, entry, depth), parent, depth, entry.type as string);
  if (!type || !admits(parent, type)) return opaque();
  const kind = kindOf(type);
  const pending: [Parameters<LossReport>[0], string, string | undefined][] = [];
  const textTypeField = { value: entry.textType, given: hasOwn(entry, TEXT_TYPE_KEY) };
  const { attrs, textType, missing } = readBlockAttrs(type, rawAttrsOf(entry), (k, name, fallback) => pending.push([k, name, fallback]), textTypeField);
  const hasChildren = Array.isArray(entry.children) && entry.children.length > 0;
  const hasValue = typeof entry.value === 'string';
  if (missing.length || (kind === 'leaf' && (hasChildren || hasValue)) || (kind === 'container' && hasValue) || (kind === 'text' && hasChildren)) return opaque();
  for (const [k, name, fallback] of pending) reading.report(k, name, fallback);
  reading.count++;
  if (kind === 'text') return [textBlock(newBlockId(), type.name, attrs, textType as string, hasValue ? (entry.value as string) : '')];
  if (kind === 'container') {
    const children = Array.isArray(entry.children) ? readEntries(reading, entry.children, type, depth + 1) : [];
    return [containerBlock(newBlockId(), type.name, attrs, children)];
  }
  return [leafBlock(newBlockId(), type.name, attrs)];
};

/** The blocks of a list of entries. */
const readEntries = (reading: JsonReading, entries: readonly unknown[], parent: BlockType | null, depth: number): Block[] => {
  const blocks: Block[] = [];
  for (let i = 0; i < entries.length; i++) for (const block of readEntry(reading, entries[i], parent, depth)) blocks.push(block);
  return blocks;
};

/**
 * Reads the JSON form of a tree, a string or a parsed value, from untrusted input. Never throws: `{ ok: false, error }` when
 * it is not JSON of this format and version; else the tree and what it lost (attributes refused for their defaults, blocks
 * past the bounds or that could not be kept). Blocks of a type that is not registered, or where they may not be, are kept
 * as opaque blocks.
 */
export const treeFromJson = (context: FormatContext, input: unknown): BlockJsonResult => {
  try {
    let json = input;
    if (typeof input === 'string') {
      try {
        json = JSON.parse(input);
      } catch {
        return { ok: false, error: 'The text is not JSON.' };
      }
    }
    if (!isPlainObject(json)) return { ok: false, error: 'The JSON of a tree of blocks is an object: { "format": "k-meleon/blocks", "version": 1, "blocks": [...] }.' };
    if (json.format !== JSON_FORMAT) return { ok: false, error: `The JSON is not of the format "${JSON_FORMAT}".` };
    if (json.version !== JSON_VERSION) return { ok: false, error: `The version ${JSON.stringify(json.version)} of the format is not one this version reads (${JSON_VERSION}).` };
    if (!Array.isArray(json.blocks)) return { ok: false, error: 'The JSON has no "blocks" list.' };
    const { losses, report } = lossCollector();
    const reading: JsonReading = { ...context, report, count: 0 };
    const blocks = readEntries(reading, json.blocks, null, 1);
    return { ok: true, tree: treeOf(blocks), losses };
  } catch (error) {
    // Only a hostile object (a getter or a proxy that throws) gets here: JSON text does not.
    return { ok: false, error: `The JSON could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
};

// The JSON form of a tree (docs/adr/0007-block-model.md): `toJSON()` writes it, `fromJSON()` reads it from untrusted input,
// checking every block against its type, never throwing, in time linear in the size of the input.

import type { JsonValue } from '../document';
import { attrsToWrite, delimiterJson, isTextTypeName, jsonProblem, readAttrs } from './attrs';
import type { LossReport, RawAttrs } from './attrs';
import { lossCollector, parseBlocks, writeContainer, writeLeaf, writeText } from './format';
import type { FormatContext } from './format';
import { MAX_ATTRS_LENGTH, MAX_BLOCKS, MAX_DEPTH, TEXT_TYPE_KEY, hasOwn, isBlockTypeName, isPlainObject } from './limits';
import { admits, containerBlock, kindOf, leafBlock, newBlockId, opaqueBlock, textBlock, treeOf, walkBlocks } from './tree';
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
 * a required attribute), in the string format, so that it is kept as an opaque block: what it holds written as it is, not
 * read, without recursion. An entry that is not a block, or past the bounds, is left out and reported.
 */
const sourceOf = (reading: JsonReading, entry: Record<string, unknown>, depth: number): string => {
  const written = (item: Record<string, unknown>): string | undefined => {
    if (typeof item.value === 'string') return writeText(item.type as string, headOf(reading, item), item.value);
    return Array.isArray(item.children) ? undefined : writeLeaf(item.type as string, headOf(reading, item));
  };
  const direct = written(entry);
  if (direct !== undefined) return direct;
  interface Frame {
    name: string;
    json: string;
    items: readonly unknown[];
    index: number;
    parts: string[];
    depth: number;
  }
  const frame = (item: Record<string, unknown>, at: number): Frame => ({
    name: item.type as string,
    json: headOf(reading, item),
    items: item.children as unknown[],
    index: 0,
    parts: [],
    depth: at,
  });
  const stack: Frame[] = [frame(entry, depth)];
  for (;;) {
    const top = stack[stack.length - 1];
    if (top.index >= top.items.length) {
      stack.pop();
      const container = writeContainer(top.name, top.json, top.parts);
      if (!stack.length) return container;
      stack[stack.length - 1].parts.push(container);
      continue;
    }
    const item = top.items[top.index++];
    if (
      !isPlainObject(item) ||
      !isBlockTypeName(item.type) ||
      top.depth + 1 > MAX_DEPTH ||
      reading.count >= MAX_BLOCKS ||
      (hasOwn(item, 'source') && typeof item.source !== 'string')
    ) {
      reading.report('block', nameOf(item));
      continue;
    }
    reading.count++;
    if (typeof item.source === 'string') top.parts.push(item.source);
    else if (written(item) !== undefined) top.parts.push(written(item) as string);
    else stack.push(frame(item, top.depth + 1));
  }
};

/** An entry that cannot be a block: an opaque block of its source, when that reads back as one where it is; else dropped. */
const opaqueEntry = (reading: JsonReading, entry: Record<string, unknown>, parent: BlockType | null, depth: number): Block[] => {
  const block = opaqueBlock(newBlockId(), entry.type as string, sourceOf(reading, entry, depth));
  if (isOpaqueThere(reading, block.source, parent, depth)) return [block];
  reading.report('block', entry.type as string);
  return [];
};

const isOpaqueThere = (reading: JsonReading, source: string, parent: BlockType | null, depth: number): boolean => {
  const read = parseBlocks(reading, source, parent, depth);
  return read.length === 1 && read[0].kind === 'opaque' && read[0].source === source;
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
    const kept: Block[] = [];
    for (const block of parseBlocks(reading, entry.source, parent, depth, reading.report)) {
      let count = 0;
      walkBlocks([block], () => count++);
      if (reading.count + count > MAX_BLOCKS) reading.report('block', block.type);
      else {
        reading.count += count;
        kept.push(block);
      }
    }
    return kept;
  }
  const type = reading.registry.get(entry.type);
  if (!type || !admits(parent, type)) return opaqueEntry(reading, entry, parent, depth);
  const kind = kindOf(type);
  const pending: [Parameters<LossReport>[0], string, string | undefined][] = [];
  const textTypeField = { value: entry.textType, given: hasOwn(entry, TEXT_TYPE_KEY) };
  const collect: LossReport = (k, name, fallback) => pending.push([k, name, fallback]);
  let { attrs, textType, missing } = readAttrs(type, rawAttrsOf(entry), collect, textTypeField);
  if (JSON.stringify(attrs).length > MAX_ATTRS_LENGTH) {
    // Too long as a whole: the defaults, as for attributes of a delimiter that are too long.
    pending.length = 0;
    ({ attrs, textType, missing } = readAttrs(type, 'invalid', collect, textTypeField));
  }
  const hasChildren = Array.isArray(entry.children) && entry.children.length > 0;
  const hasValue = typeof entry.value === 'string';
  if (missing.length || (kind === 'leaf' && (hasChildren || hasValue)) || (kind === 'container' && hasValue) || (kind === 'text' && hasChildren))
    return opaqueEntry(reading, entry, parent, depth);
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
  for (let i = 0; i < entries.length; i++) {
    if (reading.count >= MAX_BLOCKS) {
      reading.report('block', nameOf(entries[i]));
      continue;
    }
    for (const block of readEntry(reading, entries[i], parent, depth)) blocks.push(block);
  }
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

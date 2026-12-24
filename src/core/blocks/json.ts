// The JSON form of a tree (docs/adr/0007-block-model.md): `toJSON()` writes it, `fromJSON()` reads it from untrusted input,
// checking every block against its type, never throwing, in time linear in the size of the input.

import type { JsonValue } from '../document';
import { attrsToWrite, delimiterJson, isTextTypeName, jsonProblem, readAttrs } from './attrs';
import type { LossReport, RawAttrs } from './attrs';
import { lossCollector, parseBlocks, serializeBlock, writeContainer, writeLeaf, writeText } from './format';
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

/** A parent that takes anything: the children of a block of an unknown type, read only to be written in its source. */
const ANY = Symbol('any parent');
type Parent = BlockType | null | typeof ANY;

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

/**
 * The source of an entry the model cannot read as a block (of a type that is not registered, where it may not be, without
 * a required attribute), in the string format, so that it is kept as an opaque block. Its attributes are written as they
 * are when they are plain JSON (not, else); its children are read as entries. `undefined` when there is nothing to write.
 */
const sourceOf = (reading: JsonReading, entry: Record<string, unknown>, depth: number): string | undefined => {
  const name = entry.type as string;
  let attrs: Record<string, JsonValue> = {};
  if (isPlainObject(entry.attrs) && !jsonProblem(entry.attrs)) attrs = { ...(entry.attrs as Record<string, JsonValue>) };
  else if (entry.attrs !== undefined) reading.report('attr', `${name}.*`);
  delete attrs[TEXT_TYPE_KEY];
  let json = delimiterJson(attrs);
  if (json.length > MAX_ATTRS_LENGTH) {
    reading.report('attr', `${name}.*`);
    json = '';
  }
  if (typeof entry.value === 'string') {
    const withType = isTextTypeName(entry.textType) ? delimiterJson({ [TEXT_TYPE_KEY]: entry.textType, ...attrs }) : json;
    return writeText(name, withType.length > MAX_ATTRS_LENGTH ? json : withType, entry.value);
  }
  if (Array.isArray(entry.children)) {
    const children = readEntries(reading, entry.children, ANY, depth + 1).map(child => serializeBlock(reading.registry, child));
    return writeContainer(name, json, children);
  }
  return writeLeaf(name, json);
};

/** An entry that cannot be a block: an opaque block of its source, when that reads back as one where it is; else dropped. */
const opaqueEntry = (reading: JsonReading, entry: Record<string, unknown>, parent: Parent, depth: number): Block[] => {
  const source = sourceOf(reading, entry, depth);
  const block = source === undefined ? undefined : opaqueBlock(newBlockId(), entry.type as string, source);
  if (block && (parent === ANY || isOpaqueThere(reading, block.source, parent))) return [block];
  reading.report('block', entry.type as string);
  return [];
};

const isOpaqueThere = (reading: JsonReading, source: string, parent: BlockType | null): boolean => {
  const read = parseBlocks(reading, source, parent);
  return read.length === 1 && read[0].kind === 'opaque' && read[0].source === source;
};

/** The blocks of an entry, read in a parent at a depth: one, none (dropped, and reported), or those of a source. */
const readEntry = (reading: JsonReading, entry: unknown, parent: Parent, depth: number): Block[] => {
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
    for (const block of parseBlocks(reading, entry.source, parent === ANY ? null : parent, depth, reading.report)) {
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
  if (!type || (parent !== ANY && !admits(parent, type))) return opaqueEntry(reading, entry, parent, depth);
  const kind = kindOf(type);
  const pending: [Parameters<LossReport>[0], string, string | undefined][] = [];
  const { attrs, textType, missing } = readAttrs(type, rawAttrsOf(entry), (k, name, fallback) => pending.push([k, name, fallback]), {
    value: entry.textType,
    given: hasOwn(entry, TEXT_TYPE_KEY),
  });
  const hasChildren = Array.isArray(entry.children) && entry.children.length > 0;
  const hasValue = typeof entry.value === 'string';
  if (missing.length || (kind === 'leaf' && (hasChildren || hasValue)) || (kind === 'container' && hasValue) || (kind === 'text' && hasChildren))
    return opaqueEntry(reading, entry, parent, depth);
  for (const [k, name, fallback] of pending) reading.report(k, name, fallback);
  if (JSON.stringify(attrs).length > MAX_ATTRS_LENGTH) return opaqueEntry(reading, entry, parent, depth);
  reading.count++;
  if (kind === 'text') return [textBlock(newBlockId(), type.name, attrs, textType as string, hasValue ? (entry.value as string) : '')];
  if (kind === 'container') {
    const children = Array.isArray(entry.children) ? readEntries(reading, entry.children, type, depth + 1) : [];
    return [containerBlock(newBlockId(), type.name, attrs, children)];
  }
  return [leafBlock(newBlockId(), type.name, attrs)];
};

/** The blocks of a list of entries. */
const readEntries = (reading: JsonReading, entries: readonly unknown[], parent: Parent, depth: number): Block[] => {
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

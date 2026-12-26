import { describe, expect, it } from 'vitest';
import { fr } from './fr';
import { BUILT_IN_TYPES } from '../built-in-types';
import { DEFAULT_LABELS } from '../components/km-editor/form';
import { BLOCK_BUILDER_LABELS } from '../components/km-block-builder/labels';
import { AUTOCOMPLETE_LABELS } from '../autocomplete/labels';
import { STANDARD_LABELS } from '../components/km-toolbar/labels';
import type { TextType } from '../core';
import { plain } from '../types/plain';

// Completeness of the French table: the keys are collected from the editor and from the built-in types, not listed here, so that a
// key added later (or a new built-in type) fails until it has a French text.

const french: Readonly<Record<string, string>> = fr;

/** Every label key a type shows: its `labels`, and the keys its schema, commands, prompts and toolbar refer to. */
const keysOf = (type: TextType): string[] => {
  const specs = [type.schema.blocks, type.schema.marks, type.schema.atoms].flatMap(kind => Object.values(kind ?? {}));
  const commands = [...(type.commands ?? []), ...(type.plugins ?? []).flatMap(plugin => plugin.commands ?? [])];
  const prompts = commands.flatMap(command => (command.prompt ? [...command.prompt.fields, ...(command.prompt.remove ? [command.prompt.remove] : [])] : []));
  const items = (type.toolbar ?? []).flatMap(item => (item === 'separator' ? [] : 'items' in item ? [item, ...item.items] : [item]));
  return [
    ...Object.keys(type.labels ?? {}),
    ...[...specs, ...commands, ...prompts, ...items].flatMap(entry => {
      const { label } = entry as { label?: string };
      return label ? [label] : [];
    }),
  ];
};

const builtInTypes = async (): Promise<TextType[]> => [plain, ...(await Promise.all(BUILT_IN_TYPES.map(async ([, load]) => ((await load()) as { default: TextType }).default)))];

const placeholders = (text: string) => (text.match(/\{[\w-]+\}/g) ?? []).sort();

describe('the French label table', () => {
  it('has a text for every key of the standard vocabulary, of the editor, of the autocompletion, of the block builder and of the built-in types', async () => {
    const keys = [
      ...Object.keys(STANDARD_LABELS),
      ...Object.keys(BLOCK_BUILDER_LABELS),
      ...Object.keys(AUTOCOMPLETE_LABELS),
      ...Object.keys(DEFAULT_LABELS),
      ...(await builtInTypes()).flatMap(keysOf),
    ];
    expect([...new Set(keys)].filter(key => !french[key]?.trim())).toEqual([]);
  });

  it('keeps the placeholders of the English texts', async () => {
    const tables = [STANDARD_LABELS, BLOCK_BUILDER_LABELS, AUTOCOMPLETE_LABELS, ...(await builtInTypes()).map(type => type.labels ?? {})];
    for (const table of tables) {
      for (const [key, english] of Object.entries(table)) expect(placeholders(french[key] ?? ''), key).toEqual(placeholders(english ?? ''));
    }
  });

  it('puts a no-break space before the double punctuation', () => {
    expect(Object.entries(french).filter(([, text]) => /(^|[^\u00a0\u202f])[:;?!](\s|$)/.test(text))).toEqual([]);
  });
});

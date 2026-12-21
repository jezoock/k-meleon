import { describe, expect, it } from 'vitest';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import * as fixtures from '../../test/fixtures/text-types';
import { defineTextType, isDefinedTextType } from './define';
import { createTextTypeRegistry } from './registry';
import type { TextType } from './text-type';
import { TextTypeDefinitionError, textTypeIssues } from './validate';

const base = {
  name: 'notes',
  label: 'Notes',
  schema: {
    blocks: {
      paragraph: {},
      heading: { attrs: { level: { type: 'number', default: 1 } } },
    },
    marks: { bold: {}, link: { attrs: { href: { type: 'string', format: 'url' } } } },
  },
  syntax: { marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '**' }] },
  commands: [{ id: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] }],
  keymap: { 'Mod-b': 'bold' },
  toolbar: [{ command: 'bold' }, 'separator', { command: 'undo' }],
} satisfies TextType;

/** The issues of the base definition with some of its fields replaced. */
const issuesOf = (changes: object): string[] => textTypeIssues({ ...base, ...changes }).map(issue => `${issue.path}: ${issue.message}`);

describe('textTypeIssues', () => {
  it('finds nothing in a valid definition, the built-in types and the fixtures', () => {
    for (const type of [base, plain, markdown, ...Object.values(fixtures)])
      if (typeof type === 'object' && 'schema' in type) expect(textTypeIssues(type), (type as TextType).name).toEqual([]);
  });

  it.each<[string, object, string, RegExp]>([
    ['a name that is not kebab-case', { name: 'My Notes' }, 'name', /kebab-case/],
    ['a missing label', { label: '' }, 'label', /missing/],
    ['no blocks', { schema: { blocks: {} } }, 'schema.blocks', /at least one block/],
    ['a sourceView that is not a boolean', { sourceView: 'no' }, 'sourceView', /boolean/],
    ['a mark with the name of a block', { schema: { ...base.schema, marks: { ...base.schema.marks, paragraph: {} } } }, 'schema.marks.paragraph', /also a block/],
    ['an unknown attribute type', { schema: { ...base.schema, atoms: { a: { attrs: { x: { type: 'date' } } } } } }, 'schema.atoms.a.attrs.x.type', /not a type/],
    [
      'a default of another type',
      { schema: { ...base.schema, atoms: { a: { attrs: { x: { type: 'number', default: '1' } } } } } },
      'schema.atoms.a.attrs.x.default',
      /must be a number/,
    ],
    [
      'an unsafe default URL',
      { schema: { ...base.schema, atoms: { a: { attrs: { x: { type: 'string', format: 'url', default: 'javascript:1' } } } } } },
      'schema.atoms.a.attrs.x.default',
      /safe URL/,
    ],
    ['a placeholder that is no attribute', { schema: { ...base.schema, atoms: { a: { text: '{label}' } } } }, 'schema.atoms.a.text', /placeholder \{label\}/],
    [
      'an excluded mark that is not there',
      { schema: { ...base.schema, marks: { ...base.schema.marks, code: { excludes: ['nope'] } } } },
      'schema.marks.code.excludes[0]',
      /no mark "nope"/,
    ],
    [
      'a mark of a block that is not there',
      { schema: { ...base.schema, blocks: { ...base.schema.blocks, paragraph: { marks: ['nope'] } } } },
      'schema.blocks.paragraph.marks[0]',
      /no mark/,
    ],
    ['a dangerous render tag', { schema: { ...base.schema, blocks: { paragraph: { render: { tag: 'script' } } } } }, 'schema.blocks.paragraph.render.tag', /may not render/],
    ['a content expression with an unknown name', { schema: { ...base.schema, content: 'nope+' } }, 'schema.content', /names "nope"/],
    ['an unbalanced content expression', { schema: { ...base.schema, content: '(paragraph' } }, 'schema.content', /not closed/],
    ['mixed content', { schema: { ...base.schema, blocks: { ...base.schema.blocks, q: { content: '(paragraph | text)+' } } } }, 'schema.blocks.q.content', /mixes/],
    [
      'content that cannot be created',
      { schema: { ...base.schema, blocks: { ...base.schema.blocks, q: { content: 'h+' }, h: { attrs: { x: { type: 'string' } } } } } },
      'schema.blocks.q.content',
      /cannot create/,
    ],
    ['neither syntax nor codec', { syntax: undefined }, 'syntax', /missing/],
    ['a rule for an unknown mark', { syntax: { marks: [{ kind: 'delimiter', mark: 'nope', delimiter: '**' }] } }, 'syntax.marks[0]', /no mark "nope"/],
    ['a rule for an unknown block', { syntax: { blocks: [{ kind: 'prefix', block: 'nope', prefix: '# ' }] } }, 'syntax.blocks[0]', /no block "nope"/],
    ['an error of the syntax compiler', { syntax: { marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '*_' }] } }, 'syntax.marks[0]', /one character/],
    ['an unknown default block', { syntax: { defaultBlock: 'nope' } }, 'syntax.defaultBlock', /no block "nope"/],
    ['a kind of rule that is not there', { syntax: { blocks: [{ kind: 'regex', block: 'paragraph' }] } }, 'syntax.blocks[0]', /not a kind/],
    ['a command declared twice', { commands: [...base.commands, ...base.commands] }, 'commands[1].id', /twice/],
    ['a command id that is not kebab-case', { commands: [...base.commands, { id: 'Bold!', run: [] }] }, 'commands[1].id', /kebab-case/],
    ['an operation on an unknown mark', { commands: [{ id: 'bold', run: [{ op: 'toggleMark', mark: 'nope' }] }] }, 'commands[0].run[0].mark', /no mark "nope"/],
    ['an operation on an unknown block', { commands: [{ id: 'bold', run: [{ op: 'setBlock', block: 'nope' }] }] }, 'commands[0].run[0].block', /no block "nope"/],
    [
      'an attribute of an operation that is not one',
      { commands: [{ id: 'bold', run: [{ op: 'setBlock', block: 'heading', attrs: { size: 1 } }] }] },
      'commands[0].run[0].attrs.size',
      /not an attribute/,
    ],
    ['an inserted node that is not there', { commands: [{ id: 'bold', run: [{ op: 'insertNode', node: { type: 'nope' } }] }] }, 'commands[0].run[0].node.type', /no node/],
    ['an unknown operation', { commands: [{ id: 'bold', run: [{ op: 'explode' }] }] }, 'commands[0].run[0].op', /not an edit operation/],
    ['a state query of an unknown block', { commands: [{ id: 'bold', run: [], isEnabled: { within: 'nope' } }] }, 'commands[0].isEnabled.within', /no block/],
    [
      'a prompt field from an unknown mark',
      { commands: [{ id: 'bold', run: [], prompt: { fields: [{ name: 'href', label: 'url', kind: 'url', from: { mark: 'nope' } }] } }] },
      'commands[0].prompt.fields[0].from.mark',
      /no mark/,
    ],
    [
      'a prompt field of an unknown kind',
      { commands: [{ id: 'bold', run: [], prompt: { fields: [{ name: 'a', label: 'b', kind: 'date' }] } }] },
      'commands[0].prompt.fields[0].kind',
      /not a kind/,
    ],
    [
      'a prompt that removes with an unknown command',
      { commands: [{ id: 'bold', run: [], prompt: { fields: [{ name: 'a', label: 'b', kind: 'text' }], remove: { command: 'nope', label: 'x' } } }] },
      'commands[0].prompt.remove.command',
      /does not exist/,
    ],
    ['a toolbar button of an unknown command', { toolbar: ['separator', { command: 'nope' }] }, 'toolbar[1].command', /"nope" does not exist/],
    ['a button of an unknown command in a group', { toolbar: [{ label: 'g', items: [{ command: 'nope' }] }] }, 'toolbar[0].items[0].command', /does not exist/],
    ['a key binding to an unknown command', { keymap: { 'Mod-x': { command: 'nope' } } }, 'keymap["Mod-x"]', /does not exist/],
    ['a chord that is not one', { keymap: { 'Cmd-b': 'bold' } }, 'keymap["Cmd-b"]', /unknown modifier/],
    ['toggle-source without a source view', { sourceView: false, toolbar: [{ command: 'toggle-source' }] }, 'toolbar[0].command', /unavailable/],
    ['an input rule of an unknown block', { inputRules: [{ match: '^a', setBlock: 'nope' }] }, 'inputRules[0]', /block "nope"/],
    ['an input rule that does not compile', { inputRules: [{ match: '(', setBlock: 'heading' }] }, 'inputRules[0]', /regular expression/],
    ['a behavior of an unknown block', { behaviors: { uppercase: ['nope'] } }, 'behaviors.uppercase[0]', /no block/],
    ['a clipboard content that is not one', { clipboard: { write: { 'text/plain': 'Rich Text' } } }, 'clipboard.write["text/plain"]', /not a content/],
    ['a plugin key binding to an unknown command', { plugins: [{ name: 'p', keymap: { 'Mod-p': 'nope' } }] }, 'plugins[0].keymap["Mod-p"]', /does not exist/],
  ])('reports %s', (_name, changes, path, message) => {
    const issues = textTypeIssues({ ...base, ...changes });
    expect(issues.map(issue => issue.path)).toContain(path);
    expect(issues.find(issue => issue.path === path)?.message).toMatch(message);
  });

  it('accepts the commands of plugins, and never throws', () => {
    expect(issuesOf({ plugins: [{ name: 'p', commands: [{ id: 'p-run', run: [] }] }], toolbar: [{ command: 'p-run' }] })).toEqual([]);
    for (const value of [undefined, null, 3, {}, { name: 'x', schema: null }, { ...base, syntax: { marks: [null] }, commands: [null], toolbar: [3] }])
      expect(textTypeIssues(value).length).toBeGreaterThan(0);
  });
});

describe('defineTextType', () => {
  it('returns a frozen copy, and leaves the definition as it was', () => {
    const type = defineTextType(base);
    expect(type).toEqual(base);
    expect(type).not.toBe(base);
    expect(Object.isFrozen(type)).toBe(true);
    expect(Object.isFrozen(type.schema.blocks.heading)).toBe(true);
    expect(Object.isFrozen(type.toolbar)).toBe(true);
    expect(Object.isFrozen(base.schema)).toBe(false);
    expect(isDefinedTextType(type)).toBe(true);
  });

  it('copies and freezes the objects of codec, plugins and highlight, and keeps their functions and instances', () => {
    const codec = { parse: () => ({ type: 'doc' as const, content: [] }), serialize: () => '' };
    const cache = new Map<string, number>();
    const setup = () => undefined;
    const plugin = { name: 'p', keymap: { 'Mod-p': 'bold' }, commands: [{ id: 'p-run', run: [] }], setup, cache };
    const type = defineTextType({ ...base, codec, plugins: [plugin] });
    expect(type.codec).toEqual(codec);
    expect(type.codec?.parse).toBe(codec.parse);
    expect(Object.isFrozen(type.codec)).toBe(true);
    expect(type.plugins?.[0].setup).toBe(setup);
    expect((type.plugins?.[0] as typeof plugin).cache).toBe(cache);
    expect(Object.isFrozen(cache)).toBe(false);
    expect(Object.isFrozen(plugin)).toBe(false);
    expect(Object.isFrozen(plugin.keymap)).toBe(false);
  });

  it('refuses a change to what was checked, nested arrays and objects included', () => {
    const type = defineTextType({ ...base, plugins: [{ name: 'p', keymap: { 'Mod-p': 'bold' }, commands: [{ id: 'p-run', run: [] }] }] });
    const plugin = type.plugins?.[0] as unknown as { keymap: Record<string, string>; commands: unknown[]; name: string };
    expect(() => (plugin.keymap['Nope-x'] = 'gone')).toThrow(TypeError);
    expect(() => plugin.commands.push({ id: 'x' })).toThrow(TypeError);
    expect(() => (plugin.name = 'q')).toThrow(TypeError);
    expect(() => (type.plugins as unknown as unknown[]).push(plugin)).toThrow(TypeError);
    expect(() => (type.commands as unknown as unknown[]).pop()).toThrow(TypeError);
    expect(() => ((type.keymap as Record<string, string>)['Mod-x'] = 'gone')).toThrow(TypeError);
    const changed = (value: unknown): boolean => typeof value !== 'object' || value === null || (Object.isFrozen(value) && Object.values(value).every(changed));
    expect(changed(type)).toBe(true);
  });

  it('accepts what the built-in types are, unchanged', () => {
    expect(defineTextType(markdown)).toEqual(markdown);
    expect(defineTextType(plain)).toEqual(plain);
  });

  it('lists every problem in one error', () => {
    const broken = { ...base, label: '', syntax: { marks: [{ kind: 'delimiter', mark: 'nope', delimiter: '*' }] }, toolbar: [{ command: 'gone' }] } as TextType;
    let error: unknown;
    try {
      defineTextType(broken);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(TextTypeDefinitionError);
    const { issues, message } = error as TextTypeDefinitionError;
    expect(issues.map(issue => [issue.textType, issue.path])).toEqual([
      ['notes', 'label'],
      ['notes', 'syntax.marks[0]'],
      ['notes', 'toolbar[0].command'],
    ]);
    expect(message.split('\n')).toEqual([
      'The definition of the text type "notes" has 3 problems:',
      '  1. label: is missing. Give the name shown to users ("My markup").',
      '  2. syntax.marks[0]: the delimiter rule of "nope": the schema has no mark "nope". Add it to the schema, or fix the name in the syntax.',
      expect.stringMatching(/^ {2}3\. toolbar\[0\]\.command: the command "gone" does not exist\./),
    ]);
  });

  it('makes a typo in a reference a compile-time error', () => {
    expect(() =>
      defineTextType({
        name: 'typo',
        label: 'Typo',
        schema: { blocks: { paragraph: {} } },
        syntax: {},
        commands: [{ id: 'mine', run: [] }],
        // @ts-expect-error: no command "mien"
        toolbar: [{ command: 'undo' }, { label: 'g', items: [{ command: 'mien' }] }],
      }),
    ).toThrow(TextTypeDefinitionError);
    expect(() =>
      defineTextType({
        name: 'typo',
        label: 'Typo',
        schema: { blocks: { paragraph: {} }, marks: { bold: {} } },
        syntax: {},
        commands: [{ id: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] }],
        // @ts-expect-error: no command "bodl"
        keymap: { 'Mod-b': 'bodl' },
      }),
    ).toThrow(/bodl/);
    expect(() =>
      defineTextType({
        name: 'typo',
        label: 'Typo',
        schema: { blocks: { paragraph: {} }, marks: { bold: {} } },
        syntax: {},
        // @ts-expect-error: no mark "bodl"
        commands: [{ id: 'bold', run: [{ op: 'toggleMark', mark: 'bodl' }] }],
      }),
    ).toThrow(/bodl/);
    expect(() =>
      defineTextType({
        name: 'typo',
        label: 'Typo',
        schema: { blocks: { paragraph: {} } },
        syntax: {},
        // @ts-expect-error: no block "headign"
        commands: [{ id: 'h', run: [{ op: 'setBlock', block: 'headign' }] }],
      }),
    ).toThrow(/headign/);
  });
});

describe('the registry', () => {
  const broken = { ...base, name: 'broken', toolbar: [{ command: 'nope' }] } as TextType;

  it('holds a type that was not defined to the same rules, given as an object', () => {
    const registry = createTextTypeRegistry();
    expect(() => registry.register(broken)).toThrow(TextTypeDefinitionError);
    expect(registry.has('broken')).toBe(false);
  });

  it('holds a loaded type to them too', async () => {
    const registry = createTextTypeRegistry();
    registry.register('broken', async () => broken);
    await expect(registry.load('broken')).rejects.toBeInstanceOf(TextTypeDefinitionError);
  });

  it('keeps the object it was given', () => {
    const registry = createTextTypeRegistry();
    const type = defineTextType(base);
    registry.register(type);
    expect(registry.get('notes')).toBe(type);
  });
});

describe('the default block of a type without a syntax', () => {
  const codec = { parse: () => ({ type: 'doc' as const, content: [] }), serialize: () => '' };

  it.each(['(text | br)*', 'br* text*', 'br*'])('is a textblock with the content "%s", as the engine reads it', content => {
    expect(textTypeIssues({ name: 'lines', label: 'Lines', schema: { blocks: { paragraph: { content } }, atoms: { br: { text: '\n' } } }, codec })).toEqual([]);
  });

  it('holds no blocks', () => {
    const issues = textTypeIssues({ name: 'lines', label: 'Lines', schema: { blocks: { quote: { content: 'paragraph+' }, paragraph: {} } }, codec });
    expect(issues.map(issue => issue.path)).toEqual(['schema.blocks.quote']);
  });
});

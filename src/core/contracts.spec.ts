import { describe, expect, expectTypeOf, it } from 'vitest';
import { createAutocomplete } from '../autocomplete';
import { dataOnlyTextTypes, markdown, screenplay, textTypes } from '../../test/fixtures/text-types';
import { checkTextType, placeholders } from '../../test/helpers/text-types';
import { CORE_COMMAND_IDS } from './index';
import type {
  CommandSpec,
  CreateAutocomplete,
  EditorApi,
  EditorEventMap,
  EditorPlugin,
  InputRule,
  KmDocument,
  MarkRule,
  SyntaxDefinition,
  TextType,
  TextTypeRegistry,
  ValueChangeDetail,
} from './index';

// The fixtures of test/fixtures/text-types are typed with `satisfies TextType`: `npm run typecheck` is the first test.
// These tests check what types cannot: the names a type uses exist, and a declarative type is data.

describe('the text type fixtures', () => {
  it.each(textTypes.map(type => [type.name, type] as const))('%s: every reference resolves', (_name, type) => {
    expect(checkTextType(type)).toEqual([]);
  });

  it.each(dataOnlyTextTypes.map(type => [type.name, type] as const))('%s: is data (survives JSON)', (_name, type) => {
    expect(JSON.parse(JSON.stringify(type))).toEqual(type);
  });

  it('have unique names', () => {
    const names = textTypes.map(type => type.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('give the screenplay a transition from every element with text', () => {
    // A page break has no text: the caret is never in it.
    const textblocks = Object.keys(screenplay.schema.blocks).filter(name => name !== 'pageBreak');
    expect(Object.keys(screenplay.behaviors.blockFlow).sort()).toEqual(textblocks.sort());
  });
});

describe('the checker of the fixtures', () => {
  it('reads the placeholders of a template, not the braces of RTF', () => {
    expect(placeholders('[{label}]({kind}:{id})')).toEqual(['label', 'kind', 'id']);
    expect(placeholders('{\\rtf1\\ansi{\\fonttbl{\\f0 Times;}}\\u{code}?')).toEqual(['code']);
  });

  it('finds broken references', () => {
    const broken: TextType = {
      ...markdown,
      syntax: {
        ...markdown.syntax,
        marks: [
          { kind: 'template', mark: 'link', open: '[', close: ']({url})' },
          { kind: 'delimiter', mark: 'strong', delimiter: '**' },
        ],
      },
      toolbar: [{ command: 'missing' }],
      inputRules: [{ match: '(', setBlock: 'title' }],
    };
    expect(checkTextType(broken)).toEqual([
      'syntax template rule of link: unknown placeholder {url}',
      'syntax delimiter rule of strong: unknown mark "strong"',
      'toolbar: unknown command "missing"',
      'input rule (: invalid regular expression (',
      'input rule (: unknown block "title"',
    ]);
  });
});

describe('the plugin contract', () => {
  it('fits the autocompletion', () => {
    const plugin = createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: { search: () => [{ id: '42', label: 'Léa' }] } }] });
    expect(plugin.name).toBe('autocomplete');
    expect(typeof plugin.setup).toBe('function');
  });
});

describe('the contract types', () => {
  it('core commands are kebab-case', () => {
    expect(CORE_COMMAND_IDS.every(id => /^[a-z][a-z0-9-]*$/.test(id))).toBe(true);
  });

  it('accept the JSON of a document', () => {
    const document = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Hello' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hi ', marks: [{ type: 'bold' }] },
            { type: 'entity', attrs: { kind: 'user', id: '42', label: '@Léa' } },
          ],
        },
      ],
    } satisfies KmDocument;
    expectTypeOf(document).toExtend<KmDocument>();
    // @ts-expect-error The root is a `doc`.
    expectTypeOf({ type: 'paragraph', content: [] }).toExtend<KmDocument>();
  });

  it('require a format: a syntax or a full codec', () => {
    const base = { name: 'x', label: 'X', schema: { blocks: { paragraph: {} } } };
    expectTypeOf({ ...base, syntax: {} }).toExtend<TextType>();
    expectTypeOf({ ...base, codec: { parse: () => ({ type: 'doc' as const, content: [] }), serialize: () => '' } }).toExtend<TextType>();
    // A codec that only reads needs a syntax to write.
    expectTypeOf({ ...base, codec: { parse: () => ({ type: 'doc' as const, content: [] }) } }).not.toExtend<TextType>();
    expectTypeOf(base).not.toExtend<TextType>();
  });

  it('reject malformed rules', () => {
    expectTypeOf({ kind: 'delimiter', mark: 'bold', delimiter: '**' } as const).toExtend<MarkRule>();
    // A tag rule has a tag, not a delimiter.
    expectTypeOf({ kind: 'tag', mark: 'bold', delimiter: '**' } as const).not.toExtend<MarkRule>();
    // An input rule does one thing.
    expectTypeOf({ match: '^# $' } as const).not.toExtend<InputRule>();
    expectTypeOf({ match: '^# $', setBlock: 'heading', attrs: { level: { group: 0, as: 'length' } } } as const).toExtend<InputRule>();
    // Syntax is data: no function.
    expectTypeOf({ blocks: [{ kind: 'prefix', block: 'heading', prefix: () => '# ' }] } as const).not.toExtend<SyntaxDefinition>();
  });

  it('type commands as data or code', () => {
    expectTypeOf({ id: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] } as const).toExtend<CommandSpec>();
    expectTypeOf({ id: 'shout', run: () => true }).toExtend<CommandSpec>();
    expectTypeOf({ id: 'bold', run: [{ op: 'bold' }] } as const).not.toExtend<CommandSpec>();
  });

  it('type the editor API', () => {
    expectTypeOf<EditorEventMap['kmChange']>().toEqualTypeOf<CustomEvent<ValueChangeDetail>>();
    expectTypeOf<EditorApi['getValue']>().returns.toEqualTypeOf<Promise<string>>();
    expectTypeOf<EditorApi['mode']>().toEqualTypeOf<'rich' | 'source'>();
    expectTypeOf<ReturnType<TextTypeRegistry['load']>>().toEqualTypeOf<Promise<TextType>>();
    expectTypeOf(createAutocomplete).returns.toEqualTypeOf<EditorPlugin>();
    expectTypeOf(createAutocomplete).toExtend<CreateAutocomplete>();
  });

  it('type the plugins of the components as a read-only list, that of a text type included (ADR 0012)', () => {
    const plugin: EditorPlugin = { name: 'p' };
    const list: readonly EditorPlugin[] = [plugin];
    const type = {} as TextType;
    const editor = {} as HTMLKmEditorElement;
    const builder = {} as HTMLKmBlockBuilderElement;
    editor.plugins = list;
    editor.plugins = type.plugins!;
    builder.plugins = list;
    builder.plugins = type.plugins!;
    // What is read back is read-only too: assign a new list (a push into the one it has was seen only by a later change of the
    // text type, or a new block of a builder).
    // @ts-expect-error A read-only list has no push().
    const push = () => editor.plugins.push(plugin);
    // @ts-expect-error Nor that of the builder.
    const pushInBuilder = () => builder.plugins.push(plugin);
    expect([push, pushInBuilder]).toHaveLength(2);
    // The contract of the editor has what the component has.
    expectTypeOf<HTMLKmEditorElement['plugins']>().toEqualTypeOf<EditorApi['plugins']>();
    expectTypeOf<HTMLKmEditorElement['getEntities']>().toEqualTypeOf<EditorApi['getEntities']>();
    expectTypeOf<HTMLKmEditorElement>().toExtend<EditorApi>();
  });
});

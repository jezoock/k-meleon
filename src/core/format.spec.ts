import { describe, expect, it } from 'vitest';
import { fillTemplate, parseSyntax, readValue, serializeSyntax, writeValue } from './format';
import type { KmDocument, SyntaxDefinition, TextType } from './index';

const lines = (...texts: string[]): KmDocument => ({
  type: 'doc',
  content: texts.map(text => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })),
});

const base = { name: 'lines', label: 'Lines', schema: { blocks: { paragraph: {} } } } satisfies Omit<TextType, 'syntax'>;

/** Reads with a syntax, for a type of paragraphs (and lines). */
const read = (syntax: SyntaxDefinition, source: string) =>
  parseSyntax({ ...base, schema: { blocks: { paragraph: {}, line: {} } }, syntax }, syntax, source);

describe('the declarative syntax: default block and block separator', () => {
  it('reads one default block per item, the empty string as one empty block', () => {
    expect(read({}, 'a\nb')).toEqual(lines('a', 'b'));
    expect(read({}, '')).toEqual(lines(''));
    expect(read({ defaultBlock: 'line' }, 'x')).toEqual({ type: 'doc', content: [{ type: 'line', content: [{ type: 'text', text: 'x' }] }] });
  });

  it('keeps empty items: a trailing separator is an empty last block', () => {
    expect(read({ blockSeparator: '\n' }, 'a\n')).toEqual(lines('a', ''));
    expect(read({ blockSeparator: '\n' }, '\n\n')).toEqual(lines('', '', ''));
  });

  it('reads every line end as \\n', () => {
    expect(read({ blockSeparator: '\n' }, 'a\r\nb\rc')).toEqual(lines('a', 'b', 'c'));
  });

  it('reads the forms of a separator, and drops the last one of a terminating separator', () => {
    expect(read({ blockSeparator: { write: '\n\n', read: '\\n\\s*\\n' } }, 'a\n  \n\nb')).toEqual(lines('a', 'b'));
    expect(read({ blockSeparator: { write: ';', terminates: true } }, 'a;b;')).toEqual(lines('a', 'b'));
  });

  it('writes the text of the textblocks between separators', () => {
    const type = { ...base, syntax: {} } satisfies TextType;
    expect(serializeSyntax(type, type.syntax, lines('a', '', 'b'))).toBe('a\n\nb');
    expect(serializeSyntax(type, { blockSeparator: { write: ';', terminates: true } }, lines('a', 'b'))).toBe('a;b;');
    expect(serializeSyntax(type, { whitespace: { newline: '\r\n' } }, lines('a', 'b'))).toBe('a\r\nb');
  });

  it('writes nested blocks as their textblocks, and atoms as their text', () => {
    const type = {
      ...base,
      schema: { blocks: { paragraph: {}, quote: { content: 'block+' } }, atoms: { mention: { attrs: { label: { type: 'string' } }, text: '@{label}' }, icon: {} } },
      syntax: {},
    } satisfies TextType;
    const document: KmDocument = {
      type: 'doc',
      content: [
        { type: 'quote', content: lines('a', 'b').content },
        { type: 'paragraph', content: [{ type: 'text', text: 'hi ' }, { type: 'mention', attrs: { label: 'Léa' } }, { type: 'icon' }] },
      ],
    };
    expect(serializeSyntax(type, type.syntax, document)).toBe('a\nb\nhi @Léa');
  });

  it('refuses a definition it cannot honour, with the type, the rule and the reason', () => {
    expect(() => read({ marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '**' }] }, 'a')).toThrow(
      'The syntax of the text type "lines" cannot be honoured: marks[0] (delimiter rule of "bold"): the schema has no mark "bold".',
    );
    expect(() => read({ blockSeparator: { write: ';', read: 'x' } }, 'a')).toThrow(/blockSeparator: its read form does not read its written form/);
  });
});

describe('templates', () => {
  it('fill placeholders, and keep other braces', () => {
    expect(fillTemplate('[{label}]({kind}:{id})', { label: '@Léa', kind: 'user', id: '42' })).toBe('[@Léa](user:42)');
    expect(fillTemplate('{\\b {missing}}', {})).toBe('{\\b }');
  });
});

describe('reading and writing a value', () => {
  it('uses the codec where it implements a direction, the syntax else', () => {
    const type = {
      ...base,
      syntax: {},
      codec: { parse: (source: string, context) => context.syntax!.parse(source.toUpperCase()) },
    } satisfies TextType;
    expect(readValue(type, 'a\nb')).toEqual(lines('A', 'B'));
    expect(writeValue(type, lines('a', 'b'))).toBe('a\nb');
  });
});

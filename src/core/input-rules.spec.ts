import { describe, expect, it } from 'vitest';
import { checkInputRules, inputRulesOf } from './input-rules';
import { SchemaDefinitionError } from './render';
import type { TextType } from './text-type';
import { plain } from '../types/plain';

const type = (inputRules: TextType['inputRules']): TextType => ({ ...plain, schema: { blocks: { paragraph: {}, heading: {} }, marks: { bold: {} } }, inputRules });

describe('checkInputRules', () => {
  it('accepts rules that name what the schema has', () => {
    expect(() =>
      checkInputRules(
        type([
          { match: '^# ', setBlock: 'heading' },
          { match: '--', text: '—' },
          { match: '\\*(a)\\*', mark: 'bold', group: 1 },
        ]),
      ),
    ).not.toThrow();
  });

  it.each([
    [{ match: '(', text: 'x' }, 'not a valid regular expression'],
    [{ match: '^# ', setBlock: 'nothing' }, 'the block "nothing"'],
    [{ match: '^> ', wrap: 'nothing' }, 'the block "nothing"'],
    [{ match: '\\*(a)\\*', mark: 'nothing' }, 'the mark "nothing"'],
    [{ match: '--', text: '—', in: ['nothing'] }, 'the block "nothing"'],
  ] as const)('refuses %j', (rule, reason) => {
    expect(() => checkInputRules(type([rule]))).toThrow(SchemaDefinitionError);
    expect(() => checkInputRules(type([rule]))).toThrow(reason);
  });

  it('lists the rules of a type: its own first', () => {
    expect(inputRulesOf(type([{ match: '--', text: '—' }]))).toEqual([{ match: '--', text: '—' }]);
    expect(inputRulesOf(type(undefined))).toEqual([]);
  });
});

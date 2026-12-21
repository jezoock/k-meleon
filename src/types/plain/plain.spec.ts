import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../core/format';
import { plain as fixture } from '../../../test/fixtures/text-types';
import { checkTextType } from '../../../test/helpers/text-types';
import plainDefault, { plain } from './index';

describe('the plain text type', () => {
  it('is the fixture of the contracts, and its default export', () => {
    expect(fixture).toBe(plain);
    expect(plainDefault).toBe(plain);
  });

  it('is valid data', () => {
    expect(checkTextType(plain)).toEqual([]);
    expect(JSON.parse(JSON.stringify(plain))).toEqual(plain);
  });

  it('has a toolbar of undo and redo, with the labels and key bindings every editor has', () => {
    expect(plain.toolbar).toEqual([
      { command: 'undo', icon: 'undo' },
      { command: 'redo', icon: 'redo' },
    ]);
  });

  it.each([
    ['the empty string', ''],
    ['one line', 'Hello'],
    ['lines', 'a\nb\nc'],
    ['a trailing newline', 'a\n'],
    ['empty lines', '\n\na\n\n'],
    ['spaces and tabs', '  a\t b  '],
    ['Markdown, as text', '# Title\n**bold** <b>x</b>'],
  ])('reads and writes back %s', (_name, value) => {
    expect(writeValue(plain, readValue(plain, value))).toBe(value);
  });

  it('reads one paragraph per line', () => {
    expect(readValue(plain, 'a\n\nb')).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph' }, { type: 'paragraph', content: [{ type: 'text', text: 'b' }] }],
    });
  });

  it('reads \\r\\n and \\r as line ends, and writes \\n', () => {
    expect(writeValue(plain, readValue(plain, 'a\r\nb\rc'))).toBe('a\nb\nc');
  });
});

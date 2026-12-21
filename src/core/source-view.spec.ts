import { describe, expect, it } from 'vitest';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { readValue, writeValue } from './format';
import { SOURCE_BLOCK, SOURCE_TYPE, hasSourceView, matchedBefore, offsetAfterText } from './source-view';

describe('the source type', () => {
  it('holds the text in one raw block and writes it back as it is', () => {
    for (const text of ['', 'a', '  a  \n\n\n  b\t', '# Title\n\n**b** `c` <x> \\* &amp;', '\n', 'a\n']) {
      const document = readValue(SOURCE_TYPE, text);
      expect(document.content).toHaveLength(1);
      expect(document.content[0].type).toBe(SOURCE_BLOCK);
      expect(writeValue(SOURCE_TYPE, document)).toBe(text);
    }
  });

  it('reads any line end as one', () => {
    expect(writeValue(SOURCE_TYPE, readValue(SOURCE_TYPE, 'a\r\nb\rc'))).toBe('a\nb\nc');
  });

  it('is a raw block with no marks, and a source view of its own is not offered', () => {
    expect(SOURCE_TYPE.schema.blocks[SOURCE_BLOCK]).toMatchObject({ code: true, marks: 'none' });
    expect(SOURCE_TYPE.schema.marks).toBeUndefined();
    expect(hasSourceView(SOURCE_TYPE)).toBe(false);
  });
});

describe('hasSourceView', () => {
  it('is true unless the type says its rich view is its source', () => {
    expect(hasSourceView(markdown)).toBe(true);
    expect(hasSourceView(plain)).toBe(false);
    expect(hasSourceView({ ...markdown, sourceView: true })).toBe(true);
  });
});

describe('carrying the caret', () => {
  const source = '# Title\n\nSome **bold** words';

  it('finds the offset after the text before the caret, skipping the markup', () => {
    expect(offsetAfterText(source, '')).toBe(0);
    expect(offsetAfterText(source, 'Tit')).toBe('# Tit'.length);
    expect(offsetAfterText(source, 'Title\nSome bo')).toBe('# Title\n\nSome **bo'.length);
    expect(offsetAfterText(source, 'Title\nSome bold words')).toBe(source.length);
  });

  it('puts the caret of a block start after the blank lines and before the markup it keeps', () => {
    expect(offsetAfterText(source, 'Title\n')).toBe('# Title\n\n'.length);
  });

  it('takes any white space for another: a soft break is a space in the rich view', () => {
    expect(offsetAfterText('one\ntwo three', 'one tw')).toBe('one\ntw'.length);
  });

  it('stops where the text stops matching', () => {
    expect(offsetAfterText('abc', 'abxyz')).toBe(2);
    expect(offsetAfterText('', 'abc')).toBe(0);
  });

  it('counts the characters of the text that are before an offset, the inverse of the above', () => {
    const text = 'TitleSome bold words'.replace('Title', 'Title\n');
    expect(matchedBefore(source, 0, text)).toBe(0);
    expect(matchedBefore(source, '# Tit'.length, text)).toBe(3);
    expect(matchedBefore(source, '# Title\n\n'.length, text)).toBe('Title\n'.length);
    expect(matchedBefore(source, source.length, text)).toBe(text.length);
    expect(matchedBefore(source, 1000, text)).toBe(text.length);
    expect(matchedBefore(source, -4, text)).toBe(0);
  });

  it('round trips: the offset of a place gives back the same place', () => {
    const text = 'Title\nSome bold words';
    for (let index = 0; index <= text.length; index++) {
      const offset = offsetAfterText(source, text.slice(0, index));
      expect(matchedBefore(source, offset, text)).toBeGreaterThanOrEqual(index);
    }
  });
});

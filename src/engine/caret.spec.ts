import { describe, expect, it } from 'vitest';
import { bbcode } from '../../examples/text-types/bbcode';
import { expectLinearTime } from '../../test/helpers/timing';
import type { TextType } from '../core';
import { offsetBeforeText, offsetByContext } from '../core/source-view';
import { markdown } from '../types/markdown';
import { screenplay } from '../types/screenplay';
import { EditorEngine } from './editor';

// The mapping of the caret between the rich view and the source view (src/engine/caret.ts). A caret is written `|`.

/** A source and the offset of its `|`. */
const caret = (marked: string) => ({ source: marked.replace('|', ''), offset: marked.indexOf('|') });

const engine = (type: TextType, value: string) => new EditorEngine({ textType: type, value });

/** The source with `|` where the caret of the rich view goes when it is put at `marked` and carried back. */
const roundTrip = (type: TextType, marked: string) => {
  const { source, offset } = caret(marked);
  const rich = engine(type, source);
  rich.selectBySource(source, { anchor: offset, head: offset });
  const back = rich.sourceOffsetsOfSelection(source).head;
  return `${source.slice(0, back)}|${source.slice(back)}`;
};

describe('the caret, between the source and the rich view', () => {
  it.each([
    // Marks.
    'a **bo|ld** word',
    'a *ita|lic* word',
    'a ~~str|uck~~ word',
    'a `co|de` word',
    '**bold *and it|alic***',
    // Escaped characters and references.
    'a \\*not| emphasis\\*',
    'a \\*|b',
    '1 \\< 2 &amp; a|bc',
    // Links: in the text, after characters that the URL has too.
    '[see](http://the.com) the| end',
    'a [li|nk](http://link.example/link) here',
    '[go](/go "go") go| go',
    // Prefixes of lists, headings and quotes.
    '# Ti|tle',
    '## 2| 2',
    '1. 1 ap|ple\n2. 2 pears',
    '10. 10|',
    '- one\n- t|wo',
    '> quo|te',
    '```js\nco|de\n```',
    // Repeated words: matching the text from the start gets these wrong.
    '[docs](/the) the| the',
    '**b** b b|',
    '![the alt](the.png) the| the',
    'word word wo|rd word',
    // Soft line breaks: at the ends of the lines, in marks, and before a line that is escaped.
    // Task lists: the marker is not text of the rich view.
    '- [ ] on|e\n- [x] two',
    '- [ ] one\n- [x] tw|o',
    '- [x] x| marks the x',
    '- [x] |x\n- [X] X',
    '1. [x] 1| x\n2. [ ] x',
    '- [ ] |a',
    '- [x]\n  o|n the next line',
    'one|\ntwo\nthree',
    'one\n|two\nthree',
    'one\ntwo\nthr|ee',
    'a\na\na|\na',
    'a\na\n|a\na',
    '**bold\nac|ross** end',
    '[a link\nover| two](/u)',
    '- an item\n  on t|wo lines\n- next',
    '> a quote\n> on t|wo lines',
    'a\n\\# not a head|ing',
    // Email autolinks: inside one, after one.
    'write to <some|one@example.com> today',
    '<a@b.com> a@b.com| end',
  ])('keeps the caret of %j', marked => {
    expect(roundTrip(markdown, marked)).toBe(marked);
  });

  it.each(['[b]b|old[/b] bold', '[b]b|[/b] b', '[url=https://the.com]see[/url] the| end', '[quote]\nquo|te\n[/quote]', '[list]\n[*]list it|em\n[/list]'])(
    'works with another syntax, BBCode: %j',
    marked => {
      expect(roundTrip(bbcode, marked)).toBe(marked);
    },
  );

  it('works with a type read by a codec', () => {
    const marked = 'INT. HOUSE - DAY\n\nJOHN\nJohn says **Joh|n**.';
    expect(roundTrip(screenplay, marked)).toBe(marked);
  });

  it.each([
    ['__bo|ld__ and __bold__', markdown],
    ['* the| list\n* the list', markdown],
    ['Title\n=====\n\nTitle Ti|tle', markdown],
    ['[URL=https://b.example]b[/URL] b| b', bbcode],
  ])('keeps the caret of a source that is not written as the type writes it: %j', (marked, type) => {
    expect(roundTrip(type, marked)).toBe(marked);
  });

  it('goes to a place of the text from inside the markup', () => {
    for (const marked of ['*|*bold** end', '[a](http://exa|mple.com) end', '|# Title', '#| Title']) {
      const { source, offset } = caret(marked);
      const rich = engine(markdown, source);
      rich.selectBySource(source, { anchor: offset, head: offset });
      expect(rich.textBeforeSelection().head.length, marked).toBeLessThanOrEqual(1);
    }
  });

  it('keeps both ends of a selection', () => {
    const source = '[the](/the) **the** end';
    const rich = engine(markdown, source);
    const offsets = { anchor: source.indexOf('**the') + 3, head: source.length };
    rich.selectBySource(source, offsets);
    expect(rich.sourceOffsetsOfSelection(source)).toEqual(offsets);
  });

  it('never throws, whatever the offsets and the source', () => {
    for (const source of ['', '\n\n', '**', '[](', '\uE000 private \uE001', '- \n> \n#']) {
      const rich = engine(markdown, source);
      for (const offset of [-5, 0, 1, source.length, source.length + 5]) rich.selectBySource(source, { anchor: offset, head: offset });
      expect(() => rich.sourceOffsetsOfSelection(source)).not.toThrow();
      expect(() => rich.sourceOffsetsOfSelection('something else entirely')).not.toThrow();
    }
  });

  it.each([
    ['as written', (size: number) => 'a **bold** [the](/the) the\n\n'.repeat(size)],
    ['written another way', (size: number) => 'a __bold__ [the](/the) the\n\n'.repeat(size)],
    ['inside markup', (size: number) => '**'.repeat(size) + '[a](/aaaaaaaaaaaa)'],
  ])('takes linear time on a long source %s', (label, input) => {
    expectLinearTime(
      size => ({ source: input(size).trim(), rich: engine(markdown, input(size).trim()) }),
      ({ source, rich }) => {
        const middle = Math.floor(source.length / 2);
        rich.selectBySource(source, { anchor: middle, head: source.length - 3 });
        rich.sourceOffsetsOfSelection(source);
      },
      2000,
      label,
    );
  });
});

describe('the matching of the text', () => {
  it('finds the offset before the text that follows the caret, from the end', () => {
    expect(offsetBeforeText('# the **the**', 'the')).toBe('# the **'.length);
    expect(offsetBeforeText('abc', '')).toBe(3);
  });

  it('finds the place with the same characters around it, nearest the same proportion', () => {
    expect(offsetByContext('__a__ one two', '**a** one |two', '**a** one '.length)).toBe('__a__ one '.length);
    expect(offsetByContext('zzz', 'ab|cd', 2)).toBeUndefined();
  });
});

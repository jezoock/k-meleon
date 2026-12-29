import { describe, expect, it } from 'vitest';
import type { TextType } from '../core';
import { html } from '../types/html';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { rtf } from '../types/rtf';
import { screenplay } from '../types/screenplay';
import { bbcode } from '../../examples/text-types/bbcode';
import { wiki } from '../../examples/text-types/wiki';
import { EditorEngine } from './editor';

// What the block builder asks of an editor (`caretContext`, `joinWith`, `restore`): whether Enter and Backspace at the ends of
// its text are its own, or the host's, and how two texts become one without rewriting either.

const END = Number.MAX_SAFE_INTEGER;

const context = (type: TextType, value: string, position = END) => {
  const engine = new EditorEngine({ textType: type, value });
  engine.restore(undefined, { anchor: position, head: position });
  return engine.caretContext();
};

describe('Enter at the end of a text: the host’s when the type does nothing with it', () => {
  it.each([
    ['plain', plain, 'One'],
    ['plain, the last of several lines', plain, 'One\nTwo'],
    ['plain, empty', plain, ''],
    ['markdown, a paragraph', markdown, 'One **two**'],
    ['markdown, a heading', markdown, '# Title'],
    ['markdown, after a list', markdown, '- a\n\nAfter'],
    ['HTML, a paragraph', html, '<p>One</p>'],
    ['RTF, a paragraph', rtf, '{\\rtf1\\ansi One}'],
  ])('%s', (_label, type, value) => {
    expect(context(type, value).atFreeEnd).toBe(true);
  });

  it.each([
    ['a screenplay, where Enter goes to the next element', screenplay, 'INT. ROOM - DAY'],
    ['an empty screenplay', screenplay, ''],
    ['a markdown list item', markdown, '- one'],
    ['a markdown numbered list', markdown, '1. one'],
    ['a markdown quote', markdown, '> said'],
    ['a markdown code block', markdown, '```\ncode\n```'],
    ['an HTML list', html, '<ul><li><p>a</p></li></ul>'],
    ['a markdown fence being typed', markdown, '\\`\\`\\`js'],
  ])('not in %s', (label, type, value) => {
    // The fence is typed, not read: written escaped, it is the text ```js.
    if (label.includes('fence')) expect(new EditorEngine({ textType: type, value }).getDocument()).toMatchObject({ content: [{ content: [{ text: '```js' }] }] });
    expect(context(type, value).atFreeEnd).toBe(false);
  });

  it('not before the end, nor with a selection', () => {
    expect(context(plain, 'One\nTwo', 2).atFreeEnd).toBe(false);
    const engine = new EditorEngine({ textType: plain, value: 'One' });
    engine.restore(undefined, { anchor: 1, head: 4 });
    expect([engine.caretContext().atFreeEnd, engine.caretContext().atFreeStart]).toEqual([false, false]);
  });
});

describe('Backspace at the start of a text', () => {
  it('is the host’s in a paragraph at the start', () => {
    expect(context(plain, 'One', 1).atFreeStart).toBe(true);
    expect(context(markdown, 'One\n\nTwo', 1).atFreeStart).toBe(true);
    expect(context(plain, '', 1)).toMatchObject({ atFreeStart: true, empty: true });
  });

  it('is the editor’s elsewhere: inside the text, in a list, in a screenplay line that has a flow', () => {
    expect(context(plain, 'One', 2).atFreeStart).toBe(false);
    expect(context(plain, 'One\nTwo', 6).atFreeStart).toBe(false);
    expect(context(markdown, '- a', 3).atFreeStart).toBe(false);
  });
});

describe('the line that a "/" menu reads', () => {
  it('is the text of a content that is one plain paragraph', () => {
    expect(context(plain, '/head').line).toBe('/head');
    expect(context(markdown, '/').line).toBe('/');
    expect(context(plain, '/a\nb').line).toBeUndefined();
    expect(context(markdown, '# /').line).toBeUndefined();
    expect(context(markdown, '/ **a**').line).toBe('/ a');
  });
});

describe('two texts joined into one', () => {
  const join = (type: TextType, first: string, second: string) => new EditorEngine({ textType: type, value: first }).joinWith(second);
  /** The joined value, with `|` where the caret goes. */
  const joined = (type: TextType, first: string, second: string) => {
    const result = join(type, first, second);
    if (!result) return undefined;
    const engine = new EditorEngine({ textType: type, value: result.value });
    engine.restore(undefined, result.selection);
    return { value: result.value, before: engine.textBeforeSelection().head };
  };

  it('plain: the last line and the first one become one, both strings verbatim', () => {
    expect(joined(plain, 'One', 'Two')).toEqual({ value: 'OneTwo', before: 'One' });
    expect(join(plain, 'a\nb', 'c\nd')?.value).toBe('a\nbc\nd');
  });

  it('markdown: the paragraphs become one where the strings put end to end read so', () => {
    expect(join(markdown, 'One **two**', 'three')?.value).toBe('One **two**three');
    expect(join(markdown, 'A *b*', ' and `c`')?.value).toBeDefined();
  });

  it('markdown: blocks that cannot become one stay two, with the fewest line ends that keep them', () => {
    expect(join(markdown, '# Title', '- a')?.value).toBe('# Title\n- a');
    expect(join(markdown, 'Text', '```\ncode\n```')?.value).toBe('Text\n```\ncode\n```');
  });

  it('keeps each string as it is, whatever its writing', () => {
    // Two blocks that stay two: nothing is written again.
    expect(join(markdown, '# __Title__', '* a')?.value).toBe('# __Title__\n* a');
  });

  it('with an empty text, the other one', () => {
    expect(join(plain, '', 'Two')).toMatchObject({ value: 'Two' });
    expect(join(plain, 'One', '')).toMatchObject({ value: 'One' });
    expect(joined(markdown, 'One', '')).toEqual({ value: 'One', before: 'One' });
  });

  it('none when a source that reads as nothing would be left out', () => {
    expect(join(html, '<!-- a note -->', '<p>body</p>')).toBeUndefined();
    expect(join(html, '<p>body</p>', '<!-- a note -->')).toBeUndefined();
  });

  it('RTF: one document, merged and written by the type', () => {
    const result = join(rtf, '{\\rtf1\\ansi One}', '{\\rtf1\\ansi Two}');
    expect(result?.value).toContain('OneTwo\\par');
  });

  it.each([
    ['plain', plain, 'One', 'Two', 'OneTwo', 'One'],
    ['markdown, marks of each side', markdown, '**bo**', '**ld** end', '**bold** end', 'bo'],
    ['markdown, two marks at the seam', markdown, '**one**', '*two*', '**one***two*', 'one'],
    ['markdown, a heading', markdown, '## Ti', '## tle', '## Title', 'Ti'],
    ['HTML, paragraphs', html, '<p>One</p>', '<p>Two</p>', '<p>OneTwo</p>', 'One'],
    ['HTML, a mark across', html, '<p><strong>bo</strong></p>', '<p><strong>ld</strong> end</p>', '<p><strong>bold</strong> end</p>', 'bo'],
    ['HTML, a heading', html, '<h2>Ti</h2>', '<h2>tle</h2>', '<h2>Title</h2>', 'Ti'],
    ['HTML, only the lines at the seam', html, '<p>a</p><p>b</p>', '<p>c</p><p>d</p>', '<p>a</p><p>bc</p><p>d</p>', 'a\nb'],
    ['a type of a host', bbcode, '[b]bo[/b]', '[b]ld[/b] end', '[b]bold[/b] end', 'bo'],
    ['another type of a host', wiki, "'''bo'''", "'''ld''' end", "'''bold''' end", 'bo'],
  ])('merges the textblocks at the seam: %s', (_label, type, first, second, value, before) => {
    const result = joined(type, first, second);
    expect(result?.value.replace(/>\n+</g, '><')).toBe(value);
    expect(result?.before).toBe(before);
  });
});

describe('restore', () => {
  it('puts a value and a selection back, kept within the content', () => {
    const changes: string[] = [];
    const engine = new EditorEngine({ textType: markdown, value: 'abc', onChange: change => changes.push(`${change.origin},${change.emit}`) });
    engine.restore('a __b__', { anchor: 2, head: 999 });
    expect(engine.getValue()).toBe('a __b__');
    expect(engine.selection).toEqual({ anchor: 2, head: 4 });
    // A change of code, which the host does not hear of.
    expect(changes).toEqual(['api,false']);
  });
});

describe('the history of a host', () => {
  it('a command is a step of its own', () => {
    const engine = new EditorEngine({ textType: markdown, value: 'abc' });
    expect(engine.isStepChange).toBe(false);
    engine.exec('bullet-list');
    expect(engine.isStepChange).toBe(true);
  });

  it('takes the place of the editor’s own', () => {
    let hosted = false;
    const engine = new EditorEngine({ textType: markdown, value: 'abc', hostHistory: () => hosted });
    engine.exec('bullet-list');
    hosted = true;
    expect([engine.canExec('undo'), engine.undo(), engine.getValue()]).toEqual([false, false, '- abc']);
    hosted = false;
    expect([engine.undo(), engine.getValue()]).toEqual([true, 'abc']);
  });
});

describe('a text split in two at the caret', () => {
  const split = (type: TextType, value: string, anchor: number, head = anchor) => {
    const engine = new EditorEngine({ textType: type, value });
    engine.restore(undefined, { anchor, head });
    return engine.splitContent();
  };

  it.each([
    ['plain keeps the spaces around the caret', plain, 'One two', 4, 'One', ' two'],
    ['plain, between two lines', plain, 'One\nTwo', 4, 'One', 'Two'],
    ['plain, between two lines, from the start of the second', plain, 'One\nTwo', 6, 'One', 'Two'],
    ['markdown drops the space it cannot keep', markdown, 'One two', 4, 'One', 'two'],
    ['markdown keeps the marks on both sides', markdown, '**bold text** end', 3, '**bo**', '**ld text** end'],
    ['markdown, after a space in a mark', markdown, '**bold text** and *it*', 6, '**bold**', '**text** and *it*'],
    ['markdown escapes what would start a list', markdown, 'go - now', 3, 'go', '\\- now'],
    ['markdown escapes what would start a title', markdown, 'n # one', 2, 'n', '\\# one'],
    ['markdown, a soft break goes', markdown, 'a\nb', 2, 'a', 'b'],
    ['markdown, a hard break goes', markdown, 'a\\\nb', 3, 'a', 'b'],
    ['markdown, a heading gives two', markdown, '## Title', 3, '## Ti', '## tle'],
    ['markdown, a link gives two', markdown, '[link](/u)', 3, '[li](/u)', '[nk](/u)'],
    ['HTML', html, '<p><strong>bold</strong> x</p>', 3, '<p><strong>bo</strong></p>', '<p><strong>ld</strong> x</p>'],
  ] as const)('%s', (_label, type, value, position, before, after) => {
    expect(split(type, value, position)).toEqual({ before, after });
  });

  it('removes a selection first', () => {
    expect(split(plain, 'One two', 2, 5)).toEqual({ before: 'O', after: 'two' });
  });

  it('writes two documents for RTF', () => {
    const parts = split(rtf, '{\\rtf1\\ansi One}', 2);
    expect(parts?.before).toContain('O\\par');
    expect(parts?.after).toContain('ne\\par');
  });

  it('not inside a list, a quote or code, nor across two lines', () => {
    expect(split(markdown, '- one', 4)).toBeUndefined();
    expect(split(markdown, '> said', 4)).toBeUndefined();
    expect(split(markdown, '```\ncode\n```', 3)).toBeUndefined();
    expect(split(plain, 'One\nTwo', 2, 7)).toBeUndefined();
  });

  it('is told by the caret: at the very start of a text, or within it; not where Enter is the type’s', () => {
    expect(context(plain, 'One', 1).split).toBe('start');
    expect(context(plain, 'One', 2).split).toBe('within');
    expect(context(plain, 'One\nTwo', 6).split).toBe('within');
    expect(context(markdown, '- one', 4).split).toBeUndefined();
    expect(context(screenplay, 'INT. ROOM - DAY', 3).split).toBeUndefined();
    expect(context(markdown, '```\ncode\n```', 3).split).toBeUndefined();
  });
});

describe('a line of plain text as a value', () => {
  const write = (type: TextType, text: string) => new EditorEngine({ textType: type, value: '' }).writeText(text);

  it('is written as the type writes it, what would read as something else escaped', () => {
    expect(write(plain, '# not a heading')).toBe('# not a heading');
    for (const [type, text] of [
      [markdown, '# not *a* heading'],
      [html, 'a < b & c'],
      [markdown, 'Ada Lovelace'],
    ] as const) {
      const value = write(type, text) as string;
      const read = new EditorEngine({ textType: type, value });
      expect(read.getDocument().content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text }] }]);
    }
  });
});

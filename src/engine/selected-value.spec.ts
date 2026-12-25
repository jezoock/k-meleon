// The selected text as a value, and a value in its place: `selectedValue()` and `replaceSelection()` of the engine, in every type.

import { describe, expect, it, vi } from 'vitest';
import type { Node } from 'prosemirror-model';
import type { KmDocument, SetContentOptions, TextType } from '../core';
import { bbcode } from '../../examples/text-types/bbcode';
import { wiki } from '../../examples/text-types/wiki';
import { bbcodeThread, markdownDocument, wikiArticle } from '../../test/helpers/corpora';
import { SOURCE_TYPE } from '../core/source-view';
import { html } from '../types/html';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { rtf } from '../types/rtf';
import { screenplay } from '../types/screenplay';
import { textIndex } from './caret';
import { EditorEngine } from './editor';

const create = (value: string, textType: TextType = markdown) => {
  const changes: string[] = [];
  const engine = new EditorEngine({ textType, value, onChange: change => changes.push(change.origin) });
  return { engine, changes };
};

const select = (engine: EditorEngine, anchor: number, head = anchor) => engine.apply([{ op: 'select', anchor, head }]);

const docOf = (engine: EditorEngine): Node => (engine as unknown as { state: { doc: Node } }).state.doc;

/** The text of a document between two positions, a line of it by block. */
const textOf = (engine: EditorEngine, from = 0, to = docOf(engine).content.size): string => docOf(engine).textBetween(from, to, '\n', '\uFFFC');

/** Every position where a caret can be in the text of a document. */
const positionsOf = (engine: EditorEngine): number[] => {
  const positions: number[] = [];
  docOf(engine).descendants((node, position) => {
    if (node.isTextblock) for (let offset = 0; offset <= node.content.size; offset++) positions.push(position + 1 + offset);
  });
  return positions;
};

/** Selects a text of the document by its first occurrence, its lines separated by line ends. */
const selectText = (engine: EditorEngine, text: string) => {
  const index = textIndex(docOf(engine));
  const start = index.text.indexOf(text);
  if (start < 0) throw new Error(`no "${text}"`);
  const to = index.positions[start + text.length - 1];
  select(engine, index.positions[start] - 1, to);
};

/** The documents each type is tried on: what it writes, with everything it has. */
const DOCUMENTS: Record<string, { type: TextType; values: string[] }> = {
  plain: { type: plain, values: ['z b\nc  z\n\ne ', 'zone'] },
  markdown: {
    type: markdown,
    values: [
      'a **bzld** and *it* b',
      '# Title zne\n\nText `cz de` [lz nk](https://e.org "t") end',
      '- a\n- z\n  - c d\n  - e\n- f',
      '1. x\n2. y\n\n   z\n3. w',
      '- [ ] tz do\n- [x] done',
      '> q one\n>\n> z two\n\nafter',
      'p\n\n```js\nl1 a\n\nl2\n```\n\nz',
      'soft\nbreak and\\\nharz  \nbreak',
      'x ![alt](https://e.org/i.png) y\n\n---\n\nz',
      '~~s~~ \\# no \\*lzt\\* 1\\. a',
      '***both** it* w**or**z',
      '- # h\n- ```\n  c\n  ```\n- > q\n  > r',
      '# only',
      '- a\n\n- b',
    ],
  },
  html: {
    type: html,
    values: [
      '<p>a <strong>bz ld</strong> <em>it</em></p><h2>Tz tle</h2><ul><li><p>a</p></li><li><p>b</p><ul><li><p>c</p></li></ul></li></ul>',
      '<p>x<br>z <a href="https://e.org">li nk</a> <img src="https://e.org/i.png" alt="i"> &amp; &lt;b&gt;</p><hr><pre><code>a\n b</code></pre><blockquote><p>q</p><p>r</p></blockquote>',
      '<ol start="4"><li><p>a</p></li><li><p>z</p></li></ol>',
      '<ul><li><input type="checkbox" checked><p>a z</p></li><li><p>c</p></li></ul>',
    ],
  },
  rtf: { type: rtf, values: ["{\\rtf1\\ansi a {\\b bz ld} c\\par {\\i it} \\u233\\'e9 \\line z\\par}", ''] },
  screenplay: {
    type: screenplay,
    values: [
      'INT. RZOM - DAY #12#\n\nHe *runs* fazt.\nAgain.\n\nCUT TO:\n\n> mid <',
      'JOHN\nHello zhere.\nYou.\n\nBye.',
      'Title: A z\n\n# Act\n\n= syn\n\n!INT. not\n\n===\n\n/* om\nit */\n\n[[note x]]\n\n.the sea',
    ],
  },
  bbcode: {
    type: bbcode,
    values: [
      'a [b]bz ld[/b] c\n[quote]\nq [i]i[/i]\nr\n[/quote]\nz',
      '[list]\n[*]a\n[*]z\n[list]\n[*]c\n[/list]\n[/list]\n[code]\nx [b]\ny\n[/code]\n[url=https://e.org]lz nk[/url] \\[b]',
    ],
  },
  wiki: { type: wiki, values: ["a '''bz ld''' ''it'' b\n\n== Hz ad ==\n\nx<br />y", '* a\n* z\n** c\n** d\n* e\n\n# n\n\n----\n\n[https://e.org lz nk] &amp;'] },
};
// Lists in RTF: the document of a Markdown one.
DOCUMENTS.rtf.values[1] = (() => {
  const engine = new EditorEngine({ textType: rtf });
  engine.setDocument(create('# T z\n\n- a **b**\n- c\n  - d\n\n1. x\n2. z\n\nend').engine.getDocument());
  return engine.getValue();
})();

const CASES = Object.entries(DOCUMENTS).flatMap(([name, { type, values }]) => values.map((value, index) => [`${name} ${index + 1}`, type, value] as const));

describe('a selection replaced with its own value', () => {
  /** What a selection becomes when it is replaced with its value; `undefined` when nothing changed. */
  const changed = (engine: EditorEngine, before: KmDocument, changes: string[]): KmDocument | undefined => {
    changes.length = 0;
    const read = engine.selectedValue();
    const done = engine.replaceSelection(read.value, { selection: read });
    const after = engine.getDocument();
    return done && !changes.length && JSON.stringify(after) === JSON.stringify(before) ? undefined : after;
  };

  it.each(CASES)('changes nothing, for every pair of positions: %s', (_name, type, value) => {
    const { engine, changes } = create(value, type);
    const before = engine.getDocument();
    const positions = positionsOf(engine);
    expect(positions.length).toBeGreaterThan(3);
    for (const from of positions) {
      for (const to of positions) {
        if (to < from) continue;
        select(engine, from, to);
        const after = changed(engine, before, changes);
        if (after) expect({ from, to, value: engine.selectedValue().value, after }).toEqual({ from, to, value: engine.selectedValue().value, after: before });
      }
    }
  });

  it.each([
    ['markdown', markdown, markdownDocument(12)],
    ['html', html, markdownDocument(12)],
    ['rtf', rtf, markdownDocument(12)],
    ['bbcode', bbcode, bbcodeThread(12)],
    ['wiki', wiki, wikiArticle(12)],
  ] as [string, TextType, string][])('changes nothing, for random selections of a long document: %s', (_name, type, value) => {
    const { engine, changes } = create('', type);
    // As the type writes it (HTML and RTF have no long document of their own: that of a Markdown one).
    engine.setDocument(create(value, value.startsWith('# ') ? markdown : type).engine.getDocument());
    engine.setValue(engine.getValue());
    engine.setValue(engine.writeDocument(engine.getDocument()));
    const before = engine.getDocument();
    const positions = positionsOf(engine);
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    for (let count = 0; count < 150; count++) {
      const [from, to] = [random(positions.length), random(positions.length)].sort((a, b) => a - b);
      select(engine, positions[from], positions[to]);
      const after = changed(engine, before, changes);
      if (after) expect({ value: engine.selectedValue().value, after }).toEqual({ after: before });
    }
  });

  // What the property cannot show: that the value is read and put in. A letter of the text changed in the value changes in the document, and nothing else does.
  it.each(CASES)('changes the text that changed in the value, and nothing else: %s', (_name, type, value) => {
    const { engine } = create(value, type);
    const positions = positionsOf(engine);
    const before = engine.getDocument();
    const swap = (text: string) => text.replace(/z/g, 'y').replace(/Z/g, 'Y');
    let tried = 0;
    for (const from of positions) {
      for (const to of positions) {
        const text = from < to ? textOf(engine, from, to) : '';
        if (!/z/i.test(text)) continue;
        engine.setDocument(before);
        select(engine, from, to);
        const read = engine.selectedValue();
        if (swap(read.value) === read.value) continue;
        tried++;
        const all = textOf(engine);
        const start = textOf(engine, 0, from);
        const expected = start + swap(all.slice(start.length, start.length + text.length)) + all.slice(start.length + text.length);
        expect(engine.replaceSelection(swap(read.value), { selection: read })).toBe(true);
        expect({ from, to, value: read.value, text: textOf(engine) }).toEqual({ from, to, value: read.value, text: expected });
        expect(JSON.stringify(engine.getDocument()).replace(/[zy]/gi, '')).toBe(JSON.stringify(before).replace(/[zy]/gi, ''));
      }
    }
    if (/z/i.test(textOf(engine))) expect(tried).toBeGreaterThan(0);
  });
});

describe('selectedValue()', () => {
  /** The value of a text of a document. */
  const valueOf = (value: string, text: string, type: TextType = markdown) => {
    const { engine } = create(value, type);
    selectText(engine, text);
    return engine.selectedValue().value;
  };

  it.each([
    ['a part of a word in bold', 'x **bold** y', 'ol', '**ol**'],
    ['bold text and what follows', 'x **bold** y', 'bold y', '**bold** y'],
    ['a part of a word in a link', '[link](https://e.org)', 'in', '[in](https://e.org)'],
    ['a part of a heading', '## The title', 'title', 'title'],
    ['a whole heading', '## The title', 'The title', 'The title'],
    ['a part of a list item', '- one\n- two **b**', 'two b', 'two **b**'],
    ['a task item', '- [x] done', 'done', 'done'],
    ['a part of a code block', '```js\nlet a = "*b*";\nlet c;\n```', '"*b*";\nlet', '"*b*";\nlet'],
    ['text that looks like markup', 'a \\# b', '# b', '\\# b'],
    ['two paragraphs, from middle to middle', 'one two\n\nthree four', 'two\nthree', 'two\n\nthree'],
    ['two paragraphs of a quote', '> one\n>\n> two', 'one\ntwo', 'one\n\ntwo'],
    ['two items', '- one\n- two\n- three', 'one\ntwo', '- one\n- two'],
    ['two items of a nested list', '- a\n  - b\n  - c\n- d', 'b\nc', '- b\n- c'],
    ['an item and the one around the list after it', '- a\n  - b\n- c', 'b\nc', '- - b\n- c'],
    ['two tasks', '- [ ] a\n- [x] b', 'a\nb', '- [ ] a\n- [x] b'],
    ['a line break', 'one\\\ntwo three', 'one\ntwo', 'one\\\ntwo'],
    ['a soft line break', 'one\ntwo three', 'one\ntwo', 'one\ntwo'],
    ['the spaces at the ends', 'one two three', ' two ', 'two'],
    ['a line break at the end', 'one\\\ntwo', 'one\n', 'one'],
    ['the start of the next paragraph', 'one\n\ntwo', 'one\n', 'one'],
    ['an image', 'a ![alt](https://e.org/i.png) b', 'alt', '![alt](https://e.org/i.png)'],
  ])('writes %s', (_name, value, text, expected) => {
    expect(valueOf(value, text)).toBe(expected);
  });

  it('writes a part of a line without what says it is a line, in the types that can', () => {
    expect(valueOf('<p>a <strong>bold</strong> b</p>', 'bold b', html)).toBe('<strong>bold</strong> b');
    expect(valueOf('<p>a</p><p>b</p>', 'a\nb', html)).toBe('<p>a</p>\n<p>b</p>');
    expect(valueOf('a [b]bold[/b] b', 'bold b', bbcode)).toBe('[b]bold[/b] b');
    expect(valueOf('INT. ROOM - DAY', 'ROOM', screenplay)).toBe('ROOM');
    // A value of RTF is a document.
    expect(valueOf('{\\rtf1 a {\\b bold} b}', 'bold b', rtf)).toMatch(/^\{\\rtf1[^]*\{\\b bold\} b\\par[^]*\}$/);
    expect(valueOf('one two\nthree', ' two\nth', plain)).toBe(' two\nth');
  });

  it('gives the value itself for the whole document, as it was set', () => {
    const { engine } = create('__a__\n\n* b');
    engine.exec('select-all');
    expect(engine.selectedValue()).toMatchObject({ value: '__a__\n\n* b', empty: false });
  });

  it('tells a caret apart, and an empty document', () => {
    const { engine } = create('a b');
    select(engine, 2);
    expect(engine.selectedValue()).toMatchObject({ value: '', empty: true });
    // A space is no caret, and it is its value.
    select(engine, 2, 3);
    expect(engine.selectedValue()).toMatchObject({ value: ' ', empty: false });
    engine.setValue('');
    engine.exec('select-all');
    expect(engine.selectedValue()).toMatchObject({ value: '', empty: true });
  });

  it('is plain data, and changes nothing', () => {
    const { engine, changes } = create('a b');
    select(engine, 1, 2);
    const read = engine.selectedValue();
    expect(JSON.parse(JSON.stringify(read))).toEqual(read);
    // The same selection has the same id, another one has its own.
    expect(engine.selectedValue()).toEqual(read);
    select(engine, 1, 4);
    expect(engine.selectedValue().id).not.toBe(read.id);
    expect(changes).toEqual([]);
    expect(engine.exec('undo')).toBe(false);
  });
});

describe('replaceSelection()', () => {
  const replace = (value: string, text: string, by: string, type: TextType = markdown) => {
    const { engine } = create(value, type);
    selectText(engine, text);
    expect(engine.replaceSelection(by)).toBe(true);
    return engine.getValue();
  };

  it.each([
    ['inline content in a line', 'one two three', 'two', '**2** and *2*', 'one **2** and *2* three'],
    ['inline content over two paragraphs', 'one two\n\nthree four', 'two\nthree', 'x', 'one x four'],
    ['a line in a heading, which stays one', '## The title', 'The title', 'New *title*', '## New *title*'],
    ['a heading in a heading', '## The title', 'title', '# name', '## The name'],
    ['another kind of block for a whole line', 'one\n\ntwo', 'two', '# Two', 'one\n\n# Two'],
    ['another kind of block in the middle of a line', 'one two three', 'two', '# Two', 'one\n\n# Two\n\nthree'],
    ['blocks in the middle of a line', 'one two three', 'two', 'a\n\nb', 'one a\n\nb three'],
    ['blocks in the middle of a heading', '# one two three', 'two', 'a\n\nb', '# one a\n\nb three'],
    ['a list in the middle of a line', 'one-two-three', 'two', '- a\n- b', 'one-\n\n- a\n- b\n\n-three'],
    ['a list for a paragraph', 'one\n\ntwo', 'one', '- a\n- b', '- a\n- b\n\ntwo'],
    ['items for an item', '- one\n- two\n- three', 'two', '- a\n- b', '- one\n- a\n- b\n- three'],
    ['items in the middle of an item', '- one two three\n- z', 'two', '- a\n- b', '- one a\n- b three\n- z'],
    ['a numbered list for an item', '- one\n- two\n- three', 'two', '1. a', '- one\n- 1. a\n- three'],
    ['blocks in the middle of an item', '- one two three', 'two', 'a\n\nb', '- one a\n\n  b three'],
    ['more items for some', '- one\n- two\n- three', 'one\ntwo', '- a\n- b\n- c', '- a\n- b\n- c\n- three'],
    ['tasks, with their checkboxes', '- [ ] a\n- [ ] b', 'a\nb', '- [x] a\n- [ ] b', '- [x] a\n- [ ] b'],
    ['paragraphs of a quote', '> one\n>\n> two', 'one\ntwo', 'a\n\nb\n\nc', '> a\n>\n> b\n>\n> c'],
    ['a code block, as text', '```\none two\n```', 'two', '**2**\n# x', '```\none **2**\n# x\n```'],
    ['a code block in a line', 'one two', 'two', '```\nx\n```', 'one\n\n```\nx\n```'],
    ['an image', 'one ![alt](https://e.org/i.png) two', 'alt', '![b](https://e.org/b.png)', 'one ![b](https://e.org/b.png) two'],
    ['a word, and the space after it stays', 'one two three', 'two ', '2', 'one 2 three'],
    ['a word, and a line end after the value is nothing', 'one two three', 'two', '2\n', 'one 2 three'],
    ['nothing: the spaces go too', 'one two three', 'two ', '', 'one three'],
    ['nothing, over two paragraphs', 'one two\n\nthree four', 'two\nthree', '', 'one  four'],
    ['markup that is not closed, as text', 'one two', 'two', '**2 [x](', 'one **2 [x]('],
  ])('puts %s', (_name, value, text, by, expected) => {
    expect(replace(value, text, by)).toBe(expected);
  });

  it('replaces the whole document', () => {
    const { engine } = create('# a\n\nb');
    engine.exec('select-all');
    expect(engine.replaceSelection('- x')).toBe(true);
    expect(engine.getValue()).toBe('- x');
    engine.exec('select-all');
    expect(engine.replaceSelection('')).toBe(true);
    expect(engine.getValue()).toBe('');
  });

  it('inserts at a caret', () => {
    const { engine } = create('one two');
    select(engine, 5);
    expect(engine.replaceSelection('**x** ')).toBe(true);
    expect(engine.getValue()).toBe('one **x**two');
    expect(engine.replaceSelection(' ')).toBe(true);
    expect(engine.getValue()).toBe('one **x** two');
  });

  it('is as safe as a value: an unsafe link is its text', () => {
    expect(replace('one two', 'two', '[x](javascript:alert(1))')).toBe('one x');
    expect(replace('<p>one two</p>', 'two', '<script>alert(1)</script><a href="javascript:alert(1)" onclick="x">y</a>', html)).toBe('<p>one y</p>');
  });

  it('keeps the case of what code writes, in a block in capitals', () => {
    expect(replace('INT. ROOM - DAY', 'ROOM', 'Kitchen', screenplay)).toBe('INT. Kitchen - DAY');
    // One line of a speech is what the character says, whatever it would read as alone.
    expect(replace('JOHN\nHello there.', 'Hello', 'INT. A', screenplay)).toBe('JOHN\nINT. A there.');
    expect(replace('JOHN\nHello.\n\nBye.', 'Hello.', '(low)\nHi.', screenplay)).toBe('JOHN\n(low)\nHi.\n\nBye.');
  });

  it('is one undo step, which gives back the text and the selection; so does redo', () => {
    const { engine, changes } = create('one two three');
    selectText(engine, 'one');
    engine.replaceSelection('1');
    selectText(engine, 'two');
    const selection = engine.selection;
    engine.replaceSelection('a\n\n- b\n- c');
    const after = engine.getValue();
    const caret = engine.selection;
    expect(changes).toEqual(['user', 'user']);
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toBe('1 two three');
    expect(engine.selection).toEqual(selection);
    expect(engine.redo()).toBe(true);
    expect(engine.getValue()).toBe(after);
    expect(engine.selection).toEqual(caret);
  });

  it('puts the caret after what it put in, or selects it', () => {
    const { engine } = create('one two three');
    selectText(engine, 'two');
    engine.replaceSelection('**2**');
    expect(engine.selection).toEqual({ anchor: 6, head: 6 });
    engine.undo();
    engine.replaceSelection('a\n\nb', { select: true });
    expect(engine.selectedValue().value).toBe('a\n\nb');
    // Before and after: what was put in can be replaced in turn.
    engine.replaceSelection('two', { select: true });
    expect(engine.getValue()).toBe('one two three');
    expect(engine.selectedValue().value).toBe('two');
    engine.replaceSelection('![x](https://e.org/x.png)', { select: true });
    expect(engine.selectedValue().value).toBe('![x](https://e.org/x.png)');
  });

  it('works in the text of a source view', () => {
    const { engine } = create('# a *b*\n\n- c', SOURCE_TYPE);
    selectText(engine, 'a *b*\n\n- ');
    const read = engine.selectedValue();
    expect(read.value).toBe('a *b*\n\n- ');
    expect(engine.replaceSelection('x\ny ', { selection: read })).toBe(true);
    expect(engine.getValue()).toBe('# x\ny c');
    engine.exec('select-all');
    expect(engine.replaceSelection('**z')).toBe(true);
    expect(engine.getValue()).toBe('**z');
  });
});

describe('replaceSelection() of a selection read before', () => {
  const setup = (value = 'one two three two') => {
    const { engine, changes } = create(value);
    selectText(engine, 'two');
    return { engine, changes, read: engine.selectedValue() };
  };

  it('replaces the text where it is now, and leaves the selection of the user', () => {
    const { engine, read } = setup();
    select(engine, 1);
    engine.apply([{ op: 'insertText', text: 'two **' }]);
    engine.apply([{ op: 'splitBlock' }]);
    select(engine, 3);
    expect(engine.replaceSelection('2', { selection: read })).toBe(true);
    expect(engine.getValue()).toBe('two **\n\none 2 three two');
    expect(engine.selection).toEqual({ anchor: 3, head: 3 });
    engine.undo();
    expect(engine.selection).toEqual({ anchor: 3, head: 3 });
    expect(engine.getValue()).toBe('two **\n\none two three two');
  });

  it('takes the id alone, as it comes back from a store', () => {
    const { engine, read } = setup();
    select(engine, 1);
    expect(engine.replaceSelection('2', { selection: { id: `${read.id}` } })).toBe(true);
    expect(engine.getValue()).toBe('one 2 three two');
  });

  it('leaves out what is typed at both ends', () => {
    const { engine, read } = setup();
    select(engine, 5);
    engine.apply([{ op: 'insertText', text: '<' }]);
    select(engine, 9);
    engine.apply([{ op: 'insertText', text: '>' }]);
    expect(engine.replaceSelection('2', { selection: read })).toBe(true);
    expect(engine.getValue()).toMatch(/^one \\?<2> three two$/);
  });

  it.each<[string, (engine: EditorEngine) => unknown]>([
    ['edited', engine => (select(engine, 6), engine.apply([{ op: 'insertText', text: 'x' }]))],
    ['deleted', engine => engine.apply([{ op: 'replace', from: 5, to: 8, content: [] }])],
    ['deleted with what is around it, the same words being after it', engine => engine.apply([{ op: 'replace', from: 4, to: 14, content: [] }])],
    ['made bold', engine => (select(engine, 5, 8), engine.exec('bold'))],
    ['typed again', engine => (select(engine, 5, 8), engine.apply([{ op: 'insertText', text: 'two' }]))],
    ['replaced by another value', engine => engine.setValue('one two three two')],
    ['replaced by another value, as an undo step', engine => engine.setValue('one two three two!', { addToHistory: true })],
    ['replaced already', engine => (select(engine, 5, 8), engine.replaceSelection('2'))],
  ])('is false, changing nothing, when the text was %s', (_name, edit) => {
    const { engine, read } = setup();
    edit(engine);
    const [value, selection] = [engine.getValue(), engine.selection];
    expect(engine.replaceSelection('2', { selection: read })).toBe(false);
    expect(engine.getValue()).toBe(value);
    expect(engine.selection).toEqual(selection);
  });

  it('is false for a selection it does not know, never the current one', () => {
    const { engine } = setup();
    const { read } = setup();
    expect(engine.replaceSelection('2', { selection: read })).toBe(false);
    expect(engine.replaceSelection('2', { selection: undefined })).toBe(false);
    expect(engine.replaceSelection('2', { selection: { id: '' } })).toBe(false);
    expect(engine.getValue()).toBe('one two three two');
  });

  it('does not know an id of another load of the page', async () => {
    const { engine, read } = setup();
    vi.resetModules();
    const { EditorEngine: Reloaded } = await import('./editor');
    const other = new Reloaded({ textType: markdown, value: 'one two three two' });
    other.apply([{ op: 'select', anchor: 1, head: 4 }]);
    const ids = Array.from({ length: 200 }, (_, index) => {
      other.apply([{ op: 'select', anchor: 1, head: 2 + (index % 2) }]);
      return other.selectedValue().id;
    });
    expect(ids).not.toContain(read.id);
    expect(other.replaceSelection('x', { selection: read })).toBe(false);
    expect(engine.replaceSelection('x', { selection: { id: ids[0] } })).toBe(false);
  });

  it('replaces once, and undone text once it is read again', () => {
    const { engine, read } = setup();
    expect(engine.replaceSelection('2', { selection: read })).toBe(true);
    expect(engine.replaceSelection('3', { selection: read })).toBe(false);
    engine.undo();
    expect(engine.replaceSelection('3', { selection: read })).toBe(false);
    expect(engine.replaceSelection('3', { selection: engine.selectedValue() })).toBe(true);
    expect(engine.getValue()).toBe('one 3 three two');
  });

  it('inserts at a caret read before, unless the text around it is gone', () => {
    const { engine } = create('one two');
    select(engine, 5);
    const read = engine.selectedValue();
    select(engine, 1);
    engine.apply([{ op: 'insertText', text: '0 ' }]);
    expect(engine.replaceSelection('x ', { selection: read })).toBe(true);
    expect(engine.getValue()).toBe('0 one xtwo');
    select(engine, 5);
    const other = engine.selectedValue();
    engine.apply([{ op: 'replace', from: 3, to: 7, content: [] }]);
    expect(engine.replaceSelection('x', { selection: other })).toBe(false);
  });

  it('knows the last thousand selections', () => {
    const { engine, read } = setup();
    const { engine: other, read: kept } = setup();
    for (let count = 0; count < 1001; count++) {
      select(engine, 1 + (count % 2), 4);
      engine.selectedValue();
      if (count < 999) {
        select(other, 1 + (count % 2), 4);
        other.selectedValue();
      }
    }
    expect(engine.replaceSelection('2', { selection: read })).toBe(false);
    expect(other.replaceSelection('2', { selection: kept })).toBe(true);
  });
});

// No built-in type has tables: a type of an application may.
describe('a type with tables', () => {
  const tables = {
    ...html,
    name: 'tables',
    schema: { ...html.schema, blocks: { ...html.schema.blocks, table: { content: 'tableRow+' }, tableRow: { content: 'tableCell+' }, tableCell: { content: 'paragraph+' } } },
    syntax: {
      ...html.syntax,
      blocks: [
        ...html.syntax.blocks,
        { kind: 'tag', block: 'table', tag: 'table', content: 'blocks' },
        { kind: 'tag', block: 'tableRow', tag: 'tr', content: 'blocks' },
        { kind: 'tag', block: 'tableCell', tag: 'td', content: 'blocks' },
      ],
    },
  } as unknown as TextType;
  const value = '<p>x</p><table><tr><td><p>a one</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table>';

  it.each([
    ['a part of a cell', 'one', 'one', '2', 'a 2'],
    ['the cells of a row', 'one\nb', '<table>\n<tr>\n<td><p>one</p></td>\n<td><p>b</p></td>\n</tr>\n</table>', undefined, 'a one'],
    ['cells of two rows', 'b\nc', undefined, undefined, 'a one'],
    ['the whole table', 'a one\nb\nc\nd', undefined, undefined, 'a one'],
  ])('reads and replaces %s', (_name, text, expected, by, cell) => {
    const { engine } = create(value, tables);
    selectText(engine, text);
    const read = engine.selectedValue();
    if (expected) expect(read.value).toBe(expected);
    expect(engine.replaceSelection(by ?? read.value, { selection: read })).toBe(true);
    expect(engine.getDocument()).toEqual(create(value.replace('a one', cell), tables).engine.getDocument());
  });
});

// What a type cannot write of a part of its text, or reads as something else without what is before it.
describe('limits', () => {
  const again = (value: string, text: string, type: TextType) => {
    const { engine } = create(value, type);
    selectText(engine, text);
    const read = engine.selectedValue().value;
    engine.replaceSelection(read);
    return { read, value: engine.getValue() };
  };

  it('screenplay: a parenthetical is written closed, so a selection of several blocks that ends within one closes it', () => {
    expect(again('JOHN\n(low)\nHi.', 'JOHN\n(lo', screenplay)).toEqual({ read: 'JOHN\n(lo)', value: 'JOHN\n(lo)w)\nHi.' });
  });

  it('screenplay: what is said is action without its cue, after a parenthetical and before the end of the speech', () => {
    expect(again('JOHN\n(low)\nHi.\n\nCUT TO:', '(low)\nHi.\nCUT', screenplay).read).toBe('(low)\n\nHi.\n\n> CUT');
  });
});

describe('setValue() with keepSelection', () => {
  const keep = (value: string, text: string, next: string, options: SetContentOptions = {}, type: TextType = markdown) => {
    const { engine } = create(value, type);
    selectText(engine, text);
    engine.setValue(next, { keepSelection: true, ...options });
    const { anchor, head } = engine.selection;
    return textOf(engine, 0, anchor) + '[' + textOf(engine, anchor, head) + ']' + textOf(engine, head);
  };

  it.each([
    ['the same text', 'one two', 'two', 'one two', 'one [two]'],
    ['a change before it', 'one two three', 'two', 'x **y** two three', 'x y [two] three'],
    ['a change after it', 'one two three', 'two', 'one two\n\n# four', 'one [two]\nfour'],
    ['changes before and after it', 'the first line and the secnd word of it', 'and', 'the frist line and the second word of it', 'the frist line [and] the second word of it'],
    ['a change of it', 'one two three', 'two', 'one 2 three', 'one [2] three'],
    ['nothing left', 'one two', 'two', '', '[]'],
  ])('keeps the selection with %s', (_name, value, text, next, expected) => {
    expect(keep(value, text, next)).toBe(expected);
    expect(keep(value, text, next, { addToHistory: true })).toBe(expected);
    expect(keep(value, text, next, {}, SOURCE_TYPE).replace(/[*#]|\n\n/g, '')).toBe(expected.replace('\n', ' '));
  });

  it('goes back with undo, and does not without the option', () => {
    const { engine, changes } = create('one two three');
    selectText(engine, 'two');
    const before = engine.selection;
    engine.setValue('zero one two three', { keepSelection: true, addToHistory: true });
    expect(engine.selection).toEqual({ anchor: 10, head: 13 });
    engine.undo();
    expect(engine.selection).toEqual(before);
    expect(changes).toEqual(['api', 'user']);
    engine.setValue('zero one two three');
    expect(engine.selection).toEqual({ anchor: 1, head: 1 });
  });

  it('without it, the caret goes to the start, or to the end as an undo step', () => {
    const { engine } = create('one two three');
    select(engine, 5);
    engine.setValue('a b');
    expect(engine.selection).toEqual({ anchor: 1, head: 1 });
    engine.setValue('a b c', { addToHistory: true });
    expect(engine.selection).toEqual({ anchor: 6, head: 6 });
  });

  it('works for a document', () => {
    const { engine } = create('one two');
    selectText(engine, 'two');
    engine.setDocument(create('0 one two').engine.getDocument(), { keepSelection: true });
    expect(engine.selectedValue().value).toBe('two');
  });
});

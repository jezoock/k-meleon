import { describe, expect, it } from 'vitest';
import type { KmDocument, TextType } from '../core';
import { html } from '../types/html';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { convertDocument } from './conversion';
import { EditorEngine } from './editor';

// Converting a document to another text type: what the target schema cannot hold becomes its default block, its text, or is dropped.

const read = (type: TextType, value: string) => new EditorEngine({ textType: type, value }).getDocument();
const write = (type: TextType, document: KmDocument) => new EditorEngine({ textType: type, document }).getValue();

const SOURCE =
  '# Title\n\nSome **bold** and *italic* text with a [link](https://example.com "T") and ![alt](https://example.com/i.png).\\\nNext line.\n\n- one\n- two\n\n3. three\n\n```js\nlet x = 1;\nlet y = 2;\n```\n\n---';

describe('convertDocument, Markdown to plain text', () => {
  const { document, losses } = convertDocument(markdown, plain, read(markdown, SOURCE));

  it('keeps the text of every block as paragraphs: a heading, items, code lines', () => {
    expect(write(plain, document)).toBe(
      ['Title', 'Some bold and italic text with a link and alt.', 'Next line.', 'one', 'two', 'three', 'let x = 1;', 'let y = 2;', ''].join('\n'),
    );
    expect(document.content.every(block => block.type === 'paragraph')).toBe(true);
  });

  it('lists what was lost, with its name, its count and what it became', () => {
    expect(losses).toEqual(
      expect.arrayContaining([
        { kind: 'block', name: 'heading', count: 1, fallback: 'paragraph' },
        { kind: 'block', name: 'codeBlock', count: 1, fallback: 'paragraph' },
        { kind: 'block', name: 'horizontalRule', count: 1, fallback: 'paragraph' },
        { kind: 'mark', name: 'bold', count: 1 },
        { kind: 'mark', name: 'italic', count: 1 },
        { kind: 'mark', name: 'link', count: 1 },
        { kind: 'atom', name: 'image', count: 1, fallback: 'text' },
        { kind: 'atom', name: 'hardBreak', count: 1, fallback: 'text' },
      ]),
    );
    // The lists are unwrapped to their items, which are paragraphs.
    expect(losses.find(loss => loss.name === 'bulletList')).toMatchObject({ kind: 'block', count: 1 });
    expect(losses.find(loss => loss.name === 'listItem')).toMatchObject({ kind: 'block', count: 3 });
  });

  it('is a new document: the source one is untouched', () => {
    const source = read(markdown, SOURCE);
    const copy = JSON.stringify(source);
    convertDocument(markdown, plain, source);
    expect(JSON.stringify(source)).toBe(copy);
  });
});

describe('convertDocument, plain text to Markdown', () => {
  it('loses nothing, and the text that looks like syntax stays text', () => {
    const { document, losses } = convertDocument(plain, markdown, read(plain, '# not a heading\n**not bold**\n- no list'));
    expect(losses).toEqual([]);
    expect(document.content.map(block => block.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(write(markdown, document)).toBe('\\# not a heading\n\n\\*\\*not bold\\*\\*\n\n\\- no list');
  });
});

describe('convertDocument, between Markdown and itself', () => {
  it('loses nothing', () => {
    const { document, losses } = convertDocument(markdown, markdown, read(markdown, SOURCE));
    expect(losses).toEqual([]);
    expect(document).toEqual(read(markdown, SOURCE));
  });
});

describe('convertDocument, the attributes the target does not declare', () => {
  const lines: TextType = {
    name: 'lines',
    label: 'Lines',
    schema: { blocks: { paragraph: {}, codeBlock: { code: true }, orderedList: { content: 'listItem+' }, listItem: { content: 'block+' } }, marks: { bold: {} } },
    syntax: { defaultBlock: 'paragraph', blockSeparator: '\n' },
  };

  it('are dropped and counted, the content kept', () => {
    const { document, losses } = convertDocument(markdown, lines, read(markdown, '```js\ncode\n```\n\n3. a\n4. b\n\n**x**'));
    expect(document.content.map(block => block.type)).toEqual(['codeBlock', 'orderedList', 'paragraph']);
    expect(document.content[0]).toEqual({ type: 'codeBlock', content: [{ type: 'text', text: 'code' }] });
    expect(losses).toEqual([
      { kind: 'attr', name: 'codeBlock.language', count: 1 },
      { kind: 'attr', name: 'orderedList.start', count: 1 },
    ]);
  });

  it('count the rest of an info string that the target does not keep (HTML)', () => {
    const { document, losses } = convertDocument(markdown, html, read(markdown, '```js title="a"\ncode\n```\n\n```ts\nx\n```'));
    expect(document.content[0]).toEqual({ type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'code' }] });
    expect(losses).toEqual([{ kind: 'attr', name: 'codeBlock.info', count: 1 }]);
    expect(write(html, document)).not.toContain('title');
  });

  it('turn a block whose attribute value the target does not allow into its default block', () => {
    const levels: TextType = { ...lines, name: 'levels', schema: { blocks: { paragraph: {}, heading: { attrs: { level: { type: 'number', default: 1, values: [1, 2] } } } } } };
    const { document, losses } = convertDocument(markdown, levels, read(markdown, '# a\n\n### b'));
    expect(document.content).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'a' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
    ]);
    expect(losses).toEqual([{ kind: 'block', name: 'heading', count: 1, fallback: 'paragraph' }]);
  });
});

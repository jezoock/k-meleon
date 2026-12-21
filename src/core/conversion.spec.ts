import { describe, expect, it } from 'vitest';
import type { KmDocument, TextType } from './index';
import { markdown } from '../types/markdown';
import { plain } from '../types/plain';
import { ConversionError, mergeLosses, prepareConversion } from './conversion';

const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;
const text = (value: string, ...marks: unknown[]) => ({ type: 'text', text: value, ...(marks.length ? { marks } : {}) });

describe('mergeLosses', () => {
  it('adds up the losses of the same kind, name and fallback, in order of first appearance', () => {
    expect(
      mergeLosses(
        [
          { kind: 'mark', name: 'bold', count: 1 },
          { kind: 'block', name: 'heading', count: 2, fallback: 'paragraph' },
        ],
        [
          { kind: 'mark', name: 'bold', count: 3 },
          { kind: 'block', name: 'heading', count: 1 },
        ],
      ),
    ).toEqual([
      { kind: 'mark', name: 'bold', count: 4 },
      { kind: 'block', name: 'heading', count: 2, fallback: 'paragraph' },
      { kind: 'block', name: 'heading', count: 1 },
    ]);
  });
});

describe('prepareConversion', () => {
  it('turns the atoms the target does not have into their text, and counts them', () => {
    const document = doc({
      type: 'paragraph',
      content: [
        text('a'),
        { type: 'hardBreak' },
        text('b'),
        { type: 'image', attrs: { src: 'https://example.com/i.png', alt: 'An image', title: null } },
        { type: 'image', attrs: { src: 'https://x/y', alt: null, title: null } },
      ],
    });
    const { document: result, losses } = prepareConversion(markdown, plain, document);
    expect(result.content[0]).toEqual({
      type: 'paragraph',
      content: [text('a'), text('\n'), text('b'), text('An image'), text('')].filter(node => (node as { text: string }).text !== ''),
    });
    expect(losses).toEqual([
      { kind: 'atom', name: 'hardBreak', count: 1, fallback: 'text' },
      { kind: 'atom', name: 'image', count: 1, fallback: 'text' },
      { kind: 'atom', name: 'image', count: 1 },
    ]);
  });

  it('keeps the marks of an atom that becomes text', () => {
    const document = doc({ type: 'paragraph', content: [{ type: 'image', attrs: { src: 'https://x/y', alt: 'alt', title: null }, marks: [{ type: 'bold' }] }] });
    const { document: result } = prepareConversion(markdown, plain, document);
    expect(result.content[0]).toEqual({ type: 'paragraph', content: [text('alt', { type: 'bold' })] });
  });

  it('counts the attributes the target does not declare when they hold something', () => {
    const target: TextType = {
      ...plain,
      name: 'bare',
      schema: { blocks: { paragraph: {}, codeBlock: { code: true }, orderedList: { content: 'listItem+' }, listItem: { content: 'block+' } }, marks: { link: {} } },
    };
    const document = doc(
      { type: 'codeBlock', attrs: { language: 'js' }, content: [text('x')] },
      { type: 'codeBlock', attrs: { language: null }, content: [text('y')] },
      { type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
      {
        type: 'paragraph',
        content: [text('l', { type: 'link', attrs: { href: 'https://a', title: 'T' } }), text('m', { type: 'link', attrs: { href: 'https://a', title: null } })],
      },
    );
    const { document: result, losses } = prepareConversion(markdown, target, document);
    // A document is not changed, only counted: the engine drops the attributes when it builds the nodes.
    expect(result.content).toEqual(document.content);
    expect(losses).toEqual([
      { kind: 'attr', name: 'codeBlock.language', count: 1 },
      { kind: 'attr', name: 'orderedList.start', count: 1 },
      { kind: 'attr', name: 'link.href', count: 2 },
      { kind: 'attr', name: 'link.title', count: 1 },
    ]);
  });

  it('counts nothing for a document the target holds as it is', () => {
    const document = doc({ type: 'heading', attrs: { level: 2 }, content: [text('a', { type: 'bold' })] });
    expect(prepareConversion(markdown, markdown, document).losses).toEqual([]);
    expect(prepareConversion(plain, markdown, doc({ type: 'paragraph', content: [text('x')] })).losses).toEqual([]);
  });
});

describe('ConversionError', () => {
  it('names the code and the type, and keeps the cause', () => {
    const cause = new Error('network');
    const error = new ConversionError('type-load-failed', 'It failed.', 'markdown', cause);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'ConversionError', code: 'type-load-failed', textType: 'markdown', message: 'It failed.', cause });
  });
});

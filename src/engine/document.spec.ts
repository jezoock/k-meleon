import { describe, expect, it } from 'vitest';
import type { KmDocument } from '../core';
import { markdownWithMentions } from '../../test/fixtures/text-types';
import { plain } from '../types/plain';
import { fromEngineDocument, toEngineDocument } from './document';
import { compileSchema } from './schema';

const paragraph = (text?: string) => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });

describe('KmDocument ⇄ ProseMirror', () => {
  it('converts a plain document both ways, unchanged', () => {
    const schema = compileSchema(plain);
    const document: KmDocument = { type: 'doc', content: [paragraph('a'), paragraph(), paragraph('b')] };
    const { node, losses } = toEngineDocument(schema, document);
    expect(losses).toEqual([]);
    expect(node.childCount).toBe(3);
    expect(fromEngineDocument(node)).toEqual(document);
  });

  it('converts a rich document both ways, attributes, marks and atoms included', () => {
    const schema = compileSchema(markdownWithMentions);
    const document: KmDocument = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'bold', marks: [{ type: 'bold' }] }] }] }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Hi ' }, { type: 'entity', attrs: { kind: 'user', id: '42', label: '@Léa' } }, { type: 'hardBreak' }] },
        { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'x = 1' }] },
      ],
    };
    const { node, losses } = toEngineDocument(schema, document);
    expect(losses).toEqual([]);
    expect(fromEngineDocument(node)).toEqual(document);
  });

  it('gives a copy: changing it does not change the engine document', () => {
    const { node } = toEngineDocument(compileSchema(plain), { type: 'doc', content: [paragraph('a')] });
    const json = fromEngineDocument(node);
    (json.content[0] as { content: { text: string }[] }).content[0].text = 'changed';
    expect(node.textContent).toBe('a');
  });

  it('fills an empty document with an empty default block', () => {
    const { node } = toEngineDocument(compileSchema(plain), { type: 'doc', content: [] });
    expect(fromEngineDocument(node)).toEqual({ type: 'doc', content: [paragraph()] });
  });

  it('drops what the schema does not allow, keeps its text, and lists the losses', () => {
    const document: KmDocument = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'entity', attrs: { kind: 'user', id: '1', label: '@a' } },
          ],
        },
        { type: 'blockquote', content: [paragraph('q')] },
      ],
    };
    const { node, losses } = toEngineDocument(compileSchema(plain), document);
    expect(fromEngineDocument(node)).toEqual({ type: 'doc', content: [paragraph('Title'), paragraph('bold@a'), paragraph('q')] });
    expect(losses).toEqual(
      expect.arrayContaining([
        { kind: 'block', name: 'heading', count: 1, fallback: 'paragraph' },
        { kind: 'mark', name: 'bold', count: 1 },
        { kind: 'atom', name: 'entity', count: 1, fallback: 'text' },
        { kind: 'block', name: 'blockquote', count: 1 },
      ]),
    );
    expect(losses).toHaveLength(4);
  });

  it('drops a mark where its block does not allow marks', () => {
    const schema = compileSchema(markdownWithMentions);
    const { node, losses } = toEngineDocument(schema, { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }] }] });
    expect(fromEngineDocument(node).content[0]).toEqual({ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'x' }] });
    expect(losses).toEqual([{ kind: 'mark', name: 'bold', count: 1 }]);
  });

  it('converts a node that is not a document as the content of one', () => {
    const schema = compileSchema(plain);
    const { node } = toEngineDocument(schema, { type: 'paragraph', content: [{ type: 'text', text: 'hello' }] } as unknown as KmDocument);
    expect(node.type).toBe(schema.topNodeType);
    expect(fromEngineDocument(node)).toEqual({ type: 'doc', content: [paragraph('hello')] });
    expect(fromEngineDocument(toEngineDocument(schema, { type: 'doc', content: [{ type: 'text', text: 'loose' }] }).node)).toEqual({ type: 'doc', content: [paragraph('loose')] });
  });

  it('splits a textblock at the line ends of its text, but not a code block', () => {
    const { node } = toEngineDocument(compileSchema(markdownWithMentions), {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'T\nU', marks: [{ type: 'bold' }] }] },
        { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'x\ny' }] },
      ],
    });
    expect(fromEngineDocument(node).content).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'T', marks: [{ type: 'bold' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'U', marks: [{ type: 'bold' }] }] },
      { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'x\ny' }] },
    ]);
  });
});

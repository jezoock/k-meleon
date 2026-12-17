import { describe, expect, it } from 'vitest';
import { Slice } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import type { TextType } from '../core';
import { markdown } from '../../test/fixtures/text-types';
import { plain } from '../types/plain';
import { clipboardPlugin } from './clipboard';
import { toEngineDocument } from './document';
import { compileSchema } from './schema';

describe('the clipboard of a text type', () => {
  it('reads plain text that the engine parses itself (a drop) as a paste reads it: blank lines kept', () => {
    const schema = compileSchema(plain);
    const plugin = clipboardPlugin(plain, schema);
    const doc = toEngineDocument(schema, { type: 'doc', content: [{ type: 'paragraph' }] }).node;
    const slice = plugin.props.clipboardTextParser?.call(plugin, 'a\n\nb', doc.resolve(1), false, {} as EditorView);
    expect(slice?.content.toJSON()).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
    ]);
    expect([slice?.openStart, slice?.openEnd]).toEqual([1, 1]);
  });

  it('reads and writes as text when the type of the clipboard has a syntax the engine cannot honour', () => {
    const broken = { ...markdown, name: 'broken', syntax: { ...markdown.syntax, marks: [{ kind: 'delimiter', mark: 'nope', delimiter: '**' }] } } as TextType;
    const type: TextType = { ...plain, clipboard: { read: [{ format: 'text/plain', as: 'broken' }], write: { 'text/plain': 'broken' } } };
    const schema = compileSchema(type);
    const plugin = clipboardPlugin(type, schema, name => (name === 'broken' ? broken : undefined));
    const doc = toEngineDocument(schema, { type: 'doc', content: [{ type: 'paragraph' }] }).node;
    const slice = plugin.props.clipboardTextParser?.call(plugin, 'a **b**\nc', doc.resolve(1), false, {} as EditorView);
    expect(slice?.content.toJSON()).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'a **b**' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'c' }] },
    ]);
    const copied = toEngineDocument(schema, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
      ],
    }).node;
    expect(plugin.props.clipboardTextSerializer?.call(plugin, new Slice(copied.content, 0, 0), {} as EditorView)).toBe('a\nb');
  });
});

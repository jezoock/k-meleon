import { describe, expect, it } from 'vitest';
import type { EditorView } from 'prosemirror-view';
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
});

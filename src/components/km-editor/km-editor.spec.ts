import { describe, expect, it } from 'vitest';
import './km-editor';

// Stencil's simulated DOM has no MutationObserver nor selection: the engine cannot show an editor there. These tests use
// an element that is not in the document, whose methods work on the content alone; km-editor.browser.ts tests the rest.

const create = (attributes: Record<string, string> = {}) => {
  const editor = document.createElement('km-editor') as HTMLKmEditorElement;
  Object.entries(attributes).forEach(([name, value]) => editor.setAttribute(name, value));
  return editor;
};

describe('km-editor, not in a document', () => {
  it('has the value it was given, as is', async () => {
    const editor = create();
    editor.value = 'a\r\nb';
    expect(editor.value).toBe('a\r\nb');
    expect(await editor.getValue()).toBe('a\r\nb');
    expect(await editor.getDocument()).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
      ],
    });
  });

  it('runs its methods: setValue, exec, undo, setDocument', async () => {
    const editor = create();
    await editor.setValue('a');
    await editor.setValue('a\nb', { addToHistory: true });
    expect(await editor.canExec('undo')).toBe(true);
    expect(await editor.undo()).toBe(true);
    expect(editor.value).toBe('a');
    expect(await editor.redo()).toBe(true);
    expect(await editor.exec('select-all')).toBe(true);
    await editor.setDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }, { type: 'paragraph' }] });
    expect(editor.value).toBe('x\n');
    expect(await editor.exec('unknown')).toBe(false);
    await expect(editor.exec('toggle-source')).rejects.toThrow(/not supported yet/);
  });
});

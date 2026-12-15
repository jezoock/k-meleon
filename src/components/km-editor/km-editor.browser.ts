import { describe, expect, it } from 'vitest';
import { mount } from '../../../test/helpers/browser';

describe('km-editor (browser)', () => {
  it('is defined and renders its value', async () => {
    const editor = await mount('<km-editor value="Hello"></km-editor>');
    expect(customElements.get('km-editor')).toBeDefined();
    expect(editor.classList.contains('km-editor')).toBe(true);
    expect(editor.querySelector('.km-editor__surface')?.textContent).toBe('Hello');
  });

  it('is a block box', async () => {
    const editor = await mount('<km-editor value="Hello"></km-editor>');
    expect(getComputedStyle(editor).display).toBe('block');
  });
});

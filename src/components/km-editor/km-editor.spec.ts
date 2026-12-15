import { describe, expect, it } from 'vitest';
import { renderPage } from '../../../test/helpers';
import './km-editor';

describe('km-editor', () => {
  it('renders the value in its surface', async () => {
    const page = await renderPage('<km-editor value="Hello"></km-editor>');
    expect(page.root).toHaveClass('km-editor');
    expect(page.root.querySelector('.km-editor__surface')?.textContent).toBe('Hello');
  });

  it('is empty without a value', async () => {
    const page = await renderPage('<km-editor></km-editor>');
    expect(page.root.querySelector('.km-editor__surface')?.textContent).toBe('');
  });

  it('renders a new value', async () => {
    const page = await renderPage('<km-editor value="a"></km-editor>');
    page.root.value = 'b';
    await page.waitForChanges();
    expect(page.root.querySelector('.km-editor__surface')?.textContent).toBe('b');
  });
});

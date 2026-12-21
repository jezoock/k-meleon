import { describe, expect, it, vi } from 'vitest';
import { mount } from '../../../test/helpers/browser';
import { fr } from '../../labels/fr';

// The French label table (KM-24) in the page: the toolbar and the link dialog show its texts.

type Editor = HTMLKmEditorElement;

const button = (editor: Element, command: string) => editor.querySelector<HTMLButtonElement>(`[data-command="${command}"]`) as HTMLButtonElement;

describe('the French label table', () => {
  it('translates the toolbar and the link dialog', async () => {
    const editor = await mount<Editor>('<km-editor type="markdown" value="texte" toolbar></km-editor>');
    editor.labels = fr;
    await vi.waitFor(() => expect(button(editor, 'bold')?.textContent).toBe('Gras'));
    expect(button(editor, 'italic').textContent).toBe('Italique');
    expect(button(editor, 'link').textContent).toBe('Lien');
    expect(editor.querySelector('km-toolbar')?.getAttribute('aria-label')).toBe('Mise en forme du texte');

    await editor.exec('select-all');
    await editor.runCommand('link');
    await vi.waitFor(() => expect(editor.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = editor.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-label')).toBe('Lien');
    expect(Array.from(dialog.querySelectorAll('label')).map(label => label.textContent)).toEqual(['URL', 'Titre']);
    expect(Array.from(dialog.querySelectorAll('button')).map(element => element.textContent)).toEqual(['Annuler', 'Appliquer']);
  });

  it('can be given as the JSON attribute', async () => {
    const editor = await mount<Editor>(`<km-editor type="markdown" toolbar labels='${JSON.stringify(fr).replace(/'/g, '&#39;')}'></km-editor>`);
    await vi.waitFor(() => expect(button(editor, 'bold')?.textContent).toBe('Gras'));
  });
});

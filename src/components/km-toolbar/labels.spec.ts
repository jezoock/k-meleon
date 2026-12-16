import { describe, expect, it } from 'vitest';
import { STANDARD_LABELS, camelCase, humanize, resolveText } from './labels';

describe('camelCase and humanize', () => {
  it('make a label key and a text from a command id', () => {
    expect(camelCase('heading-1')).toBe('heading1');
    expect(camelCase('toggle-source')).toBe('toggleSource');
    expect(camelCase('bold')).toBe('bold');
    expect(humanize('heading-1')).toBe('Heading 1');
    expect(humanize('toggle-source')).toBe('Toggle source');
    expect(humanize('blockType')).toBe('Block type');
    expect(humanize('')).toBe('');
  });
});

describe('resolveText', () => {
  const host = { bold: 'Gras' };
  const type = { bold: 'Bold of the type', italic: 'Italic of the type' };

  it('takes the first table that has the key, the highest priority first', () => {
    expect(resolveText(['bold'], [host, type, STANDARD_LABELS], '?')).toBe('Gras');
    expect(resolveText(['italic'], [host, type, STANDARD_LABELS], '?')).toBe('Italic of the type');
    expect(resolveText(['underline'], [host, type, STANDARD_LABELS], '?')).toBe('Underline');
  });

  it('tries the keys in order: a key before the next, whatever the table', () => {
    expect(resolveText(['heading-x', 'italic', 'bold'], [host, type], '?')).toBe('Italic of the type');
    expect(resolveText([undefined, 'bold'], [host], '?')).toBe('Gras');
  });

  it('gives the fallback when no key has a text, and ignores empty and missing tables', () => {
    expect(resolveText(['nothing'], [host, undefined, { nothing: '' }], 'Fallback')).toBe('Fallback');
    expect(resolveText([], [host], 'Fallback')).toBe('Fallback');
  });

  it('has English texts for the commands of every editor and the standard vocabulary', () => {
    for (const key of ['undo', 'redo', 'selectAll', 'toggleSource', 'bold', 'italic', 'underline', 'strike', 'code', 'link', 'heading1', 'blockquote', 'bulletList', 'toolbar']) {
      expect(STANDARD_LABELS[key]).toEqual(expect.any(String));
    }
  });
});

import { describe, expect, it } from 'vitest';
import { markdown } from '../types/markdown';
import { EditorEngine } from './editor';

// A link without a selection (KM-24): `addMark` with `insert` inserts a linked text at a caret, and the prompt asks for it.

/** An editor of a Markdown value with the caret after `before`. */
const at = (value: string, before: string) => {
  const engine = new EditorEngine({ textType: markdown, value });
  engine.selectBySource(value, { anchor: before.length, head: before.length });
  return engine;
};

const fields = (engine: EditorEngine) => engine.promptRequest('link')?.fields.map(field => field.name);

describe('a link at a caret', () => {
  it('inserts the URL as its text, or the text given, as one undo step', () => {
    const engine = at('see  now', 'see ');
    expect(engine.canExec('link')).toBe(true);
    expect(engine.exec('link', { href: 'https://example.com' })).toBe(true);
    expect(engine.getValue()).toBe('see [https://example.com](https://example.com) now');
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toBe('see  now');
    expect(engine.exec('link', { href: '/a', text: 'two\nlines', title: 'T' })).toBe(true);
    expect(engine.getValue()).toBe('see [two lines](/a "T") now');
  });

  it('falls back to the URL when the text is blank', () => {
    const engine = at('ab', 'a');
    expect(engine.exec('link', { href: '/n', text: '   ' })).toBe(true);
    expect(engine.getValue()).toBe('a[/n](/n)b');
  });

  it('edits the link when the caret is at its end', () => {
    const engine = at('[a](/a) b', '[a](/a)');
    expect(engine.exec('link', { href: '/b' })).toBe(true);
    expect(engine.getValue()).toBe('[a](/b) b');
  });

  it('leaves the caret after the link, outside it, and keeps the marks around', () => {
    const engine = at('**bold** end', '**bo');
    expect(engine.exec('link', { href: '/a', text: 'x' })).toBe(true);
    engine.apply([{ op: 'insertText', text: 'y' }]);
    expect(engine.getValue()).toBe('**bo[x](/a)yld** end');
  });

  it('asks for the text only there', () => {
    expect(fields(at('ab', 'a'))).toEqual(['href', 'text', 'title']);
    expect(fields(at('[link](/a)', '[li'))).toEqual(['href', 'title']);
    const selected = at('ab', 'a');
    selected.exec('select-all');
    expect(fields(selected)).toEqual(['href', 'title']);
  });

  it('cannot go in code, nor take an unsafe URL', () => {
    for (const engine of [at('```\ncode\n```', '```\nco'), at('a `code` b', 'a `co')]) {
      expect(engine.canExec('link')).toBe(false);
      expect(engine.exec('link', { href: '/a' })).toBe(false);
    }
    const engine = at('ab', 'a');
    expect(engine.exec('link', { href: 'javascript:alert(1)' })).toBe(false);
    expect(engine.getValue()).toBe('ab');
  });
});

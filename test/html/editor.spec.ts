// The HTML type in the editor (KM-12): the values the engine writes, of commands and of random documents, and that they read
// back. Here rather than next to the type, which is below the engine.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KmDocument, KmMark, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { EditorEngine } from '../../src/engine/editor';
import { html } from '../../src/types/html';
import { random, violations } from '../helpers/html-safety';

const read = (value: string) => readValue(html, value);
const write = (document: KmDocument) => writeValue(html, document);

const doc = (...content: unknown[]) => ({ type: 'doc', content }) as KmDocument;
const block = (type: string, content?: unknown[], attrs?: Record<string, unknown>) =>
  ({ type, ...(attrs ? { attrs } : {}), ...(content?.length ? { content } : {}) }) as unknown as KmNode;
const p = (...content: unknown[]) => block('paragraph', content);
const item = (checked: boolean | null, ...content: unknown[]) => block('listItem', content, { checked });
const t = (text: string, ...marks: (string | KmMark)[]) =>
  ({ type: 'text', text, ...(marks.length ? { marks: marks.map(mark => (typeof mark === 'string' ? { type: mark } : mark)) } : {}) }) as KmNode;
const link = (href: string, title: string | null = null): KmMark => ({ type: 'link', attrs: { href, title } });
const image = (src: string, alt: string | null = null, title: string | null = null) => ({ type: 'image', attrs: { src, alt, title } }) as KmNode;
const br = { type: 'hardBreak' } as KmNode;

/** Random documents of the schema, as an editor could make them. */
const documents = (seed: number, count: number): KmDocument[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const times = <T>(max: number, make: () => T): T[] => Array.from({ length: 1 + Math.floor(next() * max) }, make);
  const marks: KmMark[] = [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'strike' }, link('https://e.invalid/a?b&c'), link('a b', 'T "q" <')];
  const words = ['a', 'b c', '<', '>', '&', '&amp;', '"', "'", '<p>', '</p>', '<!--', 'é', '𝒳', '=', '`', 'x<y'];
  const inline = (): KmNode[] =>
    times(6, () => {
      const chosen = marks.filter(() => next() < 0.15).filter((mark, index, all) => all.findIndex(other => other.type === mark.type) === index);
      const roll = next();
      if (roll < 0.08) return { ...br, ...(chosen.length ? { marks: chosen } : {}) } as KmNode;
      if (roll < 0.14) return { ...(image('i.png', pick([null, '', '"<&>']), pick([null, 't'])) as object), ...(chosen.length ? { marks: chosen } : {}) } as KmNode;
      return t(pick(words), ...(next() < 0.08 ? ['code'] : chosen));
    });
  const some = (depth: number): KmNode => {
    const roll = next();
    if (depth < 3 && roll < 0.1)
      return block(
        'blockquote',
        times(3, () => some(depth + 1)),
      );
    if (depth < 3 && roll < 0.3) {
      const type = next() < 0.5 ? 'bulletList' : 'orderedList';
      return block(
        type,
        times(3, () => item(pick([null, true, false]), ...times(2, () => some(depth + 1)))),
        type === 'orderedList' ? { start: Math.floor(next() * 4) } : undefined,
      );
    }
    if (roll < 0.4) return block('heading', inline(), { level: 1 + Math.floor(next() * 6) });
    if (roll < 0.47) return block('codeBlock', [t(pick(['x', '\nx', '\n\n', 'a\n\n  b', '</code></pre><script>', '&lt;']))], { language: pick([null, 'js', 'c++', 'a-b.1_#']) });
    if (roll < 0.5) return block('horizontalRule');
    return block('paragraph', inline());
  };
  return Array.from({ length: count }, () => doc(...times(4, () => some(0))));
};

describe.each(['the parser of the engine', 'DOMParser'])('round trips of the HTML type, read with %s', parser => {
  beforeEach(() => {
    if (parser !== 'DOMParser') vi.stubGlobal('DOMParser', undefined);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('reads what it wrote of a document as the same document', () => {
    const engine = new EditorEngine({ textType: html, value: '' });
    for (const [index, document] of documents(34, 600).entries()) {
      // The document as an editor holds it: adjacent texts merged, marks in order.
      engine.setDocument(document);
      const held = engine.getDocument();
      const written = engine.getValue();
      expect(violations(written), written).toEqual([]);
      // Spaces that HTML collapses apart, the value reads back as the document it is written from.
      const back = read(written);
      expect(write(back), `document ${index}`).toBe(written);
      expect(read(write(back)), `document ${index}`).toEqual(back);
      if (!JSON.stringify(held).match(/"text":"( |[^"]* ")|"text":" /)) expect(back, written).toEqual(held);
    }
  }, 60_000);
});

describe('the HTML type in the editor', () => {
  const engine = (value = '') => new EditorEngine({ textType: html, value });

  it('writes what its commands do', () => {
    const editor = engine('<p>word</p>');
    editor.exec('select-all');
    expect(editor.exec('underline')).toBe(true);
    expect(editor.getValue()).toBe('<p><u>word</u></p>');
    expect(editor.exec('task-list-item')).toBe(true);
    expect(editor.getValue()).toBe('<ul>\n<li><p><input type="checkbox" disabled> <u>word</u></p></li>\n</ul>');
    expect(editor.exec('toggle-task')).toBe(true);
    expect(editor.getValue()).toContain('<input type="checkbox" checked disabled>');
  });

  it('takes no unsafe URL from a command or a document', () => {
    const editor = engine('<p>word</p>');
    editor.exec('select-all');
    expect(editor.exec('link', { href: 'javascript:x' })).toBe(false);
    editor.setDocument(doc(p(t('a', link('javascript:x')), image('javascript:x', 'alt'))));
    expect(editor.getValue()).toBe('<p>aalt</p>');
  });

  it('writes a value set from code again, without what is not safe, once it is edited', () => {
    const editor = engine('<p onclick="x">a</p><script>x</script>');
    expect(editor.getDocument()).toEqual(doc(p(t('a'))));
    editor.exec('select-all');
    editor.exec('bold');
    expect(editor.getValue()).toBe('<p><strong>a</strong></p>');
  });
});

describe('the value of the HTML type before an edit', () => {
  // ADR 0002: `value` is the string it was set to until the first edit; docs/types/html.md says how to get it written.
  it('is the string it was set to, and is written from the document once set as one', () => {
    const source = '<p onclick="x">a</p><script>x</script>';
    const editor = new EditorEngine({ textType: html, value: source });
    expect(editor.getValue()).toBe(source);
    editor.setDocument(editor.getDocument());
    expect(editor.getValue()).toBe('<p>a</p>');
  });
});

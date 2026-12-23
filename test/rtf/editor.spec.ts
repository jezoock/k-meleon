// The RTF type in the editor (KM-13): the values the engine writes, of commands and of random documents, and that they read
// back. Here rather than next to the type, which is below the engine.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmMark, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { EditorEngine } from '../../src/engine/editor';
import { rtf } from '../../src/types/rtf';
import { random } from '../helpers/html-safety';
import { rtfViolations } from '../helpers/rtf-safety';
import { block, br, doc, link, p, t } from './fixtures';

const read = (value: string) => readValue(rtf, value);
const write = (document: KmDocument) => writeValue(rtf, document);
const body = (value: string) => value.slice(value.indexOf('\\pard'), -1);

/** Random documents of the schema, as an editor could make them. */
export const rtfDocuments = (seed: number, count: number): KmDocument[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const times = <T>(max: number, make: () => T): T[] => Array.from({ length: 1 + Math.floor(next() * max) }, make);
  const marks: KmMark[] = [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'strike' }, link('https://e.invalid/a?b&c'), link('a b{}\\é'), link('#part')];
  const words = ['a', 'b c', ' ', '\\', '{', '}', '\\par', '\\b ', '\t', 'é', '€', '中', '𝒳', '"', '?', '0', '-1', ';', '\u00a0', '\u2011'];
  const inline = (heading: boolean): KmNode[] =>
    times(6, () => {
      const chosen = marks
        .filter(mark => next() < 0.15 && !(heading && mark.type === 'bold'))
        .filter((mark, index, all) => all.findIndex(other => other.type === mark.type) === index);
      if (next() < 0.08) return { ...br, ...(chosen.length ? { marks: chosen } : {}) } as KmNode;
      return t(pick(words), ...chosen);
    });
  const some = (depth: number): KmNode => {
    const roll = next();
    if (depth < 4 && roll < 0.3) {
      const type = next() < 0.5 ? 'bulletList' : 'orderedList';
      return block(
        type,
        times(3, () => block('listItem', [block('paragraph', inline(false)), ...(next() < 0.4 ? times(2, () => some(depth + 1)) : [])])),
        type === 'orderedList' ? { start: Math.floor(next() * 4) } : undefined,
      );
    }
    if (depth === 0 && roll < 0.45) return block('heading', inline(true), { level: 1 + Math.floor(next() * 6) });
    return block('paragraph', next() < 0.1 ? [] : inline(false));
  };
  return Array.from({ length: count }, () => doc(...times(5, () => some(0))));
};

describe('round trips of the RTF type', () => {
  it('reads what it wrote of a document as the same document', () => {
    const engine = new EditorEngine({ textType: rtf, value: '' });
    for (const [index, document] of rtfDocuments(35, 800).entries()) {
      // The document as an editor holds it: adjacent texts merged, marks in order.
      engine.setDocument(document);
      const held = engine.getDocument();
      const written = engine.getValue();
      expect(rtfViolations(written), written).toEqual([]);
      expect(write(held), `document ${index}`).toBe(written);
      expect(read(written), `document ${index}: ${written}`).toEqual(held);
    }
  }, 60_000);
});

describe('the RTF type in the editor', () => {
  const engine = (value = '{\\rtf1 word\\par}') => new EditorEngine({ textType: rtf, value });

  it('writes what its commands do', () => {
    const editor = engine();
    editor.exec('select-all');
    expect(editor.exec('underline')).toBe(true);
    expect(body(editor.getValue())).toBe('\\pard\\plain {\\ul word}\\par\n');
    expect(editor.exec('strike')).toBe(true);
    expect(body(editor.getValue())).toBe('\\pard\\plain {\\ul {\\strike word}}\\par\n');
    expect(editor.exec('heading-2')).toBe(true);
    expect(body(editor.getValue())).toBe('\\pard\\plain\\s2\\outlinelevel1\\sb240\\sa120\\keepn\\b\\fs32 {\\ul {\\strike word}}\\par\n');
    expect(editor.exec('paragraph')).toBe(true);
    expect(editor.exec('ordered-list')).toBe(true);
    expect(body(editor.getValue())).toBe('\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext 1.\\tab}{\\ul {\\strike word}}\\par\n');
    expect(editor.exec('link', { href: 'https://e.invalid/' })).toBe(true);
    expect(editor.getValue()).toContain('{\\field{\\*\\fldinst{HYPERLINK "https://e.invalid/"}}{\\fldrslt{');
  });

  it('has no command for what it does not have', () => {
    const editor = engine();
    editor.exec('select-all');
    for (const command of ['code', 'blockquote', 'code-block', 'horizontal-rule', 'task-list-item']) expect(editor.exec(command), command).toBe(false);
  });

  it('takes no unsafe URL from a command or a document', () => {
    const editor = engine();
    editor.exec('select-all');
    expect(editor.exec('link', { href: 'javascript:x' })).toBe(false);
    editor.setDocument(doc(p(t('a', link('javascript:x')), t('b'))));
    expect(body(editor.getValue())).toBe('\\pard\\plain ab\\par\n');
  });
});

describe('the value of the RTF type before an edit', () => {
  // ADR 0002: `value` is the string it was set to until the first edit; docs/types/rtf.md says how to get it written.
  it('is the string it was set to, and is written from the document once set as one', () => {
    const source = '{\\rtf1\\ansi{\\pict 0123}{\\b a}\\par}';
    const editor = new EditorEngine({ textType: rtf, value: source });
    expect(editor.getValue()).toBe(source);
    expect(editor.getDocument()).toEqual(doc(p(t('a', 'bold'))));
    editor.setDocument(editor.getDocument());
    expect(body(editor.getValue())).toBe('\\pard\\plain {\\b a}\\par\n');
  });
});

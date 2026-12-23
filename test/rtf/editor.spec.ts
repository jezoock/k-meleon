// The RTF type in the editor (KM-13): the values the engine writes, of commands and of random documents, and that they read
// back. Here rather than next to the type, which is below the engine.

import { describe, expect, it } from 'vitest';
import type { KmDocument, KmNode } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { EditorEngine } from '../../src/engine/editor';
import { rtf } from '../../src/types/rtf';
import { MAX_URL } from '../../src/types/rtf/reader';
import { rtfViolations } from '../helpers/rtf-safety';
import { doc, link, p, rtfDocuments, t } from './fixtures';

const read = (value: string) => readValue(rtf, value);
const write = (document: KmDocument) => writeValue(rtf, document);
const body = (value: string) => value.slice(value.indexOf('\\pard'), -1);

/** Whether a document has a heading in a list: it reads back after the list (docs/types/rtf.md, Limits). */
const headingInList = (node: KmDocument | KmNode, inList = false): boolean =>
  (inList && node.type === 'heading') || ((node as { content?: KmNode[] }).content ?? []).some(child => headingInList(child, inList || node.type === 'listItem'));

const sameMarks = (a: KmNode, b: KmNode) => JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? []);

/**
 * The document that a held document reads back as, by what docs/types/rtf.md says: controls dropped, line ends as line breaks,
 * a link longer than `MAX_URL` dropped, an item that starts with a list given an empty first paragraph.
 */
const expected = (node: KmNode): KmNode => {
  const content = (node as { content?: KmNode[] }).content;
  if (!content) return node;
  if (node.type === 'paragraph' || node.type === 'heading') {
    const inline: KmNode[] = [];
    for (const child of content) {
      const marks = child.marks?.filter(mark => mark.type !== 'link' || String(mark.attrs?.href).length <= MAX_URL);
      const withMarks = (next: KmNode) => {
        const copy: KmNode = { ...next };
        if (marks?.length) copy.marks = marks;
        else delete copy.marks;
        return copy;
      };
      const pieces =
        child.type === 'text'
          ? (child as { text: string }).text
              // eslint-disable-next-line no-control-regex
              .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
              .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
              .split(/\r\n|[\r\n\u2028]/)
          : null;
      const nodes = pieces ? pieces.flatMap((text, index) => [...(index ? [{ type: 'hardBreak' } as KmNode] : []), ...(text ? [{ type: 'text', text } as KmNode] : [])]) : [child];
      for (const next of nodes.map(withMarks)) {
        const previous = inline[inline.length - 1];
        if (next.type === 'text' && previous?.type === 'text' && sameMarks(previous, next))
          inline[inline.length - 1] = { ...previous, text: (previous as { text: string }).text + (next as { text: string }).text } as KmNode;
        else inline.push(next);
      }
    }
    const copy = { ...node } as KmNode & { content?: KmNode[] };
    if (inline.length) copy.content = inline;
    else delete copy.content;
    return copy;
  }
  const children = content.map(expected);
  if (node.type === 'listItem' && children[0]?.type !== 'paragraph' && children[0]?.type !== 'heading') children.unshift({ type: 'paragraph' } as KmNode);
  return { ...node, content: children } as KmNode;
};

describe('round trips of the RTF type', () => {
  it('reads what it wrote of a document as the same document, but for its documented limits', () => {
    const engine = new EditorEngine({ textType: rtf, value: '' });
    let exact = 0;
    for (const [index, document] of rtfDocuments(35, 800).entries()) {
      // The document as an editor holds it: adjacent texts merged, marks in order.
      engine.setDocument(document);
      const held = engine.getDocument();
      const written = engine.getValue();
      expect(rtfViolations(written), written).toEqual([]);
      expect(write(held), `document ${index}`).toBe(written);
      const back = read(written);
      // A heading in a list moves after the list: what is read is then written and read as itself.
      if (headingInList(held)) expect(write(back), `document ${index}`).toBe(write(read(write(back))));
      else {
        expect(back, `document ${index}: ${written}`).toEqual(expected(held as unknown as KmNode));
        exact++;
      }
    }
    expect(exact).toBeGreaterThan(600);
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

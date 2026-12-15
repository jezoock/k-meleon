// A subset of basic HTML: the same features as the Markdown subset, written with tags. Read with the platform's HTML
// parser (`markup: 'html'`); KM-12 adds the sanitising (scripts, `on*` attributes, `javascript:` links). Data only.

import type { TextType } from '../../../src/core';
import { atoms, blocks, commands, keymap, labels, marks, toolbar } from './rich-text';

const text = { replace: { '&': '&amp;', '<': '&lt;', '>': '&gt;' } };

export const html = {
  name: 'html',
  label: 'HTML',
  mimeType: 'text/html',
  schema: {
    blocks,
    marks: { bold: marks.bold, italic: marks.italic, underline: marks.underline, code: marks.code, link: marks.link },
    atoms,
  },
  syntax: {
    markup: 'html',
    defaultBlock: 'paragraph',
    blockSeparator: '\n',
    blocks: [
      { kind: 'tag', block: 'paragraph', tag: 'p' },
      { kind: 'tag', block: 'heading', tag: 'h{level}' },
      { kind: 'tag', block: 'blockquote', tag: 'blockquote', content: 'blocks' },
      { kind: 'tag', block: 'bulletList', tag: 'ul', content: 'blocks' },
      { kind: 'tag', block: 'orderedList', tag: 'ol', attrMap: { start: 'start' }, content: 'blocks' },
      { kind: 'tag', block: 'listItem', tag: 'li', content: 'blocks' },
      {
        kind: 'tag',
        block: 'codeBlock',
        tag: 'pre',
        inner: { tag: 'code', attrMap: { language: { name: 'class', prefix: 'language-' } } },
        content: 'raw',
      },
    ],
    marks: [
      { kind: 'tag', mark: 'bold', tag: 'strong', alternatives: ['b'] },
      { kind: 'tag', mark: 'italic', tag: 'em', alternatives: ['i'] },
      { kind: 'tag', mark: 'underline', tag: 'u' },
      { kind: 'tag', mark: 'code', tag: 'code' },
      { kind: 'tag', mark: 'link', tag: 'a', attrMap: { href: 'href' } },
    ],
    atoms: [{ kind: 'tag', atom: 'hardBreak', tag: 'br', void: true }],
    escapes: { text, raw: text, attribute: { replace: { '&': '&amp;', '"': '&quot;' } } },
    whitespace: { collapse: true },
  },
  commands: [...commands, { id: 'underline', label: 'underline', run: [{ op: 'toggleMark', mark: 'underline' }] }],
  keymap: { ...keymap, 'Mod-u': 'underline' },
  toolbar,
  labels,
  clipboard: {
    write: { 'text/plain': 'text', 'text/html': 'source' },
    read: [
      { format: 'text/html', as: 'source' },
      { format: 'text/plain', as: 'text' },
    ],
  },
} satisfies TextType;

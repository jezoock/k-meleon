// The writer of the `rtf` text type (its `codec.serialize`): the document as RTF that Word, LibreOffice, TextEdit and WordPad
// open with the same structure. The inline content of each paragraph (marks, line breaks, links, escapes, Unicode) is written by
// the declarative syntax of the type (`context.syntax`); this code writes what a rule cannot: the header with its font table,
// its stylesheet (headings are real heading styles, with their outline level) and its list tables, and the properties of each
// paragraph, which depend on where it is (the level of a list, the number of an item). Never throws.

import type { CodecContext, KmDocument, KmElementNode, KmNode } from '../../core';
import { cp1252Byte } from './code-pages';

/** The indent of a level of a list, in twips (half an inch a level), and the hanging indent of its marker. */
const INDENT = 720;
const HANGING = 360;
/** The font size of each heading level, in half points; the text is 12 points (`\fs24`). */
const HEADING_SIZES = [36, 32, 28, 26, 24, 24];
/** The bullets of the levels of a list, in turn, with what readers of RTF without Unicode show instead. */
const BULLETS = [
  ['\\u8226', "\\'95"],
  ['\\u9702', 'o'],
  ['\\u9642', "\\'a7"],
];
const LEVELS = 9;

/** What readers without Unicode show for a character (`\uN` is followed by it): its byte in Windows-1252, its letter, or `?`. */
export const fallbackOf = (char: string): string => {
  const byte = cp1252Byte(char);
  if (byte !== undefined) return `\\'${byte.toString(16).padStart(2, '0')}`;
  const base = char.normalize('NFD').charAt(0);
  return /^[A-Za-z0-9]$/.test(base) ? base : '?';
};

/** Gives each `\uN?` of the syntax its fallback (the syntax writes `?`); an escaped backslash is left as it is. */
const withFallbacks = (rtf: string): string =>
  rtf.replace(/\\\\|\\u(-?\d+)\?/g, (match, code: string | undefined) => {
    if (code === undefined) return match;
    const unit = Number(code) < 0 ? Number(code) + 65536 : Number(code);
    return unit >= 0xd800 && unit <= 0xdfff ? match : `\\u${code}${fallbackOf(String.fromCharCode(unit))}`;
  });

const listLevel = (level: number, ordered: boolean, start: number): string => {
  const indent = `\\fi-${HANGING}\\li${INDENT * (level + 1)}\\lin${INDENT * (level + 1)}`;
  if (!ordered) {
    const [bullet] = BULLETS[level % BULLETS.length];
    return `{\\listlevel\\levelnfc23\\levelnfcn23\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1{\\leveltext\\'01${bullet} ?;}{\\levelnumbers;}${indent}}`;
  }
  const number = `\\'${level.toString(16).padStart(2, '0')}`;
  return `{\\listlevel\\levelnfc0\\levelnfcn0\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat${start}{\\leveltext\\'02${number}.;}{\\levelnumbers\\'01;}${indent}}`;
};

/** A list of the list table: all bullets, or numbers from `start` at `level`. */
const listDefinition = (id: number, ordered: boolean, level = 0, start = 1): string =>
  `{\\list\\listtemplateid${id}${Array.from({ length: LEVELS }, (_, index) => listLevel(index, ordered, index === level ? start : 1)).join('')}{\\listname ;}\\listid${id}}`;

/** The stylesheet: Normal, and a style for each heading level, whose name and outline level say it is one. */
const STYLESHEET =
  '{\\stylesheet{\\s0\\snext0 Normal;}' +
  HEADING_SIZES.map((size, index) => `{\\s${index + 1}\\sbasedon0\\snext0\\outlinelevel${index}\\sb240\\sa120\\keepn\\b\\fs${size} heading ${index + 1};}`).join('') +
  '}';

const HEADER = '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\fonttbl{\\f0\\froman\\fcharset0 Times New Roman;}}\n' + STYLESHEET + '\n';

const isTextblock = (node: KmNode) => node.type === 'paragraph' || node.type === 'heading';

/** A start of an ordered list that RTF can write: a whole number from 0 to 32767. */
const startOf = (node: KmElementNode): number => {
  const start = Number(node.attrs?.start ?? 1);
  return Number.isFinite(start) ? Math.max(0, Math.min(32767, Math.floor(start))) : 1;
};

/** Writes a document as RTF. */
export const writeRtf = (document: KmDocument, context: CodecContext): string => {
  const lines: string[] = [];
  const lists: string[] = [];
  const overrides: string[] = [];
  let bullets = false;

  /** The inline content of a textblock, as the syntax writes it: its text, then `\par`. */
  const inline = (node: KmElementNode, heading: boolean): string => {
    // Bold is the heading's: a heading style is bold.
    const content = heading
      ? (node.content ?? []).map(child => (child.marks?.some(mark => mark.type === 'bold') ? { ...child, marks: child.marks.filter(mark => mark.type !== 'bold') } : child))
      : node.content;
    const written = context.syntax?.serialize({ type: 'doc', content: [{ type: 'paragraph', ...(content?.length ? { content } : {}) }] }) ?? '\\par\n';
    return withFallbacks(written);
  };

  /** A textblock: its paragraph properties, its marker when it starts an item, its content. */
  const textblock = (node: KmElementNode, props: string, marker = '') => {
    let style = '';
    const heading = node.type === 'heading';
    if (heading) {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level) || 1));
      style = `\\s${level}\\outlinelevel${level - 1}\\sb240\\sa120\\keepn\\b\\fs${HEADING_SIZES[level - 1]}`;
    }
    lines.push(`\\pard\\plain${style}${props}${marker || ' '}${inline(node, heading)}`);
  };

  /** The paragraph properties of a block in a list item at a level, and of its marker. */
  const indent = (level: number) => `\\li${INDENT * (level + 1)}`;

  const list = (node: KmElementNode, level: number) => {
    const ordered = node.type === 'orderedList';
    const start = ordered ? startOf(node) : 1;
    // Each list is an entry of the list override table (`\lsN`), so that two lists in a row read back as two. The bulleted ones
    // share one list of the list table; each numbered one is a list of its own, so that it starts at its number.
    let id = 1;
    if (ordered) {
      id = lists.length + 2;
      lists.push(listDefinition(id, true, level, start));
    } else bullets = true;
    const ls = overrides.length + 1;
    overrides.push(`{\\listoverride\\listid${id}\\listoverridecount0\\ls${ls}}`);
    (node.content ?? []).forEach((item, index) => {
      const children = (item as KmElementNode).content ?? [];
      children.forEach((child, position) => {
        const element = child as KmElementNode;
        if (element.type === 'bulletList' || element.type === 'orderedList') list(element, Math.min(level + 1, LEVELS - 1));
        else if (position === 0 && isTextblock(element)) {
          const text = ordered ? `${start + index}.` : BULLETS[level % BULLETS.length].join('');
          textblock(element, `\\fi-${HANGING}${indent(level)}\\tx${INDENT * (level + 1)}\\ls${ls}\\ilvl${level}`, `{\\listtext ${text}\\tab}`);
        } else block(element, level);
      });
    });
  };

  /** A block; in a list item at `level` (a paragraph after the first one), indented as its text. */
  const block = (node: KmElementNode, level?: number) => {
    if (node.type === 'bulletList' || node.type === 'orderedList') list(node, level === undefined ? 0 : Math.min(level + 1, LEVELS - 1));
    else if (isTextblock(node)) textblock(node, level === undefined ? '' : indent(level));
    else for (const child of node.content ?? []) block(child as KmElementNode, level);
  };

  for (const node of document.content) block(node as KmElementNode);
  if (!lines.length) lines.push('\\pard\\plain \\par\n');

  let tables = '';
  if (overrides.length) {
    const definitions = [...(bullets ? [listDefinition(1, false)] : []), ...lists];
    tables = `{\\*\\listtable\n${definitions.join('\n')}}\n{\\*\\listoverridetable${overrides.join('')}}\n`;
  }
  return `${HEADER}${tables}${lines.join('')}}`;
};

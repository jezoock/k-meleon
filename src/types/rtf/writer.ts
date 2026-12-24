// The writer of the `rtf` text type (its `codec.serialize`): the document as RTF that Word, LibreOffice, TextEdit and WordPad
// open with the same structure. The inline content of each paragraph (marks, line breaks, escapes, Unicode) is written by the
// declarative syntax of the type (`context.syntax`); this code writes what a rule cannot: the header with its font table, its
// stylesheet (headings are real heading styles, with their outline level) and its list tables, the properties of each
// paragraph, which depend on where it is (the level of a list, the number of an item), and links, as `HYPERLINK` fields whose
// URL has up to `MAX_URL_LENGTH` characters, as the reader takes them. Never throws, and does not recurse: a document nested
// however deep is written.

import { isSafeUrl } from '../../core';
import type { CodecContext, KmDocument, KmElementNode, KmNode } from '../../core';
import { cp1252Byte } from './code-pages';
import { MAX_URL } from './reader';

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

/** A code unit as `\uN` of RTF: signed 16 bits. */
const unicodeOf = (unit: number) => `\\u${unit > 32767 ? unit - 65536 : unit}`;

/** A URL in the quotes of a `HYPERLINK` instruction: `\`, `{` and `}` escaped, a quote as `%22`, controls dropped, Unicode as `\uN`. */
const urlOf = (href: string): string => {
  let written = '';
  for (const char of href.replace(URL_CONTROLS, '')) {
    if (char === '"') written += '%22';
    else if (char === '\\' || char === '{' || char === '}') written += `\\${char}`;
    else if (char.charCodeAt(0) > 127)
      for (let index = 0; index < char.length; index++) {
        const unit = char.charCodeAt(index);
        written += `${unicodeOf(unit)}${char.length > 1 ? '?' : fallbackOf(char)}`;
      }
    else written += char;
  }
  return written;
};

/** What the reader drops (the C0 and C1 controls but tab and line ends, which are line breaks) and lone surrogates. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
/** What a URL never holds: every control, as the reader drops them. */
// eslint-disable-next-line no-control-regex
const URL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const LINE_ENDS = /\r\n|[\r\n\u2028]/;

/** Inline content as the reader reads it back: controls dropped, line ends as line breaks, the marks a heading has. */
const cleanInline = (content: readonly KmNode[], heading: boolean): KmNode[] => {
  const result: KmNode[] = [];
  for (const node of content) {
    // Bold is the heading's: a heading style is bold.
    const marks = heading ? node.marks?.filter(mark => mark.type !== 'bold') : node.marks;
    const withMarks = (next: KmNode): KmNode => {
      const copy: KmNode = { ...next };
      if (marks?.length) copy.marks = marks;
      else delete copy.marks;
      return copy;
    };
    if (node.type !== 'text') {
      result.push(withMarks(node));
      continue;
    }
    const lines = String((node as { text?: unknown }).text ?? '')
      .replace(CONTROLS, '')
      .replace(LONE_SURROGATE, '\ufffd')
      .split(LINE_ENDS);
    lines.forEach((line, index) => {
      if (index > 0) result.push(withMarks({ type: 'hardBreak' } as KmNode));
      if (line) result.push(withMarks({ ...node, text: line } as KmNode));
    });
  }
  return result;
};

/** The link of a node, when it is one that can be written: a safe URL of at most `MAX_URL` characters, as the reader reads. */
const linkOf = (node: KmNode): string | undefined => {
  const href = node.marks?.find(mark => mark.type === 'link')?.attrs?.href;
  return typeof href === 'string' && href.length <= MAX_URL && isSafeUrl(href) ? href : undefined;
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

/** A list of the list table: all bullets, or numbers from 1. */
const listDefinition = (id: number, ordered: boolean): string =>
  `{\\list\\listtemplateid${id}${Array.from({ length: LEVELS }, (_, index) => listLevel(index, ordered, 1)).join('')}{\\listname ;}\\listid${id}}`;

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
  const overrides: string[] = [];
  let bullets = false;
  let numbered = false;

  /** Inline content as the syntax writes it, without links, and without the `\par` it ends with. */
  const marked = (content: KmNode[]): string => {
    const written = context.syntax?.serialize({ type: 'doc', content: [{ type: 'paragraph', ...(content.length ? { content } : {}) }] }) ?? '';
    return withFallbacks(written.replace(/\\par\n$/, ''));
  };

  /** The inline content of a textblock: its runs, each run of one link as a `HYPERLINK` field, then `\par`. */
  const inline = (node: KmElementNode, heading: boolean): string => {
    const content = cleanInline(node.content ?? [], heading);
    let written = '';
    for (let start = 0; start < content.length;) {
      const href = linkOf(content[start]);
      let end = start + 1;
      while (end < content.length && linkOf(content[end]) === href) end++;
      const run = content
        .slice(start, end)
        .map(child => (child.marks?.some(mark => mark.type === 'link') ? { ...child, marks: child.marks.filter(mark => mark.type !== 'link') } : child));
      written += href === undefined ? marked(run) : `{\\field{\\*\\fldinst{HYPERLINK "${urlOf(href)}"}}{\\fldrslt{${marked(run)}}}}`;
      start = end;
    }
    return `${written}\\par\n`;
  };

  /** A textblock: its paragraph properties, its marker when it starts an item, its content. */
  const textblock = (node: KmElementNode, props: string, marker = '') => {
    let style = '';
    const heading = node.type === 'heading';
    if (heading) {
      const level = Math.max(1, Math.min(6, Math.floor(Number(node.attrs?.level)) || 1));
      style = `\\s${level}\\outlinelevel${level - 1}\\sb240\\sa120\\keepn\\b\\fs${HEADING_SIZES[level - 1]}`;
    }
    lines.push(`\\pard\\plain${style}${props}${marker || ' '}${inline(node, heading)}`);
  };

  /** The paragraph properties of a block in a list item at a level, and of its marker. */
  const indent = (level: number) => `\\li${INDENT * (level + 1)}`;

  // What is left to write, last first: a document nested however deep is written without recursion.
  const tasks: (() => void)[] = [];
  const later = (steps: (() => void)[]) => {
    for (let index = steps.length - 1; index >= 0; index--) tasks.push(steps[index]);
  };

  const list = (node: KmElementNode, level: number) => {
    const ordered = node.type === 'orderedList';
    const start = ordered ? startOf(node) : 1;
    // Each list is an entry of the list override table (`\lsN`), so that two lists in a row read back as two. The bulleted ones
    // are of one list of the list table, the numbered ones of another; a numbered list starts at its number by its override
    // (`\listoverridestartat` at its level), as Word restarts a numbering.
    if (ordered) numbered = true;
    else bullets = true;
    const ls = overrides.length + 1;
    const restart = ordered ? `\\listoverridecount${level + 1}${'{\\lfolevel}'.repeat(level)}{\\lfolevel\\listoverridestartat\\levelstartat${start}}` : '\\listoverridecount0';
    overrides.push(`{\\listoverride\\listid${ordered ? 2 : 1}${restart}\\ls${ls}}`);
    const steps: (() => void)[] = [];
    (node.content ?? []).forEach((item, index) => {
      const children = (item as KmElementNode).content ?? [];
      const marker = () => {
        const text = ordered ? `${start + index}.` : BULLETS[level % BULLETS.length].join('');
        return [`\\fi-${HANGING}${indent(level)}\\tx${INDENT * (level + 1)}\\ls${ls}\\ilvl${level}`, `{\\listtext ${text}\\tab}`] as const;
      };
      // An item that starts with no text has an empty first paragraph: its marker, and what makes it an item.
      if (!children.length || !isTextblock(children[0])) steps.push(() => textblock({ type: 'paragraph' }, ...marker()));
      children.forEach((child, position) => {
        const element = child as KmElementNode;
        if (element.type === 'bulletList' || element.type === 'orderedList') steps.push(() => list(element, Math.min(level + 1, LEVELS - 1)));
        else if (position === 0 && isTextblock(element)) steps.push(() => textblock(element, ...marker()));
        else steps.push(() => block(element, level));
      });
    });
    later(steps);
  };

  /** A block; in a list item at `level` (a paragraph after the first one), indented as its text. */
  const block = (node: KmElementNode, level?: number) => {
    if (node.type === 'bulletList' || node.type === 'orderedList') list(node, level === undefined ? 0 : Math.min(level + 1, LEVELS - 1));
    else if (isTextblock(node)) textblock(node, level === undefined ? '' : indent(level));
    else later((node.content ?? []).map(child => () => block(child as KmElementNode, level)));
  };

  later(document.content.map(node => () => block(node as KmElementNode)));
  while (tasks.length) (tasks.pop() as () => void)();
  if (!lines.length) lines.push('\\pard\\plain \\par\n');

  let tables = '';
  if (overrides.length) {
    const definitions = [...(bullets ? [listDefinition(1, false)] : []), ...(numbered ? [listDefinition(2, true)] : [])];
    tables = `{\\*\\listtable\n${definitions.join('\n')}}\n{\\*\\listoverridetable${overrides.join('')}}\n`;
  }
  return `${HEADER}${tables}${lines.join('')}}`;
};

// The reader of the `rtf` text type (its `codec.parse`): RTF as word processors write it (Word, LibreOffice, TextEdit, WordPad,
// Google Docs), which the declarative syntax cannot read (docs/adr/0004-declarative-syntax.md): font, colour and style tables, list
// tables, `\*` destinations, toggles with `0`, group-scoped state, `\ucN` skip counts, `\'hh` bytes in the code page of the
// document or the font, fields. What it reads and what it drops: docs/types/rtf.md.
//
// One pass over the source, without recursion: a group pushes a copy of the state on a stack, which is not deeper than
// `MAX_DEPTH` (a group deeper still shares the state of its parent), and what is skipped (pictures, objects, hidden
// destinations) is skipped by counting braces. Every loop moves forward, so reading is linear in the size of the source and
// never throws. Only what is content reaches the document: text, its marks, paragraphs, headings, lists, line breaks and the
// links of `HYPERLINK` fields, whose URL the reader of the core checks (`format: 'url'`). Never a field instruction, a picture,
// an object, hidden text or the text of a destination.

import { MAX_URL_LENGTH, isSafeUrl } from '../../core';
import type { KmDocument, KmElementNode, KmMark, KmNode, KmTextNode } from '../../core';
import { charsetCodePage, decodeBytes, isLeadByte } from './code-pages';

/** How deep groups get a state of their own. */
const MAX_DEPTH = 1024;
/** The longest URL of a link (the core's, as every type has it): a longer one is no link, and its text is kept. */
export const MAX_URL = MAX_URL_LENGTH;
/** The longest field instruction, list marker and style name kept: the rest is dropped (a field whose instruction is longer is no link). */
const MAX_INSTRUCTION = 2 * MAX_URL;
const MAX_MARKER = 64;
const MAX_STYLE_NAME = 256;
/** The highest `\ucN`. */
const MAX_UC = 16;
/** The deepest list level of RTF (`\ilvl8`). */
const MAX_LEVEL = 8;

interface CharProps {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Hidden (`\v`) or deleted (`\deleted`) text: not content. */
  hidden: boolean;
  /** A colour (`\cfN`) or a character style (`\csN`): what word processors give the underline of a link. */
  styled: boolean;
  font: number;
  uc: number;
}

/** Old-style list numbering (`\pn`): a bullet, a number, or a paragraph that continues an item. */
interface PnProps {
  kind: 'bullet' | 'ordered' | 'continue';
  level: number;
  start?: number;
}

interface ParaProps {
  style: number;
  /** `\outlinelevelN` of the paragraph itself; `undefined` when it has none. */
  outline: number | undefined;
  ls: number;
  ilvl: number;
  pn: PnProps | undefined;
  /** The left indent, in twips. */
  li: number;
}

/** Where the text of a group goes. */
type Destination =
  'body' | 'drop' | 'fonttbl' | 'stylesheet' | 'style' | 'listtable' | 'list' | 'listlevel' | 'overrides' | 'override' | 'lfolevel' | 'fldinst' | 'marker' | 'pn' | 'upr';

interface Field {
  instruction: string;
  /** The instruction was longer than `MAX_INSTRUCTION`. */
  overflow: boolean;
  /** Once its result starts: the URL of a `HYPERLINK` field (`null` for another field), and the link, when it is safe. */
  url?: string | null;
  link?: string | null;
  /** A result of the field has its link: a second one is text. */
  taken?: boolean;
}

interface StyleRecord {
  kind: 'paragraph' | 'other';
  name: string;
}

/** Whether two lists of marks are the same: types, and the URL of a link. */
const marksEqual = (a: readonly KmMark[], b: readonly KmMark[]): boolean =>
  a.length === b.length && a.every((mark, index) => mark.type === b[index].type && mark.attrs?.href === b[index].attrs?.href);

/** Appends text to a string of at most `max` characters: what does not fit is dropped. */
const capped = (value: string, text: string, max: number): string => (value.length >= max ? value : value + text.slice(0, max - value.length));

interface ListLevel {
  nfc?: number;
  start?: number;
}

interface ListRecord {
  id: number;
  levels: ListLevel[];
}

interface OverrideRecord {
  listId: number;
  ls: number;
  levels: ListLevel[];
}

interface Group {
  char: CharProps;
  para: ParaProps;
  dest: Destination;
  field?: Field;
  /** In the result of a `HYPERLINK` field: its URL, when it is safe (`isSafeUrl()`), a number for it, and the paragraph where the
   * result starts, the only one the link is on. */
  link?: string | null;
  linkId?: number;
  linkParagraph?: number;
  /** In the result of a `HYPERLINK` field, safe or not, not underlined around it: underline with a colour or a style is the link's. */
  hyperlink?: boolean;
  /** The destination around `\upr`, which its `\ud` goes back to. */
  outer?: Destination;
  /** The paragraph properties that a `\pn` group sets. */
  owner?: ParaProps;
  style?: StyleRecord;
  list?: ListRecord;
  level?: ListLevel;
  override?: OverrideRecord;
  /** What closing the group does (registers a style, a list, a level). */
  close?: (group: Group) => void;
  /** The group was skipped from somewhere in it: what it held is not read. */
  skipped?: boolean;
}

/** A style of the stylesheet, as far as headings need it. */
interface Style {
  name: string;
  /** The heading level of its name. */
  level: number | undefined;
  outline: number | undefined;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

/** A paragraph as read: its properties when it ended, its list marker, its inline content. */
interface Paragraph {
  para: ParaProps;
  marker: string;
  content: KmNode[];
}

/** Destinations that are not content: skipped with all they hold, wherever they are. */
const SKIPPED = new Set(
  (
    'colortbl info pict object objdata objclass objname result themedata colorschememapping datastore latentstyles xmlnstbl rsidtbl generator ' +
    'filetbl revtbl pgdsctbl header headerl headerr headerf footer footerl footerr footerf footnote annotation atnid atnauthor atndate atnref ' +
    'atnparent atrfstart atrfend bkmkstart bkmkend nonshppict shp shpinst shprslt shptxt shppict do xe tc tcn txe rxe ftnsep ftnsepc ftncn ' +
    'aftnsep aftnsepc aftncn template userprops docvar private passwordhash protusertbl fontemb fontfile falt panose blipuid picprop ' +
    'listname leveltext levelnumbers nonesttables mmathPr wgrffmtfilter fchars lchars background listpicture pnseclvl pntxtb pntxta ' +
    'formfield datafield expandedcolortbl stylerestrictions'
  ).split(' '),
);

/** Starred destinations (`{\*\…}`) that are read: the others are skipped. */
const STARRED = new Set(['listtable', 'listoverridetable', 'fldinst', 'pn', 'ud', 'list', 'listoverride', 'lfolevel', 'listlevel']);

/** Control words that stand for a character. */
const CHARACTERS: Readonly<Record<string, string>> = {
  tab: '\t',
  emdash: '\u2014',
  endash: '\u2013',
  emspace: '\u2003',
  enspace: '\u2002',
  qmspace: '\u2005',
  bullet: '\u2022',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201c',
  rdblquote: '\u201d',
  zwj: '\u200d',
  zwnj: '\u200c',
  ltrmark: '\u200e',
  rtlmark: '\u200f',
};

/** Underline control words: on unless their parameter is 0. */
const UNDERLINES = new Set('ul uld uldash uldashd uldashdd uldb ulhwave ulldash ulth ulthd ulthdash ulthdashd ulthdashdd ulthldash ululdbwave ulw ulwave'.split(' '));

/** Localized names of the heading styles of word processors, before the level: `Heading 1`, `Titre 1`, `Überschrift 1`… */
const HEADING_NAME =
  /^(?:heading|titre|überschrift|uberschrift|titolo|título|titulo|kop|nagłówek|naglowek|rubrik|overskrift|otsikko|nadpis|címsor|başlık|заголовок|見出し|标题|標題|제목)\s*([1-9])$/iu;

/** A list marker that is a number or a letter (`1.`, `a)`, `iv.`): an item of an ordered list. A bare letter is a bullet (`o`). */
const ORDERED_MARKER = /^[\s\u00a0]*[([]?(?:(\d{1,9})[.):\]]?|[a-z]{1,3}[.):\]]|[ivxlcdm]{1,8}[.):\]])[\s\u00a0]*$/i;

/** What a URL never holds: every control. */
// eslint-disable-next-line no-control-regex
const URL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** Characters that are not text: the C0 and C1 controls but tab. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g;

const plainChar = (font: number, uc: number): CharProps => ({ bold: false, italic: false, underline: false, strike: false, hidden: false, styled: false, font, uc });
const plainPara = (): ParaProps => ({ style: 0, outline: undefined, ls: 0, ilvl: 0, pn: undefined, li: 0 });

const isLetter = (code: number) => (code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a);
const isDigit = (code: number) => code >= 0x30 && code <= 0x39;
const hexValue = (code: number) => (isDigit(code) ? code - 0x30 : code >= 0x61 && code <= 0x66 ? code - 0x57 : code >= 0x41 && code <= 0x46 ? code - 0x37 : -1);

/** The URL of a `HYPERLINK` field instruction (with its `\l` anchor), or `null` for another field. */
export const hyperlinkOf = (instruction: string): string | null => {
  // Controls are not part of a URL (`\tab`, a line end): browsers drop them too.
  const match = /^\s*HYPERLINK\b([\s\S]*)$/i.exec(instruction.replace(URL_CONTROLS, ''));
  if (!match) return null;
  const args = [...match[1].matchAll(/"([^"]*)"|(\\[a-z])|([^\s"]+)/gi)];
  let url: string | undefined;
  let anchor: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const [, quoted, swtch, bare] = args[index];
    if (swtch) {
      const value = args[index + 1] && !args[index + 1][2] ? (args[index + 1][1] ?? args[index + 1][3]) : undefined;
      if (swtch.toLowerCase() === '\\l') anchor = value;
      if (value !== undefined && ['\\l', '\\o', '\\t'].includes(swtch.toLowerCase())) index++;
      continue;
    }
    url ??= quoted ?? bare;
  }
  if (anchor) return `${url ?? ''}#${anchor}`;
  return url?.trim() ? url.trim() : null;
};

/** Whether a list marker (`\listtext`, `\pntext`) is the number of an ordered list, and its number. */
export const markerNumber = (marker: string): { ordered: boolean; number?: number } => {
  const match = ORDERED_MARKER.exec(marker);
  if (!match || !marker.trim()) return { ordered: false };
  return { ordered: true, ...(match[1] ? { number: Math.min(Number(match[1]), 32767) } : {}) };
};

/** The heading level of a style name, `undefined` for a style that is not a heading. */
export const headingLevelOfName = (name: string): number | undefined => {
  // Word gives a style its aliases after a comma (`heading 1,H1`).
  const match = HEADING_NAME.exec(name.split(',')[0].trim());
  return match ? Math.min(Number(match[1]), 6) : undefined;
};

/** A document of plain text: one paragraph per line (a value that is not RTF). */
const plainDocument = (source: string): KmDocument => ({
  type: 'doc',
  content: source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => {
      const text = line.replace(CONTROLS, '').replace(LONE_SURROGATE, '\ufffd');
      return text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
    }),
});

/** Reads RTF into a document of the `rtf` text type. Never throws; linear in the size of the source. */
export const readRtf = (source: string): KmDocument => {
  const start = /^[\ufeff\s]*\{\\u?rtf/.exec(source);
  if (!start) return plainDocument(source);

  // The tables of the header.
  let documentCodePage = 1252;
  let defaultFont = 0;
  let fontBeingDefined = 0;
  const fontCodePages = new Map<number, number>();
  const styles = new Map<number, Style>();
  const lists = new Map<number, ListRecord>();
  const overrides = new Map<number, OverrideRecord>();

  // The body: the paragraphs read, and the one being read.
  const paragraphs: Paragraph[] = [];
  let content: KmNode[] = [];
  let marker = '';
  let runText = '';
  /** The marks of the run, as a key; `null` before its first text. */
  let runKey: string | null = null;
  let runMarks: KmMark[] = [];
  /** The links of fields read so far. */
  let links = 0;

  // Bytes of `\'hh` not decoded yet, in a code page, and whether the last one starts a character of two bytes.
  let bytes: number[] = [];
  let bytesCodePage = 1252;
  let needsTrail = false;

  let group: Group = { char: plainChar(0, 1), para: plainPara(), dest: 'body' };
  const stack: Group[] = [];
  /** Groups opened past `MAX_DEPTH`, which share the state of the deepest one. */
  let overflow = 0;
  let depth = 0;
  /** Characters still to skip after a `\uN` (its fallback). */
  let skip = 0;
  /** The last token was `\*`. */
  let starred = false;

  const codePageOf = (font: number) => fontCodePages.get(font) ?? documentCodePage;

  const flushRun = () => {
    if (runText) {
      const text = runText.replace(LONE_SURROGATE, '\ufffd');
      // Text with the marks of the text before it (two fields that link to the same URL) joins it.
      const previous = content[content.length - 1];
      if (previous?.type === 'text' && marksEqual(previous.marks ?? [], runMarks))
        content[content.length - 1] = { ...(previous as KmTextNode), text: (previous as KmTextNode).text + text };
      else content.push(runMarks.length ? { type: 'text', text, marks: runMarks } : { type: 'text', text });
    }
    runText = '';
  };

  /** Whether the current group is in the result of a `HYPERLINK` field, in the paragraph where it starts: a link does not go past it. */
  const inLink = () => group.linkParagraph === paragraphs.length;

  /** The marks of text in the current group, as a key: short, whatever the length of a URL. */
  const marksKey = (): string => {
    const { char } = group;
    const link = inLink() && group.link;
    // Word processors show a link underlined, and coloured or in a character style: that underline is the link's, not a mark.
    const underline = char.underline && !(inLink() && group.hyperlink && char.styled);
    return `${char.bold ? 'b' : ''}${char.italic ? 'i' : ''}${underline ? 'u' : ''}${char.strike ? 's' : ''}${link ? `|${group.linkId}` : ''}`;
  };

  const marksOf = (): KmMark[] => {
    const { char } = group;
    const link = inLink() && group.link;
    const marks: KmMark[] = [];
    if (link) marks.push({ type: 'link', attrs: { href: link } });
    if (char.bold) marks.push({ type: 'bold' });
    if (char.italic) marks.push({ type: 'italic' });
    if (char.underline && !(inLink() && group.hyperlink && char.styled)) marks.push({ type: 'underline' });
    if (char.strike) marks.push({ type: 'strike' });
    return marks;
  };

  /** Text of the current group, where its destination takes it. */
  const emit = (text: string) => {
    if (!text) return;
    switch (group.dest) {
      case 'body': {
        if (group.char.hidden) return;
        const key = marksKey();
        if (key !== runKey) {
          flushRun();
          runKey = key;
          runMarks = marksOf();
        }
        runText += text;
        return;
      }
      case 'fldinst': {
        const field = group.field;
        if (!field || field.overflow) return;
        if (field.instruction.length + text.length > MAX_INSTRUCTION) field.overflow = true;
        field.instruction = capped(field.instruction, text, MAX_INSTRUCTION);
        return;
      }
      case 'marker':
        marker = capped(marker, text, MAX_MARKER);
        return;
      case 'style':
        if (group.style) group.style.name = capped(group.style.name, text, MAX_STYLE_NAME);
        return;
      default:
        return;
    }
  };

  const flushBytes = () => {
    if (!bytes.length) return;
    const text = decodeBytes(bytes, bytesCodePage);
    bytes = [];
    needsTrail = false;
    emit(text.replace(CONTROLS, ''));
  };

  const pushByte = (byte: number) => {
    const codePage = codePageOf(group.char.font);
    if (bytes.length && codePage !== bytesCodePage) flushBytes();
    bytesCodePage = codePage;
    bytes.push(byte);
    needsTrail = needsTrail ? false : isLeadByte(codePage, byte);
  };

  /** Ends the paragraph being read; without `always`, only when it has content. */
  const endParagraph = (always: boolean) => {
    if (group.dest !== 'body') return;
    flushRun();
    runKey = null;
    if (!always && !content.length) return;
    paragraphs.push({ para: { ...group.para }, marker, content });
    content = [];
    marker = '';
  };

  const lineBreak = () => {
    if (group.dest !== 'body' || group.char.hidden) return;
    flushRun();
    runKey = null;
    const marks = marksOf();
    content.push(marks.length ? { type: 'hardBreak', marks } : { type: 'hardBreak' });
  };

  const openGroup = () => {
    depth++;
    if (stack.length >= MAX_DEPTH) {
      overflow++;
      return;
    }
    stack.push(group);
    const parent = group;
    group = { ...parent, char: { ...parent.char }, para: { ...parent.para }, close: undefined, skipped: undefined };
    // A group of the stylesheet is a style.
    if (parent.dest === 'stylesheet') {
      group.dest = 'style';
      group.style = { kind: 'paragraph', name: '' };
      group.char = plainChar(defaultFont, parent.char.uc);
      group.para = plainPara();
      group.close = closed => {
        const { style } = closed;
        if (!style || closed.skipped || style.kind !== 'paragraph') return;
        const name = style.name.split(';')[0].trim();
        styles.set(closed.para.style, {
          name,
          level: headingLevelOfName(name),
          outline: closed.para.outline,
          italic: closed.char.italic,
          underline: closed.char.underline,
          strike: closed.char.strike,
        });
      };
    }
  };

  const closeGroup = () => {
    depth--;
    if (overflow > 0) {
      overflow--;
      return;
    }
    const closed = group;
    group = stack.pop() ?? group;
    closed.close?.(closed);
  };

  /** Skips the rest of the current group: `i` goes to its closing brace (or the end). Honours `\binN`, `\\`, `\{` and `\}`. */
  const skipGroup = (from: number): number => {
    group.skipped = true;
    let level = 1;
    let i = from;
    const n = source.length;
    while (i < n) {
      const code = source.charCodeAt(i);
      if (code === 0x7b) {
        level++;
        i++;
      } else if (code === 0x7d) {
        if (--level === 0) return i;
        i++;
      } else if (code === 0x5c) {
        const next = source.charCodeAt(i + 1);
        if (isLetter(next)) {
          let j = i + 1;
          while (j < n && isLetter(source.charCodeAt(j))) j++;
          const word = source.slice(i + 1, j);
          let negative = false;
          if (source.charCodeAt(j) === 0x2d && isDigit(source.charCodeAt(j + 1))) {
            negative = true;
            j++;
          }
          let value = 0;
          while (j < n && isDigit(source.charCodeAt(j))) value = Math.min(value * 10 + source.charCodeAt(j++) - 0x30, 1e10);
          if (source.charCodeAt(j) === 0x20) j++;
          if (word === 'bin' && !negative) j += Math.min(value, n - j);
          i = j;
        } else i += 2;
      } else i++;
    }
    return n;
  };

  /** The paragraph properties a `\pn` group sets: those of the group around it. */
  const pnOf = (): PnProps => {
    const owner = group.owner ?? group.para;
    owner.pn = { ...(owner.pn ?? { kind: 'ordered', level: 0 }) };
    return owner.pn;
  };

  /** Applies a control word. Returns where reading goes on: past the group when it skips it. */
  const controlWord = (word: string, param: number | undefined, at: number): number => {
    const on = param === undefined || param !== 0;
    const value = param ?? 0;
    const { char, para } = group;

    if (starred) {
      starred = false;
      if (!STARRED.has(word)) return skipGroup(at);
    }
    if (SKIPPED.has(word)) return skipGroup(at);

    switch (group.dest) {
      case 'style':
        // A character, section or table style: not one a paragraph can have.
        if ((word === 'cs' || word === 'ds' || word === 'ts') && group.style) {
          group.style.kind = 'other';
          return at;
        }
        break;
      case 'fonttbl':
        if (word === 'f') fontBeingDefined = value;
        else if (word === 'fcharset') {
          const codePage = charsetCodePage(value);
          if (codePage) fontCodePages.set(fontBeingDefined, codePage);
        } else if (word === 'cpg' && value > 0) fontCodePages.set(fontBeingDefined, value);
        return at;
      case 'list':
        if (word === 'listid' && group.list) group.list.id = value;
        else if (word === 'listlevel' && group.list) {
          const list = group.list;
          const level: ListLevel = {};
          group.dest = 'listlevel';
          group.level = level;
          group.close = closed => {
            if (!closed.skipped && list.levels.length <= MAX_LEVEL) list.levels.push(level);
          };
        }
        return at;
      case 'listlevel':
      case 'lfolevel':
        if ((word === 'levelnfc' || word === 'levelnfcn') && group.level) group.level.nfc = value;
        else if (word === 'levelstartat' && group.level) group.level.start = Math.max(0, Math.min(value, 32767));
        return at;
      case 'override':
        if (!group.override) return at;
        if (word === 'listid') group.override.listId = value;
        else if (word === 'ls') group.override.ls = value;
        else if (word === 'lfolevel') {
          const override = group.override;
          const level: ListLevel = {};
          group.dest = 'lfolevel';
          group.level = level;
          group.close = closed => {
            if (!closed.skipped && override.levels.length <= MAX_LEVEL) override.levels.push(level);
          };
        }
        return at;
      case 'listtable':
        if (word === 'list') {
          const list: ListRecord = { id: 0, levels: [] };
          group.dest = 'list';
          group.list = list;
          group.close = closed => {
            if (!closed.skipped) lists.set(list.id, list);
          };
          return at;
        }
        return at;
      case 'overrides':
        if (word === 'listoverride') {
          const override: OverrideRecord = { listId: 0, ls: 0, levels: [] };
          group.dest = 'override';
          group.override = override;
          group.close = closed => {
            if (!closed.skipped) overrides.set(override.ls, override);
          };
        }
        return at;
      case 'pn': {
        if (word === 'pnlvlblt') Object.assign(pnOf(), { kind: 'bullet', level: 0 });
        else if (word === 'pnlvlbody') Object.assign(pnOf(), { kind: 'ordered', level: 0 });
        else if (word === 'pnlvlcont') pnOf().kind = 'continue';
        else if (word === 'pnlvl') pnOf().level = Math.max(0, Math.min(value - 1, MAX_LEVEL));
        else if (word === 'pnstart') pnOf().start = Math.max(0, Math.min(value, 32767));
        else if (word === 'pndec' || word === 'pnucrm' || word === 'pnlcrm' || word === 'pnucltr' || word === 'pnlcltr' || word === 'pnord' || word === 'pncard')
          pnOf().kind = 'ordered';
        return at;
      }
      default:
        break;
    }

    switch (word) {
      // Destinations.
      case 'fonttbl':
        group.dest = 'fonttbl';
        return at;
      case 'stylesheet':
        group.dest = 'stylesheet';
        return at;
      case 'listtable':
        group.dest = 'listtable';
        return at;
      case 'listoverridetable':
        group.dest = 'overrides';
        return at;
      case 'list':
      case 'listlevel':
      case 'listoverride':
      case 'lfolevel':
        // Outside their tables: not content.
        return skipGroup(at);
      // The link of a field around this one stays on its result: a `PAGEREF` in a `HYPERLINK` is linked.
      case 'field':
        group.field = { instruction: '', overflow: false };
        return at;
      case 'fldinst':
        if (!group.field) group.field = { instruction: '', overflow: false };
        group.dest = 'fldinst';
        return at;
      case 'fldrslt': {
        const field = group.field;
        if (!field) return at;
        // Once a field: `\fldrslt` again does not read the instruction again.
        if (field.url === undefined) {
          field.url = hyperlinkOf(field.instruction);
          // A URL cut by the bound of the instruction, or longer than `MAX_URL`, is no link: never a link to another URL.
          field.link = field.url !== null && !field.overflow && field.url.length <= MAX_URL && isSafeUrl(field.url) ? field.url : null;
        }
        // Another field, a second result of the field, or a link in a link (which no word processor writes): the text keeps the
        // link it is in. So a URL is on one run of text at most, and what is written is not longer than what was read.
        if (field.url === null || field.taken || (inLink() && group.link)) return at;
        field.taken = true;
        group.hyperlink = !group.char.underline;
        group.link = field.link;
        group.linkId = ++links;
        group.linkParagraph = paragraphs.length;
        return at;
      }
      case 'listtext':
      case 'pntext':
        group.dest = group.dest === 'body' ? 'marker' : 'drop';
        return at;
      case 'pn':
        group.owner = stack.length && !overflow ? stack[stack.length - 1].para : group.para;
        group.dest = 'pn';
        return at;
      case 'upr':
        group.outer = group.dest;
        group.dest = 'upr';
        return at;
      case 'ud':
        group.dest = group.outer ?? group.dest;
        return at;

      // The header.
      case 'ansi':
        documentCodePage = 1252;
        return at;
      case 'mac':
        documentCodePage = 10000;
        return at;
      case 'pc':
        documentCodePage = 437;
        return at;
      case 'pca':
        documentCodePage = 850;
        return at;
      case 'ansicpg':
        if (value > 0) documentCodePage = value;
        return at;
      case 'deff':
        defaultFont = value;
        if (depth <= 1) char.font = value;
        return at;

      // Character properties.
      case 'plain':
        group.char = plainChar(defaultFont, char.uc);
        return at;
      case 'b':
        char.bold = on;
        return at;
      case 'i':
        char.italic = on;
        return at;
      case 'ulnone':
        char.underline = false;
        return at;
      case 'strike':
      case 'striked':
        char.strike = on;
        return at;
      case 'v':
      case 'webhidden':
      case 'deleted':
        char.hidden = on;
        return at;
      case 'f':
        char.font = value;
        return at;
      case 'cf':
      case 'cs':
        char.styled = value > 0;
        return at;
      case 'uc':
        char.uc = Math.max(0, Math.min(value, MAX_UC));
        return at;

      // Paragraph properties.
      case 'pard':
        group.para = plainPara();
        return at;
      case 's':
        para.style = value;
        return at;
      case 'outlinelevel':
        para.outline = value;
        return at;
      case 'ls':
        para.ls = value;
        return at;
      case 'ilvl':
        para.ilvl = Math.max(0, Math.min(value, MAX_LEVEL));
        return at;
      case 'li':
      case 'lin':
        para.li = value;
        return at;

      // Breaks.
      case 'par':
        endParagraph(true);
        return at;
      case 'sect':
      case 'page':
      case 'column':
      case 'cell':
      case 'nestcell':
      case 'row':
      case 'nestrow':
        endParagraph(false);
        return at;
      case 'line':
      case 'softline':
        lineBreak();
        return at;

      case 'u': {
        // A signed 16-bit code unit; written above 32767 by some writers. Then the fallback, which is skipped.
        let code = value < 0 ? value + 65536 : value;
        if (code < 0 || code > 0x10ffff) code = 0xfffd;
        // The line separator is a line break (TextEdit writes it for Shift-Return).
        if (code === 0x2028) {
          flushBytes();
          lineBreak();
        } else emit((code > 0xffff ? String.fromCodePoint(code) : String.fromCharCode(code)).replace(CONTROLS, ''));
        skip = char.uc;
        return at;
      }
      default:
        break;
    }
    if (UNDERLINES.has(word)) char.underline = on;
    else if (Object.prototype.hasOwnProperty.call(CHARACTERS, word)) emit(CHARACTERS[word]);
    return at;
  };

  const n = source.length;
  let i = start[0].lastIndexOf('{');
  while (i < n) {
    const code = source.charCodeAt(i);
    // A raw byte that ends a character of two bytes (`\'83A` in Shift JIS).
    if (needsTrail && code !== 0x5c && code !== 0x7b && code !== 0x7d && code !== 0x0a && code !== 0x0d) {
      if (skip > 0) skip--;
      else {
        bytes.push(code & 0xff);
        needsTrail = false;
      }
      i++;
      continue;
    }
    if (code === 0x7b || code === 0x7d) {
      flushBytes();
      skip = 0;
      starred = false;
      if (code === 0x7b) openGroup();
      else {
        // The end of the document ends its last paragraph, with the properties it has there.
        if (depth === 1 && !overflow) endParagraph(false);
        closeGroup();
        if (depth <= 0) break;
      }
      i++;
      continue;
    }
    if (code === 0x0a || code === 0x0d) {
      i++;
      continue;
    }
    if (code !== 0x5c) {
      starred = false;
      if (skip > 0) {
        skip--;
        i++;
        continue;
      }
      flushBytes();
      // A run of text.
      let j = i + 1;
      while (j < n) {
        const next = source.charCodeAt(j);
        if (next === 0x5c || next === 0x7b || next === 0x7d || next === 0x0a || next === 0x0d) break;
        j++;
      }
      emit(source.slice(i, j).replace(CONTROLS, ''));
      i = j;
      continue;
    }

    // A control word or symbol.
    const next = source.charCodeAt(i + 1);
    if (isLetter(next)) {
      let j = i + 1;
      while (j < n && isLetter(source.charCodeAt(j))) j++;
      const word = j - i - 1 <= 32 ? source.slice(i + 1, j) : '';
      let param: number | undefined;
      let negative = false;
      if (source.charCodeAt(j) === 0x2d && isDigit(source.charCodeAt(j + 1))) {
        negative = true;
        j++;
      }
      if (isDigit(source.charCodeAt(j))) {
        param = 0;
        while (j < n && isDigit(source.charCodeAt(j))) param = Math.min(param * 10 + source.charCodeAt(j++) - 0x30, 2147483647);
        if (negative) param = -param;
      }
      if (source.charCodeAt(j) === 0x20) j++;
      // Binary data: never text, skipped whatever group it is in.
      if (word === 'bin') {
        flushBytes();
        if (skip > 0) skip--;
        i = j + Math.max(0, Math.min(param ?? 0, n - j));
        if (starred) {
          starred = false;
          i = skipGroup(i);
        }
        continue;
      }
      if (skip > 0) {
        skip--;
        i = j;
        continue;
      }
      flushBytes();
      i = controlWord(word, param, j);
      continue;
    }
    if (next === 0x27) {
      // `\'hh`: a byte in the code page of the font.
      const high = hexValue(source.charCodeAt(i + 2));
      const low = high < 0 ? -1 : hexValue(source.charCodeAt(i + 3));
      const length = high < 0 ? 2 : low < 0 ? 3 : 4;
      if (skip > 0) skip--;
      else if (high >= 0) pushByte(low < 0 ? high : high * 16 + low);
      i += length;
      continue;
    }
    if (skip > 0) {
      skip--;
      i += 2;
      continue;
    }
    flushBytes();
    i += 2;
    if (next !== 0x2a) starred = false;
    switch (next) {
      case 0x5c:
      case 0x7b:
      case 0x7d:
        emit(String.fromCharCode(next));
        break;
      case 0x7e:
        emit('\u00a0');
        break;
      case 0x5f:
        emit('\u2011');
        break;
      case 0x0a:
      case 0x0d:
        // A backslash before a line end is a paragraph (TextEdit).
        endParagraph(true);
        break;
      case 0x2a: {
        // `\*` before a control word: a destination that is skipped unless it is known. Before anything else: the group is skipped.
        let j = i;
        while (j < n && (source.charCodeAt(j) === 0x20 || source.charCodeAt(j) === 0x0a || source.charCodeAt(j) === 0x0d)) j++;
        if (source.charCodeAt(j) === 0x5c && isLetter(source.charCodeAt(j + 1))) {
          starred = true;
          i = j;
        } else i = skipGroup(i);
        break;
      }
      case 0x09:
        emit('\t');
        break;
      default:
        // `\-` (an optional hyphen), `\:` and `\|` (index entries), and the others: nothing.
        break;
    }
  }
  flushBytes();
  // What is left after the last `\par` is a paragraph when it has content.
  while (stack.length && group.dest !== 'body') {
    const closed = group;
    group = stack.pop() as Group;
    closed.close?.(closed);
  }
  if (group.dest === 'body') endParagraph(false);
  else {
    flushRun();
    if (content.length) paragraphs.push({ para: { ...group.para }, marker, content });
  }
  return buildDocument(paragraphs, styles, lists, overrides);
};

/** A paragraph resolved: a heading, an item of a list at a level, or a paragraph (that may continue an item). */
interface Resolved {
  block: KmElementNode;
  list?: { key: string; ordered: boolean; level: number; number: number };
  li: number;
  continues: boolean;
}

/** The blocks of the document from its paragraphs: headings, lists by level, paragraphs. */
const buildDocument = (
  paragraphs: readonly Paragraph[],
  styles: ReadonlyMap<number, Style>,
  lists: ReadonlyMap<number, ListRecord>,
  overrides: ReadonlyMap<number, OverrideRecord>,
): KmDocument => {
  /** The numbers of the items of each list, by level. */
  const counters = new Map<string, (number | undefined)[]>();
  const count = (key: string, level: number, start: number): number => {
    let levels = counters.get(key);
    if (!levels) counters.set(key, (levels = []));
    const number = levels[level] === undefined ? start : (levels[level] as number) + 1;
    levels[level] = number;
    levels.length = level + 1;
    return number;
  };

  /** Paragraphs outside lists so far: old-style numbering and markers start again after one. */
  let outside = 0;
  const resolve = ({ para, marker, content }: Paragraph): Resolved => {
    const style = styles.get(para.style);
    // A heading: by the outline level of the paragraph (9 is body text), else that of its style, else the name of its style.
    const outline = para.outline ?? style?.outline;
    let level: number | undefined;
    if (outline !== undefined) level = outline >= 0 && outline <= 8 ? Math.min(outline + 1, 6) : undefined;
    else if (style) level = style.level;
    if (level !== undefined) {
      // Bold is the heading's, as are the marks its style gives all of its text.
      const drop = new Set(['bold', ...(style?.italic ? ['italic'] : []), ...(style?.underline ? ['underline'] : []), ...(style?.strike ? ['strike'] : [])]);
      const inline: KmNode[] = [];
      for (const node of content) {
        const marks = (node.marks ?? []).filter(mark => !drop.has(mark.type));
        const next: KmNode = { ...node };
        if (marks.length) next.marks = marks;
        else delete next.marks;
        // Text that now has the marks of the text before it joins it.
        const previous = inline[inline.length - 1];
        if (next.type === 'text' && previous?.type === 'text' && marksEqual(previous.marks ?? [], next.marks ?? []))
          inline[inline.length - 1] = { ...(previous as KmTextNode), text: (previous as KmTextNode).text + (next as KmTextNode).text };
        else inline.push(next);
      }
      outside++;
      return { block: { type: 'heading', attrs: { level }, ...(inline.length ? { content: inline } : {}) }, li: para.li, continues: false };
    }
    const block: KmElementNode = { type: 'paragraph', ...(content.length ? { content } : {}) };
    // An item of a list: of the list tables, else of the old numbering, else of a marker alone.
    if (para.ls > 0) {
      const override = overrides.get(para.ls);
      const list = override ? lists.get(override.listId) : undefined;
      const lfo = override?.levels[para.ilvl];
      const defined = list?.levels[para.ilvl];
      const nfc = lfo?.nfc ?? defined?.nfc;
      const fromMarker = markerNumber(marker);
      const ordered = nfc === undefined ? fromMarker.ordered : nfc !== 23 && nfc !== 255;
      const startAt = lfo?.start ?? defined?.start ?? (nfc === undefined ? fromMarker.number : undefined) ?? 1;
      const counter = lfo?.start === undefined && list ? `list ${list.id}` : `ls ${para.ls}`;
      return { block, list: { key: `ls ${para.ls}`, ordered, level: para.ilvl, number: count(counter, para.ilvl, startAt) }, li: para.li, continues: false };
    }
    if (para.pn) {
      if (para.pn.kind === 'continue') return { block, li: para.li, continues: true };
      const ordered = para.pn.kind === 'ordered';
      return {
        block,
        list: { key: 'pn', ordered, level: para.pn.level, number: count(`pn ${outside} ${ordered}`, para.pn.level, para.pn.start ?? 1) },
        li: para.li,
        continues: false,
      };
    }
    if (marker.trim()) {
      const { ordered, number } = markerNumber(marker);
      return { block, list: { key: 'marker', ordered, level: para.ilvl, number: number ?? count(`marker ${outside} ${ordered}`, para.ilvl, 1) }, li: para.li, continues: false };
    }
    if (para.li <= 0) outside++;
    return { block, li: para.li, continues: false };
  };

  interface Open {
    list: KmElementNode & { content: KmElementNode[] };
    key: string;
    ordered: boolean;
    li: number;
  }
  const blocks: KmNode[] = [];
  const open: Open[] = [];
  const lastItem = (at: Open) => at.list.content[at.list.content.length - 1] as KmElementNode & { content: KmNode[] };

  for (const paragraph of paragraphs) {
    const { block, list, li, continues } = resolve(paragraph);
    if (!list) {
      // A paragraph indented as far as an item of the lists above continues it (the second paragraph of an item).
      let at = -1;
      if (block.type === 'paragraph' && open.length && (li > 0 || continues))
        for (let level = open.length - 1; level >= 0; level--)
          if (continues || open[level].li <= li) {
            at = level;
            break;
          }
      open.length = at + 1;
      if (at >= 0) lastItem(open[at]).content.push(block);
      else blocks.push(block);
      continue;
    }
    // A level deeper than one below the lists that are open is one below them.
    const level = Math.min(list.level, open.length);
    open.length = Math.min(open.length, level + 1);
    let current: Open | undefined = open[level];
    if (current && (current.key !== list.key || current.ordered !== list.ordered)) {
      open.length = level;
      current = undefined;
    }
    if (!current) {
      const node = (list.ordered ? { type: 'orderedList', attrs: { start: list.number }, content: [] } : { type: 'bulletList', content: [] }) as Open['list'];
      current = { list: node, key: list.key, ordered: list.ordered, li };
      if (level === 0) blocks.push(node);
      else lastItem(open[level - 1]).content.push(node);
      open[level] = current;
    }
    current.list.content.push({ type: 'listItem', content: [block] });
  }
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
};

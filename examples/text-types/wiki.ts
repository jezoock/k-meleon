// A MediaWiki-like text type: `'''bold'''`, `''italic''`, `== headings ==` (levels 2 to 6), `*` and `#` lists,
// `[[Page]]` and `[[Page|label]]` internal links, `[https://… label]` external links, `----` and paragraphs.
//
// An example of delimiter syntax with a codec: the marks and links are declarative rules; MediaWiki's blocks (lists nested
// by repeating their marker) are what rules cannot say, so `codec` reads and writes them line by line, and gives the text of
// each line to the rules.
//
// An internal link is an ordinary link whose URL is `linkBase` followed by the page title, spaces as `_`
// (`[[Main Page]]` → `/wiki/Main_Page`). A link whose URL starts with `linkBase` is written `[[…]]`.
// Guide: docs/guides/custom-text-types.md

import { defineTextType } from 'k-meleon';
import type { CodecContext, KmDocument, KmElementNode, KmNode, KmTextNode } from 'k-meleon';

export interface WikiOptions {
  /** What a page title is appended to for the URL of an internal link: a relative path or an `http(s)` URL. Default `/wiki/`. */
  linkBase?: string;
}

const RULE = /^-{4,}[ \t]*$/;
/** The markers of a list item and the spaces after them; the text of the item is the rest of the line. */
const LIST = /^([*#]+)[ \t]*/;
/** How deep lists nest: further markers are text, and deeper lists of a document are written at this depth. */
const MAX_DEPTH = 32;
const INTERNAL = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g;
/** The URLs of an external link; the other schemes (`javascript:`) do not make one, they stay text. */
const EXTERNAL = '(?:(?:[Hh][Tt][Tt][Pp][Ss]?|[Mm][Aa][Ii][Ll][Tt][Oo]|[Tt][Ee][Ll]):|/|#)[^\\s\\]<>]*';

/**
 * The characters that are written as character references where they would read as markup. The rules check what they write
 * by reading it back, so the codec gives them a stand-in (a private use character) and writes the reference afterwards.
 */
const ESCAPABLE = ["'", '[', '<', ']', '&', '=', '*', '#', ' ', '-', '\t'];
const standIn = (char: string) => String.fromCharCode(0xe000 + ESCAPABLE.indexOf(char));
const references = (text: string) => text.replace(/[\ue000-\ue00a]/g, char => `&#${ESCAPABLE[char.charCodeAt(0) - 0xe000].codePointAt(0)};`);

const isSpace = (char: string) => char === ' ' || char === '\t';

/**
 * The level and title of a heading line: `==` to `======` on both sides of it. Trimmed and counted by hand: a regex with spaces
 * that may belong to either side of the title backtracks in cubic time.
 */
const headingOf = (line: string): { level: number; title: string } | null => {
  let end = line.length;
  while (end > 0 && isSpace(line[end - 1])) end--;
  let open = 0;
  while (open < 6 && line[open] === '=') open++;
  let close = 0;
  while (close < open && line[end - 1 - close] === '=') close++;
  const level = Math.min(close, Math.floor(end / 2));
  if (level < 2) return null;
  let from = level;
  let to = end - level;
  while (from < to && isSpace(line[from])) from++;
  while (to > from && isSpace(line[to - 1])) to--;
  return { level, title: line.slice(from, to) };
};

/**
 * Replaces each `[href label]` the rules wrote: `href` without spaces or `]`, `label` without `]`. A regex for it would scan to
 * the end from every `[` of a text that has no `]`; here the ends found are kept from one `[` to the next.
 */
const replaceLinks = (text: string, replace: (link: string, href: string, label: string) => string): string => {
  const stop = /[\s\]]/g;
  let out = '';
  let copied = 0;
  let end = -1;
  let close = -1;
  let from: number;
  for (let open = text.indexOf('['); open >= 0; open = text.indexOf('[', from)) {
    from = open + 1;
    if (end <= open) {
      stop.lastIndex = from;
      end = stop.exec(text)?.index ?? text.length;
    }
    if (end === from || text[end] !== ' ') continue;
    if (close <= end) {
      close = text.indexOf(']', end + 1);
      if (close < 0) break;
    }
    out += text.slice(copied, open) + replace(text.slice(open, close + 1), text.slice(from, end), text.slice(end + 1, close));
    copied = from = close + 1;
  }
  return out + text.slice(copied);
};

/** The characters of a URL that would end it in wiki text. */
const encodeUrl = (value: string) => value.replace(/[\s[\]<>|]/g, char => encodeURIComponent(char));

const list = (marker: string): KmElementNode => ({ type: marker === '*' ? 'bulletList' : 'orderedList', content: [] });
const item = (content: KmNode[]): KmElementNode => ({ type: 'listItem', content: [{ type: 'paragraph', content }] });

export const createWiki = ({ linkBase = '/wiki/' }: WikiOptions = {}) => {
  const pageUrl = (title: string) => linkBase + encodeUrl(encodeURI(title.trim().replace(/ /g, '_')).replace(/%5B|%5D/g, decodeURIComponent));
  const pageTitle = (path: string): string | null => {
    try {
      const title = decodeURIComponent(path).replace(/_/g, ' ');
      return /[[\]|\n<>]/.test(title) ? null : title;
    } catch {
      return null;
    }
  };

  /** The inline content of a line: internal links as external ones, then the rules of the syntax. */
  const readInline = (line: string, context: CodecContext): KmNode[] => {
    const text = line.replace(INTERNAL, (_match, title: string, label?: string) => `[${pageUrl(title)} ${label || title.trim()}]`);
    const [block] = context.syntax!.parse(text).content;
    return (block as KmElementNode).content?.slice() ?? [];
  };

  const parse = (source: string, context: CodecContext): KmDocument => {
    const blocks: KmElementNode[] = [];
    let paragraph: string[] = [];
    // The open lists, outermost first.
    let lists: { marker: string; node: KmElementNode }[] = [];
    const endParagraph = () => {
      if (paragraph.length) blocks.push({ type: 'paragraph', content: readInline(paragraph.join(' '), context) });
      paragraph = [];
    };
    for (const line of source.split(/\r\n?|\n/)) {
      const entry = LIST.exec(line);
      if (entry) {
        endParagraph();
        const markers = entry[1].slice(0, MAX_DEPTH);
        const text = line.slice(entry[1].length > MAX_DEPTH ? MAX_DEPTH : entry[0].length);
        let common = 0;
        while (common < lists.length && common < markers.length && lists[common].marker === markers[common]) common++;
        lists = lists.slice(0, common);
        for (let depth = common; depth < markers.length; depth++) {
          const node = list(markers[depth]);
          if (depth === 0) blocks.push(node);
          else {
            const parent = lists[depth - 1].node.content as KmElementNode[];
            if (!parent.length) parent.push(item([]));
            (parent[parent.length - 1].content as KmNode[]).push(node);
          }
          lists.push({ marker: markers[depth], node });
        }
        (lists[lists.length - 1].node.content as KmNode[]).push(item(readInline(text, context)));
        continue;
      }
      lists = [];
      const heading = headingOf(line);
      if (heading) {
        endParagraph();
        blocks.push({ type: 'heading', attrs: { level: heading.level }, content: readInline(heading.title, context) });
      } else if (RULE.test(line)) {
        endParagraph();
        blocks.push({ type: 'horizontalRule' });
      } else if (!line.trim()) {
        endParagraph();
      } else {
        paragraph.push(line.trim());
      }
    }
    endParagraph();
    return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
  };

  /** Text that would read as markup, with stand-ins for what is written as a character reference, as wiki text does. */
  const escapeText = (node: KmTextNode, styled: boolean): string => {
    let text = node.text
      .replace(/&(?=#?\w+;)/g, standIn('&'))
      .replace(/'{2,}/g, run => standIn("'").repeat(run.length))
      .replace(/\[(?=\[|[A-Za-z]+:|\/|#)/g, standIn('['))
      .replace(/<(?=br)/gi, standIn('<'));
    // An apostrophe against a `''` or `'''` delimiter would be read as part of it.
    if (styled) text = text.replace(/^'|'$/g, standIn("'"));
    if (node.marks?.some(mark => mark.type === 'link')) text = text.replace(/\]/g, standIn(']'));
    return text;
  };

  const writeInline = (content: readonly KmNode[], context: CodecContext, atLineStart: boolean): string => {
    const styled = content.some(node => (node as KmTextNode).marks?.some(mark => mark.type !== 'link'));
    const nodes = content.map(node => (node.type === 'text' ? { ...(node as KmTextNode), text: escapeText(node as KmTextNode, styled) } : node));
    let out = context.syntax!.serialize({ type: 'doc', content: [{ type: 'paragraph', content: nodes }] });
    out = replaceLinks(out, (link, href, label) => {
      const title = href.startsWith(linkBase) ? pageTitle(href.slice(linkBase.length)) : null;
      // A label with a `[` would not read back between `[[` and `]]`.
      if (title && !label.includes('[')) return label === title ? `[[${title}]]` : `[[${title}|${label}]]`;
      return label === href ? `[${href}]` : link;
    });
    // What would start another kind of block, or be trimmed.
    if (atLineStart && (headingOf(out) || LIST.test(out) || RULE.test(out) || /^[ \t]/.test(out))) out = standIn(out[0]) + out.slice(1);
    return references(out);
  };

  /** The inline content of any block, for what a list item or a heading cannot hold otherwise. */
  const inlineOf = (node: KmElementNode): KmNode[] =>
    (node.content ?? []).flatMap((child): KmNode[] => (child.type === 'text' || child.type === 'hardBreak' ? [child] : inlineOf(child as KmElementNode)));

  /** The lines of a list and of those in it, walked with a stack: a document may nest them deeper than the call stack. */
  const writeList = (node: KmElementNode, context: CodecContext): string[] => {
    const lines: string[] = [];
    const pending: { entry: KmElementNode; markers: string }[] = [];
    // Last in, first out: what is written first is pushed last.
    const push = (list: KmElementNode, prefix: string) => {
      const markers = prefix.slice(0, MAX_DEPTH - 1) + (list.type === 'bulletList' ? '*' : '#');
      const entries = list.content as KmElementNode[];
      for (let i = entries.length - 1; i >= 0; i--) pending.push({ entry: entries[i], markers });
    };
    push(node, '');
    for (let next = pending.pop(); next; next = pending.pop()) {
      const { entry, markers } = next;
      const children = (entry.content ?? []) as KmElementNode[];
      const isList = (child: KmElementNode) => child.type === 'bulletList' || child.type === 'orderedList';
      const text = children
        .filter(child => !isList(child))
        .map(child => writeInline(inlineOf(child), context, true))
        .join('<br />');
      lines.push(`${markers}${text ? ` ${text}` : ''}`);
      for (const child of children.filter(isList).reverse()) push(child, markers);
    }
    return lines;
  };

  const serialize = (document: KmDocument, context: CodecContext): string =>
    (document.content as KmElementNode[])
      .map(node => {
        if (node.type === 'horizontalRule') return '----';
        if (node.type === 'bulletList' || node.type === 'orderedList') return writeList(node, context).join('\n');
        if (node.type === 'heading') {
          const marks = '='.repeat(Number(node.attrs?.level ?? 2));
          return `${marks} ${writeInline(inlineOf(node), context, false)} ${marks}`;
        }
        return writeInline(inlineOf(node), context, true);
      })
      .filter(block => block !== '')
      .join('\n\n');

  return defineTextType({
    name: 'wiki',
    label: 'Wiki',
    mimeType: 'text/x-wiki',
    schema: {
      blocks: {
        paragraph: { label: 'paragraph' },
        heading: { attrs: { level: { type: 'number', default: 2, values: [2, 3, 4, 5, 6] } }, label: 'heading' },
        bulletList: { content: 'listItem+', groups: ['list'], label: 'bulletList' },
        orderedList: { content: 'listItem+', groups: ['list'], label: 'orderedList' },
        listItem: { content: 'paragraph block*', label: 'listItem' },
        horizontalRule: { content: '', label: 'horizontalRule' },
      },
      marks: {
        bold: { label: 'bold' },
        italic: { label: 'italic' },
        link: { attrs: { href: { type: 'string', format: 'url' } }, inclusive: false, label: 'link' },
      },
      atoms: { hardBreak: { text: '\n', label: 'hardBreak' } },
    },
    // The inline syntax: the codec gives it one line at a time.
    syntax: {
      defaultBlock: 'paragraph',
      marks: [
        { kind: 'delimiter', mark: 'bold', delimiter: "'''", flanking: 'none', inputRule: true },
        { kind: 'delimiter', mark: 'italic', delimiter: "''", flanking: 'none', inputRule: true },
        { kind: 'template', mark: 'link', open: '[{href} ', close: ']', patterns: { href: EXTERNAL } },
        { kind: 'template', mark: 'link', open: '[', close: ']', content: 'raw', textAttr: 'href', patterns: { href: EXTERNAL }, readOnly: true },
      ],
      atoms: [{ kind: 'template', atom: 'hardBreak', template: '<br />', alternatives: ['<br>', '<br/>'] }],
      escapes: { text: { entities: 'html' } },
    },
    codec: { parse, serialize },
    commands: [
      { id: 'bold', label: 'bold', run: [{ op: 'toggleMark', mark: 'bold' }] },
      { id: 'italic', label: 'italic', run: [{ op: 'toggleMark', mark: 'italic' }] },
      {
        id: 'link',
        label: 'link',
        run: [{ op: 'addMark', mark: 'link', extend: true, insert: { text: 'text', fallback: 'href' } }],
        isActive: { mark: 'link' },
        prompt: {
          fields: [
            { name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } },
            { name: 'text', label: 'text', kind: 'text', atCaretOutside: 'link' },
          ],
          remove: { command: 'unlink', label: 'removeLink' },
        },
      },
      { id: 'unlink', label: 'removeLink', run: [{ op: 'removeMark', mark: 'link', extend: true }] },
      { id: 'paragraph', label: 'paragraph', run: [{ op: 'setBlock', block: 'paragraph' }] },
      { id: 'heading-2', label: 'heading2', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 2 } }] },
      { id: 'heading-3', label: 'heading3', run: [{ op: 'toggleBlock', block: 'heading', attrs: { level: 3 } }] },
      { id: 'bullet-list', label: 'bulletList', run: [{ op: 'toggleWrap', block: 'bulletList' }] },
      { id: 'ordered-list', label: 'orderedList', run: [{ op: 'toggleWrap', block: 'orderedList' }] },
      { id: 'horizontal-rule', label: 'horizontalRule', run: [{ op: 'insertNode', node: { type: 'horizontalRule' } }] },
      { id: 'sink-list-item', run: [{ op: 'sink' }], isEnabled: { within: 'listItem' } },
      { id: 'lift-list-item', run: [{ op: 'lift' }], isEnabled: { within: 'listItem' } },
    ],
    keymap: {
      'Mod-b': 'bold',
      'Mod-i': 'italic',
      'Mod-k': 'link',
      'Alt-Shift-k': 'unlink',
      'Mod-Alt-0': 'paragraph',
      'Mod-Alt-2': 'heading-2',
      'Mod-Alt-3': 'heading-3',
      'Mod-Shift-8': 'bullet-list',
      'Mod-Shift-7': 'ordered-list',
      'Tab': 'sink-list-item',
      'Shift-Tab': 'lift-list-item',
    },
    // The blocks are read by the codec, so their conversions while typing are listed here (the marks' come from the syntax).
    inputRules: [
      { match: '^(={2,6})[ \\u00a0]', setBlock: 'heading', attrs: { level: { group: 1, as: 'length' } }, in: ['paragraph'] },
      { match: '^\\*[ \\u00a0]', wrap: 'bulletList', in: ['paragraph'] },
      { match: '^#[ \\u00a0]', wrap: 'orderedList', in: ['paragraph'] },
    ],
    toolbar: [
      {
        label: 'formatting',
        items: [
          { command: 'bold', icon: 'bold' },
          { command: 'italic', icon: 'italic' },
        ],
      },
      'separator',
      { label: 'blockType', icon: 'heading', display: 'menu', items: [{ command: 'paragraph' }, { command: 'heading-2' }, { command: 'heading-3' }] },
      {
        label: 'blocks',
        items: [
          { command: 'bullet-list', icon: 'list-bullet' },
          { command: 'ordered-list', icon: 'list-ordered' },
          { command: 'horizontal-rule', icon: 'horizontal-rule' },
        ],
      },
      'separator',
      { command: 'link', icon: 'link' },
      { command: 'unlink', icon: 'unlink' },
      'separator',
      { command: 'undo', icon: 'undo' },
      { command: 'redo', icon: 'redo' },
      { command: 'toggle-source', icon: 'source-code' },
    ],
    labels: {
      paragraph: 'Paragraph',
      heading: 'Heading',
      heading2: 'Heading 2',
      heading3: 'Heading 3',
      bulletList: 'Bulleted list',
      orderedList: 'Numbered list',
      listItem: 'List item',
      horizontalRule: 'Horizontal rule',
      hardBreak: 'Line break',
      bold: 'Bold',
      italic: 'Italic',
      link: 'Link',
      removeLink: 'Remove link',
      formatting: 'Formatting',
      blockType: 'Block type',
      blocks: 'Blocks',
    },
  });
};

export const wiki = createWiki();

export default wiki;

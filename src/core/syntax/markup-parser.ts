// A small tolerant parser for markup: what reads HTML where there is no `DOMParser` (Node, workers), and XML everywhere
// (`DOMParser` stops at the first XML error; a value being typed has many). It is not the HTML parsing algorithm: it
// knows void elements, raw text elements, the implicit end of `<p>` and `<li>`, character references, and it closes what
// is left open. It never throws, and it is linear in the source.

/** A node of markup, as the syntax engine reads it. */
export type MarkupNode = MarkupElement | { kind: 'text'; text: string };

export interface MarkupElement {
  kind: 'element';
  /** Lowercase for HTML. */
  name: string;
  attrs: Record<string, string>;
  children: MarkupNode[];
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes']);
const RCDATA = new Set(['textarea', 'title']);
/** The start tags that end an open `<p>`. */
const CLOSES_P = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'div',
  'dl',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
  'li',
  'dd',
  'dt',
]);
/** The elements whose first line end is not content. */
const DROPS_FIRST_NEWLINE = new Set(['pre', 'textarea', 'listing']);

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  laquo: '\u00ab',
  raquo: '\u00bb',
  middot: '\u00b7',
  bull: '\u2022',
  euro: '\u20ac',
  times: '\u00d7',
  shy: '\u00ad',
  zwj: '\u200d',
  zwnj: '\u200c',
};
const XML_NAMED = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

/** Text with its character references (`&amp;`, `&#233;`, `&#xE9;`) replaced. */
export const decodeEntities = (text: string, xml: boolean): string =>
  text.indexOf('&') === -1
    ? text
    : text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (match, decimal?: string, hex?: string, name?: string) => {
        if (name !== undefined) {
          if (!match.endsWith(';') && xml) return match;
          return (xml ? XML_NAMED.has(name) : name in NAMED) ? NAMED[name] : match;
        }
        const code = decimal !== undefined ? Number(decimal) : parseInt(hex as string, 16);
        if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
        return String.fromCodePoint(code);
      });

const TAG = /<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const parseAttrs = (text: string, xml: boolean): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(ATTR)) {
    const name = xml ? match[1] : match[1].toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '', xml);
  }
  return attrs;
};

/** Parses markup into a tree (the children of a root). */
export const parseMarkup = (source: string, xml: boolean): MarkupNode[] => {
  const root: MarkupElement = { kind: 'element', name: '#root', attrs: {}, children: [] };
  const stack: MarkupElement[] = [root];
  const top = () => stack[stack.length - 1];
  const pushText = (text: string) => {
    if (!text) return;
    const children = top().children;
    const last = children[children.length - 1];
    if (last?.kind === 'text') last.text += text;
    else children.push({ kind: 'text', text });
  };
  const closeTo = (name: string, scope?: ReadonlySet<string>): boolean => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].name === name) {
        stack.length = i;
        return true;
      }
      if (scope?.has(stack[i].name)) return false;
    }
    return false;
  };
  const length = source.length;
  const lower = xml ? source : source.toLowerCase();
  let position = 0;
  let dropNewline = false;
  while (position < length) {
    const lt = source.indexOf('<', position);
    const textEnd = lt === -1 ? length : lt;
    if (textEnd > position) {
      let text = source.slice(position, textEnd);
      if (dropNewline && text.startsWith('\n')) text = text.slice(1);
      pushText(decodeEntities(text, xml));
    }
    dropNewline = false;
    if (lt === -1) break;
    position = lt;
    if (source.startsWith('<!--', position)) {
      const end = source.indexOf('-->', position + 4);
      position = end === -1 ? length : end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', position)) {
      const end = source.indexOf(']]>', position + 9);
      pushText(source.slice(position + 9, end === -1 ? length : end));
      position = end === -1 ? length : end + 3;
      continue;
    }
    if (source[position + 1] === '!' || source[position + 1] === '?') {
      const end = source.indexOf('>', position);
      position = end === -1 ? length : end + 1;
      continue;
    }
    TAG.lastIndex = position;
    const match = TAG.exec(source);
    if (!match) {
      // A `<` that starts no tag is text.
      pushText('<');
      position++;
      continue;
    }
    position = TAG.lastIndex;
    const name = xml ? match[2] : match[2].toLowerCase();
    if (match[1]) {
      if (xml) closeTo(name);
      else if (name === 'p' && !closeTo('p')) top().children.push({ kind: 'element', name: 'p', attrs: {}, children: [] });
      else if (name === 'br') top().children.push({ kind: 'element', name: 'br', attrs: {}, children: [] });
      else closeTo(name);
      continue;
    }
    const rest = match[3];
    const selfClosing = /\/\s*$/.test(rest);
    const element: MarkupElement = { kind: 'element', name, attrs: parseAttrs(selfClosing ? rest.replace(/\/\s*$/, '') : rest, xml), children: [] };
    if (!xml) {
      if (CLOSES_P.has(name)) closeTo('p', new Set(['#root', 'blockquote', 'li', 'td', 'th', 'div', 'section', 'article', 'button']));
      if (name === 'li') closeTo('li', new Set(['ul', 'ol', 'menu']));
      if (name === 'dd' || name === 'dt') {
        if (!closeTo('dd', new Set(['dl']))) closeTo('dt', new Set(['dl']));
      }
    }
    top().children.push(element);
    if (xml ? selfClosing : VOID.has(name)) continue;
    if (!xml && (RAW_TEXT.has(name) || RCDATA.has(name))) {
      const close = lower.indexOf(`</${name}`, position);
      const end = close === -1 ? length : close;
      let text = source.slice(position, end);
      if (DROPS_FIRST_NEWLINE.has(name) && text.startsWith('\n')) text = text.slice(1);
      if (text) element.children.push({ kind: 'text', text: RCDATA.has(name) ? decodeEntities(text, false) : text });
      const gt = close === -1 ? -1 : source.indexOf('>', close);
      position = gt === -1 ? length : gt + 1;
      continue;
    }
    if (!xml && selfClosing && !VOID.has(name)) {
      // `<div/>` is a start tag in HTML; read it as an empty element all the same, as authors mean.
      continue;
    }
    stack.push(element);
    dropNewline = !xml && DROPS_FIRST_NEWLINE.has(name);
  }
  return root.children;
};

/** The text of a node and its descendants (iterative: no depth limit). */
export const textContent = (node: MarkupNode): string => {
  let out = '';
  const pending: MarkupNode[] = [node];
  while (pending.length) {
    const next = pending.pop() as MarkupNode;
    if (next.kind === 'text') out += next.text;
    else if (next.name === 'br') out += '\n';
    else for (let i = next.children.length - 1; i >= 0; i--) pending.push(next.children[i]);
  }
  return out;
};

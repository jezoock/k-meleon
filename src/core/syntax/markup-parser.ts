// A small tolerant parser for markup: what reads HTML where there is no `DOMParser` (Node, workers), and XML everywhere
// (`DOMParser` stops at the first XML error; a value being typed has many). It is not the HTML parsing algorithm: it
// knows void elements, raw text elements, the implicit end of `<p>` and `<li>`, character references, and it closes what
// is left open. In HTML it also follows the browser where the difference would change what is content: a comment, a CDATA
// section or a tag that does not end, the raw text of `script` and the like. It never throws, and it is linear in the source.
// Nothing relies on it for safety: what a syntax writes comes from the document, never from the source (markup.ts).

import { NAMED_ENTITIES } from './entities';

/** A node of markup, as the syntax engine reads it. */
export type MarkupNode = MarkupElement | { kind: 'text'; text: string };

export interface MarkupElement {
  kind: 'element';
  /** Lowercase for HTML. */
  name: string;
  attrs: Record<string, string>;
  children: MarkupNode[];
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** `plaintext` never ends: the rest of the source is its text. */
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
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
/** The elements an end tag, implied or not, does not reach out of: their content stays in them, as in a browser. */
const END_SCOPE: ReadonlySet<string> = new Set(['applet', 'object', 'template']);
/** The elements that an implied end of `<p>`, `<li>`, `<dd>` and `<dt>` does not reach out of. */
const P_SCOPE: ReadonlySet<string> = new Set([...END_SCOPE, 'blockquote', 'li', 'td', 'th', 'div', 'section', 'article', 'button']);
const LI_SCOPE: ReadonlySet<string> = new Set([...END_SCOPE, 'ul', 'ol', 'menu']);
const DL_SCOPE: ReadonlySet<string> = new Set(['dl']);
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
const own = (name: string): string | undefined => (Object.prototype.hasOwnProperty.call(NAMED, name) ? NAMED[name] : undefined);

/** Text with its character references (`&amp;`, `&#233;`, `&#xE9;`) replaced. */
export const decodeEntities = (text: string, xml: boolean): string =>
  text.indexOf('&') === -1
    ? text
    : text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (match, decimal?: string, hex?: string, name?: string) => {
        if (name !== undefined) {
          const ended = match.endsWith(';');
          if (xml) return ended && XML_NAMED.has(name) ? NAMED[name] : match;
          // A few names are read without their semicolon; the others of the table of the engine need it.
          return own(name) ?? (ended ? NAMED_ENTITIES.get(name) : undefined) ?? match;
        }
        const code = decimal !== undefined ? Number(decimal) : parseInt(hex as string, 16);
        if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
        return String.fromCodePoint(code);
      });

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
/** As the HTML tokenizer: an unquoted value runs to a space (quotes, `=` and backticks are part of it). */
const HTML_ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g;
/** A NUL character in a name or a value is the replacement character, as in HTML. */
// eslint-disable-next-line no-control-regex
const NUL = /\u0000/g;

const parseAttrs = (text: string, xml: boolean): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(xml ? ATTR : HTML_ATTR)) {
    const name = xml ? match[1] : match[1].toLowerCase().replace(NUL, '\ufffd');
    if (Object.prototype.hasOwnProperty.call(attrs, name)) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(xml ? value : value.replace(NUL, '\ufffd'), xml);
  }
  return attrs;
};

/** The positions of the characters of a source that a test accepts, in order. */
const positionsOf = (source: string, test: RegExp): number[] => {
  const positions: number[] = [];
  for (const match of source.matchAll(test)) positions.push(match.index);
  return positions;
};

/** The first position at or after `from` in a sorted list, or -1. */
const firstFrom = (positions: number[], from: number): number => {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (positions[middle] < from) low = middle + 1;
    else high = middle;
  }
  return low < positions.length ? positions[low] : -1;
};

/** A tag: `<name attributes>` or `</name>`, its attributes as text. */
interface Tag {
  closing: boolean;
  name: string;
  rest: string;
  end: number;
}

/**
 * Finds the tags of a source in linear time overall: a tag is `<`, an optional `/`, a name (a letter, then up to a space,
 * `/` or `>`), then attributes up to the first `>` that is not in a quoted value. Where a tag ends depends only on the
 * first `>`, `"` or `'` after its name: that end is remembered, so a run of `<` that open no tag is not read again for
 * each of them.
 */
class TagScanner {
  private readonly source: string;
  /** The positions of the characters that end a name (spaces, `/`, `>`), and of those that end attributes or start a quoted value. */
  private readonly nameEnds: number[];
  private readonly specials: number[];
  /** Where the attributes that reach a `>`, `"` or `'` in their unquoted part end (after the `>`), by its position; -1 for none. */
  private readonly ends = new Map<number, number>();

  constructor(source: string, xml: boolean) {
    this.source = source;
    // In HTML, only these spaces end a name, and only a quote after `=` starts a quoted value (`title=a'b` has none).
    this.nameEnds = positionsOf(source, xml ? /[\s/>]/g : /[\t\n\f\r />]/g);
    this.specials = positionsOf(source, xml ? /[>"']/g : />|(?<==[\t\n\f\r ]*)["']/g);
  }

  /** The tag at a position (a `<`), or `null`. */
  at(position: number): Tag | null {
    const source = this.source;
    let start = position + 1;
    const closing = source[start] === '/';
    if (closing) start++;
    const first = source.charCodeAt(start) | 0x20;
    if (first < 0x61 || first > 0x7a) return null;
    let nameEnd = firstFrom(this.nameEnds, start + 1);
    if (nameEnd === -1) nameEnd = source.length;
    const end = this.attributesEnd(nameEnd);
    if (end === -1) return null;
    return { closing, name: source.slice(start, nameEnd), rest: source.slice(nameEnd, end - 1), end };
  }

  /** Where attributes from a position end (after their `>`), or -1 when no `>` ends them. */
  private attributesEnd(from: number): number {
    const source = this.source;
    const visited: number[] = [];
    let end = -1;
    for (let at = from; ;) {
      const special = firstFrom(this.specials, at);
      if (special === -1) break;
      const known = this.ends.get(special);
      if (known !== undefined) {
        end = known;
        break;
      }
      visited.push(special);
      if (source[special] === '>') {
        end = special + 1;
        break;
      }
      const quote = source.indexOf(source[special], special + 1);
      if (quote === -1) break;
      at = quote + 1;
    }
    for (const special of visited) this.ends.set(special, end);
    return end;
  }
}

/**
 * Where the end tag of a raw text element starts, or `undefined`: its name, then a space, `/` or `>` (`</styles>` does not
 * end a `style`).
 */
const rawTextEnd = (source: string, from: number, name: string): number | undefined => {
  const endTag = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  endTag.lastIndex = from;
  return endTag.exec(source)?.index;
};

/**
 * The same for a `script`, as the script data states of HTML read it: between `<!--` and `-->`, a `<script>` takes the next
 * `</script>` for itself.
 */
const scriptEnd = (source: string, from: number): number | undefined => {
  const marker = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi;
  marker.lastIndex = from;
  let escaped = false;
  let nested = false;
  for (let match = marker.exec(source); match; match = marker.exec(source)) {
    if (match[0] === '<!--') {
      escaped = true;
      // Its dashes may end it at once (`<!-->`).
      marker.lastIndex = match.index + 2;
    } else if (match[0] === '-->') escaped = nested = false;
    else if (!match[1]) nested = escaped;
    else if (nested) nested = false;
    else return match.index;
  }
  return undefined;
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
  // Where the open elements of each name are in the stack, innermost last: closing one takes no walk down the stack.
  const opened = new Map<string, number[]>();
  const open = (element: MarkupElement) => {
    const indexes = opened.get(element.name);
    if (indexes) indexes.push(stack.length);
    else opened.set(element.name, [stack.length]);
    stack.push(element);
  };
  const innermost = (name: string) => {
    const indexes = opened.get(name);
    return indexes?.length ? indexes[indexes.length - 1] : 0;
  };
  /** Closes the innermost open element of a name and those in it, unless an element of the scope is in it. */
  const closeTo = (name: string, scope?: ReadonlySet<string>): boolean => {
    const at = innermost(name);
    if (!at) return false;
    if (scope) for (const other of scope) if (innermost(other) > at) return false;
    while (stack.length > at) opened.get((stack.pop() as MarkupElement).name)?.pop();
    return true;
  };
  const length = source.length;
  const tags = new TagScanner(source, xml);
  // The end of a comment (HTML also ends one at `--!>`).
  const commentEnd = xml ? /-->/g : /--!?>/g;
  /** Skips a declaration or a bogus comment: up to the first `>`. */
  const skip = (from: number) => {
    const end = source.indexOf('>', from);
    return end === -1 ? length : end + 1;
  };
  /** Text of the source; in HTML, a NUL character there is not content. */
  const content = (text: string) => decodeEntities(xml ? text : text.replace(NUL, ''), xml);
  let position = 0;
  let dropNewline = false;
  while (position < length) {
    const lt = source.indexOf('<', position);
    const textEnd = lt === -1 ? length : lt;
    if (textEnd > position) {
      let text = source.slice(position, textEnd);
      if (dropNewline && text.startsWith('\n')) text = text.slice(1);
      pushText(content(text));
    }
    dropNewline = false;
    if (lt === -1) break;
    position = lt;
    if (source.startsWith('<!--', position)) {
      // In HTML, `<!-->` and `<!--->` are whole comments.
      const empty = xml ? '' : source[position + 4] === '>' ? '>' : source.startsWith('->', position + 4) ? '->' : '';
      if (empty) position += 4 + empty.length;
      else {
        commentEnd.lastIndex = position + 4;
        position = commentEnd.exec(source) ? commentEnd.lastIndex : length;
      }
      continue;
    }
    // In HTML, a CDATA section is a bogus comment, which ends at the first `>`.
    if (xml && source.startsWith('<![CDATA[', position)) {
      const end = source.indexOf(']]>', position + 9);
      pushText(source.slice(position + 9, end === -1 ? length : end));
      position = end === -1 ? length : end + 3;
      continue;
    }
    if (source[position + 1] === '!' || source[position + 1] === '?') {
      position = skip(position);
      continue;
    }
    const tag = tags.at(position);
    if (!tag) {
      if (!xml) {
        const closing = source[position + 1] === '/';
        // A tag that no `>` ends is not content, and nothing after it is.
        if (/[A-Za-z]/.test(source[position + (closing ? 2 : 1)] ?? '')) break;
        // `</>`, `</ x>`: bogus comments.
        if (closing && position + 2 < length) {
          position = skip(position);
          continue;
        }
      }
      // A `<` that starts no tag is text.
      pushText('<');
      position++;
      continue;
    }
    position = tag.end;
    const name = xml ? tag.name : tag.name.toLowerCase().replace(NUL, '\ufffd');
    if (tag.closing) {
      if (xml) closeTo(name);
      else if (name === 'br') top().children.push({ kind: 'element', name: 'br', attrs: {}, children: [] });
      else if (!closeTo(name, END_SCOPE) && name === 'p') top().children.push({ kind: 'element', name: 'p', attrs: {}, children: [] });
      continue;
    }
    const rest = tag.rest;
    const selfClosing = /\/\s*$/.test(rest);
    const element: MarkupElement = { kind: 'element', name, attrs: parseAttrs(selfClosing ? rest.replace(/\/\s*$/, '') : rest, xml), children: [] };
    if (!xml) {
      if (CLOSES_P.has(name)) closeTo('p', P_SCOPE);
      if (name === 'li') closeTo('li', LI_SCOPE);
      if (name === 'dd' || name === 'dt') {
        if (!closeTo('dd', DL_SCOPE)) closeTo('dt', DL_SCOPE);
      }
    }
    top().children.push(element);
    if (xml ? selfClosing : VOID.has(name)) continue;
    if (!xml && (RAW_TEXT.has(name) || RCDATA.has(name))) {
      const close = name === 'plaintext' ? undefined : name === 'script' ? scriptEnd(source, position) : rawTextEnd(source, position, name);
      let text = source.slice(position, close ?? length);
      if (DROPS_FIRST_NEWLINE.has(name) && text.startsWith('\n')) text = text.slice(1);
      if (text) element.children.push({ kind: 'text', text: RCDATA.has(name) ? decodeEntities(text, false) : text });
      position = close === undefined ? length : skip(close);
      continue;
    }
    if (!xml && selfClosing && !VOID.has(name)) {
      // `<div/>` is a start tag in HTML; read it as an empty element all the same, as authors mean.
      continue;
    }
    open(element);
    dropNewline = !xml && DROPS_FIRST_NEWLINE.has(name);
  }
  return root.children;
};

/** The text of a node and its descendants (iterative: no depth limit), but that of the elements named by `skip`. */
export const textContent = (node: MarkupNode, skip?: (name: string) => boolean): string => {
  let out = '';
  const pending: MarkupNode[] = [node];
  while (pending.length) {
    const next = pending.pop() as MarkupNode;
    if (next.kind === 'text') out += next.text;
    else if (skip?.(next.name)) continue;
    else if (next.name === 'br') out += '\n';
    else for (let i = next.children.length - 1; i >= 0; i--) pending.push(next.children[i]);
  }
  return out;
};

/**
 * The text of a node as `textContent()` reads it, when it has at most `max` characters and at most `8 * max` nodes; else
 * `undefined`, having read no more than that. For the text of an atom (a label): an element nested in another is read again
 * for each, so each reading must cost a bounded amount.
 */
export const boundedTextContent = (node: MarkupNode, skip: ((name: string) => boolean) | undefined, max: number): string | undefined => {
  let out = '';
  let budget = 8 * max;
  const pending: MarkupNode[] = [node];
  while (pending.length) {
    if (--budget < 0) return undefined;
    const next = pending.pop() as MarkupNode;
    if (next.kind === 'text') {
      out += next.text;
      if (out.length > max) return undefined;
    } else if (skip?.(next.name)) continue;
    else if (next.name === 'br') out += '\n';
    else if (next.children.length > budget) return undefined;
    else for (let i = next.children.length - 1; i >= 0; i--) pending.push(next.children[i]);
  }
  return out;
};

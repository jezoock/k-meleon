// URL safety, shared by every text type (docs/adr/0003-text-type-contract.md, `AttrSpec.format`): which URLs an attribute
// of a document may hold. A pure function, so that the readers of the syntax engine (in Node too), the engine adapter and
// the rendering decide the same way.

/** The schemes a URL may have: others (`javascript`, `vbscript`, `data`, `file`…) are refused. Relative URLs and `#fragments` are fine. */
export const SAFE_URL_SCHEMES: readonly string[] = ['http', 'https', 'mailto', 'tel'];

/**
 * The longest URL a text type reads and writes, in UTF-16 code units (`url.length`), measured on the URL itself, not on how a
 * syntax writes it (escaped). Signed URLs and long query strings fit. A longer URL is no link: the syntax engine and the RTF
 * codec drop the link (or turn an image into its alt text) and keep its text, when they read and when they write.
 */
export const MAX_URL_LENGTH = 8192;

/** Control characters (tab and line ends included) and the invisible characters a browser does not show: dropped wherever they are. */
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\ufeff]/g;
/** The spaces that start or end a URL: dropped there only (inside, a space is not part of a scheme: `see notes: x` is relative). */
const EDGE_SPACES = '\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000';
/** A URL without the spaces at its ends (a loop: a regular expression on a long run of spaces is quadratic). */
const trimEdges = (url: string): string => {
  let start = 0;
  let end = url.length;
  while (start < end && EDGE_SPACES.includes(url[start])) start++;
  while (end > start && EDGE_SPACES.includes(url[end - 1])) end--;
  return url.slice(start, end);
};

/** The few named references that can hide a scheme (`javascript&colon;`, `java&Tab;script:`); numeric ones are all decoded. */
const NAMED: Readonly<Record<string, string>> = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  lpar: '(',
  rpar: ')',
  sol: '/',
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  period: '.',
  comma: ',',
  semi: ';',
  excl: '!',
  num: '#',
  percnt: '%',
  lsqb: '[',
  rsqb: ']',
  lbrace: '{',
  rbrace: '}',
};

/** One round of decoding character references (`&#106;`, `&#x6A;`, `&colon;`; the semicolon is optional for numeric ones, as browsers read them). */
const decodeReferences = (text: string): string =>
  text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (match, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? match;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex as string, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });

/** Percent-decoding that never throws: a sequence that is not valid UTF-8 is left as it is. */
const decodePercent = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replace(/%([0-9a-fA-F]{2})/g, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
};

/** The scheme of a URL once control characters and whitespace are gone: lowercase, or `null` for a relative URL. */
const schemeOf = (url: string): string | null => {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(trimEdges(url.replace(INVISIBLE, '')));
  return match ? match[1].toLowerCase() : null;
};

/**
 * Whether a URL may be in a document, a link or an image: a relative URL (`/a`, `a/b`, `../c`, `?q`, `//host/x`), a
 * `#fragment`, or one with the scheme `http`, `https`, `mailto` or `tel`. Every other scheme is refused: `javascript:`,
 * `vbscript:`, `data:`, `file:`, `blob:`...
 *
 * Browsers ignore control characters and whitespace inside a scheme (`java\tscript:`), compare it without case
 * (`JaVaScRiPt:`), and decode character references in the attributes they read from HTML (`&#106;avascript:`), so the URL
 * is checked as it is, and decoded as references and as percent-escapes (up to three times: `%2526%2358`), and refused when
 * any of these has a scheme that is not allowed. An empty URL is relative: safe; a value that is not a string is not.
 */
export const isSafeUrl = (url: unknown): boolean => {
  if (typeof url !== 'string') return false;
  let current = url;
  for (let round = 0; round < 4; round++) {
    const scheme = schemeOf(current);
    if (scheme !== null && !SAFE_URL_SCHEMES.includes(scheme)) return false;
    const next = decodePercent(decodeReferences(current));
    if (next === current) return true;
    current = next;
  }
  // Still changing after three rounds of decoding: nobody writes a URL like that.
  return false;
};

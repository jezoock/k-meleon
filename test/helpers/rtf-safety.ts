// What the RTF type must hold to (KM-13), shared by the unit tests and the browser tests: a strict check of what was written, a
// corpus of attacks and a seeded generator of hostile RTF. The check is its own allow-list of control words and destinations,
// written here apart from the writer of the type, so that a control word added by mistake shows.

import { random, resolvesSafely } from './html-safety';

export { random };

/** The control words a written value may hold. */
const WORDS = new Set(
  (
    'rtf ansi ansicpg deff uc fonttbl f froman fcharset stylesheet s snext sbasedon outlinelevel sb sa keepn b fs listtable list ' +
    'listtemplateid listlevel levelnfc levelnfcn leveljc leveljcn levelfollow levelstartat leveltext levelnumbers fi li lin listname ' +
    'listid listoverridetable listoverride listoverridecount lfolevel listoverridestartat ls pard plain tx ilvl listtext tab par line i ul strike field fldinst fldrslt u'
  ).split(' '),
);

/** The destinations a written value may hold: words that start a group, and those after `\*`. */
const DESTINATIONS = new Set([
  'rtf',
  'fonttbl',
  'f',
  's',
  'stylesheet',
  'list',
  'listlevel',
  'leveltext',
  'levelnumbers',
  'listname',
  'listoverride',
  'lfolevel',
  'listtext',
  'b',
  'i',
  'ul',
  'strike',
  'field',
  'fldrslt',
]);
const STARRED = new Set(['listtable', 'listoverridetable', 'fldinst']);
/** Words of text, which may start a group of text. */
const TEXT_WORDS = new Set(['u', 'tab', 'line']);

/** A secret put where a document hides what is not content: it must never be read, nor written. */
export const SECRET = 'SECRETWORD';

/**
 * What a written value holds that it may not: a control word or destination of no allow-list, a field that is not a hyperlink
 * to a safe URL, unbalanced braces, a character that is not printable ASCII.
 */
export const rtfViolations = (value: string): string[] => {
  const problems: string[] = [];
  if (!value.startsWith('{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n')) problems.push('the header');
  if (/[^\n\x20-\x7e]/.test(value)) problems.push('a character that is not printable ASCII');
  let depth = 0;
  let groupStart = false;
  let starred = false;
  let i = 0;
  while (i < value.length) {
    const char = value[i];
    if (char === '{') {
      depth++;
      groupStart = true;
      i++;
      continue;
    }
    if (char === '}') {
      depth--;
      if (depth < 0 || (depth === 0 && i !== value.length - 1)) problems.push(`a brace that closes the document at ${i}`);
      groupStart = false;
      i++;
      continue;
    }
    if (char !== '\\') {
      groupStart = false;
      i++;
      continue;
    }
    const word = /^\\([a-z]+)(-?\d+)? ?/.exec(value.slice(i, i + 64));
    if (word) {
      const name = word[1];
      if (!WORDS.has(name)) problems.push(`control word \\${name}`);
      if (starred && !STARRED.has(name)) problems.push(`destination \\*\\${name}`);
      else if (groupStart && !starred && !DESTINATIONS.has(name) && !TEXT_WORDS.has(name)) problems.push(`destination \\${name}`);
      if (name === 'fldinst') {
        // `{\*\fldinst{HYPERLINK "url"}}`, with a URL that is safe.
        const instruction = /^\\fldinst\{HYPERLINK "((?:[^"\\{}]|\\[\\{}]|\\u-?\d+(?:\\'[0-9a-f]{2}|[A-Za-z0-9?]))*)"\}\}/.exec(value.slice(i));
        if (!instruction) problems.push(`a field instruction at ${i}`);
        else {
          const url = instruction[1]
            .replace(/\\u(-?\d+)(?:\\'[0-9a-f]{2}|[A-Za-z0-9?])/g, (_match, code: string) => String.fromCharCode((Number(code) + 65536) % 65536))
            .replace(/\\([\\{}])/g, '$1');
          if (!resolvesSafely(url)) problems.push(`the URL ${JSON.stringify(url)}`);
        }
      }
      starred = false;
      groupStart = false;
      i += word[0].length;
      continue;
    }
    const symbol = value[i + 1];
    if (symbol === '*') {
      if (!groupStart) problems.push('\\* that does not start a group');
      starred = true;
    } else if (symbol === "'") {
      if (!/^[0-9a-f]{2}$/.test(value.slice(i + 2, i + 4))) problems.push(`a byte at ${i}`);
      i += 2;
      groupStart = false;
    } else if (!['\\', '{', '}'].includes(symbol)) problems.push(`control symbol \\${symbol}`);
    else groupStart = false;
    i += 2;
  }
  if (depth !== 0) problems.push('unbalanced braces');
  return problems;
};

/** An attack: RTF, the texts that must survive it, and those that must not (what is hidden, or an instruction). */
export interface RtfVector {
  rtf: string;
  keeps?: readonly string[];
  drops?: readonly string[];
}

const v = (body: string, keeps: readonly string[] = [], drops: readonly string[] = [SECRET]): RtfVector => ({ rtf: `{\\rtf1\\ansi\\deff0 ${body}}`, keeps, drops });
const s = SECRET;
const js = 'javascript:alert(1)';

/** Destinations that hide content, links that run code, binary data, broken and extreme input. */
export const RTF_ATTACKS: readonly RtfVector[] = [
  // Destinations that are not content.
  v(`a{\\*\\evil ${s}}b`, ['ab']),
  v(`a{\\*\\evil{\\b ${s}}{\\par}}b`, ['ab']),
  v(`a{\\* ${s}}b`, ['ab']),
  v(`a{\\*${s}}b`, ['ab']),
  v(`a{\\* \\unknowndest ${s}}b`, ['ab']),
  v(`{\\fonttbl{\\f0 ${s};}}ok`, ['ok']),
  v(`{\\colortbl;\\red0\\green0\\blue0;${s}}ok`, ['ok']),
  v(`{\\stylesheet{\\s1 ${s};}}ok`, ['ok']),
  v(`{\\info{\\title ${s}}{\\author ${s}}}ok`, ['ok']),
  v(`ok{\\pict\\pngblip ${s}0123abcd}`, ['ok']),
  v(`ok{\\*\\shppict{\\pict\\emfblip ${s}}}{\\nonshppict{\\pict\\wmetafile8 ${s}}}`, ['ok']),
  v(`ok{\\object\\objemb{\\*\\objclass Package}{\\*\\objdata 0105${s}}{\\result{\\pict ${s}}}}`, ['ok']),
  v(`ok{\\object\\objautlink{\\*\\objclass Word.Document.8}{\\objdata ${s}}{\\result ${s}}}`, ['ok']),
  v(`ok{\\shp{\\*\\shpinst{\\sp{\\sn pib}{\\sv {\\pict ${s}}}}{\\shptxt ${s}}}{\\shprslt ${s}}}`, ['ok']),
  v(`ok{\\*\\themedata 504b${s}}{\\*\\colorschememapping ${s}}{\\*\\datastore ${s}}`, ['ok']),
  v(`ok{\\header ${s}\\par}{\\footer ${s}\\par}{\\footnote ${s}}{\\annotation ${s}}`, ['ok']),
  v(`ok{\\*\\bkmkstart ${s}}{\\*\\bkmkend ${s}}{\\xe ${s}}{\\tc ${s}}{\\*\\generator ${s};}`, ['ok']),
  v(`ok{\\*\\htmltag84 <script>${s}</script>}{\\*\\mhtmltag ${s}}`, ['ok']),
  v(`ok{\\*\\listtable{\\list{\\listlevel{\\leveltext ${s};}}{\\listname ${s};}\\listid1}}`, ['ok']),
  v(`ok{\\upr{${s}}{\\*\\ud{ unicode}}}`, ['ok unicode']),
  v(`ok{\\nonesttables ${s}}`, ['ok']),
  // Hidden and deleted text.
  v(`a{\\v ${s}}b`, ['ab']),
  v(`a\\v ${s}\\v0 b`, ['ab']),
  v(`a{\\deleted ${s}}b`, ['ab']),
  v(`a{\\webhidden ${s}}b`, ['ab']),
  // Binary data: never text, even when it holds braces.
  v(`ok{\\pict\\bin13 }}}}{{{{\\par}${s}}after`, ['ok', 'after']),
  v(`a\\bin4 {}\\\\b`, ['ab'], []),
  v(`a{\\*\\bin4 ${s.slice(0, 4)}${s}}b`, ['ab']),
  v(`ok{\\pict\\bin99999999999999 ${s}}`, ['ok']),
  v(`ok{\\pict\\bin-5 ${s}}after`, ['ok']),
  // Fields: the result is the text, the instruction is never shown, a link only to a safe URL.
  v(`{\\field{\\*\\fldinst HYPERLINK "${js}"}{\\fldrslt click}}`, ['click'], ['javascript', 'alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "JaVaScRiPt:alert(1)"}{\\fldrslt case}}`, ['case'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "jav\\tab ascript:alert(1)"}{\\fldrslt tab}}`, ['tab'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "\\u106?avascript:alert(1)"}{\\fldrslt unicode}}`, ['unicode'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "\\'6aavascript:alert(1)"}{\\fldrslt byte}}`, ['byte'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "&#106;avascript:alert(1)"}{\\fldrslt reference}}`, ['reference'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "javascript%3Aalert(1)"}{\\fldrslt percent}}`, ['percent'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "  javascript:alert(1)"}{\\fldrslt spaces}}`, ['spaces'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "data:text/html,<script>alert(1)</script>"}{\\fldrslt data}}`, ['data'], ['script', 'alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK "vbscript:msgbox(1)"}{\\fldrslt vb}}`, ['vb'], ['msgbox']),
  v(`{\\field{\\*\\fldinst HYPERLINK "file:///etc/passwd"}{\\fldrslt file}}`, ['file'], ['passwd']),
  v(`{\\field{\\*\\fldinst HYPERLINK javascript:alert(1)}{\\fldrslt bare}}`, ['bare'], ['alert']),
  v(`{\\field{\\*\\fldinst HYPERLINK \\\\l "x" \\\\o "${s}"}{\\fldrslt anchor}}`, ['anchor']),
  v(`{\\field{\\*\\fldinst HYPERLINK "https://ok.invalid/\\" onmouseover=\\"${s}"}{\\fldrslt quote}}`, ['quote'], []),
  v(`{\\field{\\*\\fldinst {HYPER}{LINK "${js}"}{\\v ${s}}}{\\fldrslt split}}`, ['split'], ['alert', s]),
  v(`{\\field{\\*\\fldinst INCLUDEPICTURE "https://evil.invalid/${s}.png" \\\\* MERGEFORMATINET}{\\fldrslt picture}}`, ['picture']),
  v(`{\\field{\\*\\fldinst DDEAUTO c:\\\\windows\\\\system32\\\\cmd.exe "/k ${s}"}{\\fldrslt dde}}`, ['dde']),
  v(`{\\field{\\*\\fldinst INCLUDETEXT "c:\\\\${s}.txt"}}after`, ['after']),
  v(`{\\field{\\*\\fldinst{\\field{\\*\\fldinst ${s}}{\\fldrslt ${s}}}}{\\fldrslt nested}}`, ['nested']),
  v(`{\\field{\\*\\datafield ${s}}{\\*\\fldinst HYPERLINK "https://ok.invalid/"}{\\fldrslt kept}}`, ['kept']),
  v(`{\\fldrslt alone}{\\*\\fldinst ${s}}`, ['alone']),
  // Text that looks like markup is text.
  v(`<script>alert(1)</script><img src=x onerror=alert(1)>`, ['<script>alert(1)</script><img src=x onerror=alert(1)>'], []),
  v(`&lt;b&gt;&#106;`, ['&lt;b&gt;&#106;'], []),
  // Characters that are not text.
  v(`a\\'00\\u0?\\u7?\\'07\\'1b\u0000\u0007b`, ['ab']),
  v(`\\u-10179?\\u-8704? lone \\u-10179?x \\u-8704?y`, ['\u{1f600}', '\ufffdx', '\ufffdy'], []),
  v(`\\u99999999999 \\u-99999999999 \\uc99999\\u65 xyz`, ['A'], []),
  // Extreme numbers and properties.
  v(`\\ls99999999999999999999\\ilvl-5\\outlinelevel-1\\fs99999999999999 \\li-99999 big\\par`, ['big'], []),
  v(`\\ansicpg99999\\'e9 \\ansicpg65001\\'e2\\'82\\'ac`, ['é €'], []),
  v(`\\uc3\\u8364 ab}c`, ['€'], ['ab']),
  // Broken structure.
  v(`a}}}}}${s}`, ['a']),
  v(`{{{{{{a`, ['a'], []),
  v(`\\`, [], []),
  v(`\\'`, [], []),
  v(`\\'4`, [], []),
  v(`{\\rtf1 {\\rtf1 nested}}`, ['nested'], []),
];

const WORDS_FUZZ = [
  'par',
  'pard',
  'plain',
  'b',
  'b0',
  'i',
  'i0',
  'ul',
  'ulnone',
  'strike',
  'strike0',
  'line',
  'tab',
  'sect',
  'page',
  'cell',
  'row',
  'ls1',
  'ls2',
  'ls999999',
  'ilvl1',
  'ilvl9',
  'li720',
  'li-720',
  's1',
  's2',
  'outlinelevel0',
  'outlinelevel3',
  'outlinelevel9',
  'f1',
  'uc0',
  'uc2',
  'uc99999',
  'ansicpg1251',
  'ansicpg932',
  'deff1',
  'v',
  'v0',
  'field',
  'fldrslt',
  'listtext',
  'pntext',
  'upr',
  'ud',
  'pnlvlblt',
  'pnlvlbody',
  'pndec',
  'pnlvlcont',
  'emdash',
  'rquote',
  'unknownword',
  'abcdefghijklmnopqrstuvwxyzabcdefghij',
];
const HIDDEN_GROUPS = [
  `{\\*\\evil ${s}}`,
  `{\\pict ${s}}`,
  `{\\object{\\*\\objdata ${s}}{\\result ${s}}}`,
  `{\\v ${s}}`,
  `{\\info{\\title ${s}}}`,
  `{\\fonttbl{\\f1\\fcharset204 ${s};}}`,
  `{\\stylesheet{\\s1\\outlinelevel1 heading 1${s};}}`,
  `{\\*\\listtable{\\list{\\listlevel\\levelnfc0{\\leveltext ${s};}}\\listid1}}`,
  `{\\*\\listoverridetable{\\listoverride\\listid1\\ls2}}`,
  `{\\field{\\*\\fldinst HYPERLINK "javascript:${s}"}{\\fldrslt r}}`,
  `{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/a b"}{\\fldrslt link}}`,
  `{\\*\\pn\\pnlvlbody\\pndec{\\pntxta ${s}}}`,
  `{\\upr{${s}}{\\*\\ud{u}}}`,
  `{\\header ${s}}`,
  `{\\pict\\bin3 }}}${s}}`,
];
const TEXTS = ['a', 'b c', ' ', '\\\\', '\\{', '\\}', 'é', '😀', '\t', '<', '&', '"', '\u0000', '\r\n', '\n', ';', '?', '0', '-1'];

/** `count` pieces of hostile RTF: random control words, groups, bytes, Unicode, binary data and hidden destinations. */
export const rtfFuzzCases = (seed: number, count: number): string[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const hex = () =>
    Math.floor(next() * 256)
      .toString(16)
      .padStart(2, next() < 0.1 ? ' ' : '0');
  const token = (): string => {
    const roll = next();
    if (roll < 0.25) return pick(TEXTS);
    if (roll < 0.5) return `\\${pick(WORDS_FUZZ)}${next() < 0.5 ? ' ' : ''}`;
    if (roll < 0.6) return pick(['{', '}', '{', '}', '{\\*', '{\\*\\']);
    if (roll < 0.68) return `\\'${hex()}`;
    if (roll < 0.76) return `\\u${Math.floor((next() - 0.3) * 140000)}${pick(['?', ' ', "\\'e9", '', 'ab'])}`;
    if (roll < 0.8) {
      const length = Math.floor(next() * 6);
      return `\\bin${length} ${Array.from({ length }, () => pick(['{', '}', '\\', 'x', ' '])).join('')}`;
    }
    if (roll < 0.9) return pick(HIDDEN_GROUPS);
    return pick(['\\*', '\\~', '\\_', '\\-', '\\\n', '\\:', "\\'"]);
  };
  return Array.from({ length: count }, () => {
    const length = Math.floor(next() * 40);
    const body = Array.from({ length }, token).join('');
    return next() < 0.9 ? `{\\rtf1\\ansi ${body}}` : body;
  });
};

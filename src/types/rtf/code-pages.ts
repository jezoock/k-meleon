// The code pages of RTF: what the bytes of `\'hh` stand for. RTF says the code page of the document (`\ansicpg1252`, `\mac`)
// and of each font (`\fcharset204`, `\cpg1251`); a byte is read in the code page of the font of the text, else of the
// document. Windows-1252 is a table here, so that it reads the same everywhere; the others are decoded with `TextDecoder`
// where the platform has it, else read as Windows-1252. Pure code, no DOM.

/** Windows-1252 from 0x80 to 0x9f; the five bytes it leaves undefined are `0`, nothing. */
const CP1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

/** The character of a byte of Windows-1252, `''` for the bytes it leaves undefined. */
export const cp1252Char = (byte: number): string => {
  if (byte < 0x80 || byte > 0x9f) return String.fromCharCode(byte);
  const code = CP1252_HIGH[byte - 0x80];
  return code ? String.fromCharCode(code) : '';
};

/** The byte of a character in Windows-1252, for those above ASCII it has; `undefined` for the others. */
export const cp1252Byte = (char: string): number | undefined => {
  const code = char.charCodeAt(0);
  if (char.length !== 1 || code < 0x80) return undefined;
  if (code >= 0xa0 && code <= 0xff) return code;
  const index = CP1252_HIGH.indexOf(code);
  return index >= 0 && code ? 0x80 + index : undefined;
};

/** The code page of a font charset (`\fcharsetN`); `undefined` for those that take the code page of the document. */
export const charsetCodePage = (charset: number): number | undefined =>
  (
    ({
      77: 10000,
      128: 932,
      129: 949,
      134: 936,
      136: 950,
      161: 1253,
      162: 1254,
      163: 1258,
      177: 1255,
      178: 1256,
      186: 1257,
      204: 1251,
      222: 874,
      238: 1250,
    }) as Record<number, number>
  )[charset];

/** The labels of the WHATWG Encoding standard of the code pages it has. */
const LABELS: Readonly<Record<number, string>> = {
  866: 'ibm866',
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  10000: 'macintosh',
  10007: 'x-mac-cyrillic',
  20866: 'koi8-r',
  21866: 'koi8-u',
  28591: 'windows-1252',
  28592: 'iso-8859-2',
  28595: 'iso-8859-5',
  28597: 'iso-8859-7',
  28605: 'iso-8859-15',
  65001: 'utf-8',
};

/** Whether a byte starts a character of two bytes in a code page (the East Asian ones). */
export const isLeadByte = (codePage: number, byte: number): boolean =>
  codePage === 932 ? (byte >= 0x81 && byte <= 0x9f) || (byte >= 0xe0 && byte <= 0xfc) : (codePage === 936 || codePage === 949 || codePage === 950) && byte >= 0x81 && byte <= 0xfe;

const decoders = new Map<number, TextDecoder | null>();

/** The decoder of a code page, `null` where the platform has none (then the bytes are read as Windows-1252). */
const decoderOf = (codePage: number): TextDecoder | null => {
  let decoder = decoders.get(codePage);
  if (decoder === undefined) {
    decoder = null;
    const label = LABELS[codePage];
    if (label && typeof TextDecoder === 'function') {
      try {
        decoder = new TextDecoder(label);
      } catch {
        decoder = null;
      }
    }
    decoders.set(codePage, decoder);
  }
  return decoder;
};

/** The text of bytes in a code page. Never throws: what cannot be decoded is the replacement character of the decoder. */
export const decodeBytes = (bytes: readonly number[], codePage: number): string => {
  const decoder = codePage === 1252 ? null : decoderOf(codePage);
  if (decoder) {
    try {
      return decoder.decode(Uint8Array.from(bytes));
    } catch {
      // Read as Windows-1252 below.
    }
  }
  let text = '';
  for (const byte of bytes) text += cp1252Char(byte);
  return text;
};

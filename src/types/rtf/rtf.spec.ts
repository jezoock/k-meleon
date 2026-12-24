import { describe, expect, it } from 'vitest';
import { br, doc, h, link, ol, p, t, ul } from '../../../test/rtf/fixtures';
import { BUILT_IN_TYPES } from '../../built-in-types';
import { CORE_COMMAND_IDS, createTextTypeRegistry, defineTextType } from '../../core';
import type { KeyBinding, KmDocument, ToolbarItem } from '../../core';
import { checkSchema, checkSyntax, readValue, writeValue } from '../../core/format';
import { html } from '../html';
import { rtf } from './index';
import defaults from './index';
import { headingLevelOfName, hyperlinkOf, markerNumber, readRtf } from './reader';
import { fallbackOf } from './writer';

const read = (value: string) => readValue(rtf, value);
const write = (document: KmDocument) => writeValue(rtf, document);
/** The body of what is written: the paragraphs, without the header and its tables. */
const body = (value: string) => value.slice(value.lastIndexOf('}\n', value.indexOf('\\pard')) + 2, -1);
/** RTF with a header of nothing but its start. */
const rtf1 = (content: string) => `{\\rtf1\\ansi ${content}}`;

describe('the RTF type', () => {
  it('is a module: exported by name and as the default, with its name and MIME type', () => {
    expect(defaults).toBe(rtf);
    expect(rtf).toMatchObject({ name: 'rtf', label: 'RTF', mimeType: 'text/rtf' });
  });

  it('has a valid definition, schema and syntax', () => {
    expect(() => checkSchema(rtf)).not.toThrow();
    expect(() => checkSyntax(rtf)).not.toThrow();
    expect(() => defineTextType(rtf)).not.toThrow();
  });

  it('is one of the built-in types, loaded on demand', async () => {
    const registry = createTextTypeRegistry();
    BUILT_IN_TYPES.forEach(([name, loader]) => registry.register(name, loader));
    expect(await registry.load('rtf')).toBe(rtf);
  });

  it('has the commands of the HTML type for what it has, a command for each button and key, and a label for each node', () => {
    const buttons = (items: readonly ToolbarItem[]): string[] => items.flatMap(entry => (entry === 'separator' ? [] : 'items' in entry ? buttons(entry.items) : [entry.command]));
    const known = new Set<string>([...(rtf.commands ?? []).map(command => command.id), ...CORE_COMMAND_IDS]);
    for (const command of buttons(rtf.toolbar ?? [])) expect(known.has(command), command).toBe(true);
    for (const binding of Object.values(rtf.keymap ?? {}) as KeyBinding[]) expect(known.has(typeof binding === 'string' ? binding : binding.command)).toBe(true);
    const labels: Record<string, string> = rtf.labels;
    for (const spec of [rtf.schema.blocks, rtf.schema.marks, rtf.schema.atoms])
      for (const [name, node] of Object.entries(spec)) expect(labels[(node as { label?: string }).label ?? name], name).toBeTruthy();
    const htmlCommands = new Map((html.commands ?? []).map(command => [command.id, command]));
    for (const command of rtf.commands ?? []) if (command.id !== 'link') expect(command, command.id).toEqual(htmlCommands.get(command.id));
    for (const [key, command] of Object.entries(rtf.keymap ?? {})) expect(html.keymap?.[key as keyof typeof html.keymap], key).toBe(command);
  });

  it('writes text/plain as text, text/html as the rich view, text/rtf as its source, and reads RTF first', () => {
    expect(rtf.clipboard.write).toEqual({ 'text/plain': 'text', 'text/html': 'html', 'text/rtf': 'source' });
    expect(rtf.clipboard.read.map(entry => entry.format)).toEqual(['text/rtf', 'text/html', 'text/plain']);
  });
});

describe('what the RTF type writes', () => {
  it('has a header that word processors read: the code page, a font table, a stylesheet with the heading styles', () => {
    const value = write(doc(p(t('a'))));
    expect(value.startsWith('{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\fonttbl{\\f0\\froman\\fcharset0 Times New Roman;}}\n{\\stylesheet{\\s0\\snext0 Normal;}')).toBe(true);
    for (const level of [1, 2, 3, 4, 5, 6]) expect(value).toContain(`{\\s${level}\\sbasedon0\\snext0\\outlinelevel${level - 1}\\`);
    expect(value).toMatch(/ heading 6;\}\}\n\\pard\\plain a\\par\n\}$/);
    // The list tables only where there are lists.
    expect(value).not.toContain('listtable');
    expect(write(doc(ul([p(t('a'))])))).toContain('{\\*\\listtable\n{\\list\\listtemplateid1{\\listlevel\\levelnfc23');
  });

  it.each([
    ['paragraphs', doc(p(t('one')), p(), p(t('two'))), '\\pard\\plain one\\par\n\\pard\\plain \\par\n\\pard\\plain two\\par\n'],
    [
      'headings, bold in their style',
      doc(h(1, t('A')), h(3, t('B ')), h(6, t('C', 'italic'))),
      '\\pard\\plain\\s1\\outlinelevel0\\sb240\\sa120\\keepn\\b\\fs36 A\\par\n\\pard\\plain\\s3\\outlinelevel2\\sb240\\sa120\\keepn\\b\\fs28 B \\par\n\\pard\\plain\\s6\\outlinelevel5\\sb240\\sa120\\keepn\\b\\fs24 {\\i C}\\par\n',
    ],
    [
      'marks',
      doc(p(t('b', 'bold'), t(' '), t('i', 'italic'), t(' '), t('u', 'underline'), t(' '), t('s', 'strike'), t(' '), t('all', 'bold', 'italic', 'underline', 'strike'))),
      '\\pard\\plain {\\b b} {\\i i} {\\ul u} {\\strike s} {\\b {\\i {\\ul {\\strike all}}}}\\par\n',
    ],
    ['line breaks', doc(p(t('a'), br, t(' b'), br)), '\\pard\\plain a\\line  b\\line \\par\n'],
    [
      'links, as HYPERLINK fields',
      doc(p(t('site', link('https://e.invalid/a?b=1&c=%222%22')), t(' '), t('bold', link('mailto:a@e.invalid'), 'bold'))),
      '\\pard\\plain {\\field{\\*\\fldinst{HYPERLINK "https://e.invalid/a?b=1&c=%222%22"}}{\\fldrslt{site}}} {\\field{\\*\\fldinst{HYPERLINK "mailto:a@e.invalid"}}{\\fldrslt{{\\b bold}}}}\\par\n',
    ],
    ['the characters of the syntax', doc(p(t('a\\b {c} \\par'))), '\\pard\\plain a\\\\b \\{c\\} \\\\par\\par\n'],
    ['a tab', doc(p(t('a\tb'))), '\\pard\\plain a\\tab b\\par\n'],
    [
      'Unicode, with a fallback for old readers',
      doc(p(t('café € œ ő 中 😀'))),
      "\\pard\\plain caf\\u233\\'e9 \\u8364\\'80 \\u339\\'9c \\u337o \\u20013? \\u-10179?\\u-8704?\\par\n",
    ],
    ['text that starts with a space or a digit', doc(p(t(' 1')), h(1, t('2'))), '\\pard\\plain  1\\par\n\\pard\\plain\\s1\\outlinelevel0\\sb240\\sa120\\keepn\\b\\fs36 2\\par\n'],
    [
      'bulleted lists, nested, with their markers',
      doc(ul([p(t('a')), ul([p(t('b'))])], [p(t('c')), p(t('more'))])),
      "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}a\\par\n" +
        '\\pard\\plain\\fi-360\\li1440\\tx1440\\ls2\\ilvl1{\\listtext \\u9702o\\tab}b\\par\n' +
        "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}c\\par\n" +
        '\\pard\\plain\\li720 more\\par\n',
    ],
    [
      'numbered lists, from their start',
      doc(ol(3, [p(t('c'))], [p(t('d'))]), ol(0, [p(t('z'))])),
      '\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext 3.\\tab}c\\par\n\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext 4.\\tab}d\\par\n\\pard\\plain\\fi-360\\li720\\tx720\\ls2\\ilvl0{\\listtext 0.\\tab}z\\par\n',
    ],
  ])('writes %s, and reads them back', (_name, document, written) => {
    const value = write(document);
    expect(body(value)).toBe(written);
    expect(read(value)).toEqual(document);
    expect(write(read(value))).toBe(value);
  });

  it('writes the numbered lists as entries of one list that start at their number, as the bulleted ones of another', () => {
    const value = write(doc(ol(3, [p(t('a'))]), p(t('x')), ol(1, [p(t('b')), ol(7, [p(t('c'))])]), ul([p(t('d'))])));
    expect(value).toContain("{\\list\\listtemplateid2{\\listlevel\\levelnfc0\\levelnfcn0\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1{\\leveltext\\'02\\'00.;}");
    expect(value.match(/\\list\\listtemplateid/g)).toHaveLength(2);
    expect(value).toContain(
      '{\\*\\listoverridetable{\\listoverride\\listid2\\listoverridecount1{\\lfolevel\\listoverridestartat\\levelstartat3}\\ls1}' +
        '{\\listoverride\\listid2\\listoverridecount1{\\lfolevel\\listoverridestartat\\levelstartat1}\\ls2}' +
        '{\\listoverride\\listid2\\listoverridecount2{\\lfolevel}{\\lfolevel\\listoverridestartat\\levelstartat7}\\ls3}' +
        '{\\listoverride\\listid1\\listoverridecount0\\ls4}}',
    );
  });

  it('writes a start out of the bounds of RTF as the nearest it has', () => {
    expect(body(write(doc(ol(-4, [p(t('a'))]))))).toContain('{\\listtext 0.\\tab}');
    expect(body(write(doc(ol(99999, [p(t('a'))]))))).toContain('{\\listtext 32767.\\tab}');
    expect(body(write(doc(ol(1.5, [p(t('a'))]))))).toContain('{\\listtext 1.\\tab}');
  });

  it('writes an item that starts with a list with an empty first paragraph, its marker', () => {
    expect(body(write(doc(ul([p(t('a'))], [ul([p(t('b'))])], [p(t('c'))]))))).toBe(
      "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}a\\par\n" +
        "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}\\par\n" +
        '\\pard\\plain\\fi-360\\li1440\\tx1440\\ls2\\ilvl1{\\listtext \\u9702o\\tab}b\\par\n' +
        "\\pard\\plain\\fi-360\\li720\\tx720\\ls1\\ilvl0{\\listtext \\u8226\\'95\\tab}c\\par\n",
    );
    expect(read(write(doc(ul([p(t('a'))], [ul([p(t('b'))])], [p(t('c'))]))))).toEqual(doc(ul([p(t('a'))], [p(), ul([p(t('b'))])], [p(t('c'))])));
  });

  it('writes a quotation mark of a URL as %22, which ends no field instruction', () => {
    expect(write(doc(p(t('a', link('https://e.invalid/?q="x"')))))).toContain('{HYPERLINK "https://e.invalid/?q=%22x%22"}');
  });

  it('writes bold in a heading as the heading (its style is bold), and an empty document as one paragraph', () => {
    expect(body(write(doc(h(2, t('a', 'bold', 'italic')))))).toBe('\\pard\\plain\\s2\\outlinelevel1\\sb240\\sa120\\keepn\\b\\fs32 {\\i a}\\par\n');
    expect(body(write({ type: 'doc', content: [] }))).toBe('\\pard\\plain \\par\n');
  });

  it('gives each character the fallback of old readers: its byte in Windows-1252, its letter, or a question mark', () => {
    expect(fallbackOf('é')).toBe("\\'e9");
    expect(fallbackOf('€')).toBe("\\'80");
    expect(fallbackOf('ā')).toBe('a');
    expect(fallbackOf('ř')).toBe('r');
    expect(fallbackOf('中')).toBe('?');
    expect(fallbackOf('\u00a0')).toBe("\\'a0");
  });
});

describe('what the RTF type reads', () => {
  it('reads a value that is not RTF as plain text, one paragraph a line, and an empty one as an empty paragraph', () => {
    expect(read('one\r\ntwo\n\nthree {\\b}')).toEqual(doc(p(t('one')), p(t('two')), p(), p(t('three {\\b}'))));
    expect(read('')).toEqual(doc(p()));
    expect(read('{\\rtf1')).toEqual(doc(p()));
    expect(read('\ufeff  {\\rtf1 a}')).toEqual(doc(p(t('a'))));
  });

  it('reads character properties: toggles with 0, group-scoped, reset by \\plain', () => {
    expect(read(rtf1('\\b a\\b0 b{\\i c\\b d}e\\b1 f\\plain g'))).toEqual(
      doc(p(t('a', 'bold'), t('b'), t('c', 'italic'), t('d', 'bold', 'italic'), t('e'), t('f', 'bold'), t('g'))),
    );
    expect(read(rtf1('\\ul a\\ul0 b\\uldb c\\ulnone d\\ulwave e\\ulw0 f\\strike g\\strike0 h\\striked1 i\\striked0 j'))).toEqual(
      doc(p(t('a', 'underline'), t('b'), t('c', 'underline'), t('d'), t('e', 'underline'), t('f'), t('g', 'strike'), t('h'), t('i', 'strike'), t('j'))),
    );
  });

  it('reads paragraph properties: kept from paragraph to paragraph until \\pard', () => {
    expect(read(rtf1('\\outlinelevel1 a\\par b\\par\\pard c\\par'))).toEqual(doc(h(2, t('a')), h(2, t('b')), p(t('c'))));
  });

  it('ends a paragraph at \\par, at a backslash and a line end, and at \\sect, \\page and \\cell when it has text', () => {
    expect(read(rtf1('a\\par\\par b\\\nc\\\r\nd\\sect\\sect e\\page\\page f\\cell\\cell\\row g'))).toEqual(
      doc(p(t('a')), p(), p(t('b')), p(t('c')), p(t('d')), p(t('e')), p(t('f')), p(t('g'))),
    );
    expect(read(rtf1('a\\par '))).toEqual(doc(p(t('a'))));
    expect(read(rtf1('a\\line b\\softline c'))).toEqual(doc(p(t('a'), br, t('b'), br, t('c'))));
  });

  it('reads the characters of control words and symbols', () => {
    expect(read(rtf1('\\\\\\{\\}\\~\\_\\-a\\tab b\\emdash\\endash\\bullet\\lquote\\rquote\\ldblquote\\rdblquote\\emspace\\enspace'))).toEqual(
      doc(p(t('\\{}\u00a0\u2011a\tb—–•‘’“”\u2003\u2002'))),
    );
  });

  it('reads \\uN with its fallback skipped as \\ucN says, in its group, and negative or above the BMP', () => {
    expect(read(rtf1("\\u233\\'e9 \\uc2\\u8364 ab\\uc0\\u8364 ab"))).toEqual(doc(p(t('é €€ab'))));
    expect(read(rtf1('{\\uc2\\u233 ab}\\u233 xy{\\uc3\\u233 a}b'))).toEqual(doc(p(t('ééyéb'))));
    // A fallback ends at a group, and counts a control word or a byte as one character.
    expect(read(rtf1("\\uc4\\u233 a{b}c\\u233\\'e9\\tab xyz"))).toEqual(doc(p(t('ébcéz'))));
    expect(read(rtf1('\\u-3913?\\u-10179?\\u-8704?\\u65535?\\uc0\\u55357\\u56842'))).toEqual(doc(p(t('\uf0b7😀\uffff😊'))));
  });

  it('reads bytes in the code page of the document, of the font, and the East Asian ones of two bytes', () => {
    expect(read(rtf1("caf\\'e9 \\'80\\'93\\'94"))).toEqual(doc(p(t('café €“”'))));
    expect(read("{\\rtf1\\ansi\\ansicpg1251 \\'cf\\'f0\\'e8\\'e2\\'e5\\'f2}")).toEqual(doc(p(t('Привет'))));
    expect(read("{\\rtf1\\mac caf\\'8e}")).toEqual(doc(p(t('café'))));
    expect(read("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}{\\f1\\fcharset204 Arial Cyr;}{\\f2\\fcharset161 Arial Greek;}}\\f1\\'cf\\f2\\'e1\\f0\\'e9}")).toEqual(doc(p(t('Пαé'))));
    expect(read("{\\rtf1\\ansi{\\fonttbl\\f0\\fswiss Helvetica;\\f1\\fcharset128 MS Mincho;}\\f1\\'82\\'a0\\'83A\\'82\\'a2}")).toEqual(doc(p(t('あアい'))));
    expect(read("{\\rtf1\\ansi\\ansicpg936 \\'c4\\'e3\\'ba\\'c3}")).toEqual(doc(p(t('你好'))));
    // A code page that the platform does not decode is read as Windows-1252.
    expect(read("{\\rtf1\\ansi\\ansicpg77777 \\'e9}")).toEqual(doc(p(t('é'))));
  });

  it('reads headings from the outline level of a paragraph or of its style, and from the name of its style', () => {
    const stylesheet =
      '{\\stylesheet{\\s0 Normal;}{\\s1\\outlinelevel0 Title One;}{\\s2 heading 2;}{\\s3 Titre 3,T3;}{\\s4 \\u220?berschrift 4;}{\\s5 Heading 9;}{\\s6\\i heading 1;}{\\*\\cs7 heading 1;}}';
    expect(
      read(
        rtf1(
          `${stylesheet}\\s1 a\\par\\pard\\s2 b\\par\\pard\\s3 c\\par\\pard\\s4 d\\par\\pard\\s5 e\\par\\pard\\s7 f\\par\\pard\\outlinelevel7 g\\par\\pard\\s2\\outlinelevel9 h\\par`,
        ),
      ),
    ).toEqual(doc(h(1, t('a')), h(2, t('b')), h(3, t('c')), h(4, t('d')), h(6, t('e')), p(t('f')), h(6, t('g')), p(t('h'))));
    // The marks of a heading that its style gives (Word repeats them on the text) and bold are the heading's.
    expect(read(rtf1(`${stylesheet}\\s6\\i\\b a {\\ul b}\\par`))).toEqual(doc(h(1, t('a '), t('b', 'underline'))));
  });

  it('reads lists of the list tables, by the format of their level, with their numbers', () => {
    const tables =
      '{\\*\\listtable{\\list{\\listlevel\\levelnfc23}{\\listlevel\\levelnfc0\\levelstartat5}\\listid7}{\\list{\\listlevel\\levelnfc4\\levelstartat2}\\listid8}}' +
      '{\\*\\listoverridetable{\\listoverride\\listid7\\ls1}{\\listoverride\\listid8\\ls2}{\\listoverride\\listid8\\listoverridecount1{\\lfolevel\\listoverridestartat\\levelstartat10}\\ls3}}';
    expect(
      read(
        rtf1(
          `${tables}\\pard\\ls1 a\\par\\pard\\ls1\\ilvl1 b\\par\\pard\\ls1\\ilvl1 c\\par\\pard\\ls1 d\\par\\pard\\ls1\\ilvl1 e\\par\\pard\\ls2 f\\par\\pard x\\par\\pard\\ls2 g\\par\\pard\\ls3 h\\par`,
        ),
      ),
    ).toEqual(doc(ul([p(t('a')), ol(5, [p(t('b'))], [p(t('c'))])], [p(t('d')), ol(5, [p(t('e'))])]), ol(2, [p(t('f'))]), p(t('x')), ol(3, [p(t('g'))]), ol(10, [p(t('h'))])));
  });

  it('reads a list without tables by its markers, and the old numbering of \\pn', () => {
    expect(
      read(rtf1('{\\listtext \\u8226\\tab}a\\par{\\listtext\\tab o\\tab}b\\par\\pard x\\par{\\listtext 4.\\tab}c\\par{\\listtext (5)\\tab}d\\par{\\listtext b)\\tab}e\\par')),
    ).toEqual(doc(ul([p(t('a'))], [p(t('b'))]), p(t('x')), ol(4, [p(t('c'))], [p(t('d'))], [p(t('e'))])));
    expect(
      read(
        rtf1(
          "{\\pntext\\'b7\\tab}{\\*\\pn\\pnlvlblt{\\pntxtb\\'b7}}a\\par b\\par\\pard{\\*\\pn\\pnlvlbody\\pndec\\pnstart3}c\\par d\\par{\\*\\pn\\pnlvlcont}more\\par\\pard{\\*\\pn\\pnlvl2\\pndec}e\\par",
        ),
      ),
    ).toEqual(doc(ul([p(t('a'))], [p(t('b'))]), ol(3, [p(t('c'))], [p(t('d')), p(t('more')), ol(1, [p(t('e'))])])));
  });

  it('nests a level no deeper than one below the list above, and joins an indented paragraph to the item above', () => {
    expect(read(rtf1('\\pard\\ls1\\ilvl3\\li720 a\\par\\pard\\ls1\\ilvl5\\li1440 b\\par\\pard\\li1440 c\\par\\pard\\li720 d\\par\\pard\\li100 e\\par'))).toEqual(
      doc(ul([p(t('a')), ul([p(t('b')), p(t('c'))]), p(t('d'))]), p(t('e'))),
    );
  });

  it('reads a heading in a list as a heading, after the list', () => {
    expect(read(rtf1('\\pard\\ls1 a\\par\\pard\\ls1\\outlinelevel0 b\\par\\pard\\ls1 c\\par'))).toEqual(doc(ul([p(t('a'))]), h(1, t('b')), ul([p(t('c'))])));
  });

  it('reads the result of a field as its text, a HYPERLINK as a link to a safe URL, and never the instruction', () => {
    expect(read(rtf1('{\\field{\\*\\fldinst{HYPERLINK "https://e.invalid/" }}{\\fldrslt{\\ul\\cf2 a}{\\b b}}} {\\field{\\*\\fldinst PAGE}{\\fldrslt 3}}'))).toEqual(
      doc(p(t('a', link('https://e.invalid/')), t('b', link('https://e.invalid/'), 'bold'), t(' 3'))),
    );
    expect(read(rtf1('{\\field{\\*\\fldinst HYPERLINK "javascript:alert(1)"}{\\fldrslt {\\ul\\cs15 x}}}'))).toEqual(doc(p(t('x'))));
    // Underline without a colour or a style, or around the field, is the text's.
    expect(read(rtf1('{\\field{\\*\\fldinst HYPERLINK "#a"}{\\fldrslt {\\ul x}}}{\\ul\\cf1{\\field{\\*\\fldinst HYPERLINK "#a"}{\\fldrslt y}}}'))).toEqual(
      doc(p(t('xy', link('#a'), 'underline'))),
    );
    expect(read(rtf1('{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}}after'))).toEqual(doc(p(t('after'))));
  });

  it('keeps the link of a field around another field, puts a link on one paragraph, and reads the line separator as a line break', () => {
    expect(read(rtf1('{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt a {\\field{\\*\\fldinst PAGEREF x \\\\h}{\\fldrslt 3}} b}}'))).toEqual(
      doc(p(t('a 3 b', link('https://e.invalid/')))),
    );
    expect(read(rtf1('{\\field{\\*\\fldinst HYPERLINK "https://e.invalid/"}{\\fldrslt a\\par b}}'))).toEqual(doc(p(t('a', link('https://e.invalid/'))), p(t('b'))));
    expect(read(rtf1('a\\uc0\\u8232 b'))).toEqual(doc(p(t('a'), br, t('b'))));
  });

  it('reads a start of a list table as one RTF can write', () => {
    const tables = '{\\*\\listtable{\\list{\\listlevel\\levelnfc0\\levelstartat999999999}\\listid1}}{\\*\\listoverridetable{\\listoverride\\listid1\\ls1}}';
    expect(read(rtf1(`${tables}\\ls1 a\\par`))).toEqual(doc(ol(32767, [p(t('a'))])));
  });

  it('parses the instruction of a field', () => {
    expect(hyperlinkOf(' HYPERLINK "https://e.invalid/a b" \\o "tip"')).toBe('https://e.invalid/a b');
    expect(hyperlinkOf('HYPERLINK https://e.invalid/')).toBe('https://e.invalid/');
    expect(hyperlinkOf('HYPERLINK \\l "anchor"')).toBe('#anchor');
    expect(hyperlinkOf('HYPERLINK "page.html" \\l "part" \\t "_blank"')).toBe('page.html#part');
    expect(hyperlinkOf('hyperlink "x"')).toBe('x');
    expect(hyperlinkOf('HYPERLINK')).toBeNull();
    expect(hyperlinkOf('PAGE \\* MERGEFORMAT')).toBeNull();
    expect(hyperlinkOf('INCLUDEPICTURE "https://e.invalid/a.png"')).toBeNull();
  });

  it('tells the markers of numbered lists from bullets, and the names of heading styles', () => {
    expect(markerNumber('1.\t')).toEqual({ ordered: true, number: 1 });
    expect(markerNumber('\t12)\t')).toEqual({ ordered: true, number: 12 });
    expect(markerNumber('iv.')).toEqual({ ordered: true });
    expect(markerNumber('o\t')).toEqual({ ordered: false });
    expect(markerNumber('•\t')).toEqual({ ordered: false });
    expect(markerNumber('')).toEqual({ ordered: false });
    for (const name of ['heading 1', 'Heading 1', 'Titre 1', 'Überschrift 1', 'Titolo 1', 'Título 1', 'Kop 1', 'Nagłówek 1', 'Заголовок 1', '見出し 1', 'heading 1,H1'])
      expect(headingLevelOfName(name), name).toBe(1);
    expect(headingLevelOfName('heading 7')).toBe(6);
    for (const name of ['Normal', 'Title', 'heading', 'Heading 10', 'List Paragraph']) expect(headingLevelOfName(name), name).toBeUndefined();
  });

  it('reads a document whose header is out of the document group, or that is not closed', () => {
    expect(readRtf('{\\rtf1 {\\b a}\\par b')).toEqual(doc(p(t('a', 'bold')), p(t('b'))));
    expect(readRtf('{\\rtf1 a}trailing {\\b text}')).toEqual(doc(p(t('a'))));
  });
});

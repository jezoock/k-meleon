// RTF documents in the manner of the word processors that write it (KM-13): Word, LibreOffice, TextEdit (Cocoa), WordPad and
// Google Docs, with what each puts around the content (tables, generators, themes, revision ids, pictures, objects, fields,
// bookmarks). They were written for these tests, after the documented output of each application, not copied from real
// documents. Each comes with the document the RTF type reads from it.

import type { KmDocument, KmMark, KmNode } from '../../src/core';
import { random } from '../helpers/html-safety';

export const doc = (...content: KmNode[]): KmDocument => ({ type: 'doc', content });
export const block = (type: string, content?: KmNode[], attrs?: Record<string, unknown>): KmNode =>
  ({ type, ...(attrs ? { attrs } : {}), ...(content?.length ? { content } : {}) }) as unknown as KmNode;
export const p = (...content: KmNode[]): KmNode => block('paragraph', content);
export const h = (level: number, ...content: KmNode[]): KmNode => block('heading', content, { level });
export const ul = (...items: KmNode[][]): KmNode =>
  block(
    'bulletList',
    items.map(content => block('listItem', content)),
  );
export const ol = (start: number, ...items: KmNode[][]): KmNode =>
  block(
    'orderedList',
    items.map(content => block('listItem', content)),
    { start },
  );
export const t = (text: string, ...marks: (string | KmMark)[]): KmNode =>
  ({ type: 'text', text, ...(marks.length ? { marks: marks.map(mark => (typeof mark === 'string' ? { type: mark } : mark)) } : {}) }) as KmNode;
export const link = (href: string): KmMark => ({ type: 'link', attrs: { href } });
export const br: KmNode = { type: 'hardBreak' } as KmNode;

/** What is never content, put in the places a document hides it: none of these words may be read. */
export const HIDDEN = ['THEMEDATA', 'PICTUREDATA', 'OBJECTDATA', 'FIELDCODE', 'HIDDENTEXT', 'FOOTNOTETEXT', 'HEADERTEXT', 'BOOKMARKNAME', 'DATASTORE', 'INFOTITLE'];

export interface Fixture {
  name: string;
  rtf: string;
  document: KmDocument;
}

const WORD = String.raw`{\rtf1\adeflang1025\ansi\ansicpg1252\uc1\adeff31507\deff0\stshfdbch31505\stshfloch31506\stshfhich31506\stshfbi31507\deflang1033\deflangfe1033\themelang1033\themelangfe0\themelangcs0{\upr{\fonttbl{\f0\fbidi \froman\fcharset0\fprq2{\*\panose 02020603050405020304}Times New Roman;}{\f3\fbidi \froman\fcharset2\fprq2{\*\panose 05050102010706020507}Symbol;}{\f37\fbidi \fswiss\fcharset0\fprq2{\*\panose 020f0502020204030204}Calibri;}}{\*\ud{\fonttbl{\f0\fbidi \froman\fcharset0\fprq2{\*\panose 02020603050405020304}Times New Roman;}{\f3\fbidi \froman\fcharset2\fprq2{\*\panose 05050102010706020507}Symbol;}{\f37\fbidi \fswiss\fcharset0\fprq2{\*\panose 020f0502020204030204}Calibri;}}}}
{\colortbl;\red0\green0\blue0;\red0\green0\blue255;\red5\green99\blue193;}{\*\defchp \fs22\loch\af31506\hich\af31506\dbch\af31505 }{\*\defpap \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 }\noqfpromote
{\stylesheet{\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\f31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 \snext0 \sqformat \spriority0 Normal;}
{\s1\ql \li0\ri0\sb240\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel0\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs32\alang1025 \ltrch\fcs0 \fs32\cf19\lang1033\langfe1033\kerning32\loch\f31502\hich\af31502\dbch\af31501\cgrid\langnp1033\langfenp1033 \sbasedon0 \snext0 \slink15 \sqformat \spriority9 \styrsid1 heading 1;}
{\s2\ql \li0\ri0\sb40\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel1\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs26\alang1025 \ltrch\fcs0 \fs26\cf19\lang1033\langfe1033\loch\f31502\hich\af31502\dbch\af31501\cgrid\langnp1033\langfenp1033 \sbasedon0 \snext0 \slink16 \sunhideused \sqformat \spriority9 heading 2;}
{\*\cs10 \additive \ssemihidden \sunhideused \spriority1 Default Paragraph Font;}{\*\ts11\tsrowd\trftsWidthB3\trpaddl108\trpaddr108\trpaddfl3\trpaddft3\trpaddfb3\trpaddfr3\tblind0\tblindtype3\tsvertalt\tsbrdrt\tsbrdrl\tsbrdrb\tsbrdrr\tsbrdrdgl\tsbrdrdgr\tsbrdrh\tsbrdrv \ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\f31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 \snext11 \ssemihidden \sunhideused Normal Table;}
{\s17\ql \li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin720\itap0\contextualspace \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\f31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 \sbasedon0 \snext17 \sqformat \spriority34 \styrsid2 List Paragraph;}
{\*\cs18 \additive \rtlch\fcs1 \af0 \ltrch\fcs0 \ul\cf2 \sbasedon10 \sunhideused \styrsid3 Hyperlink;}}
{\*\listtable{\list\listtemplateid-1\listhybrid{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\lvltentative\levelspace0\levelindent0{\leveltext\leveltemplateid67698689\'01\u-3913 ?;}{\levelnumbers;}\f3\fbias0 \fi-360\li720\lin720 }{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\lvltentative\levelspace0\levelindent0{\leveltext\leveltemplateid67698691\'01o;}{\levelnumbers;}\f2\fbias0 \fi-360\li1440\lin1440 }{\listname ;}\listid100}
{\list\listtemplateid-2\listhybrid{\listlevel\levelnfc0\levelnfcn0\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelspace0\levelindent0{\leveltext\leveltemplateid67698703\'02\'00.;}{\levelnumbers\'01;}\rtlch\fcs1 \af0 \ltrch\fcs0 \fi-360\li720\lin720 }{\listlevel\levelnfc4\levelnfcn4\leveljc0\leveljcn0\levelfollow0\levelstartat1\lvltentative\levelspace0\levelindent0{\leveltext\leveltemplateid67698713\'02\'01.;}{\levelnumbers\'01;}\rtlch\fcs1 \af0 \ltrch\fcs0 \fi-360\li1440\lin1440 }{\listname ;}\listid200}}
{\*\listoverridetable{\listoverride\listid100\listoverridecount0\ls1}{\listoverride\listid200\listoverridecount0\ls2}}{\*\rsidtbl \rsid1\rsid2\rsid3}{\mmathPr\mmathFont34\mbrkBin0\mbrkBinSub0\msmallFrac0\mdispDef1\mlMargin0\mrMargin0\mdefJc1\mwrapIndent1440\mintLim0\mnaryLim1}{\info{\title INFOTITLE}{\author A. Writer}{\operator A. Writer}{\creatim\yr2024\mo3\dy4\hr10\min12}{\revtim\yr2024\mo3\dy4\hr10\min30}{\version2}{\edmins18}{\nofpages1}{\nofwords40}{\nofchars230}{\vern57441}}{\*\xmlnstbl {\xmlns1 http://schemas.microsoft.com/office/word/2003/wordml}}
\paperw12240\paperh15840\margl1440\margr1440\margt1440\margb1440\gutter0\ltrsect \widowctrl\ftnbj\aenddoc\trackmoves0\trackformatting1\donotembedsysfont1\relyonvml0\donotembedlingdata0\grfdocevents0\validatexml1\showplaceholdtext0\ignoremixedcontent0\saveinvalidxml0\showxmlerrors1\noxlattoyen\expshrtn\noultrlspc\dntblnsbdb\nospaceforul\formshade\horzdoc\dgmargin\dghspace180\dgvspace180\dghorigin1440\dgvorigin1440\dghshow1\dgvshow1\jexpand\viewkind1\viewscale100\pgbrdrhead\pgbrdrfoot\splytwnine\ftnlytwnine\htmautsp\nolnhtadjtbl\useltbaln\alntblind\lytcalctblwd\lyttblrtgr\lnbrkrule\nobrkwrptbl\snaptogridincell\allowfieldendsel\wrppunct\asianbrkrule\rsidroot1\newtblstyruls\nogrowautofit\usenormstyforlist\noindnmbrts\felnbrelev\nocxsptable\indrlsweleven\noafcnsttbl\afelev\utinl\hwelev\spltpgpar\notcvasp\notbrkcnstfrctbl\notvatxbx\krnprsnet\cachedcolbal \nouicompat \fet0{\*\wgrffmtfilter 2450}\nofeaturethrottle1\ilfomacatclnup0\ltrpar \sectd \ltrsect\linex0\endnhere\sectlinegrid360\sectdefaultcl\sftnbj {\header \ltrpar \pard\plain \ltrpar\s15\ql \li0\ri0\widctlpar\tqc\tx4680\tqr\tx9360\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\f31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 HEADERTEXT}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }}{\*\pnseclvl1\pnucrm\pnstart1\pnindent720\pnhang {\pntxta .}}{\*\pnseclvl2\pnucltr\pnstart1\pnindent720\pnhang {\pntxta .}}
\pard\plain \ltrpar\s1\ql \li0\ri0\sb240\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel0\adjustright\rin0\lin0\itap0\pararsid1 \rtlch\fcs1 \af0\afs32\alang1025 \ltrch\fcs0 \fs32\cf19\lang1033\langfe1033\kerning32\loch\af31502\hich\af31502\dbch\af31501\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 The report}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }
\pard\plain \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0\pararsid1 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\af31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Some }{\rtlch\fcs1 \ab\af0 \ltrch\fcs0 \b\insrsid1 bold}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 , }{\rtlch\fcs1 \ai\af0 \ltrch\fcs0 \i\insrsid1 italic}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 , }{\rtlch\fcs1 \af0 \ltrch\fcs0 \ul\insrsid1 underlined}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1  and }{\rtlch\fcs1 \af0 \ltrch\fcs0 \strike\insrsid1 struck}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1  text: caf\'e9, na\u239\'efve, \u8364\'80 5, it\rquote s.}{\*\bkmkstart BOOKMARKNAME}{\*\bkmkend BOOKMARKNAME}{\rtlch\fcs1 \af0 \ltrch\fcs0 {\v HIDDENTEXT}\insrsid1 \par }
\pard \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0\pararsid1 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 See }{\field\fldedit{\*\fldinst {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1  HYPERLINK "https://example.com/report" \\o "FIELDCODE" }{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 {\*\datafield 00d0c9ea79f9bace118c8200aa004ba90b02000000170000000c000000680074007400700073003a002f002f00000000}}}{\fldrslt {\rtlch\fcs1 \af0 \ltrch\fcs0 \cs18\ul\cf2\insrsid1 the report}}}\sectd \ltrsect\linex0\endnhere\sectlinegrid360\sectdefaultcl\sftnbj {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 .{\cs17\super \chftn}{\footnote \ltrpar \pard\plain \ltrpar\s18\ql \li0\ri0\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 {\cs17\super \chftn} FOOTNOTETEXT\par }\par }
{\listtext\pard\plain\ltrpar \s17 \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f3\fs22\insrsid1 \loch\af3\hich\af3\dbch\af0\insrsid1 \'b7\tab}\pard\plain \ltrpar\s17\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\adjustright\rin0\lin720\itap0\pararsid2\contextualspace \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\af31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid2 First point\par }
{\listtext\pard\plain\ltrpar \s17 \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f2\fs22\insrsid2 \loch\af2\hich\af2\dbch\af0\insrsid2 o\tab}\pard \ltrpar\s17\ql \fi-360\li1440\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\ilvl1\adjustright\rin0\lin1440\itap0\pararsid2\contextualspace {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid2 A sub-point\par }
{\listtext\pard\plain\ltrpar \s17 \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \f3\fs22\insrsid1 \loch\af3\hich\af3\dbch\af0\insrsid1 \'b7\tab}\pard \ltrpar\s17\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls1\adjustright\rin0\lin720\itap0\pararsid2\contextualspace {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid2 Second point\par }
{\listtext\pard\plain\ltrpar \s17 \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \fs22\insrsid2 \hich\af31506\dbch\af31505\loch\f31506 1.\tab}\pard \ltrpar\s17\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls2\adjustright\rin0\lin720\itap0\pararsid2\contextualspace {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid2 One\par }
{\listtext\pard\plain\ltrpar \s17 \rtlch\fcs1 \af0\afs22 \ltrch\fcs0 \fs22\insrsid2 \hich\af31506\dbch\af31505\loch\f31506 2.\tab}\pard \ltrpar\s17\ql \fi-360\li720\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\ls2\adjustright\rin0\lin720\itap0\pararsid2\contextualspace {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid2 Two\par }
\pard\plain \ltrpar\s2\ql \li0\ri0\sb40\keepn\widctlpar\wrapdefault\aspalpha\aspnum\faauto\outlinelevel1\adjustright\rin0\lin0\itap0\pararsid1 \rtlch\fcs1 \af0\afs26\alang1025 \ltrch\fcs0 \fs26\cf19\lang1033\langfe1033\loch\af31502\hich\af31502\dbch\af31501\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Figures}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }
\pard\plain \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0\pararsid1 \rtlch\fcs1 \af0\afs22\alang1025 \ltrch\fcs0 \fs22\lang1033\langfe1033\loch\af31506\hich\af31506\dbch\af31505\cgrid\langnp1033\langfenp1033 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 {\*\shppict{\pict{\*\picprop\shplid1025{\sp{\sn shapeType}{\sv 75}}}\picscalex100\picscaley100\piccropl0\piccropr0\piccropt0\piccropb0\picw1000\pich1000\picwgoal567\pichgoal567\pngblip\bliptag1{\*\blipuid 0123456789abcdef}89504e470d0a1a0a5049435455524544415441}}{\nonshppict{\pict\picscalex100\picscaley100\picw1000\pich1000\picwgoal567\pichgoal567\wmetafile8\bliptag1 0100090000035049435455524544415441}}}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1  A picture, then a sheet: }{\object\objemb\objw2000\objh1000{\*\objclass Excel.Sheet.12}{\*\objdata 01050000020000000f00000045786365OBJECTDATA}{\result {\pict\wmetafile8\picw2000\pich1000 0100PICTUREDATA}}}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }
\pard \ltrpar\ql \li0\ri0\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Cell one\cell Cell two\cell }\pard\plain \ltrpar\ql \li0\ri0\widctlpar\intbl\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \trowd \irow0\irowband0\lastrow \ltrrow\ts11\trgaph108\trleft-108\cellx4680\cellx9360\row }
\pard \ltrpar\ql \li0\ri0\sa160\sl259\slmult1\widctlpar\wrapdefault\aspalpha\aspnum\faauto\adjustright\rin0\lin0\itap0\pararsid1 {\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 Last page\page The end.}{\rtlch\fcs1 \af0 \ltrch\fcs0 \insrsid1 \par }{\*\themedata 504b030414000600080000002100THEMEDATA}{\*\colorschememapping 3c3f786d6c2076657273696f6e3d22312e30}{\*\latentstyles\lsdstimax376\lsdlockeddef0\lsdsemihiddendef0{\lsdlockedexcept \lsdqformat1 \lsdpriority0 \lsdlocked0 Normal;}}{\*\datastore 01050000DATASTORE}}`;

const LIBREOFFICE = String.raw`{\rtf1\ansi\deff3\adeflang1025
{\fonttbl{\f0\froman\fprq2\fcharset0 Times New Roman;}{\f1\froman\fprq2\fcharset2 Symbol;}{\f2\fswiss\fprq2\fcharset0 Arial;}{\f3\froman\fprq2\fcharset0 Liberation Serif{\*\falt Times New Roman};}{\f4\fswiss\fprq2\fcharset0 Liberation Sans{\*\falt Arial};}{\f5\fnil\fprq2\fcharset0 OpenSymbol{\*\falt Arial Unicode MS};}}
{\colortbl;\red0\green0\blue0;\red0\green0\blue128;\red128\green128\blue128;}
{\stylesheet{\s0\snext0\hich\af6\langfe2052\dbch\af7\afs24\alang1081\loch\f3\hich\af3\fs24\lang2057 Normal;}
{\s1\sbasedon15\snext16\ilvl0\outlinelevel0\sb240\sa120\keepn\hich\af6\dbch\af7\afs36\ab\loch\f4\fs36\b Heading 1;}
{\s2\sbasedon15\snext16\ilvl1\outlinelevel1\sb200\sa120\keepn\hich\af6\dbch\af7\afs32\ab\loch\f4\fs32\b Heading 2;}
{\s15\sbasedon0\snext16\sb240\sa120\keepn\hich\af6\dbch\af7\afs28\loch\f4\fs28 Heading;}
{\s16\sbasedon0\snext16\sl276\slmult1\sb0\sa140 Text Body;}
{\*\cs17\cf2\ul\ulc0\langfe255\alang255\lang255 Internet Link;}
}{\*\listtable{\list\listtemplateid1
{\listlevel\levelnfc23\leveljc0\levelstartat1\levelfollow0{\leveltext \'01\u8226 ?;}{\levelnumbers;}\f5\fi-360\li720}
{\listlevel\levelnfc23\leveljc0\levelstartat1\levelfollow0{\leveltext \'01\u9702 ?;}{\levelnumbers;}\f5\fi-360\li1080}{\listname ;}\listid1}
{\list\listtemplateid2
{\listlevel\levelnfc0\leveljc0\levelstartat1\levelfollow0{\leveltext \'02\'00.;}{\levelnumbers\'01;}\fi-360\li720}{\listname ;}\listid2}
}{\listoverridetable{\listoverride\listid1\listoverridecount0\ls1}{\listoverride\listid2\listoverridecount0\ls2}}{\*\generator LibreOffice/7.6.4.1$Linux_X86_64 LibreOffice_project/e19e193f88cd6c0525a17fb7a176ed8e6a3e2aa1}{\info{\title INFOTITLE}{\creatim\yr2024\mo3\dy4\hr10\min12}{\revtim\yr2024\mo3\dy4\hr10\min30}{\printim\yr0\mo0\dy0\hr0\min0}}{\*\userprops}\deftab709
\hyphauto1\viewscale100\formshade\nobrkwrptbl\paperh16838\paperw11906\margl1134\margr1134\margt1134\margb1134\sectd\sbknone\sftnnar\saftnnrlc\sectunlocked1\pgwsxn11906\pghsxn16838\marglsxn1134\margrsxn1134\margtsxn1134\margbsxn1134\ftnbj\ftnstart1\ftnrstcont\ftnnar\aenddoc\aftnrstcont\aftnstart1\aftnnrlc
{\*\ftnsep\chftnsep}\pgndec\pard\plain \s1\ilvl0\outlinelevel0\sb240\sa120\keepn\hich\af6\dbch\af7\afs36\ab\loch\f4\fs36\b{\loch
Minutes}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140{\loch
Present: }{\b\loch
Ana}{\loch
 and }{\i\loch
Bo}{\loch
. }{\ul\ulc0\loch
Agreed}{\loch
, }{\strike\loch
postponed}{\loch
, \u8220\'93quoted\u8221\'94 \u8211\'96 \u1055\'3f\u1088\'3f\u1080\'3f\u1074\'3f\u1077\'3f\u1090\'3f.}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140\fi-360\li720\ls1{\listtext\pard\plain \f5 \u8226\'95\tab}{\loch
Coffee}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140\fi-360\li1080\ilvl1\ls1{\listtext\pard\plain \f5 \u9702\'3f\tab}{\loch
With milk}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140\fi-360\li720\ls2{\listtext\pard\plain 1.\tab}{\loch
Budget}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140\fi-360\li720\ls2{\listtext\pard\plain 2.\tab}{\loch
Schedule}{\loch
\line Next week}
\par \pard\plain \s2\ilvl1\outlinelevel1\sb200\sa120\keepn\hich\af6\dbch\af7\afs32\ab\loch\f4\fs32\b{\loch
Links}
\par \pard\plain \s16\sl276\slmult1\sb0\sa140{\field{\*\fldinst HYPERLINK "https://www.libreoffice.org/" }{\fldrslt {\cs17\cf2\ul\ulc0\langfe255\alang255\lang255\loch
LibreOffice}}}{\loch
 site.}
\par }`;

const TEXTEDIT = String.raw`{\rtf1\ansi\ansicpg1252\cocoartf2761
\cocoatextscaling0\cocoaplatform0{\fonttbl\f0\fswiss\fcharset0 Helvetica;\f1\fswiss\fcharset0 Helvetica-Bold;\f2\fswiss\fcharset0 Helvetica-Oblique;
}
{\colortbl;\red255\green255\blue255;\red0\green0\blue233;}
{\*\expandedcolortbl;;\cssrgb\c0\c0\c93333;}
{\*\listtable{\list\listtemplateid1\listhybrid{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelspace360\levelindent0{\*\levelmarker \{disc\}}{\leveltext\leveltemplateid1\'01\uc0\u8226 ;}{\levelnumbers;}\fi-360\li720\lin720 }{\listname ;}\listid1}
{\list\listtemplateid2\listhybrid{\listlevel\levelnfc0\levelnfcn0\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelspace360\levelindent0{\*\levelmarker \{decimal\}.}{\leveltext\leveltemplateid101\'02\'00.;}{\levelnumbers\'01;}\fi-360\li720\lin720 }{\listname ;}\listid2}}
{\*\listoverridetable{\listoverride\listid1\listoverridecount0\ls1}{\listoverride\listid2\listoverridecount0\ls2}}
\paperw11900\paperh16840\margl1440\margr1440\vieww11520\viewh8400\viewkind0
\pard\tx720\tx1440\tx2160\tx2880\tx3600\tx4320\tx5040\tx5760\tx6480\tx7200\tx7920\tx8640\pardirnatural\partightenfactor0

\f0\fs24 \cf0 Groceries for the caf\'e9 \uc0\u9749 \uc0\u8232 this week\
Things to buy, 
\f1\b urgently
\f0\b0  or 
\f2\i later
\f0\i0 :\
\pard\tx220\tx720\pardeftab720\li720\fi-720\pardirnatural\partightenfactor0
\ls1\ilvl0\cf0 {\listtext	\uc0\u8226 	}Milk\
{\listtext	\uc0\u8226 	}Bread\
\pard\tx220\tx720\pardeftab720\li720\fi-720\pardirnatural\partightenfactor0
\ls2\ilvl0\cf0 {\listtext	1.	}Call {\field{\*\fldinst{HYPERLINK "mailto:shop@example.com"}}{\fldrslt \cf2 \ul \ulc2 the shop}}\
{\listtext	2.	}Pay \'80 12 \uc0\u55357 \u56842 \
\pard\tx720\tx1440\tx2160\tx2880\tx3600\tx4320\tx5040\tx5760\tx6480\tx7200\tx7920\tx8640\pardirnatural\partightenfactor0
\cf0 \strike Done\strike0 }`;

const WORDPAD = String.raw`{\rtf1\ansi\ansicpg1252\deff0\nouicompat\deflang1036{\fonttbl{\f0\fnil\fcharset0 Calibri;}{\f1\fnil\fcharset2 Symbol;}{\f2\fnil\fcharset204 Calibri;}}
{\*\generator Riched20 10.0.19041}\viewkind4\uc1 
\pard\sa200\sl276\slmult1\b\f0\fs22\lang12 Liste de courses\b0\par
Pour le d\'eener : \i fromage\i0 , \ul pain\ulnone  et \strike vin\strike0 .\par
{\pntext\f1\'B7\tab}{\*\pn\pnlvlblt\pnf1\pnindent0{\pntxtb\'B7}}\fi-360\li720\sa200\sl276\slmult1 Comt\'e9\par
{\pntext\f1\'B7\tab}Brie\par
\pard\sa200\sl276\slmult1 Ensuite :\par
\pard{\pntext\f0 1.\tab}{\*\pn\pnlvlbody\pnf0\pnindent0\pnstart1\pndec{\pntxta.}}
\fi-360\li720\sa200\sl276\slmult1 Payer\par
{\pntext\f0 2.\tab}Rentrer\par
\pard\sa200\sl276\slmult1\f2\lang1049\'cf\'f0\'e8\'e2\'e5\'f2\f0\lang12\par
}
 `;

const GOOGLE_DOCS = String.raw`{\rtf1\ansi\ansicpg1252\uc0\stshfdbch0\stshfloch0\stshfhich0\stshfbi0\deff0\adeff0{\fonttbl{\f0\froman\fcharset0 Times New Roman;}{\f1\fswiss\fcharset0 Arial;}}{\colortbl;\red255\green255\blue255;\red0\green0\blue0;\red17\green85\blue204;}{\stylesheet{\s0\sqformat\spriority0\ql\widctlpar\li0\ri0\sl276\slmult1\sa0\sb0\fi0\ltrpar Normal;}{\s1\sqformat\spriority0\keepn\outlinelevel0\ql\widctlpar\li0\ri0\sl276\slmult1\sa120\sb400\fi0\ltrpar heading 1;}{\s2\sqformat\spriority0\keepn\outlinelevel1\ql\widctlpar\li0\ri0\sl276\slmult1\sa120\sb360\fi0\ltrpar heading 2;}}{\*\listtable{\list\listtemplateid1\listhybrid{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelindent0{\leveltext\levelnfc23\leveltemplateid1\'01\u9679 ;}{\levelnumbers;}\fi-360\li720\lin720}{\listlevel\levelnfc23\levelnfcn23\leveljc0\leveljcn0\levelfollow0\levelstartat1\levelindent0{\leveltext\levelnfc23\leveltemplateid2\'01\u9675 ;}{\levelnumbers;}\fi-360\li1440\lin1440}{\listname ;}\listid1}{\list\listtemplateid2\listhybrid{\listlevel\levelnfc0\levelnfcn0\leveljc0\leveljcn0\levelfollow0\levelstartat3\levelindent0{\leveltext\levelnfc0\leveltemplateid3\'02\'00.;}{\levelnumbers\'01;}\fi-360\li720\lin720}{\listname ;}\listid2}}{\*\listoverridetable{\listoverride\listid1\listoverridecount0\ls1}{\listoverride\listid2\listoverridecount0\ls2}}\paperw12240\paperh15840\margl1440\margr1440\margt1440\margb1440\viewkind1
\pard\plain\ltrpar\s1\keepn\outlinelevel0\ql\widctlpar\li0\ri0\sl276\slmult1\sa120\sb400\fi0{\f1\fs40\cf2 Project notes\f1\fs40\cf2\par}
\pard\plain\ltrpar\ql\widctlpar\li0\ri0\sl276\slmult1\sa0\sb0\fi0{\f1\fs22\cf2 Written in }{\f1\fs22\b\cf2 one}{\f1\fs22\cf2  sitting, }{\f1\fs22\i\cf2 quickly}{\f1\fs22\cf2 .\f1\fs22\cf2\par}
\pard\plain\ltrpar\ql\widctlpar\li720\ri0\sl276\slmult1\sa0\sb0\fi-360\ls1\ilvl0{\listtext\pard\plain\ltrpar\ql\f1\fs22\cf2 \u9679 \tab}{\f1\fs22\cf2 Draft\f1\fs22\cf2\par}
\pard\plain\ltrpar\ql\widctlpar\li1440\ri0\sl276\slmult1\sa0\sb0\fi-360\ls1\ilvl1{\listtext\pard\plain\ltrpar\ql\f1\fs22\cf2 \u9675 \tab}{\f1\fs22\cf2 Outline\f1\fs22\cf2\par}
\pard\plain\ltrpar\ql\widctlpar\li720\ri0\sl276\slmult1\sa0\sb0\fi-360\ls2\ilvl0{\listtext\pard\plain\ltrpar\ql\f1\fs22\cf2 3.\tab}{\f1\fs22\cf2 Review\f1\fs22\cf2\par}
\pard\plain\ltrpar\s2\keepn\outlinelevel1\ql\widctlpar\li0\ri0\sl276\slmult1\sa120\sb360\fi0{\f1\fs32\cf2 Sources\f1\fs32\cf2\par}
\pard\plain\ltrpar\ql\widctlpar\li0\ri0\sl276\slmult1\sa0\sb0\fi0{\field{\*\fldinst{HYPERLINK "https://docs.example.com/a?b=1&c=2"}}{\fldrslt{\f1\fs22\ul\cf3 the spec}}}{\f1\fs22\cf2 , }{\field{\*\fldinst{HYPERLINK "javascript:alert(1)"}}{\fldrslt{\f1\fs22\ul\cf3 not a link}}}{\f1\fs22\cf2\par}}`;

export const FIXTURES: readonly Fixture[] = [
  {
    name: 'Word',
    rtf: WORD,
    document: doc(
      h(1, t('The report')),
      p(
        t('Some '),
        t('bold', 'bold'),
        t(', '),
        t('italic', 'italic'),
        t(', '),
        t('underlined', 'underline'),
        t(' and '),
        t('struck', 'strike'),
        t(' text: café, naïve, € 5, it’s.'),
      ),
      p(t('See '), t('the report', link('https://example.com/report')), t('.')),
      ul([p(t('First point')), ul([p(t('A sub-point'))])], [p(t('Second point'))]),
      ol(1, [p(t('One'))], [p(t('Two'))]),
      h(2, t('Figures')),
      p(t(' A picture, then a sheet: ')),
      p(t('Cell one')),
      p(t('Cell two')),
      p(t('Last page')),
      p(t('The end.')),
    ),
  },
  {
    name: 'LibreOffice',
    rtf: LIBREOFFICE,
    document: doc(
      h(1, t('Minutes')),
      p(t('Present: '), t('Ana', 'bold'), t(' and '), t('Bo', 'italic'), t('. '), t('Agreed', 'underline'), t(', '), t('postponed', 'strike'), t(', “quoted” – Привет.')),
      ul([p(t('Coffee')), ul([p(t('With milk'))])]),
      ol(1, [p(t('Budget'))], [p(t('Schedule'), br, t('Next week'))]),
      h(2, t('Links')),
      p(t('LibreOffice', link('https://www.libreoffice.org/')), t(' site.')),
    ),
  },
  {
    name: 'TextEdit',
    rtf: TEXTEDIT,
    document: doc(
      p(t('Groceries for the café ☕'), br, t('this week')),
      p(t('Things to buy, '), t('urgently', 'bold'), t(' or '), t('later', 'italic'), t(':')),
      ul([p(t('Milk'))], [p(t('Bread'))]),
      ol(1, [p(t('Call '), t('the shop', link('mailto:shop@example.com')))], [p(t('Pay € 12 😊'))]),
      p(t('Done', 'strike')),
    ),
  },
  {
    name: 'WordPad',
    rtf: WORDPAD,
    document: doc(
      p(t('Liste de courses', 'bold')),
      p(t('Pour le dîner : '), t('fromage', 'italic'), t(', '), t('pain', 'underline'), t(' et '), t('vin', 'strike'), t('.')),
      ul([p(t('Comté'))], [p(t('Brie'))]),
      p(t('Ensuite :')),
      ol(1, [p(t('Payer'))], [p(t('Rentrer'))]),
      p(t('Привет')),
    ),
  },
  {
    name: 'Google Docs',
    rtf: GOOGLE_DOCS,
    document: doc(
      h(1, t('Project notes')),
      p(t('Written in '), t('one', 'bold'), t(' sitting, '), t('quickly', 'italic'), t('.')),
      ul([p(t('Draft')), ul([p(t('Outline'))])]),
      ol(3, [p(t('Review'))]),
      h(2, t('Sources')),
      p(t('the spec', link('https://docs.example.com/a?b=1&c=2')), t(', not a link')),
    ),
  },
];

/** URLs of links of the random documents: short, long, long in Unicode, at the bound of the reader, past it. */
export const LONG_URLS = {
  ascii: `https://e.invalid/${'a'.repeat(4100)}`,
  cyrillic: `https://e.invalid/${'я'.repeat(650)}`,
  bound: `https://e.invalid/?${'s'.repeat(8192 - 19)}`,
  past: `https://e.invalid/?${'s'.repeat(8192 - 18)}`,
};

/**
 * Random documents of the schema, as an editor could make them, with what is hard to write: long URLs, controls and line ends
 * in text, items that start with a list, headings in lists.
 */
export const rtfDocuments = (seed: number, count: number): KmDocument[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const times = <T>(max: number, make: () => T): T[] => Array.from({ length: 1 + Math.floor(next() * max) }, make);
  const marks: KmMark[] = [
    { type: 'bold' },
    { type: 'italic' },
    { type: 'underline' },
    { type: 'strike' },
    link('https://e.invalid/a?b&c'),
    link('a b{}\\é'),
    link('#part'),
    ...Object.values(LONG_URLS).map(link),
  ];
  const words = [
    'a',
    'b c',
    ' ',
    '\\',
    '{',
    '}',
    '\\par',
    '\\b ',
    '\t',
    'é',
    '€',
    '中',
    '𝒳',
    '"',
    '?',
    '0',
    '-1',
    ';',
    '\u00a0',
    '\u2011',
    '\u0000',
    '\u0007x',
    '\u007f',
    '\u0085',
    '\u2028',
    '\ud800',
  ];
  const inline = (heading: boolean): KmNode[] =>
    times(6, () => {
      const chosen = marks
        .filter(mark => next() < 0.12 && !(heading && mark.type === 'bold'))
        .filter((mark, index, all) => all.findIndex(other => other.type === mark.type) === index);
      if (next() < 0.08) return { ...br, ...(chosen.length ? { marks: chosen } : {}) } as KmNode;
      return t(pick(words), ...chosen);
    });
  const some = (depth: number, inList: boolean): KmNode => {
    const roll = next();
    if (depth < 4 && roll < 0.3) {
      const type = next() < 0.5 ? 'bulletList' : 'orderedList';
      return block(
        type,
        times(3, () => {
          // An item starts with a paragraph, else with a list or a heading.
          const first = next() < 0.85 ? block('paragraph', inline(false)) : some(depth + 1, true);
          return block('listItem', [first, ...(next() < 0.4 ? times(2, () => some(depth + 1, true)) : [])]);
        }),
        type === 'orderedList' ? { start: Math.floor(next() * 4) } : undefined,
      );
    }
    if ((depth === 0 || (inList && next() < 0.2)) && roll < 0.45) return block('heading', inline(true), { level: 1 + Math.floor(next() * 6) });
    return block('paragraph', next() < 0.1 ? [] : inline(false));
  };
  return Array.from({ length: count }, () => doc(...times(5, () => some(0, false))));
};

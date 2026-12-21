// Printing a screenplay (`TextType.print`): the pages of the paginator (paginate.ts) as the lines of a print layout, and the
// stylesheet of the paper. Every position is in the text of the lines (spaces) or in the stylesheet: no inline style.

import type { PaperSize, PrintLine, Printer } from '../../core';
import { paginateScreenplay } from './paginate';
import type { PageLine, PageRun, SceneNumbers } from './paginate';

const PAPERS: Readonly<Record<PaperSize, { size: string; width: string; height: string }>> = {
  letter: { size: 'letter', width: '8.5in', height: '11in' },
  a4: { size: 'A4', width: '210mm', height: '297mm' },
};

/** The stylesheet of the pages: Courier 12 pt (10 characters and 6 lines per inch), margins of 1.5 in left and 1 in top. */
const stylesheet = (paper: PaperSize): string => {
  const { size, width, height } = PAPERS[paper];
  return `@page { size: ${size}; margin: 0; }
.km-print__page { box-sizing: border-box; position: relative; inline-size: ${width}; block-size: ${height}; margin: 0; padding: 1in 0 0 1.5in; overflow: hidden; break-after: page; break-inside: avoid; background: #fff; color: #000; direction: ltr; text-align: left; text-transform: none; letter-spacing: 0; word-spacing: 0; text-indent: 0; font: normal 400 12pt / 12pt var(--km-screenplay-font, 'Courier Prime', 'Courier New', courier, monospace); font-kerning: none; font-variant-ligatures: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.km-print__page:last-child { break-after: auto; }
.km-print__header { position: absolute; top: 0.5in; left: 1.5in; inline-size: 60ch; block-size: 12pt; text-align: right; white-space: pre; }
.km-print__line { position: relative; inline-size: 60ch; block-size: 12pt; white-space: pre; }
.km-print__start { position: absolute; top: 0; right: 100%; margin-right: 2ch; }
.km-print__end { position: absolute; top: 0; left: 100%; margin-left: 2ch; }
.km-print__bold { font-weight: 700; }
.km-print__italic { font-style: italic; }
.km-print__underline { text-decoration: underline; }
`;
};

const classOf = ({ bold, italic, underline }: PageRun): string =>
  [bold && 'km-print__bold', italic && 'km-print__italic', underline && 'km-print__underline'].filter(Boolean).join(' ');

const lineOf = ({ runs, number }: PageLine): PrintLine => ({
  runs: runs.map(run => {
    const className = classOf(run);
    return className ? { text: run.text, class: className } : { text: run.text };
  }),
  ...(number ? { start: number, end: number } : {}),
});

const SCENE_NUMBERS: readonly SceneNumbers[] = ['keep', 'auto', 'none'];

/** The print layout of a screenplay: its pages on A4 or US Letter. The options: `ScreenplayPrintOptions`. */
export const printScreenplay: Printer = (document, options, context) => {
  const paper: PaperSize = options.paper === 'a4' ? 'a4' : 'letter';
  const pages = paginateScreenplay(document, {
    paper,
    sceneNumbers: SCENE_NUMBERS.find(mode => mode === options.sceneNumbers) ?? 'keep',
    continued: options.continued === true,
    moreLabel: context.label('more'),
    continuedLabel: context.label('continued'),
  });
  return {
    paper,
    className: 'km-print--screenplay',
    css: stylesheet(paper),
    pages: pages.map(page => ({
      lines: page.lines.map(lineOf),
      ...(page.title ? { class: 'km-print__page--title' } : {}),
      ...(page.header ? { header: page.header } : {}),
    })),
  };
};

// The printing of `<km-editor>`: the pages a text type lays out (`PrintLayout`) as elements, and the job that prints them. Text
// is set as text (never parsed as HTML), styles come from classes and a constructed stylesheet, which a Content Security
// Policy without 'unsafe-inline' allows; no event handler is put on an element.

import type { PrintLayout } from '../../core';

/** The pages as elements: `div.km-print > section.km-print__page > div.km-print__line > span`. */
export const renderPrint = (document: Document, layout: PrintLayout): DocumentFragment => {
  const element = (tag: string, className: string, text?: string): HTMLElement => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const classes = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ');

  const container = element('div', classes('km-print', `km-print--${layout.paper}`, layout.className));
  for (const page of layout.pages) {
    const section = element('section', classes('km-print__page', page.class));
    if (page.header !== undefined) section.appendChild(element('div', 'km-print__header', page.header));
    for (const line of page.lines) {
      const row = element('div', classes('km-print__line', line.class));
      if (line.start !== undefined) row.appendChild(element('span', 'km-print__start', line.start));
      for (const run of line.runs) row.appendChild(run.class ? element('span', run.class, run.text) : document.createTextNode(run.text));
      if (line.end !== undefined) row.appendChild(element('span', 'km-print__end', line.end));
      section.appendChild(row);
    }
    container.appendChild(section);
  }
  const fragment = document.createDocumentFragment();
  fragment.appendChild(container);
  return fragment;
};

/** The class of the container of a print job: out of sight on screen, the only thing printed. */
const JOB_CLASS = 'km-print--job';

const JOB_CSS = `@media screen { .${JOB_CLASS} { position: fixed; top: 0; left: -200vw; visibility: hidden; } }
@media print { html, body { display: block !important; position: static !important; inline-size: auto !important; block-size: auto !important; min-inline-size: 0 !important; min-block-size: 0 !important; max-inline-size: none !important; max-block-size: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: visible !important; background: #fff !important; transform: none !important; columns: auto !important; } body > :not(.${JOB_CLASS}) { display: none !important; } body::before, body::after { content: none !important; } }
`;

/** The faces of Courier a page may need, to load them before it is printed (a font in a hidden element is not). */
const FACES = ['', 'italic ', 'bold ', 'italic bold '];

/** The job whose pages are in a document: one at a time, so that two never print together. */
const jobs = new WeakMap<Document, PrintJob>();

/** What shows that the print dialog is gone where `afterprint` did not fire: the dialog takes all input while it is open. */
const INPUT_EVENTS = ['pointerdown', 'keydown'] as const;

/** A print job of one editor: its pages in the page, until they are printed. */
export class PrintJob {
  private container: HTMLElement | undefined;
  private sheet: CSSStyleSheet | undefined;
  private media: MediaQueryList | undefined;

  /**
   * Puts the pages in the document and opens the print dialog of the browser. A job pending in the document, of this editor or
   * another, is ended first. The pages are taken out when the dialog is closed (`afterprint`); where the browser does not say,
   * when the print media goes, or at the next press or key after `print()` returned (`Ctrl+P` then prints the page).
   * `variables`: the custom properties of the editor the pages keep (its font). `false` when the job was ended before the
   * dialog opened.
   */
  async print(document: Document, fragment: DocumentFragment, css: string, variables: Readonly<Record<string, string>>): Promise<boolean> {
    jobs.get(document)?.end();
    jobs.set(document, this);
    this.end();
    const window = document.defaultView as Window & typeof globalThis;
    const container = fragment.firstElementChild as HTMLElement;
    container.classList.add(JOB_CLASS);
    container.setAttribute('aria-hidden', 'true');
    for (const [name, value] of Object.entries(variables)) if (value) container.style.setProperty(name, value);
    const sheet = new window.CSSStyleSheet();
    sheet.replaceSync(css + JOB_CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    this.container = container;
    this.sheet = sheet;
    document.body.appendChild(container);
    window.addEventListener('afterprint', this.afterPrint);
    await Promise.all(FACES.map(face => document.fonts?.load(`${face}12pt 'Courier Prime'`).catch(() => [])));
    // Another job, or the editor gone, may have ended this one meanwhile.
    if (this.container !== container) return false;
    window.print();
    // Still there: `afterprint` has not fired (yet: `print()` does not block on every browser).
    if (this.container === container) {
      this.media = window.matchMedia('print');
      this.media.addEventListener('change', this.mediaChanged);
      for (const type of INPUT_EVENTS) window.addEventListener(type, this.afterPrint, true);
    }
    return true;
  }

  /** Takes the pages and their stylesheet out. */
  end(): void {
    const { container, sheet } = this;
    if (!container) return;
    this.container = this.sheet = undefined;
    const document = container.ownerDocument;
    const window = document.defaultView;
    window?.removeEventListener('afterprint', this.afterPrint);
    for (const type of INPUT_EVENTS) window?.removeEventListener(type, this.afterPrint, true);
    this.media?.removeEventListener('change', this.mediaChanged);
    this.media = undefined;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(entry => entry !== sheet);
    container.remove();
  }

  private afterPrint = () => this.end();

  private mediaChanged = (event: MediaQueryListEvent) => {
    if (!event.matches) this.end();
  };
}

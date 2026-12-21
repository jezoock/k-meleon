// Printing a text type (docs/adr/0003-text-type-contract.md, amendment of KM-21): a type that can be printed gives pages of
// lines as data (`TextType.print`), with the stylesheet that lays them out; `<km-editor>` makes elements of them (text nodes
// only, classes and no inline style) and prints them. Plain data, without the DOM.

import type { JsonValue, KmDocument } from './document';
import type { LabelKey } from './schema';

/** The paper of a printed page. */
export type PaperSize = 'a4' | 'letter';

/** The options of `print()` and `printLayout()`: the paper, and the options of the type (screenplay: `sceneNumbers`, `continued`). */
export interface PrintOptions {
  /** Default: the type's choice (screenplay: `letter`). */
  paper?: PaperSize;
  [option: string]: JsonValue | undefined;
}

/** A run of text on a line, with its classes. */
export interface PrintRun {
  text: string;
  class?: string;
}

/** A line of a printed page. */
export interface PrintLine {
  runs: readonly PrintRun[];
  class?: string;
  /** A text in the margin before the line, and one after it (scene numbers). */
  start?: string;
  end?: string;
}

/** A printed page. */
export interface PrintPage {
  lines: readonly PrintLine[];
  class?: string;
  /** The running head (the page number). */
  header?: string;
}

/** A document laid out in pages. */
export interface PrintLayout {
  paper: PaperSize;
  /** A class of the container of the pages: the styling hook of the type. */
  className: string;
  /**
   * The stylesheet of the pages, with the `@page` rule of the paper. It uses the classes of the layout and of its elements:
   * `km-print` (the container), `km-print__page`, `km-print__header`, `km-print__line`, `km-print__start`, `km-print__end`.
   */
  css: string;
  pages: readonly PrintPage[];
}

/** What a printer gets besides the document. */
export interface PrintContext {
  /** The text of a label key: the application's (`labels` of the editor), else the type's, else the English standard one. */
  label(key: LabelKey): string;
}

/** Lays a document of a type out in pages (`TextType.print`). */
export type Printer = (document: KmDocument, options: PrintOptions, context: PrintContext) => PrintLayout;

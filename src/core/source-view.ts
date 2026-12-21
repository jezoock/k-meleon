// The source view: the value of the active text type edited as plain text (docs/adr/0002-document-model-and-value.md). It is
// an internal text type of one raw block, so that the engine edits it as it edits any other type (IME, placeholder, focus,
// `readonly`, history, clipboard), and the pure functions that carry the caret from one view to the other. Not registered:
// no editor can be given it as its `type`.

import type { KmDocument } from './document';
import type { TextType } from './text-type';

/** The name of the internal text type of the source view. */
export const SOURCE_TYPE_NAME = 'source';

/** The only block of the source view: the whole text, line ends included. */
export const SOURCE_BLOCK = 'sourceText';

/** Whether the editor can show the source of a type (`TextTypeBase.sourceView`, `true` unless the type says otherwise). */
export const hasSourceView = (type: TextType): boolean => type.sourceView !== false;

const textOfDocument = (document: KmDocument): string =>
  document.content
    .map(block => ((block as { content?: { text?: string }[] }).content ?? []).map(node => node.text ?? '').join(''))
    .join('\n');

/**
 * The text type of the source view: one raw block that holds the value as it is (whitespace and line ends kept, no marks, no
 * input rules, Enter inserts a line end), read and written by a codec that changes nothing. A `\r\n` or `\r` is read as `\n`,
 * as in every text of the editor. The clipboard is plain text only.
 */
export const SOURCE_TYPE: TextType = {
  name: SOURCE_TYPE_NAME,
  label: 'Source',
  schema: {
    content: SOURCE_BLOCK,
    blocks: { [SOURCE_BLOCK]: { code: true, marks: 'none', render: { tag: 'div', class: 'km-editor__source' } } },
  },
  codec: {
    parse: source => {
      const text = source.replace(/\r\n?/g, '\n');
      return { type: 'doc', content: [{ type: SOURCE_BLOCK, ...(text ? { content: [{ type: 'text', text }] } : {}) }] };
    },
    serialize: textOfDocument,
  },
  clipboard: { write: { 'text/plain': 'source' }, read: [{ format: 'text/plain', as: 'source' }] },
  sourceView: false,
};

/** Whether two characters are the same for the matching of the caret: any white space equals any other (a soft break is a space). */
const sameCharacter = (a: string, b: string): boolean => a === b || (/\s/.test(a) && /\s/.test(b));

/**
 * Where a caret goes in the source when it is after `text` in the rich view: the characters of `text` (the text of the rich
 * view, blocks separated by a line end) are looked for in order in the source, which has the same text and the markup around
 * it, and the caret is right after the last one found. A caret at the start of a block (`text` ends with a line end) goes
 * after the blank lines that follow. Nothing before the caret: the start.
 */
export const offsetAfterText = (source: string, text: string): number => {
  let found = 0;
  let end = 0;
  for (let index = 0; index < source.length && found < text.length; index++) {
    if (sameCharacter(source[index], text[found])) {
      found++;
      end = index + 1;
    }
  }
  if (found > 0 && found === text.length && text[found - 1] === '\n') {
    while (end < source.length && /\s/.test(source[end])) end++;
  }
  return end;
};

/**
 * How many characters of `text` (the text of the rich view) the source holds before `offset`: the inverse of `offsetAfterText()`,
 * which tells where to put the caret in the rich view.
 */
export const matchedBefore = (source: string, offset: number, text: string): number => {
  let found = 0;
  const limit = Math.min(Math.max(0, offset), source.length);
  for (let index = 0; index < limit && found < text.length; index++) {
    if (sameCharacter(source[index], text[found])) found++;
  }
  return found;
};

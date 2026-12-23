// What a paste of HTML is cleaned of before ProseMirror reads it with the schema: comments and what is not content, images
// whose source is not safe (their alt text stays), and the markup of word processors that the schema cannot read as it is.
// ProseMirror then reads what the schema has a rule for, drops the other elements but keeps their text, and ignores styles,
// classes and attributes; the styles that mean a mark (`font-weight: 700`) are rules of the schema's marks (src/engine/schema.ts).

import { isSafeUrl } from '../core/url';

/** The elements that are not content: their text is not either. */
const NOT_CONTENT = 'script, style, template, noscript, meta, link, head, title, object, embed, iframe, frame, frameset, svg, math';

/** Word marks the list paragraphs `mso-list: l0 level1 lfo1`, and the bullet or number as text in `mso-list: Ignore`. */
const WORD_LIST = /mso-list\s*:\s*(?!none)/i;

const removeComments = (root: Node, doc: Document) => {
  const walker = doc.createTreeWalker(root, 128 /* NodeFilter.SHOW_COMMENT */);
  const comments: Node[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) comments.push(node);
  comments.forEach(comment => comment.parentNode?.removeChild(comment));
};

/** Word's list paragraphs as lists: consecutive ones form a list (nesting is flattened). */
const wordLists = (doc: Document) => {
  const items = Array.from(doc.body.querySelectorAll<HTMLElement>('p')).filter(paragraph => WORD_LIST.test(paragraph.getAttribute('style') ?? ''));
  let list: HTMLElement | undefined;
  let previous: Element | undefined;
  for (const paragraph of items) {
    const marker = paragraph.querySelector<HTMLElement>('span[style*="mso-list"]');
    const markerText = (marker?.textContent ?? '').replace(/\s|\u00a0/g, '');
    marker?.remove();
    const ordered = /^(\d+|[a-z]|[ivxlc]+)[.)]$/i.test(markerText);
    if (!list || previous?.nextElementSibling !== paragraph || list.localName !== (ordered ? 'ol' : 'ul')) {
      list = doc.createElement(ordered ? 'ol' : 'ul');
      paragraph.before(list);
    }
    const item = doc.createElement('li');
    while (paragraph.firstChild) item.appendChild(paragraph.firstChild);
    list.appendChild(item);
    paragraph.remove();
    previous = list;
  }
};

/** A font weight that is bold. */
const BOLD_WEIGHT = /^(bold(er)?|[5-9]\d{2,})$/;

const unwrap = (element: Element) => element.replaceWith(...Array.from(element.childNodes));

/**
 * The marks that word processors and Google Docs write as styles, as elements: what a text type that reads pasted HTML with
 * its syntax (tags, no styles) can read. `font-weight`, `font-style` and `text-decoration` of a `span` or a `font` become
 * `strong`, `em`, `s` and `u`; a `b` or an `i` that says it is normal is not one (Google Docs wraps a copy in such a `b`).
 */
const stylesAsElements = (doc: Document) => {
  doc.body.querySelectorAll<HTMLElement>('b[style], strong[style]').forEach(element => {
    if (/^(normal|[1-4]00)$/.test(element.style?.fontWeight)) unwrap(element);
  });
  doc.body.querySelectorAll<HTMLElement>('i[style], em[style]').forEach(element => {
    if (element.style?.fontStyle === 'normal') unwrap(element);
  });
  doc.body.querySelectorAll<HTMLElement>('span[style], font[style]').forEach(element => {
    const { fontWeight = '', fontStyle, textDecorationLine, textDecoration } = element.style ?? {};
    const decoration = `${textDecorationLine ?? ''} ${textDecoration ?? ''}`;
    const tags = [
      BOLD_WEIGHT.test(fontWeight) && 'strong',
      fontStyle === 'italic' && 'em',
      decoration.includes('line-through') && 's',
      // A link is underlined as a link, not marked.
      decoration.includes('underline') && !element.closest('a') && 'u',
    ];
    for (const tag of tags) {
      if (!tag) continue;
      const mark = doc.createElement(tag);
      mark.append(...Array.from(element.childNodes));
      element.append(mark);
    }
  });
};

/**
 * The HTML of a paste, cleaned: nothing that is not content, no comments, an image whose `src` is not safe replaced by its alt
 * text, Word's list paragraphs as lists, no line break that the browser adds at the end of a copy. Returns the HTML as it is
 * where there is no `DOMParser` (a test environment without a DOM).
 */
export const cleanPastedHtml = (html: string): string => clean(html);

/** The HTML of a paste for a type that reads it with its syntax: cleaned, and its styles that are marks as elements. */
export const cleanPastedSource = (html: string): string => clean(html, stylesAsElements);

const clean = (html: string, then?: (doc: Document) => void): string => {
  if (typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  removeComments(doc, doc);
  doc.body.querySelectorAll(NOT_CONTENT).forEach(element => element.remove());
  doc.body.querySelectorAll('br.Apple-interchange-newline').forEach(element => element.remove());
  doc.body.querySelectorAll('img').forEach(image => {
    if (isSafeUrl(image.getAttribute('src') ?? '')) return;
    const alt = image.getAttribute('alt');
    if (alt) image.replaceWith(doc.createTextNode(alt));
    else image.remove();
  });
  wordLists(doc);
  then?.(doc);
  return doc.body.innerHTML;
};

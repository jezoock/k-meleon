// Safe rendering: which elements and attributes a `RenderSpec` may produce (docs/adr/0003-text-type-contract.md, amendment
// of KM-11). A pure module, shared by the schema checks (here, in Node) and the engine adapter, which renders.

import { isSafeUrl } from './url';

/** Elements a type may not render, as a static tag: they run code, load documents or take input. */
export const DANGEROUS_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'template',
  'noscript',
  'svg',
  'math',
  'form',
  'input',
  'button',
  'textarea',
  'select',
]);

/** The elements a tag filled from attributes may be (`h{level}`, `{tag}`): formatting and structure. Any other is a `div` or a `span`. */
export const SAFE_TAGS: ReadonlySet<string> = new Set([
  ...['p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hgroup', 'blockquote', 'pre', 'code', 'hr', 'br', 'wbr'],
  ...['ul', 'ol', 'li', 'dl', 'dt', 'dd', 'menu'],
  ...['em', 'strong', 'b', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'small', 'mark', 'abbr', 'cite', 'q', 'kbd', 'samp', 'var', 'dfn', 'time', 'bdi', 'bdo'],
  ...['a', 'img', 'figure', 'figcaption', 'address', 'article', 'section', 'aside', 'header', 'footer', 'main', 'nav', 'details', 'summary'],
  ...['table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'],
]);

/** Whether a tag is a valid lowercase element name. */
export const isTagName = (tag: string): boolean => /^[a-z][a-z0-9-]*$/.test(tag);

/** Whether a tag name is one a type may never render. */
export const isDangerousTag = (tag: string): boolean => DANGEROUS_TAGS.has(tag.trim().toLowerCase());

/** The element a tag filled from attributes renders as: itself when it is valid and safe, else the fallback (`div` or `span`). */
export const safeTag = (tag: string, fallback: 'div' | 'span'): string => (isTagName(tag) && SAFE_TAGS.has(tag) ? tag : fallback);

/** The attributes whose value is a URL: it goes through `isSafeUrl()`. */
export const URL_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'src', 'action', 'cite', 'poster', 'xlink:href']);

/** Whether a template has a placeholder (`{name}`). */
export const hasPlaceholder = (template: string): boolean => /\{[A-Za-z][\w-]*\}/.test(template);

/**
 * Whether a rendered attribute may be set, with its value filled in and whether the template had a placeholder: never an
 * event handler (`on*`), `srcdoc` or `formaction`; URLs only when safe; `style` only when it is static.
 */
export const isSafeRenderedAttribute = (name: string, value: string, fromPlaceholder: boolean): boolean => {
  const lower = name.toLowerCase();
  if (!/^[a-z_:][a-z0-9_:.-]*$/.test(lower)) return false;
  if (lower.startsWith('on') || lower === 'srcdoc' || lower === 'formaction') return false;
  if (URL_ATTRIBUTES.has(lower)) return isSafeUrl(value);
  if (lower === 'style' && fromPlaceholder) return false;
  return true;
};

/** A schema the engine would not render: the reason is in the message, which names the type. */
export class SchemaDefinitionError extends Error {
  constructor(
    readonly textType: string,
    readonly where: string,
    readonly reason: string,
  ) {
    super(`The schema of the text type "${textType}" (${where}) ${reason}`);
    this.name = 'SchemaDefinitionError';
  }
}

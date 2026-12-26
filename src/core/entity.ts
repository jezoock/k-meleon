// Linked entities (docs/adr/0006-plugins-and-entities.md): the standard `entity` atom, a reference to a record of the host
// application (`@Léa` is the user 42). What one may hold is fixed here, for every text type and every reader (the syntax
// engine, the engine adapter, the static HTML, Node), so that an entity written by one k-meleon reads as the same entity in
// any other, with no configuration: a short lowercase `kind`, an `id` of at most 256 code units, a one-line `label` of at
// most 256. In a URL-like syntax (Markdown's `[@Léa](km:user/42)`) the id is percent-encoded, under the `km:` scheme, which
// k-meleon reserves: `isSafeUrl()` keeps refusing it, so that a `km:` URL is never a link.

import type { Attrs, KmDocument, KmNode } from './document';

/** The name of the standard atom. */
export const ENTITY = 'entity';

/** The scheme of the entities written as URLs (`km:user/42`): reserved, never a link. @experimental */
export const ENTITY_SCHEME = 'km';

/**
 * What a `kind` is: a lowercase letter, then up to 31 lowercase letters, digits and `-` (`user`, `tag`, `jira-issue`). The source
 * of a regular expression, not anchored, to put in a pattern: test a whole string with `new RegExp(`^${ENTITY_KIND}$`)`.
 * @experimental
 */
export const ENTITY_KIND = '[a-z][a-z0-9-]{0,31}';

/** The most UTF-16 code units of an `id` (once decoded). @experimental */
export const MAX_ENTITY_ID_LENGTH = 256;
/** The most UTF-16 code units of a `label`. @experimental */
export const MAX_ENTITY_LABEL_LENGTH = 256;

/**
 * The most characters of the text of an element read as a label, before its line ends are collapsed (`normalizeEntity()`): a
 * reader stops collecting the text past it, so that nested elements cost a bounded amount each.
 */
export const MAX_ENTITY_LABEL_SOURCE = 4 * MAX_ENTITY_LABEL_LENGTH;

/** A linked entity, as `getEntities()` and `readEntities()` give it. @experimental */
export interface Entity {
  kind: string;
  id: string;
  label: string;
}

const KIND = new RegExp(`^${ENTITY_KIND}$`);

/** A lone surrogate: a string with one cannot be percent-encoded (it is no UTF-8). */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const LINE_END = /[\n\r\u2028\u2029]/;
/**
 * A control character (C0, DEL): HTML drops a NUL of a document where Markdown keeps `%00`, and none means anything in an id
 * or a label, so an id holds none and a label is read without them.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;
/** The control characters a label is read without: all but the line ends, which become spaces, and the tab, a space too. */
// eslint-disable-next-line no-control-regex
const LABEL_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Why a value is not one of the attribute `name` of an entity, or `undefined` when it is. */
export const entityAttrProblem = (name: string, value: unknown): string | undefined => {
  if (typeof value !== 'string') return 'must be a string';
  switch (name) {
    case 'kind':
      return KIND.test(value) ? undefined : 'must be a lowercase letter, then up to 31 lowercase letters, digits and "-"';
    case 'id':
      if (!value || value.length > MAX_ENTITY_ID_LENGTH) return `must have 1 to ${MAX_ENTITY_ID_LENGTH} characters`;
      if (CONTROL.test(value)) return 'must hold no control character';
      return LONE_SURROGATE.test(value) ? 'must be well-formed text (no lone surrogate)' : undefined;
    case 'label':
      if (!value || value.length > MAX_ENTITY_LABEL_LENGTH) return `must have 1 to ${MAX_ENTITY_LABEL_LENGTH} characters`;
      return LINE_END.test(value) || CONTROL.test(value) || LONE_SURROGATE.test(value) ? 'must be one line of well-formed text, without control characters' : undefined;
    default:
      return undefined;
  }
};

/** A line end, to split a label wrapped by a formatter or in prose. */
const LINE_ENDS = /\r\n?|[\n\u2028\u2029]/;

/**
 * The attributes of an entity as read: in a label, each line end and the white space around it become one space, a tab a space,
 * the other control characters are removed, and the label is trimmed, so that a label wrapped by an HTML formatter or by prose
 * wrapping (`[@Léa\nDupont](km:user/42)`) is the label on one line, and the same in every text type. Other attributes, and
 * attributes that are not strings, are left as they are.
 */
export const normalizeEntity = <T extends Readonly<Record<string, unknown>>>(attrs: T): T => {
  const label = attrs.label;
  if (typeof label !== 'string') return attrs;
  // Line by line, as `trim()` is linear where a pattern of the spaces around a line end would backtrack over long runs of spaces.
  const normal = label
    .replace(LABEL_CONTROLS, '')
    .replace(/\t/g, ' ')
    .split(LINE_ENDS)
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ');
  return normal === label ? attrs : { ...attrs, label: normal };
};

/** Whether attributes are those of a valid entity. */
export const isEntity = (attrs: Attrs | Readonly<Record<string, unknown>> | undefined | null): attrs is Attrs & Entity =>
  !!attrs && ['kind', 'id', 'label'].every(name => entityAttrProblem(name, attrs[name]) === undefined);

/**
 * An id as a URL writes it: UTF-8, percent-encoded but for ASCII letters, digits and `-._~` (`a/b` → `a%2Fb`), so that it holds
 * no `/`, `)`, space or `%` of its own. `null` for text that is no UTF-8 (a lone surrogate).
 */
export const encodeEntityId = (id: string): string | null => {
  if (LONE_SURROGATE.test(id)) return null;
  return encodeURIComponent(id).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
};

/** An id read from a URL: its percent-escapes decoded (either case of hexadecimal digits). `null` for a malformed one. */
export const decodeEntityId = (source: string): string | null => {
  try {
    return decodeURIComponent(source);
  } catch {
    return null;
  }
};

/** The entities of a document, in the order of the text (iteratively: a document may nest deep). */
export const entitiesOf = (document: KmDocument): Entity[] => {
  const found: Entity[] = [];
  const pending: KmNode[] = [...(document.content ?? [])].reverse();
  while (pending.length) {
    const node = pending.pop() as KmNode;
    if (node.type === 'text') continue;
    const { attrs, content } = node as { attrs?: Attrs; content?: readonly KmNode[] };
    if (node.type === ENTITY && isEntity(attrs)) found.push({ kind: attrs.kind, id: attrs.id, label: attrs.label });
    for (let i = (content?.length ?? 0) - 1; i >= 0; i--) pending.push((content as KmNode[])[i]);
  }
  return found;
};

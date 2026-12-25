// Linked entities (docs/adr/0006-plugins-and-entities.md): the standard `entity` atom, a reference to a record of the host
// application (`@Léa` is the user 42). What one may hold is fixed here, for every text type and every reader (the syntax
// engine, the engine adapter, the static HTML, Node), so that an entity written by one k-meleon reads as the same entity in
// any other, with no configuration: a short lowercase `kind`, an `id` of at most 256 code units, a one-line `label` of at
// most 256. In a URL-like syntax (Markdown's `[@Léa](km:user/42)`) the id is percent-encoded, under the `km:` scheme, which
// k-meleon reserves: `isSafeUrl()` keeps refusing it, so that a `km:` URL is never a link.

import type { Attrs, KmDocument, KmNode } from './document';

/** The name of the standard atom. */
export const ENTITY = 'entity';

/** The scheme of the entities written as URLs (`km:user/42`): reserved, never a link. */
export const ENTITY_SCHEME = 'km';

/** What a `kind` is: a lowercase letter, then up to 31 lowercase letters, digits and `-` (`user`, `tag`, `jira-issue`). */
export const ENTITY_KIND = '[a-z][a-z0-9-]{0,31}';

/** The most UTF-16 code units of an `id` (once decoded), and of a `label`. */
export const MAX_ENTITY_ID_LENGTH = 256;
export const MAX_ENTITY_LABEL_LENGTH = 256;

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

/** Why a value is not one of the attribute `name` of an entity, or `undefined` when it is. */
export const entityAttrProblem = (name: string, value: unknown): string | undefined => {
  if (typeof value !== 'string') return 'must be a string';
  switch (name) {
    case 'kind':
      return KIND.test(value) ? undefined : 'must be a lowercase letter, then up to 31 lowercase letters, digits and "-"';
    case 'id':
      if (!value || value.length > MAX_ENTITY_ID_LENGTH) return `must have 1 to ${MAX_ENTITY_ID_LENGTH} characters`;
      return LONE_SURROGATE.test(value) ? 'must be well-formed text (no lone surrogate)' : undefined;
    case 'label':
      if (!value || value.length > MAX_ENTITY_LABEL_LENGTH) return `must have 1 to ${MAX_ENTITY_LABEL_LENGTH} characters`;
      return LINE_END.test(value) || LONE_SURROGATE.test(value) ? 'must be one line of well-formed text' : undefined;
    default:
      return undefined;
  }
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

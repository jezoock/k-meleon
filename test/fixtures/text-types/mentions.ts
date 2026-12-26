// Linked entities (V4): Markdown and HTML with the standard `entity` atom, which autocompletion inserts. Each type writes
// it in its syntax: `[@Léa](km:user/42)`, `<span data-km-entity="user" data-id="42">@Léa</span>`. Data only.

import type { AtomSpec, TextType } from '../../../src/core';
import { html } from './html';
import { markdown } from './markdown';

export const entity = {
  attrs: { kind: { type: 'string' }, id: { type: 'string' }, label: { type: 'string' } },
  text: '{label}',
  label: 'entity',
  render: { tag: 'span', class: 'km-entity km-entity--{kind}', attrs: { 'data-km-entity': '{kind}', 'data-id': '{id}' } },
} satisfies AtomSpec;

export const markdownWithMentions = {
  ...markdown,
  name: 'markdown-mentions',
  schema: { ...markdown.schema, atoms: { ...markdown.schema.atoms, entity } },
  labels: { ...markdown.labels, entity: 'Mention' },
  syntax: {
    ...markdown.syntax,
    atoms: [
      // Tried before the link mark; only the reserved `km:` scheme makes entities, so `[site](https://…)` stays a link.
      {
        kind: 'template',
        atom: 'entity',
        template: '[{label}](km:{kind}/{id})',
        patterns: { kind: '[a-z][a-z0-9-]{0,31}', id: '[\\w.~%-]+' },
        percentEncoded: ['id'],
        priority: 2,
      },
      ...markdown.syntax.atoms,
    ],
  },
} satisfies TextType;

export const htmlWithMentions = {
  ...html,
  name: 'html-mentions',
  schema: { ...html.schema, atoms: { ...html.schema.atoms, entity } },
  labels: { ...html.labels, entity: 'Mention' },
  syntax: {
    ...html.syntax,
    atoms: [{ kind: 'tag', atom: 'entity', tag: 'span', attrMap: { kind: 'data-km-entity', id: 'data-id' }, text: 'label' }, ...html.syntax.atoms],
  },
} satisfies TextType;

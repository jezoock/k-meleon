// The entities of a value, without an editor (docs/adr/0006-plugins-and-entities.md): what a host server reads from a value
// it stores, to notify the users a text mentions. Framework-free, so it runs in Node as well as in a page.

import type { Entity } from './entity';
import { entitiesOf } from './entity';
import { readValue } from './format';
import type { TextType } from './text-type';

/**
 * The linked entities of a value of a text type, in the order of the text: `[@Léa](km:user/42)` in Markdown gives
 * `[{ kind: 'user', id: '42', label: '@Léa' }]`. Reading never throws on user input; a type without the `entity` atom (`plain`)
 * has none. `resolveType` finds the types of embedded documents, as the editor's registry does.
 * @experimental
 */
export const readEntities = (type: TextType, value: string, options: { resolveType?: (name: string) => TextType | undefined } = {}): Entity[] =>
  entitiesOf(readValue(type, value, options));

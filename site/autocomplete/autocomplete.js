// The autocompletion page: mentions, tags and pages in an editor, the character names of a screenplay, and the block builder
// with the same plugin. The providers are the ready-made ones of k-meleon/autocomplete (dist/autocomplete/, copied beside the
// site as ../autocomplete-lib/): lists in memory, and a JSON file of this folder. Nothing is asked of another server.

import { characterNames, createAutocomplete, jsonSource, staticSource } from '../autocomplete-lib/index.js';

const file = name => new URL(name, import.meta.url).href;

// Invented people.
const people = staticSource([
  { id: '42', label: 'Léa Martin', description: 'Design', image: file('avatar-lea.svg') },
  { id: '7', label: 'Léon Durand', description: 'Sales', image: file('avatar-leon.svg') },
  { id: '9', label: 'Nora Quinn', description: 'Engineering', image: file('avatar-nora.svg') },
]);
const tags = staticSource(['design', 'launch', 'marketing', 'research', 'roadmap']);
const pages = jsonSource({ url: file('pages.json'), items: 'pages', filter: { anywhere: true } });

/** One plugin, for the editor and for every block of the builder. */
const linked = createAutocomplete({
  triggers: [
    { trigger: '@', kind: 'user', provider: people, label: 'People' },
    { trigger: '#', kind: 'tag', provider: tags, label: 'Tags' },
    { trigger: '[[', close: ']]', kind: 'page', provider: pages, label: 'Pages' },
  ],
});

/** A screenplay: the characters of the script, and one who has not spoken yet. */
const cast = createAutocomplete({ triggers: [characterNames({ names: ['Nora Quinn'] })] });

const NOTES = 'Ask [@Léa Martin](km:user/42) about the [#design](km:tag/design) of ';
const SCRIPT = `INT. CAFE - NIGHT

The machine hisses. JUNE wipes the last cup.

JUNE
We're closed.

MARC (O.S.)
The door wasn't.

JUNE (CONT'D)
Then close it behind you.

She looks up.`;
const PAGE = `<!-- km:heading {"level":2} -->
Minutes
<!-- /km:heading -->
<!-- km:paragraph {"textType":"markdown"} -->
Present: [@Léon Durand](km:user/7). Next step: [Roadmap](km:page/roadmap).
<!-- /km:paragraph -->
<!-- km:paragraph {"textType":"markdown"} -->

<!-- /km:paragraph -->`;

const show = (id, text) => {
  document.getElementById(id).textContent = text;
};
const list = (id, entities) => {
  const items = entities.map(({ kind, id: key, label }) => {
    const item = document.createElement('li');
    item.textContent = `${kind} ${key}: ${label}`;
    return item;
  });
  if (!items.length) items.push(Object.assign(document.createElement('li'), { textContent: 'None yet' }));
  document.getElementById(id).replaceChildren(...items);
};

/** Keeps the panels of an editor or of the builder to its value and, for the two that have entities, to their list. */
const follow = (element, valueId, entitiesId) => {
  const update = async () => {
    show(valueId, element.value);
    if (entitiesId) list(entitiesId, await element.getEntities());
  };
  element.addEventListener('kmInput', update);
  return update;
};

await Promise.all(['km-editor', 'km-block-builder'].map(tag => customElements.whenDefined(tag)));

for (const [id, value, plugin, valueId, entitiesId] of [
  ['notes', NOTES, linked, 'notes-value', 'notes-entities'],
  ['script', SCRIPT, cast, 'script-value'],
  ['page', PAGE, linked, 'page-value', 'page-entities'],
]) {
  const element = document.getElementById(id);
  element.plugins = [plugin];
  element.value = value;
  await follow(element, valueId, entitiesId)();
  element.dataset.ready = 'true';
}

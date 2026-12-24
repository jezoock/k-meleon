// The block builder page: the block types of the page, registered with k-meleon/blocks (dist/blocks/, copied beside the site
// as ../blocks-model/) before the value is set, then one <km-block-builder>, its value and its events. Nothing here is specific
// to k-meleon beyond its properties and events.

import { defineBlockType, getBlockTypeRegistry } from '../blocks-model/index.js';
import fr from '../labels/fr.js';

// The builder brings `paragraph`; KM-33 brings the base blocks. These are the page's own.
const registry = getBlockTypeRegistry();
const types = [
  defineBlockType({ name: 'heading', label: 'Heading', attrs: { level: { type: 'number', default: 2, values: [1, 2, 3] } }, text: { defaultType: 'plain' } }),
  defineBlockType({ name: 'separator', label: 'Separator' }),
  defineBlockType({ name: 'columns', label: 'Columns', groups: ['layout'], container: { types: ['column'], min: 2, max: 3 } }),
  defineBlockType({ name: 'column', label: 'Column', groups: ['layout'], parents: ['columns'], container: { groups: ['content'] } }),
];
for (const type of types) if (!registry.has(type.name)) registry.register(type);

const SAMPLE = `<!-- km:heading {"level":1} -->
A page of blocks
<!-- /km:heading -->
<!-- km:paragraph -->
Each block has its own editor. Select a block to show its toolbar.
<!-- /km:paragraph -->
<!-- km:paragraph {"textType":"markdown"} -->
This one is **Markdown**: a text block can be of any text type.
<!-- /km:paragraph -->
<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph -->
A column.
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:separator /-->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:acme/gallery {"images":3} -->
A block of a type this page does not have: kept as it is.
<!-- /km:acme/gallery -->`;

await customElements.whenDefined('km-block-builder');
const builder = document.getElementById('builder');
const valuePanel = document.getElementById('value');
const log = document.getElementById('log');
const MAX_LOG = 40;

const write = (name, detail) => {
  const item = document.createElement('li');
  const event = document.createElement('span');
  event.className = 'event';
  event.textContent = name;
  item.append(event, ` ${detail}`);
  log.prepend(item);
  while (log.children.length > MAX_LOG) log.lastElementChild.remove();
};
const preview = value => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);

builder.value = SAMPLE;
valuePanel.textContent = SAMPLE;

builder.addEventListener('kmInput', event => {
  if (event.target !== builder) return;
  valuePanel.textContent = event.detail.value;
  write('kmInput', preview(event.detail.value));
});
builder.addEventListener('kmChange', event => write('kmChange', preview(event.detail.value)));
builder.addEventListener('kmError', event => write('kmError', event.detail.code));

document.getElementById('readonly').addEventListener('change', event => {
  builder.readonly = event.target.checked;
});
document.getElementById('french').addEventListener('change', event => {
  builder.labels = event.target.checked ? fr : {};
});

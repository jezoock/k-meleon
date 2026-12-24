// The page script of the block builder: its value. A block type of the page is registered with k-meleon/blocks before the
// value is set; `paragraph` is the builder's own.
import { defineBlockType, getBlockTypeRegistry } from './node_modules/k-meleon/dist/blocks/index.js';

const registry = getBlockTypeRegistry();
if (!registry.has('separator')) registry.register(defineBlockType({ name: 'separator', label: 'Separator' }));

await customElements.whenDefined('km-block-builder');
const builder = document.getElementById('page');
const bound = document.getElementById('bound');

builder.value = '<!-- km:paragraph {"textType":"markdown"} -->\nHello from **plain HTML**\n<!-- /km:paragraph -->\n<!-- km:paragraph -->\nA second block\n<!-- /km:paragraph -->';
bound.textContent = builder.value;

// The value is written when it is read: kmInput carries it.
builder.addEventListener('kmInput', event => {
  if (event.target === builder) bound.textContent = event.detail.value;
});
document.getElementById('form').addEventListener('submit', event => event.preventDefault());

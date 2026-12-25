// The block builder page: one <km-block-builder> with every base block, its value, its events, and the static HTML of its
// value, written by renderBlocksToHtml() of k-meleon/blocks (dist/blocks/, copied beside the site as ../blocks-model/).
// Nothing here is specific to k-meleon beyond its properties, events and that function.

import { renderBlocksToHtml } from '../blocks-model/index.js';
import fr from '../labels/fr.js';
// A block type of the page: the callout of examples/blocks/.
import { calloutLabelsFr } from './types.js';

const SAMPLE = `<!-- km:heading {"level":1} -->
A page of blocks
<!-- /km:heading -->
<!-- km:paragraph -->
Each block has its own editor. Select a block to show its toolbar.
<!-- /km:paragraph -->
<!-- km:paragraph {"textType":"markdown"} -->
This one is **Markdown**: a text block can be of any text type.
<!-- /km:paragraph -->
<!-- km:list -->
<!-- km:list-item -->
Enter makes the next item of a list.
<!-- /km:list-item -->
<!-- km:list-item -->
Enter on an empty one leaves it.
<!-- /km:list-item -->
<!-- /km:list -->
<!-- km:quote {"citation":"The readme"} -->
<!-- km:paragraph -->
A quote holds paragraphs, headings, lists and code.
<!-- /km:paragraph -->
<!-- /km:quote -->
<!-- km:code {"language":"js"} -->
const { html } = await renderBlocksToHtml(builder.value);
<!-- /km:code -->
<!-- km:image {"src":"../assets/favicon.svg","alt":"The mark of k-meleon","caption":"An image, by its address.","width":64,"height":64} /-->
<!-- km:acme/callout {"tone":"warning","title":"A block of this page"} -->
<!-- km:paragraph -->
A callout: its tone and title are in its settings.
<!-- /km:paragraph -->
<!-- /km:acme/callout -->
<!-- km:separator /-->
<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph -->
A column.
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:paragraph -->
Another one.
<!-- /km:paragraph -->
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

const htmlPanel = document.getElementById('html');
const rendered = document.getElementById('rendered');
let writing = 0;
/** The static HTML of the value, and the page it gives: it holds only safe elements, so it can go in the page as it is. */
const show = async value => {
  const number = ++writing;
  const { html } = await renderBlocksToHtml(value);
  if (number !== writing) return;
  htmlPanel.textContent = html;
  rendered.innerHTML = html;
};

builder.value = SAMPLE;
valuePanel.textContent = SAMPLE;
void show(SAMPLE);

builder.addEventListener('kmInput', event => {
  if (event.target !== builder) return;
  valuePanel.textContent = event.detail.value;
  write('kmInput', preview(event.detail.value));
  void show(event.detail.value);
});
builder.addEventListener('kmChange', event => write('kmChange', preview(event.detail.value)));
builder.addEventListener('kmError', event => write('kmError', event.detail.code));

document.getElementById('readonly').addEventListener('change', event => {
  builder.readonly = event.target.checked;
});
document.getElementById('french').addEventListener('change', event => {
  builder.labels = event.target.checked ? { ...fr, ...calloutLabelsFr } : {};
});

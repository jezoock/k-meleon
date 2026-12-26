import { beforeAll, describe, expect, it } from 'vitest';
import { createBlockModel, getBlockTypeRegistry, registerBaseBlockTypes, registerBlockType, renderBlocksToHtml } from 'k-meleon/blocks';
import { callout, calloutLabelsFr } from './callout';

const block = (name: string, content: string, attrs = '') => `<!-- km:${name}${attrs && ` ${attrs}`} -->\n${content}\n<!-- /km:${name} -->`;
const text = block('paragraph', 'Take care.');

beforeAll(() => registerBlockType(callout));

describe('the callout example', () => {
  const model = () => {
    registerBaseBlockTypes(getBlockTypeRegistry());
    return createBlockModel();
  };

  it('is read and written back, with the defaults left out', () => {
    const value = block('acme/callout', text, '{"tone":"danger","title":"Stop"}');
    const { tree, losses } = model().parse(value);
    expect(losses).toEqual([]);
    expect(tree.blocks[0]).toMatchObject({ kind: 'container', attrs: { tone: 'danger', title: 'Stop' } });
    expect(model().serialize(tree)).toBe(value);
  });

  it('starts as an information with one paragraph', () => {
    const created = model().createBlock('acme/callout');
    expect(created.block).toMatchObject({ attrs: { tone: 'info', title: '' }, children: [{ type: 'paragraph' }] });
  });

  it('takes headings and lists, not another callout nor an image', () => {
    const inner = [block('heading', 'h'), block('list', block('list-item', 'i'))].join('\n');
    expect(model().parse(block('acme/callout', inner)).tree.blocks[0]).toMatchObject({ children: [{ kind: 'text' }, { kind: 'container' }] });
    const refused = [block('acme/callout', text), '<!-- km:image /-->'].join('\n');
    expect(model().parse(block('acme/callout', refused)).tree.blocks[0]).toMatchObject({ children: [{ kind: 'opaque' }, { kind: 'opaque' }] });
  });

  it('refuses a tone and a title its attributes do not allow', () => {
    const { tree, losses } = model().parse(block('acme/callout', text, '{"tone":"info onload","title":"a\\nb"}'));
    expect(tree.blocks[0]).toMatchObject({ attrs: { tone: 'info' } });
    expect(losses.map(loss => loss.name)).toEqual(['acme/callout.tone', 'acme/callout.title']);
  });

  it('is written as an aside with its tone and its title, escaped', async () => {
    const value = block('acme/callout', text, '{"tone":"warning","title":"\\u003cb\\u003e & co"}');
    expect(await renderBlocksToHtml(value)).toEqual({
      html: '<aside class="acme-callout acme-callout--warning"><p class="acme-callout__title">&lt;b&gt; &amp; co</p><p class="km-text-plain">Take care.</p></aside>',
      losses: [],
    });
    expect((await renderBlocksToHtml(block('acme/callout', text))).html).toBe('<aside class="acme-callout acme-callout--info"><p class="km-text-plain">Take care.</p></aside>');
  });

  it('has French texts for its label and its attributes', () => {
    const values = callout.attrs.tone.values.map(value => `acme/callout.tone.${value}`);
    expect(Object.keys(calloutLabelsFr)).toEqual(['blockType.acme/callout', ...Object.keys(callout.attrs).map(name => `acme/callout.${name}`), ...values]);
  });
});

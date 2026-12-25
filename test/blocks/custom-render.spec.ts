import { describe, expect, it } from 'vitest';
import { createBlockModel, createBlockTypeRegistry, defineBlockType, registerBaseBlockTypes, renderBlocksToHtml } from '../../src/core/blocks';
import type { BlockHtml, BlockHtmlInput, BlockTree, BlockTypeSpec } from '../../src/core/blocks';
import { markdown } from '../../src/types/markdown';
import { MAX_RENDERED_DEPTH, MAX_RENDERED_NODES, MAX_RENDERED_TEXT } from '../../src/core/blocks/html/custom';
import { expectLinearTimeAsync } from '../helpers/timing';

// `render.html` of a type of a page (docs/adr/0010-custom-block-types.md): whatever a renderer returns goes through the one
// writer, and one that fails does not fail the rendering.

type Render = (block: BlockHtmlInput) => BlockHtml;

const KINDS: Record<string, Partial<BlockTypeSpec>> = {
  container: { container: { types: ['acme/box', 'paragraph'] } },
  text: { text: { defaultType: 'plain' } },
  leaf: {},
};

const registryOf = (kind: keyof typeof KINDS, html: Render, attrs?: BlockTypeSpec['attrs']) =>
  createBlockTypeRegistry([defineBlockType({ name: 'acme/box', label: 'Box', ...KINDS[kind], attrs, render: { html } })]);

const VALUES = {
  container: '<!-- km:acme/box -->\n<!-- km:paragraph -->\nkept\n<!-- /km:paragraph -->\n<!-- /km:acme/box -->',
  text: '<!-- km:acme/box -->\nkept\n<!-- /km:acme/box -->',
  leaf: '<!-- km:acme/box /-->',
};

const render = (kind: keyof typeof VALUES, html: Render) => renderBlocksToHtml(VALUES[kind], { registry: registryOf(kind, html) });

const GENERIC = {
  container: { html: '<div class="km-block-acme-box"><p class="km-text-plain">kept</p></div>', losses: [{ kind: 'block', name: 'acme/box', count: 1, fallback: 'generic' }] },
  text: { html: '<div class="km-block-acme-box"><p class="km-text-plain">kept</p></div>', losses: [{ kind: 'block', name: 'acme/box', count: 1, fallback: 'generic' }] },
  leaf: { html: '', losses: [{ kind: 'block', name: 'acme/box', count: 1 }] },
};

describe('the render.html of a type', () => {
  it('places what a container holds, and the text of a text block as blocks or inline', async () => {
    const wrap: Render = ({ content }) => ({ tag: 'section', attrs: { class: 'box' }, children: [content] });
    expect((await render('container', wrap)).html).toBe('<section class="box"><p class="km-text-plain">kept</p></section>');
    expect((await render('text', wrap)).html).toBe('<section class="box"><p class="km-text-plain">kept</p></section>');
    expect((await render('text', ({ inline }) => ({ tag: 'h3', children: [inline] }))).html).toBe('<h3>kept</h3>');
    expect(await render('leaf', () => [{ tag: 'hr' }, 'a', 2, false, null, undefined])).toEqual({ html: '<hr>a2', losses: [] });
  });

  it('writes the block once, however many places the renderer gives it', async () => {
    const { html } = await render('container', ({ content }) => [content, { tag: 'div', children: [content, content] }]);
    expect(html.match(/kept/g)).toHaveLength(1);
  });

  it('gets the attributes of the type, each checked, also from a tree made by hand', async () => {
    let seen: unknown;
    const registry = registryOf(
      'leaf',
      ({ attrs }) => {
        seen = attrs;
        return { tag: 'a', attrs: { href: String(attrs.url) }, children: ['go'] };
      },
      { url: { type: 'string', format: 'url', default: '/' }, n: { type: 'number', default: 1 } },
    );
    const tree: BlockTree = { blocks: [{ id: 'a', type: 'acme/box', kind: 'leaf', attrs: { url: 'javascript:alert(1)', n: 'x', more: 1 } }] };
    expect((await renderBlocksToHtml(tree, { registry })).html).toBe('<a href="/">go</a>');
    expect(seen).toEqual({ url: '/', n: 1 });
    expect(Object.isFrozen(seen)).toBe(true);
  });

  // What is written, whole: what is not allowed leaves at most its texts, escaped.
  it.each<[string, BlockHtml, string]>([
    ['a script', { tag: 'script', children: ['a < b'] }, 'a &lt; b'],
    ['a style element', { tag: 'style', children: ['*{}'] }, '*{}'],
    ['an iframe', { tag: 'iframe', attrs: { src: '/x', srcdoc: '<script>' } }, ''],
    ['an svg with a handler', { tag: 'svg', attrs: { onload: 'alert(1)' } }, ''],
    ['event handlers', { tag: 'div', attrs: { onclick: 'alert(1)', onerror: 'alert(1)', ONLOAD: 'x' } }, '<div></div>'],
    ['style and id', { tag: 'p', attrs: { 'style': 'position:fixed', 'id': 'x', 'data-x': 'y', 'srcdoc': 'z' } }, '<p></p>'],
    ['a javascript: link', { tag: 'a', attrs: { href: 'JaVaScRiPt:alert(1)' }, children: ['x'] }, '<a>x</a>'],
    ['a data: image', { tag: 'img', attrs: { src: 'data:image/svg+xml,<svg>', alt: 'x' } }, ''],
    [
      'markup in texts and attributes',
      { tag: 'div', attrs: { class: 'a"><script> b', title: '"><script>' }, children: ['<script>alert(1)</script>'] },
      '<div class="b">&lt;script&gt;alert(1)&lt;/script&gt;</div>',
    ],
    ['a tag made of markup', { tag: 'p><script>alert(1)</script', children: ['x'] }, 'x'],
    ['a tag in capitals', { tag: 'SCRIPT', children: ['x'] }, 'x'],
  ])('writes nothing unsafe for %s', async (_what, node, written) => {
    expect(await render('leaf', () => node)).toEqual({ html: written, losses: [] });
  });

  const deep = (levels: number): BlockHtml => {
    let node: BlockHtml = 'x';
    for (let i = 0; i < levels; i++) node = { tag: 'div', children: [node] };
    return node;
  };
  const cycle: { tag: string; children: BlockHtml[] } = { tag: 'div', children: [] };
  cycle.children.push(cycle);
  const trap = {
    get tag(): string {
      throw new Error('trap');
    },
  };

  const failures: [string, () => BlockHtml][] = [
    [
      'throws',
      () => {
        throw new Error('no');
      },
    ],
    ['throws from a getter', () => trap],
    ['returns a promise', () => Promise.resolve('x') as unknown as BlockHtml],
    ['returns true', () => true as unknown as BlockHtml],
    ['returns an object without a tag', () => ({ html: '<p>' }) as unknown as BlockHtml],
    ['nests too deep', () => deep(MAX_RENDERED_DEPTH + 1)],
    ['nests far too deep', () => deep(100_000)],
    [
      'nests too deep with children given alone',
      () => {
        let node: BlockHtml = 'x';
        for (let i = 0; i <= MAX_RENDERED_DEPTH; i++) node = { tag: 'i', children: node as unknown as BlockHtml[] };
        return node;
      },
    ],
    ['holds itself', () => cycle],
    ['returns too many nodes', () => Array.from({ length: MAX_RENDERED_NODES + 1 }, () => 'x')],
    ['returns a huge sparse list', () => new Array<BlockHtml>(1e9)],
    ['returns too much text', () => 'x'.repeat(MAX_RENDERED_TEXT + 1)],
    ['returns too much in attributes', () => Array.from({ length: 20 }, () => ({ tag: 'p', attrs: { title: 'x'.repeat(100_000) } }))],
  ];

  it.each(failures)('draws the block as one without renderers, and reports it, when the renderer %s', async (_what, html) => {
    for (const kind of ['container', 'text', 'leaf'] as const) expect(await render(kind, html), kind).toEqual(GENERIC[kind]);
  });

  it.each<[string, Render]>([
    ['does not place it', () => ({ tag: 'div' })],
    ['places it in a void element', ({ content }) => ({ tag: 'br', children: [content] })],
    ['copies the placeholder', ({ content }) => ({ ...(content as object) }) as unknown as BlockHtml],
    ['returns nothing', () => []],
  ])('never loses what a block holds: a renderer that %s', async (_what, html) => {
    for (const kind of ['container', 'text'] as const) expect(await render(kind, html), kind).toEqual(GENERIC[kind]);
  });

  it('may return nothing for a block that holds nothing', async () => {
    const registry = registryOf('container', ({ content }) => (content ? { tag: 'div', children: [content] } : []));
    expect(await renderBlocksToHtml('<!-- km:acme/box /-->', { registry })).toEqual({ html: '', losses: [] });
  });

  const paragraphs = (count: number) => '<!-- km:paragraph -->\nx\n<!-- /km:paragraph -->\n'.repeat(count);
  const chain = (depth: number, inside: string) => `${'<!-- km:acme/box -->\n'.repeat(depth)}${inside}${'\n<!-- /km:acme/box -->'.repeat(depth)}`;

  // The size of the input grows with `size`: in width, in chains of the full depth, and in depth and width at once, where
  // what a block holds copied again at each level would take the product of the two.
  it.each<[string, Render, (size: number) => string, number]>([
    ['side by side', ({ content }) => ({ tag: 'aside', children: [{ tag: 'p', children: ['t'] }, content] }), size => VALUES.container.repeat(size), 20_000],
    ['nested', ({ content }) => ({ tag: 'aside', children: [content] }), size => chain(1000, paragraphs(1)).repeat(size / 1000), 80_000],
    ['deep around wide, unwrapped', ({ content }) => content, size => chain(size / 100, paragraphs(size)), 80_000],
  ])('renders a value in linear time: %s', { timeout: 60_000 }, async (label, html, value, size) => {
    let calls = 0;
    const registry = registryOf('container', block => (calls++, html(block)));
    // The paragraphs inside must be read as such, not kept as source.
    registerBaseBlockTypes(registry);
    const model = createBlockModel({ registry });
    let written = '';
    await expectLinearTimeAsync(
      count => model.parse(value(count)).tree,
      async tree => (written = (await renderBlocksToHtml(tree, { registry })).html),
      size,
      label,
    );
    expect(calls).toBeGreaterThan(0);
    expect(written).toContain('<p class="km-text-plain">');
  });

  it('writes what a block holds once it has gone up many levels, nothing of it lost', async () => {
    const registry = registryOf('container', ({ content }) => content);
    const { html, losses } = await renderBlocksToHtml(chain(50, paragraphs(3)), { registry });
    expect(html).toBe('<p class="km-text-plain">x</p>'.repeat(3));
    expect(losses).toEqual([]);
  });

  it('writes no class of k-meleon that a renderer gives, and keeps those of what the block holds', async () => {
    const { html } = await render('container', ({ content }) => ({ tag: 'div', attrs: { class: 'km-prompt a --docked ds-x km-block-builder__bar' }, children: [content] }));
    expect(html).toBe('<div class="a"><p class="km-text-plain">kept</p></div>');
  });

  it('tells a loss of the text once when the renderer fails after it placed it', async () => {
    const long = `[${'a`b`'.repeat(1000)}](https://example.com/${'q'.repeat(3000)})`;
    const value = `<!-- km:acme/box {"textType":"markdown"} -->\n${long}\n<!-- /km:acme/box -->`;
    const losses = async (html: Render | undefined) => {
      const registry = createBlockTypeRegistry([defineBlockType({ name: 'acme/box', label: 'Box', text: { defaultType: 'plain' }, ...(html ? { render: { html } } : {}) })]);
      return (await renderBlocksToHtml(value, { registry, textTypes: [markdown] })).losses.filter(loss => loss.kind === 'mark');
    };
    const plain = await losses(undefined);
    expect(plain).toHaveLength(1);
    expect(await losses(({ content }) => [content, 'x'.repeat(MAX_RENDERED_TEXT + 1)])).toEqual(plain);
    expect(await losses(({ inline }) => [inline, 'x'.repeat(MAX_RENDERED_TEXT + 1)])).toEqual(plain);
  });
});

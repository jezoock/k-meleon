// `renderBlocksToHtml()` (KM-33, docs/adr/0009-base-blocks.md): what each base block is written as, and that no value, tree,
// type or text type makes it write more than its allow-list: the source of a block is never markup, every attribute and text
// is escaped, every URL checked, and the time is linear in the size of the content.

import { describe, expect, it } from 'vitest';
import { BASE_BLOCK_TYPES, MAX_DEPTH, createBlockModel, createBlockTypeRegistry, defineBlockType, renderBlocksToHtml } from '../../src/core/blocks';
import type { Block, BlockTree, RenderBlocksOptions } from '../../src/core/blocks';
import { writeHtml, element } from '../../src/core/blocks/html/nodes';
import { createTextTypeRegistry } from '../../src/core/registry';
import { html as htmlType } from '../../src/types/html';
import { markdown } from '../../src/types/markdown';
import { screenplay } from '../../src/types/screenplay';
import { expectLinearTime } from '../helpers/timing';

const registry = createBlockTypeRegistry(BASE_BLOCK_TYPES);
const textTypes = [markdown, htmlType, screenplay];

const open = (name: string, attrs?: object) => `<!-- km:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ''} -->`;
const wrap = (name: string, content: string, attrs?: object) => `${open(name, attrs)}\n${content}\n<!-- /km:${name} -->`;
const p = (content: string, attrs?: object) => wrap('paragraph', content, attrs);
const leaf = (name: string, attrs?: object) => `<!-- km:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ''} /-->`;

const render = (value: string | BlockTree, options: RenderBlocksOptions = {}) => renderBlocksToHtml(value, { registry, textTypes, ...options });
const html = async (value: string | BlockTree, options?: RenderBlocksOptions) => (await render(value, options)).html;

/** Every element and attribute of an output, checked against what may be written at all. */
const ELEMENTS = /^(p|div|span|h[1-6]|blockquote|pre|code|hr|br|ul|ol|li|strong|em|u|s|a|img|figure|figcaption|cite)$/;
const violations = (out: string): string[] => {
  const found: string[] = [];
  // Whatever is not one of these tags, exactly, has its `<` escaped.
  const rest = out.replace(/<\/?([a-z0-9]+)((?: [a-z]+="[^"<>]*")*)>/g, (_, tag: string, attrs: string) => {
    if (!ELEMENTS.test(tag)) found.push(`element ${tag}`);
    for (const [, name, value] of attrs.matchAll(/ ([a-z]+)="([^"]*)"/g)) {
      if (!['class', 'href', 'title', 'src', 'alt', 'width', 'height', 'start'].includes(name)) found.push(`attribute ${name}`);
      if ((name === 'href' || name === 'src') && /^\s*(javascript|vbscript|data|blob):/i.test(value)) found.push(`url ${value}`);
    }
    return '';
  });
  if (/[<>]/.test(rest)) found.push(`stray markup: ${rest.slice(rest.search(/[<>]/), rest.search(/[<>]/) + 40)}`);
  return found;
};

describe('renderBlocksToHtml(): the base blocks', () => {
  it('text blocks through their text type', async () => {
    const value = [
      p('One\ntwo  three'),
      wrap('heading', 'A **bold** [link](https://example.com "t")', { textType: 'markdown' }),
      p('<p><u>x</u> <s>y</s><br><code>z</code></p>', { textType: 'html' }),
    ].join('\n');
    expect(await html(value)).toBe(
      [
        '<p class="km-text-plain">One<br>two  three</p>',
        '<h2>A <strong>bold</strong> <a href="https://example.com" title="t">link</a></h2>',
        '<p><u>x</u> <s>y</s><br><code>z</code></p>',
      ].join('\n'),
    );
  });

  it('marks shared by neighbours are one element', async () => {
    expect(await html(p('**a *b* c**', { textType: 'markdown' }))).toBe('<p><strong>a <em>b</em> c</strong></p>');
  });

  it('the blocks of a text: lists, task items, quotes, code, rules, images', async () => {
    const source = '- [x] a\n- b\n\n3. c\n\n> q\n\n```js\n<a>\n```\n\n---\n\n![alt](/a.png)';
    expect(await html(p(source, { textType: 'markdown' }))).toBe(
      '<ul><li><span class="km-task">\u2611</span> a</li><li>b</li></ul>' +
        '<ol start="3"><li>c</li></ol><blockquote><p>q</p></blockquote><pre><code class="language-js">&lt;a&gt;</code></pre><hr><p><img src="/a.png" alt="alt"></p>',
    );
  });

  it('a screenplay through the render rules of its schema: elements and classes', async () => {
    expect(await html(p('INT. HOUSE - DAY\n\nBOB\nHi', { textType: 'screenplay' }))).toBe(
      '<p class="km-screenplay__scene-heading">INT. HOUSE - DAY</p><p class="km-screenplay__character">BOB</p><p class="km-screenplay__dialogue">Hi</p>',
    );
  });

  it('headings of every level', async () => {
    for (const level of [1, 2, 3, 4, 5, 6]) expect(await html(wrap('heading', 'T', { level }))).toBe(`<h${level}>T</h${level}>`);
  });

  it('a list, ordered or not, with its start', async () => {
    const items = `${wrap('list-item', 'a')}\n${wrap('list-item', '*b*', { textType: 'markdown' })}`;
    expect(await html(wrap('list', items))).toBe('<ul><li>a</li><li><em>b</em></li></ul>');
    expect(await html(wrap('list', items, { ordered: true, start: 4 }))).toBe('<ol start="4"><li>a</li><li><em>b</em></li></ol>');
    expect(await html(wrap('list', items, { ordered: true }))).toBe('<ol><li>a</li><li><em>b</em></li></ol>');
  });

  it('a quote, with and without its citation', async () => {
    expect(await html(wrap('quote', p('q')))).toBe('<blockquote><p class="km-text-plain">q</p></blockquote>');
    expect(await html(wrap('quote', p('q'), { citation: 'Ada' }))).toBe(
      '<figure class="km-quote"><blockquote><p class="km-text-plain">q</p></blockquote><figcaption><cite>Ada</cite></figcaption></figure>',
    );
  });

  it('code as it is written, with its language', async () => {
    expect(await html(wrap('code', '  a < b &&\r\n**c**', { language: 'c++' }))).toBe('<pre><code class="language-c++">  a &lt; b &amp;&amp;\n**c**</code></pre>');
    expect(await html(wrap('code', 'x'))).toBe('<pre><code>x</code></pre>');
  });

  it('a separator, an image, columns', async () => {
    expect(await html(leaf('separator'))).toBe('<hr>');
    expect(await html(leaf('image', { src: '/a.png', alt: 'A', caption: 'C', width: 10, height: 20 }))).toBe(
      '<figure class="km-image"><img src="/a.png" alt="A" width="10" height="20"><figcaption>C</figcaption></figure>',
    );
    expect(await html(leaf('image'))).toBe('');
    const column = (content: string) => wrap('column', content);
    expect(await html(wrap('columns', `${column(p('a'))}\n${column(leaf('separator'))}\n<!-- km:column -->\n<!-- /km:column -->`))).toBe(
      '<div class="km-columns km-columns--3"><div class="km-column"><p class="km-text-plain">a</p></div><div class="km-column"><hr></div><div class="km-column"></div></div>',
    );
  });

  it('empty text blocks are not written', async () => {
    expect(await html([p(''), p('  ', { textType: 'markdown' }), wrap('heading', ''), wrap('code', '')].join('\n'))).toBe('');
    expect(await html('')).toBe('');
  });

  it('takes a value without delimiters, or a tree; refuses anything else', async () => {
    expect(await html('Just text')).toBe('<p class="km-text-plain">Just text</p>');
    const model = createBlockModel({ registry });
    expect(await html(model.parse(wrap('heading', 'T')).tree)).toBe('<h2>T</h2>');
    await expect(renderBlocksToHtml(null as never)).rejects.toThrow(TypeError);
    await expect(renderBlocksToHtml({ blocks: 3 } as never)).rejects.toThrow(TypeError);
  });

  it('reads with the base types where the registry has none, and registers nothing', async () => {
    const empty = createBlockTypeRegistry();
    expect((await renderBlocksToHtml(wrap('heading', 'T'), { registry: empty })).html).toBe('<h2>T</h2>');
    expect(empty.names()).toEqual([]);
  });

  it('a text type from a registry is loaded when needed', async () => {
    const lazy = createTextTypeRegistry();
    lazy.register('markdown', async () => markdown);
    expect((await renderBlocksToHtml(p('**a**', { textType: 'markdown' }), { registry, textTypes: lazy })).html).toBe('<p><strong>a</strong></p>');
  });
});

describe('renderBlocksToHtml(): what it cannot draw', () => {
  const unknown = wrap('acme/gallery', '<script>alert(1)</script><img src=x onerror=alert(1)>');

  it('leaves out an unknown block and reports it; as text when asked, never as markup', async () => {
    const result = await render(`${p('a')}\n${unknown}`);
    expect(result).toEqual({ html: '<p class="km-text-plain">a</p>', losses: [{ kind: 'block', name: 'acme/gallery', count: 1 }] });
    const asText = await render(unknown, { unknown: 'text' });
    expect(asText.html).toBe(
      '<pre class="km-block-unknown"><code>&lt;!-- km:acme/gallery --&gt;\n&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;\n&lt;!-- /km:acme/gallery --&gt;</code></pre>',
    );
    expect(asText.losses).toEqual([{ kind: 'block', name: 'acme/gallery', count: 1, fallback: 'text' }]);
    // Any other value of the option leaves it out.
    expect(await html(unknown, { unknown: 'html' as never })).toBe('');
  });

  it('a block whose text type is not there, or whose source the type cannot take', async () => {
    const value = p('<b>x</b>', { textType: 'markdown' });
    expect(await render(value, { textTypes: [] })).toEqual({ html: '', losses: [{ kind: 'block', name: 'paragraph', count: 1 }] });
    expect(await html(value, { textTypes: [], unknown: 'text' })).toBe('<pre class="km-block-unknown"><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
    const failing = createTextTypeRegistry();
    failing.register('markdown', async () => {
      throw new Error('offline');
    });
    expect((await renderBlocksToHtml(value, { registry, textTypes: failing })).losses).toEqual([{ kind: 'block', name: 'paragraph', count: 1 }]);
    const deep = await render(p('>'.repeat(100_000), { textType: 'markdown' }));
    expect(violations(deep.html)).toEqual([]);
  });

  it('a type of the page: its text or its blocks in an element named after it; a leaf is left out', async () => {
    const own = createBlockTypeRegistry([
      ...BASE_BLOCK_TYPES,
      defineBlockType({ name: 'acme/note', label: 'Note', text: { defaultType: 'plain' } }),
      defineBlockType({ name: 'acme/box', label: 'Box', container: { groups: ['content'] } }),
      defineBlockType({ name: 'acme/pin', label: 'Pin', attrs: { to: { type: 'string', default: '' } } }),
    ]);
    const value = wrap('acme/box', `${wrap('acme/note', 'n')}\n${leaf('acme/pin', { to: '"><script>' })}`);
    const result = await render(value, { registry: own });
    expect(result.html).toBe('<div class="km-block-acme-box"><div class="km-block-acme-note"><p class="km-text-plain">n</p></div></div>');
    expect(result.losses).toEqual([{ kind: 'block', name: 'acme/pin', count: 1 }]);
    expect(violations(await html(value, { registry: own, unknown: 'text' }))).toEqual([]);
  });
});

describe('renderBlocksToHtml(): hostile values', () => {
  const BREAK = '"\'><script>alert(1)</script><img src=x onerror=alert(1)> --> <!-- /km:paragraph -->';
  const URLS = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>', 'blob:https://a/b', 'vbscript:x'];

  it('delimiters and markup inside texts and attributes stay text', async () => {
    const values = [
      p(BREAK),
      p(BREAK, { textType: 'markdown' }),
      p(BREAK, { textType: 'html' }),
      wrap('heading', BREAK),
      wrap('code', BREAK, { language: BREAK }),
      wrap('quote', p(BREAK), { citation: BREAK }),
      leaf('image', { src: '/a.png"><script>', alt: BREAK, caption: BREAK, width: BREAK, height: -1 }),
      wrap('list', wrap('list-item', BREAK), { ordered: BREAK, start: BREAK }),
      `<!-- km:paragraph {"__proto__":{"x":1},"constructor":"<b>"} -->\n${BREAK}\n<!-- /km:paragraph -->`,
      wrap('x"><script>', 'y'),
    ];
    for (const value of values) {
      for (const unknown of ['omit', 'text'] as const) expect(violations(await html(value, { unknown }))).toEqual([]);
    }
  });

  it('writes no unsafe URL, from a block or from a text', async () => {
    for (const url of URLS) {
      const value = [
        leaf('image', { src: url }),
        p(`[a](<${url}>) ![b](<${url}>) <${url}>`, { textType: 'markdown' }),
        p(`<a href="${url}">a</a><img src="${url}" alt="b">`, { textType: 'html' }),
      ].join('\n');
      const out = await html(value);
      expect(violations(out)).toEqual([]);
      expect(out).not.toMatch(/(href|src)=/);
    }
  });

  it('checks a tree made by hand as it checks a value', async () => {
    const image = (attrs: object): Block => ({ id: '1', kind: 'leaf', type: 'image', attrs: attrs as never });
    const blocks: Block[] = [
      image({ src: 'javascript:alert(1)' }),
      image({ src: { toString: () => '/a.png' }, alt: ['<'] }),
      image({ src: '/a.png', alt: { x: 1 }, width: '1" onload="x', height: 1e9 }),
      { id: '2', kind: 'text', type: 'heading', textType: 'plain', value: 'T', attrs: { level: '1><script>' as never } },
      { id: '3', kind: 'text', type: 'code', textType: 'plain', value: 'c', attrs: { language: 'a b"><' } },
      { id: '4', kind: 'container', type: 'x" onclick="a', attrs: {}, children: [image({ src: '/b.png' })] },
    ];
    const out = await html({ blocks });
    expect(violations(out)).toEqual([]);
    expect(out).toBe(
      [
        '<figure class="km-image"><img src="/a.png" alt=""></figure>',
        '<h2>T</h2>',
        '<pre><code>c</code></pre>',
        '<div class="km-block-x-onclick-a"><figure class="km-image"><img src="/b.png" alt=""></figure></div>',
      ].join('\n'),
    );
  });

  it('writes only the elements and attributes of its list, whatever a structure says', () => {
    const out = writeHtml([
      element('script', undefined, ['<a>']),
      element('div', { onclick: 'x', style: 'y', id: 'z', class: 'ok "no <no' }, [element('iframe', { src: '/a' }, ['in'])]),
      element('a', { href: 'javascript:x', title: '"<>\'&\u0000' }, ['\u0000\r']),
      element('img', { src: 'data:x' }),
      element('constructor', undefined, ['c']),
    ]);
    expect(out).toBe('&lt;a&gt;<div class="ok">in</div><a title="&quot;&lt;&gt;&#39;&amp;\ufffd">\ufffd&#13;</a>c');
  });

  it('takes a depth of 1024, and a tree that holds itself', async () => {
    const deep = (depth: number) => `${'<!-- km:quote -->\n'.repeat(depth)}${p('x')}\n${'<!-- /km:quote -->\n'.repeat(depth)}`;
    const group = createBlockTypeRegistry([...BASE_BLOCK_TYPES, defineBlockType({ name: 'group', label: 'Group', container: { groups: ['content'] } })]);
    const value = `${'<!-- km:group -->\n'.repeat(MAX_DEPTH - 1)}${p('x')}\n${'<!-- /km:group -->\n'.repeat(MAX_DEPTH - 1)}`;
    const out = await html(value, { registry: group });
    expect(out.startsWith('<div class="km-block-group">'.repeat(MAX_DEPTH - 1))).toBe(true);
    expect(violations(await html(deep(MAX_DEPTH * 2)))).toEqual([]);
    const cycle = { id: 'c', kind: 'container' as const, type: 'quote', attrs: {}, children: [] as Block[] };
    cycle.children.push(cycle);
    expect((await render({ blocks: [cycle] })).losses).toEqual([{ kind: 'block', name: 'quote', count: 1 }]);
  });

  it('is linear in the number of blocks and in their size', async () => {
    const run = (value: string) => render(value, { unknown: 'text' });
    // The work is synchronous once the types are there; what is awaited is measured around.
    const timed = async (make: (size: number) => string, size: number) => {
      const small = make(size / 4);
      const large = make(size);
      const time = async (value: string) => {
        let best = Infinity;
        for (let i = 0; i < 3; i++) {
          const start = performance.now();
          await run(value);
          best = Math.min(best, performance.now() - start);
        }
        return best;
      };
      const base = Math.max(await time(small), 25);
      expect((await time(large)) / base).toBeLessThan(10);
    };
    await timed(n => `${p('<a>')}\n`.repeat(n), 100_000);
    await timed(n => `${wrap('x', '<a>')}\n`.repeat(n), 100_000);
    await timed(n => p('**a** *b* '.repeat(n), { textType: 'markdown' }), 20_000);
    await timed(n => p('a\n'.repeat(n)), 1_000_000);
    expectLinearTime(
      n => Array.from({ length: n }, (_, i) => element('p', { class: 'a b' }, [`<${i}>`])),
      nodes => writeHtml(nodes),
      400_000,
      'writeHtml',
    );
  }, 60_000);
});

describe('renderBlocksToHtml(): the size of the output', () => {
  // A long address and title, and neighbours that differ in their other marks: one `<a>` around them all, not one each.
  const href = `https://example.com/${'a'.repeat(8000)}`;
  const title = 't'.repeat(8000);
  // Markdown reads a shorter title only.
  const short = 't'.repeat(500);
  const sources: [string, (count: number) => string][] = [
    ['markdown', count => `[${'**a**b'.repeat(count)}](${href} "${short}")`],
    ['html', count => `<a href="${href}" title="${title}">${'<b>a</b><i>b</i>'.repeat(count)}</a>`],
    ['html', count => `<p><a href="${href}" title="${title}">${'a<br>'.repeat(count)}</a></p>`],
  ];

  it('stays in proportion to the input for a long link over mixed marks', async () => {
    for (const [textType, source] of sources) {
      const value = p(source(2000), { textType });
      const out = await html(value);
      expect(out.match(/<a /g), source(1).slice(0, 40)).toHaveLength(1);
      expect(out.length, source(1).slice(0, 40)).toBeLessThan(value.length * 4);
    }
  });

  // Inline code takes no other mark: a link around pieces of code is as many links, each with the whole address.
  it('leaves links out past a bound when inline code cuts one into many', async () => {
    for (const [textType, source] of [
      ['markdown', `[${'a`b`'.repeat(2000)}](${href} "${short}")`],
      ['html', `<a href="${href}">${'a<code>b</code>'.repeat(2000)}</a>`],
    ]) {
      const value = p(source, { textType });
      const { html: out, losses } = await render(value);
      const links = out.match(/<a /g)?.length ?? 0;
      expect(links).toBeGreaterThan(1);
      expect(out.length).toBeLessThan(value.length * 16);
      expect(losses).toEqual([{ kind: 'mark', name: 'link', count: 2000 - links }]);
      expect(out.match(/<code>b<\/code>/g)).toHaveLength(2000);
    }
    // A link cut in a few pieces, as a text has, keeps them all.
    expect(await render(p('[a `b` c](/x)', { textType: 'markdown' }))).toEqual({ html: '<p><a href="/x">a </a><code>b</code><a href="/x"> c</a></p>', losses: [] });
  });

  it('keeps every mark inside the link', async () => {
    expect(await html(p('**a [b](/x) c**', { textType: 'markdown' }))).toBe('<p><strong>a </strong><a href="/x"><strong>b</strong></a><strong> c</strong></p>');
    expect(await html(p('[**a**b](/x)', { textType: 'markdown' }))).toBe('<p><a href="/x"><strong>a</strong>b</a></p>');
  });
});

describe('renderBlocksToHtml(): a type of the page under the name of a base one', () => {
  const own = createBlockTypeRegistry([
    defineBlockType({ name: 'image', label: 'Media', attrs: { url: { type: 'string', format: 'url', default: '' } } }),
    defineBlockType({ name: 'columns', label: 'Table', container: { types: ['column'] } }),
    defineBlockType({ name: 'column', label: 'Cell', parents: ['columns'], text: { defaultType: 'plain' } }),
    defineBlockType({ name: 'code', label: 'Embed', text: { defaultType: 'markdown' } }),
    defineBlockType({ name: 'heading', label: 'Banner', text: { defaultType: 'plain' } }),
  ]);
  const render = (value: string) => renderBlocksToHtml(value, { registry: own, textTypes });

  it('is written as any type of the page: its text or its blocks, a leaf reported', async () => {
    const value = [
      leaf('image', { url: 'https://example.com/a.png' }),
      wrap('columns', wrap('column', 'a')),
      wrap('code', '**b**', { textType: 'markdown' }),
      wrap('heading', 'c'),
    ].join('\n');
    const { html: out, losses } = await render(value);
    expect(out).toBe(
      [
        '<div class="km-block-columns"><div class="km-block-column"><p class="km-text-plain">a</p></div></div>',
        '<div class="km-block-code"><p><strong>b</strong></p></div>',
        '<div class="km-block-heading"><p class="km-text-plain">c</p></div>',
      ].join('\n'),
    );
    expect(losses).toEqual([{ kind: 'block', name: 'image', count: 1 }]);
  });

  it('a copy of a base type is a type of the page', async () => {
    const registry = createBlockTypeRegistry([defineBlockType({ ...BASE_BLOCK_TYPES[0], label: 'Text' })]);
    expect((await renderBlocksToHtml(p('a'), { registry })).html).toBe('<div class="km-block-paragraph"><p class="km-text-plain">a</p></div>');
  });
});

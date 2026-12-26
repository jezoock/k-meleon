import { afterEach, describe, expect, it, vi } from 'vitest';
import { bbcode, blockBuilder, html, htmlWithMentions, markdown, markdownWithMentions, plain, rtf } from '../../../test/fixtures/text-types';
import { defineTextType } from '../define';
import type { KmDocument, SyntaxDefinition, TextType } from '../index';
import { compileSyntax, EMBED_DEPTH, readSyntax, SyntaxDefinitionError, writeSyntax } from './index';
import { expectLinearTime } from '../../../test/helpers/timing';
import { parseMarkup } from './markup-parser';

const read = (type: TextType, source: string, syntax = type.syntax as SyntaxDefinition) => readSyntax(type, syntax, source, { resolveType: name => types[name] });
const write = (type: TextType, document: KmDocument, syntax = type.syntax as SyntaxDefinition) => writeSyntax(type, syntax, document, { resolveType: name => types[name] });
const types: Record<string, TextType> = { markdown, plain, html };

const p = (...content: object[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: string[]) => (marks.length ? { type: 'text', text, marks: marks.map(type => ({ type })) } : { type: 'text', text });
const doc = (...content: object[]) => ({ type: 'doc', content }) as KmDocument;

/** Reads a source, writes it back: the same source. */
const expectStable = (type: TextType, source: string) => expect(write(type, read(type, source))).toBe(source);

describe('Markdown (the fixture)', () => {
  it.each([
    ['a heading', '# Title'],
    ['heading levels', '## Two\n\n###### Six'],
    ['marks', 'Some **bold**, *italic*, `code` and [a link](https://example.com/a_b).'],
    ['nested marks', '***both*** and *a **b** c* and **a *b* c**'],
    ['a link with marks', '[a **b**](u)'],
    ['inline code with backticks', '``a`b`` and `` `a ``'],
    ['a hard break', 'a\\\nb'],
    ['lists', '- a\n- b\n  - c\n    - d\n- e'],
    ['ordered lists', '3. three\n4. four'],
    ['two lists', '- a\n\n- b'],
    ['a list item with paragraphs', '- a\n  b'],
    ['a blockquote', '> quote\n>\n> - item\n>   - nested'],
    ['nested blockquotes', '> > deep'],
    ['a fenced code block', '```js\nlet a = `x`;\n\n```'],
    ['a fence inside a code block', '````\n```\n````'],
    ['an empty code block', '```\n```'],
    ['escapes', '\\# not a heading\n\n1\\. not a list\n\n\\- not an item\n\n\\> not a quote'],
    ['text that reads as text', 'un*closed and [open, a * b, snake_case_name'],
  ])('reads and writes back %s', (_name, source) => expectStable(markdown, source));

  it('reads a soft break as a space, as CommonMark shows it: one paragraph', () => {
    expect(read(markdown, 'line one\nline two')).toEqual(doc(p(t('line one line two'))));
    expect(read(markdown, '> a\n> b')).toEqual(doc({ type: 'blockquote', content: [p(t('a b'))] }));
  });

  it('reads into the schema', () => {
    expect(read(markdown, '# T\n\n- a\n  - b\n\n> q\n\n```js\nx\n```')).toEqual(
      doc(
        { type: 'heading', attrs: { level: 1 }, content: [t('T')] },
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [p(t('a')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('b'))] }] }] }],
        },
        { type: 'blockquote', content: [p(t('q'))] },
        { type: 'codeBlock', attrs: { language: 'js' }, content: [t('x')] },
      ),
    );
    expect(read(markdown, '*a **b** c*')).toEqual(doc(p(t('a ', 'italic'), { type: 'text', text: 'b', marks: [{ type: 'bold' }, { type: 'italic' }] }, t(' c', 'italic'))));
    expect(read(markdown, '[x](u)')).toEqual(doc(p({ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'u' } }] })));
  });

  it('reads the alternatives, writes the first form', () => {
    expect(write(markdown, read(markdown, '__b__ _i_\n\n* a\n+ b\n\n1) one\n\n~~~\nx\n~~~'))).toBe('**b** *i*\n\n- a\n- b\n\n1. one\n\n```\nx\n```');
    expect(write(markdown, read(markdown, 'a  \nb'))).toBe('a\\\nb');
  });

  it('escapes text that would read as syntax', () => {
    const texts = ['# a', '- a', '1. a', '> a', '**a**', '*a*', '`a`', '[a](b)', 'a\\', '```', '~~~ a', '\\*'];
    for (const text of texts) {
      const document = doc(p(t(text)));
      expect(read(markdown, write(markdown, document)), text).toEqual(document);
    }
  });

  it('moves the whitespace at the edges of a mark outside it', () => {
    expect(write(markdown, doc(p(t('a'), t(' b ', 'bold'), t('c'))))).toBe('a **b** c');
  });

  it('leaves out a mark or a hard break it cannot write', () => {
    expect(write(markdown, doc(p(t('a'), { type: 'hardBreak' })))).toBe('a');
    expect(write(markdown, doc(p({ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'a b' } }] })))).toBe('x');
  });
});

describe('marks that cannot be written where they are', () => {
  it.each([
    ['bold "Price:" right before "10"', markdown, [t('Price:', 'bold'), t('10')], 'Price:10'],
    ['bold "!" inside a word', markdown, [t('a'), t('!', 'bold'), t('b')], 'a!b'],
    ['italic "(note)" right before "s"', markdown, [t('see'), t('(note)', 'italic'), t('s')], 'see(note)s'],
    ['BBCode bold text that holds its closing tag', bbcode, [t('x[/b]y', 'bold')], 'x[/b]y'],
  ] as const)('%s: the mark is dropped, the text is kept', (_name, type, content, written) => {
    expect(write(type, doc(p(...content)))).toBe(written);
    expect(read(type, written)).toEqual(doc(p(t(written))));
  });

  it('drops only the marks around the text that would read differently', () => {
    expect(write(markdown, doc(p(t('Price:', 'bold'), t('10, '), t('now', 'bold'), t(' or '), t('never', 'italic'))))).toBe('Price:10, **now** or *never*');
  });

  it('escapes an escape character that ends a block, which would escape the line end after it', () => {
    const document = doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a\\\\')), p(t('b'))] }] });
    expect(read(markdown, write(markdown, document))).toEqual(document);
  });

  it('does not end a block with spaces, which would read as a line break with the line end after it', () => {
    const document = doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a  ')), p(t('b'))] }] });
    expect(read(markdown, write(markdown, document))).toEqual(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a')), p(t('b'))] }] }));
  });

  it('reads `>text` after a quote as a paragraph, as it does not start a quote; a line break before a code span is kept', () => {
    expect(read(markdown, '- a\n  > b\n  >c')).toEqual(
      doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a')), { type: 'blockquote', content: [p(t('b'))] }, p(t('>c'))] }] }),
    );
    expect(read(markdown, 'a\\\n```b``c```')).toEqual(doc(p(t('a'), { type: 'hardBreak' }, t('b``c', 'code'))));
  });
});

describe('BBCode, RTF (template syntaxes)', () => {
  it.each([
    ['marks', '[b]bold[/b] [i]it[/i] [u]u[/u] [s]s[/s] [url=http://x.y]l[/url]'],
    ['nested marks', '[b][i]bi[/i] b[/b]'],
    ['blocks', '[quote]\nq\n[/quote]\n[list]\n[*]a\n[*]b\n[/list]\n[code]\nx [b]y[/b]\n[/code]'],
    ['nested quotes', '[quote]\n[quote]\nin\n[/quote]\nout\n[/quote]'],
    ['text that reads as text', '[b]unclosed and [/i] stray'],
  ])('BBCode: reads and writes back %s', (_name, source) => expectStable(bbcode, source));

  it('BBCode: reads the alternatives', () => {
    expect(write(bbcode, read(bbcode, '[B]x[/B]'))).toBe('[b]x[/b]');
  });

  it.each([
    ['paragraphs', 'a\\par\nb\\par\n'],
    ['marks', '{\\b bold} {\\i it {\\ul both}}\\par\n'],
    ['escapes and Unicode', '\\{\\}\\\\ caf\\u233?, \\u-10179?\\u-8576?\\par\n'],
    ['a line break', 'a\\line b\\par\n'],
  ])('RTF: reads and writes back %s', (_name, body) => expectStable(rtf, `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}\n${body}}`));

  it('RTF: reads the document wrapper, line ends that are not content, and the alternatives', () => {
    const source = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}\nr\u00e9\nsum\\u233?\\par \\b b\\b0 \\par}';
    expect(read(rtf, source)).toEqual(doc(p(t('résumé')), p(t('b', 'bold'))));
    expect(read(rtf, 'no wrapper')).toEqual(doc(p(t('no wrapper'))));
  });
});

describe('HTML (markup)', () => {
  it.each([
    ['blocks and marks', '<h2>T</h2>\n<p>a <strong>b</strong> <em>c</em> <u>d</u> <code>e</code> <a href="u?a=1&amp;b=2">l</a><br>f</p>'],
    ['lists', '<ul>\n<li>\n<p>a</p>\n<ol start="3">\n<li><p>b</p></li>\n</ol>\n</li>\n</ul>'],
    ['a code block', '<pre><code class="language-js">a &lt; b &amp;&amp; c\n  d</code></pre>'],
    ['a blockquote', '<blockquote>\n<p>a</p>\n<p>b</p>\n</blockquote>'],
  ])('reads and writes back %s', (_name, source) => expectStable(html, source));

  it('reads loose HTML into the schema', () => {
    expect(write(html, read(html, '<p>a</p><div>b</div>c<ul><li>i</li></ul><script>x()</script><b>  bold\n </b> <span>s</span>'))).toBe(
      '<p>a</p>\n<p>b</p>\n<p>c</p>\n<ul>\n<li><p>i</p></li>\n</ul>\n<p><strong>bold </strong>s</p>',
    );
    expect(read(html, '<p>a <i>b <b>c</p>')).toEqual(doc(p(t('a '), t('b ', 'italic'), { type: 'text', text: 'c', marks: [{ type: 'bold' }, { type: 'italic' }] })));
  });

  it('collapses whitespace as HTML renders it', () => {
    expect(read(html, '<p>  a \n  b <br>  c  </p>')).toEqual(doc(p(t('a b'), { type: 'hardBreak' }, t('c'))));
    expect(write(html, doc(p(t('  a   b  '))))).toBe('<p>a b</p>');
  });

  describe('without DOMParser (Node)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('reads with its own tolerant parser, as with DOMParser', () => {
      const sources = [
        '<h2>T</h2>\n<p>a <strong>b</strong> <a href="u">l</a><br>c &amp; &lt;d&gt; &#233;&#xE9;</p>',
        '<ul>\n<li>\n<p>a</p>\n<ol start="3">\n<li><p>b</p></li>\n</ol>\n</li>\n</ul>',
        '<pre><code class="language-js">a &lt; b\n</code></pre>',
        '<p>a<p>b<ul><li>c<li>d</ul><!-- comment --><style>p {}</style>',
      ];
      const withParser = sources.map(source => read(html, source));
      vi.stubGlobal('DOMParser', undefined);
      expect(sources.map(source => read(html, source))).toEqual(withParser);
    });
  });

  it('reads and writes atoms with text (mentions)', () => {
    const source = '<p>hi <span data-km-entity="user" data-id="42">@Léa</span> <span>plain</span></p>';
    expect(read(htmlWithMentions, source)).toEqual(doc(p(t('hi '), { type: 'entity', attrs: { kind: 'user', id: '42', label: '@Léa' } }, t(' plain'))));
    expect(write(htmlWithMentions, read(htmlWithMentions, source))).toBe('<p>hi <span data-km-entity="user" data-id="42">@Léa</span> plain</p>');
  });

  it('reads XML with its own parser', () => {
    const type = {
      name: 'xml',
      label: 'XML',
      schema: { blocks: { para: {}, title: {} }, marks: { em: {} }, atoms: { br: { text: '\n' } } },
      syntax: {
        markup: 'xml',
        defaultBlock: 'para',
        blocks: [
          { kind: 'tag', block: 'para', tag: 'Para' },
          { kind: 'tag', block: 'title', tag: 'Title' },
        ],
        marks: [{ kind: 'tag', mark: 'em', tag: 'Em' }],
        atoms: [{ kind: 'tag', atom: 'br', tag: 'Br', void: true }],
        escapes: { text: { replace: { '&': '&amp;', '<': '&lt;' } }, attribute: { replace: { '&': '&amp;', '"': '&quot;' } } },
      },
    } satisfies TextType;
    const source = '<Title>T</Title>\n<Para>a <Em>b</Em><Br/>&lt;c&gt;</Para>';
    expect(read(type, source)).toEqual(doc({ type: 'title', content: [t('T')] }, { type: 'para', content: [t('a '), t('b', 'em'), { type: 'br' }, t('<c>')] }));
    expect(write(type, read(type, source))).toBe('<Title>T</Title>\n<Para>a <Em>b</Em><Br/>&lt;c></Para>');
  });
});

describe('comment rules and embedded documents (block builder)', () => {
  it('reads and writes blocks in comments, with their attributes as JSON', () => {
    const source =
      '<!-- km:heading {"level":2} --><h2>Title</h2><!-- /km:heading -->\n<!-- km:paragraph --><p>a</p><!-- /km:paragraph -->\n<!-- km:text {"textType":"markdown"} -->Some **Markdown**<!-- /km:text -->';
    const document = read(blockBuilder, source);
    expect(document.content[0]).toEqual({ type: 'heading', attrs: { level: 2 }, content: [t('Title')] });
    expect(document.content[2]).toEqual({
      type: 'text',
      attrs: { textType: 'markdown', document: doc(p(t('Some '), t('Markdown', 'bold'))) },
    });
    expect(write(blockBuilder, document)).toBe(source);
  });

  it('lets the JSON attributes win, and keeps the text of an unknown embedded type', () => {
    const document = read(blockBuilder, '<!-- km:heading {"level":3} --><h2>T</h2><!-- /km:heading -->\n<!-- km:text {"textType":"nope"} -->a\nb<!-- /km:text -->');
    expect(document.content[0]).toEqual({ type: 'heading', attrs: { level: 3 }, content: [t('T')] });
    expect(write(blockBuilder, document)).toBe('<!-- km:heading {"level":3} --><h3>T</h3><!-- /km:heading -->\n<!-- km:text {"textType":"nope"} -->a\nb<!-- /km:text -->');
  });

  it('reads and writes embedded documents with their syntax up to a depth, and deeper ones as text', () => {
    const resolveType = (name: string) => (name === 'block-builder-html' ? blockBuilder : undefined);
    const open = '<!-- km:text {"textType":"block-builder-html"} -->';
    const close = '<!-- /km:text -->';
    const leaf = '<!-- km:paragraph --><p>x</p><!-- /km:paragraph -->';
    for (const depth of [3, EMBED_DEPTH + 1, 2000]) {
      const source = open.repeat(depth) + leaf + close.repeat(depth);
      const document = readSyntax(blockBuilder, blockBuilder.syntax as SyntaxDefinition, source, { resolveType });
      // Down to the deepest embedded document: read with a syntax up to EMBED_DEPTH, the next one as text.
      let inner = document;
      for (let level = 0; level < Math.min(depth, EMBED_DEPTH + 1); level++) inner = (inner.content[0] as unknown as { attrs: { document: KmDocument } }).attrs.document;
      const rest = depth - EMBED_DEPTH - 1;
      expect(inner).toEqual(depth <= EMBED_DEPTH ? doc(p(t('x'))) : doc(p(t(open.repeat(rest) + leaf + close.repeat(rest)))));
      expect(writeSyntax(blockBuilder, blockBuilder.syntax as SyntaxDefinition, document, { resolveType })).toBe(source);
    }
  });

  it('keeps the text of an embedded document whose type has a syntax the engine cannot honour', () => {
    const broken = { ...markdown, name: 'broken', syntax: { ...markdown.syntax, marks: [{ kind: 'delimiter', mark: 'nope', delimiter: '**' }] } } as TextType;
    const resolveType = (name: string) => (name === 'broken' ? broken : undefined);
    const source = '<!-- km:text {"textType":"broken"} -->a **b**\nc<!-- /km:text -->';
    const document = readSyntax(blockBuilder, blockBuilder.syntax as SyntaxDefinition, source, { resolveType });
    expect(document.content[0]).toEqual({ type: 'text', attrs: { textType: 'broken', document: doc(p(t('a **b**')), p(t('c'))) } });
    expect(writeSyntax(blockBuilder, blockBuilder.syntax as SyntaxDefinition, document, { resolveType })).toBe(source);
  });

  it('reads comments in linear time, closed or not', () => {
    const sources: [(n: number) => string, number][] = [
      [n => '<!-- km:text {}'.repeat(n), 50_000],
      [n => '<!--'.repeat(n) + '-->', 100_000],
      [n => '<!-- km:paragraph --><p>a</p>'.repeat(n), 20_000],
    ];
    for (const [source, size] of sources) expectLinearTime(source, text => read(blockBuilder, text), size, source(1));
  });

  it('writes JSON that a comment can hold', () => {
    const document = doc({ type: 'heading', attrs: { level: 2 }, content: [t('x')] });
    const type = {
      ...blockBuilder,
      schema: { ...blockBuilder.schema, blocks: { ...blockBuilder.schema.blocks, heading: { attrs: { level: { type: 'json', default: 1 } } } } },
    } as TextType;
    const value = { level: '-->--<' };
    const written = write(type, doc({ ...document.content[0], attrs: value }));
    expect(written).not.toMatch(/-->.*-->.*-->/);
    expect(read(type, written).content[0]).toMatchObject({ type: 'heading', attrs: value });
  });
});

describe('mentions (template atoms)', () => {
  it('reads an entity before the link it looks like', () => {
    expect(read(markdownWithMentions, 'hi [@Léa](km:user/42) and [site](https://x)')).toEqual(
      doc(
        p(t('hi '), { type: 'entity', attrs: { kind: 'user', id: '42', label: '@Léa' } }, t(' and '), {
          type: 'text',
          text: 'site',
          marks: [{ type: 'link', attrs: { href: 'https://x' } }],
        }),
      ),
    );
    expectStable(markdownWithMentions, 'hi [@Léa](km:user/42) and [site](https://x)');
  });
});

describe('plain', () => {
  it('reads and writes the text as it is', () => {
    for (const value of ['', 'a', 'a\n', '\n\na\n\n', '# not *markdown*', '  a\t b  ']) expectStable(plain, value);
  });
});

describe('the model of a schema', () => {
  it('gives code blocks text only by default, as the engine schema does', () => {
    const { model } = compileSyntax(markdownWithMentions, markdownWithMentions.syntax as SyntaxDefinition);
    expect([...(model.blocks.get('codeBlock')?.content?.alphabet ?? [])]).toEqual(['text']);
    expect(model.blocks.get('paragraph')?.content?.alphabet.has('hardBreak')).toBe(true);
  });
});

describe('definitions the engine cannot honour', () => {
  const base = {
    name: 'bad',
    label: 'Bad',
    schema: { blocks: { paragraph: {}, horizontalRule: { content: '' }, heading: { attrs: { level: { type: 'number', default: 1 } } } }, marks: { bold: {} } },
  } satisfies Omit<TextType, 'syntax'>;
  const fails = (syntax: SyntaxDefinition, message: RegExp) => {
    const type = { ...base, syntax } as TextType;
    let error: unknown;
    try {
      compileSyntax(type, syntax);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SyntaxDefinitionError);
    expect((error as Error).message).toMatch(message);
  };

  it('fails with the type, the rule and the reason', () => {
    fails({ defaultBlock: 'nope' }, /"bad".*defaultBlock: the schema has no block "nope"/);
    fails({ blocks: [{ kind: 'line', block: 'horizontalRule', line: '---', alternatives: ['***'] }] }, /does not read the alternative line "\*\*\*"/);
    fails({ marks: [{ kind: 'delimiter', mark: 'bold', delimiter: '*_' }] }, /marks\[0\] \(delimiter rule of "bold"\): the delimiter "\*_" must be one character/);
    fails({ blocks: [{ kind: 'prefix', block: 'heading', prefix: '{nope} ' }] }, /blocks\[0\].*placeholder \{nope\}/);
    fails(
      {
        blocks: [
          { kind: 'tag', block: 'paragraph', tag: 'p' },
          { kind: 'prefix', block: 'heading', prefix: '# ' },
        ],
      },
      /cannot be read in a syntax that has tag rules/,
    );
    fails({ marks: [{ kind: 'template', mark: 'bold', open: '{a}{b}', close: ']' }] }, /placeholder \{a\}, which is no attribute/);
    fails({ marks: [{ kind: 'template', mark: 'bold', open: '[', close: ']', patterns: { x: '(' } }] }, /./);
    fails({ blockSeparator: { write: '\n', read: '' } }, /matches the empty string|does not read/);
  });
});

describe('a fence that splits its info string (info, infoRest)', () => {
  const string = { type: 'string', default: null } as const;
  const blocks = {
    paragraph: {},
    listing: { code: true, attrs: { name: string, options: string, count: { type: 'number', default: 0 } as const, required: { type: 'string' } as const } },
  };
  const type = (rule: Record<string, unknown>, attrs: object = { name: string, options: string }) =>
    ({
      name: 'listing',
      label: 'Listing',
      schema: { blocks: { paragraph: {}, listing: { code: true, attrs } } },
      syntax: { blocks: [{ kind: 'fence', block: 'listing', fence: ':::', ...rule }] },
    }) as TextType;

  it('gives the first word to one attribute and what follows to the other, neither a token', () => {
    const listing = type({ info: 'name', infoRest: 'options' });
    const document = read(listing, ':::{a}  b "c"\nx\n:::');
    expect(document.content).toEqual([{ type: 'listing', attrs: { name: '{a}', options: 'b "c"' }, content: [t('x')] }]);
    expect(write(listing, document)).toBe(':::{a} b "c"\nx\n:::');
  });

  it.each([
    [{ infoRest: 'options' }, /infoRest needs info/],
    [{ info: 'name', infoRest: 'nope' }, /infoRest attribute "nope" is not an attribute/],
    [{ info: 'name', infoRest: 'name' }, /two attributes/],
    [{ info: 'name', infoRest: 'count' }, /"count" of the info string must be a string with a default/],
    [{ info: 'required', infoRest: 'options' }, /"required" of the info string must be a string with a default/],
  ])('is refused when it cannot be honoured: %o', (rule, message) => {
    const bad = type(rule, blocks.listing.attrs);
    expect(() => compileSyntax(bad, bad.syntax as SyntaxDefinition)).toThrow(message);
    expect(() => defineTextType(bad)).toThrow(message);
  });
});

describe('adversarial input', () => {
  const all = [markdown, bbcode, rtf, html, plain, markdownWithMentions, blockBuilder];
  const inputs = [
    '**unclosed *emphasis _and `code',
    '[unclosed link](',
    '<p><b>mismatched</i></p></div>',
    '[b][i]mismatched[/b][/i][quote]\nunclosed',
    '{\\b unclosed {\\i group',
    '```\nunclosed fence',
    '> '.repeat(5000) + 'deep',
    '- '.repeat(5000) + 'deep',
    '<blockquote>'.repeat(3000) + 'deep',
    '[quote]\n'.repeat(3000) + 'deep',
    '*'.repeat(10000),
    '['.repeat(5000) + ']('.repeat(5000),
    'a'.repeat(100000),
    'line\r\nwindows\rold mac\n\r',
    '<!-- km:heading {"level":2 --><!-- /km:nope -->',
    '\\u99999999? \\',
    '\u0000\uffff\ud800',
  ];
  it.each(all.map(type => [type.name, type] as const))('%s: never throws, and gives a document of the schema that writes stably', (_name, type) => {
    for (const input of inputs) {
      const document = read(type, input);
      expect(document.type).toBe('doc');
      expect(document.content.length).toBeGreaterThan(0);
      const written = write(type, document);
      expect(write(type, read(type, written))).toBe(written);
    }
  });

  it('reads line ends of any kind', () => {
    expect(read(markdown, '# a\r\n\r\nb\rc')).toEqual(read(markdown, '# a\n\nb\nc'));
  });

  it.each(all.map(type => [type.name, type] as const))('%s: writes documents nested deeper than the stack allows, and stably', (_name, type) => {
    const nested = (wrap: (node: object) => object) => {
      let node: object = p(t('x'));
      for (let i = 0; i < 20_000; i++) node = wrap(node);
      return doc(node);
    };
    for (const document of [
      nested(node => ({ type: 'blockquote', content: [node] })),
      nested(node => ({ type: 'unknown', content: [node] })),
      nested(node => ({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('y')), node] }] })),
      // Embedded documents (the block builder's `text` blocks), of a type with a syntax and of one without.
      ...(type === blockBuilder
        ? ['markdown', 'unknown'].map(textType => doc({ type: 'text', attrs: { textType, document: nested(node => ({ type: 'blockquote', content: [node] })) } }))
        : []),
    ]) {
      const written = write(type, document);
      expect(written).toContain('x');
      expect(write(type, read(type, written))).toBe(written);
    }
  });
});

describe('generated documents', () => {
  /** A small seeded generator (mulberry32). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };

  const generate = (type: TextType, next: () => number, alphabet: string, exact = false, spaced = exact): KmDocument => {
    const model = compileSyntax(type, type.syntax as SyntaxDefinition).model;
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)];
    const text = () => Array.from({ length: 1 + Math.floor(next() * 8) }, () => pick([...alphabet])).join('');
    const marks = Object.keys(type.schema.marks ?? {});
    const inline = (block: string): object[] => {
      const info = model.blocks.get(block);
      const allowed = info?.code ? [] : marks.filter(mark => !info?.marks || info.marks.has(mark));
      const count = 1 + Math.floor(next() * 4);
      const segments = Array.from({ length: count }, (_, index) => {
        const atoms = [...model.atoms.keys()].filter(atom => !info?.code && info?.content?.alphabet.has(atom) && (!exact || block === model.defaultBlock));
        // A hard break that ends a block, or two in a row, cannot be written: only between texts, for documents it can express.
        if (atoms.length && next() < 0.15 && (!exact || (index > 0 && index < count - 1))) {
          const atom = pick(atoms);
          return atom === 'entity' ? { type: atom, attrs: { kind: 'user', id: String(Math.floor(next() * 100)), label: `@${text()}` } } : { type: atom };
        }
        const chosen = allowed.filter(() => next() < 0.3).map(mark => (mark === 'link' ? { type: mark, attrs: { href: pick(['u', 'http://x.y/a', 'b_c']) } } : { type: mark }));
        return chosen.length ? { type: 'text', text: text(), marks: chosen } : { type: 'text', text: text() };
      });
      // For documents it can express, words apart: a mark that ends right before a letter may not close (`**[a](u)**b`).
      const isText = (segment: { type: string }) => segment.type === 'text';
      return spaced && !info?.code
        ? segments.flatMap((segment, index) => (index && isText(segment) && isText(segments[index - 1]) ? [{ type: 'text', text: ' ' }, segment] : [segment]))
        : segments;
    };
    const blocks = (start: NonNullable<ReturnType<typeof model.blocks.get>>['content'] | typeof model.doc, depth: number): object[] => {
      let state = (start as typeof model.doc).start;
      const out: object[] = [];
      let previous: string | undefined;
      const count = 1 + Math.floor(next() * 3);
      for (let i = 0; i < count; i++) {
        const allowed = state.next.filter(name => model.blocks.get(name)?.content && (depth < 3 || model.blocks.get(name)?.textblock));
        // A list item outside a list is in the schema (it is a block), but no one writes it.
        // Nor two blocks of the same kind in a row that hold blocks: in a list item, two quotes in a row read as one.
        const options = allowed.filter(name => !(name === 'listItem' && allowed.some(other => other !== 'listItem')) && !(name === previous && !model.blocks.get(name)?.textblock));
        if (!options.length) break;
        const name = pick(options);
        previous = name;
        out.push(node(name, depth));
        state = state.step(name) ?? state;
      }
      return out;
    };
    const node = (name: string, depth: number): object => {
      const info = model.blocks.get(name);
      const languages = exact && type.name === 'bbcode' ? [null] : [null, 'js'];
      const attrs =
        name === 'heading'
          ? { level: 1 + Math.floor(next() * 3) }
          : name === 'codeBlock'
            ? { language: pick(languages) }
            : name === 'orderedList'
              ? { start: pick([1, 3]) }
              : undefined;
      if (info?.textblock) return { type: name, attrs, content: inline(name) };
      return { type: name, attrs, content: blocks(info?.content as never, depth + 1) };
    };
    return model.fitDocument({ type: 'doc', content: blocks(model.doc as never, 0) } as KmDocument);
  };

  const fixtures = [markdown, bbcode, rtf, html, plain, markdownWithMentions, htmlWithMentions];

  it.each(fixtures.map(type => [type.name, type] as const))('%s: what it writes reads back as itself (any text)', (_name, type) => {
    const next = random(42);
    for (let i = 0; i < 150; i++) {
      const document = generate(type, next, 'ab \\*_`[]()#-+.!>~{}<&;/=é');
      const written = write(type, document);
      const reread = read(type, written);
      expect(write(type, reread), JSON.stringify(document)).toBe(written);
      expect(read(type, write(type, reread))).toEqual(reread);
    }
  });

  it.each(fixtures.map(type => [type.name, type] as const))('%s: a document it can express reads back exactly', (_name, type) => {
    const next = random(7);
    for (let i = 0; i < 150; i++) {
      const document = generate(type, next, 'abcxyz', true);
      expect(read(type, write(type, document)), write(type, document)).toEqual(normalize(type, document));
    }
  });

  /** The text of each textblock, atoms as their name between U+FFFC, whitespace runs as one space (what a markup collapses). */
  const texts = (type: TextType, document: KmDocument): string[] => {
    const model = compileSyntax(type, type.syntax as SyntaxDefinition).model;
    const out: string[] = [];
    const walk = (node: { type: string; text?: string; content?: unknown[] }) => {
      const children = (node.content ?? []) as (typeof node)[];
      if (model.blocks.get(node.type)?.textblock) {
        const text = children.map(child => (child.type === 'text' ? child.text : `\ufffc${child.type}\ufffc`)).join('');
        // Spaces around a line break are not text either (a browser does not show them, a markup collapses them).
        // A line break that ends a block cannot be written: it is not text.
        const normalized = text
          .replace(/\s+/g, ' ')
          .replace(/ ?(\ufffchardBreak\ufffc) ?/g, '$1')
          .trim()
          .replace(/(\ufffchardBreak\ufffc)+$/, '');
        if (normalized) out.push(normalized);
        return;
      }
      children.forEach(walk);
    };
    walk(document as never);
    return out;
  };

  it.each(fixtures.map(type => [type.name, type] as const))('%s: the text it writes reads back as it was, whatever the marks (only marks may be lost)', (_name, type) => {
    const next = random(Number(process.env.KM_SEED ?? 11));
    // BBCode cannot escape: text that would read as a tag (`[b]`) is not text it can write.
    const alphabet = type.name === 'bbcode' ? 'ab \\*_`[()#-+.!>~{}<&;/=é:' : 'ab \\*_`[]()#-+.!>~{}<&;/=é:';
    for (let i = 0; i < Number(process.env.KM_COUNT ?? 200); i++) {
      // Marks right against letters and punctuation: a delimiter that cannot close there reads as text.
      const document = generate(type, next, alphabet, true, false);
      const written = write(type, document);
      expect(texts(type, read(type, written)), written).toEqual(texts(type, normalize(type, document)));
    }
  });

  /** The document as it can be expressed: adjacent texts with the same marks are one (the generator writes words apart). */
  const normalize = (type: TextType, document: KmDocument) => compileSyntax(type, type.syntax as SyntaxDefinition).model.fitDocument(document);
});

describe('performance', () => {
  const source = (size: number) => {
    const parts: string[] = [];
    let length = 0;
    for (let i = 0; length < size; i++) {
      const part = [
        `## Heading ${i}`,
        `Some **bold** text, *italic* text, \`code\` and a [link](https://example.com/${i}) in paragraph ${i}, with \\*escapes\\*.`,
        `- item ${i}\n- item **two**\n  - nested *item*`,
        `> a quote ${i}\n>\n> with two paragraphs`,
        '```js\nconst a = 1;\n```',
      ][i % 5];
      parts.push(part);
      length += part.length + 2;
    }
    return parts.join('\n\n');
  };

  it('reads and writes 200 KB of Markdown in about linear time', () => {
    const text = source(200_000);
    expect(write(markdown, read(markdown, text))).toBe(text);
    expectLinearTime(source, value => write(markdown, read(markdown, value)), 200_000);
  });

  /** Reads a source and writes what it read, checking that the time it takes grows about linearly with `n`. */
  const linear = (type: TextType, text: (n: number) => string, n: number) =>
    expectLinearTime(text, value => writeSyntax(type, type.syntax as SyntaxDefinition, readSyntax(type, type.syntax as SyntaxDefinition, value)), n, text(1).slice(0, 30));

  it('matches templates in linear time: no backtracking, each search remembered', () => {
    // Escapes that a pattern could read two ways (exponential: 30 of them would not end), then openings that never close (quadratic).
    const start = performance.now();
    read(markdownWithMentions, '[' + '\\('.repeat(30) + '\n](km:user/1)');
    expect(performance.now() - start).toBeLessThan(2000);
    linear(markdownWithMentions, n => '[a](km:user/'.repeat(n), 22_000);
    linear(markdownWithMentions, n => '[' + ']('.repeat(n), 100_000);
    linear(markdownWithMentions, n => '['.repeat(n) + '](', 100_000);
  });

  it('pairs nested template blocks once for all the blocks they hold', () => {
    linear(bbcode, n => '[quote]\n[quote]\nx\n[/quote]\n[/quote]\n'.repeat(n), 3000);
    linear(bbcode, n => '[quote]\n[code]\nx\n[/quote]\n'.repeat(n), 5000);
    linear(bbcode, n => '[quote]\n'.repeat(n) + 'x' + '\n[/quote]'.repeat(n), 10_000);
  });

  it('finds the closing of raw template marks once for the openings that never close', () => {
    const withCode = {
      ...bbcode,
      name: 'bbcode-code',
      schema: { ...bbcode.schema, marks: { ...bbcode.schema.marks, code: { label: 'code' } } },
      syntax: { ...bbcode.syntax, marks: [...bbcode.syntax.marks, { kind: 'template', mark: 'code', open: '[c]', close: '[/c]', content: 'raw' }] },
    } as TextType;
    linear(withCode, n => '[c]'.repeat(n), 40_000);
    linear(withCode, n => '[c]'.repeat(n) + '[/'.repeat(n), 20_000);
    expect(read(withCode, '[c]a[c]b[/c] [c]c[/c] [c]')).toEqual(doc(p(t('a[c]b', 'code'), t(' '), t('c', 'code'), t(' [c]'))));
  });

  it('parses markup in linear time: tags that never end, and implied ends that reach no element', () => {
    const sources: [(n: number) => string, number][] = [
      [n => '<a '.repeat(n), 40_000],
      [n => '<a "'.repeat(n), 30_000],
      [n => '<a '.repeat(n) + '">', 40_000],
      [n => '<a'.repeat(n), 60_000],
      [n => '<span>'.repeat(n) + '<h1>'.repeat(n), 20_000],
      [n => '<span>'.repeat(n) + '</i>'.repeat(n), 20_000],
      [n => '<p><button>' + '<span>'.repeat(n) + '<h1>'.repeat(n), 20_000],
    ];
    for (const [source, size] of sources) for (const xml of [false, true]) expectLinearTime(source, text => parseMarkup(text, xml), size, source(1));
  });

  it('reads pathological input in linear time', () => {
    const sources: [(n: number) => string, number][] = [
      [n => '*a'.repeat(n), 50_000],
      [n => '[a'.repeat(n), 50_000],
      [n => '`'.repeat(n / 20) + 'a`'.repeat(n), 20_000],
      [n => '[quote]\n'.repeat(n), 20_000],
      [n => '> '.repeat(n), 20_000],
    ];
    for (const [source, size] of sources)
      expectLinearTime(
        source,
        text => {
          write(markdown, read(markdown, text));
          write(bbcode, read(bbcode, text));
        },
        size,
        source(1),
      );
    // Growth, not speed, is tested: all the sources together come close to the default 5 seconds.
  }, 20_000);
});

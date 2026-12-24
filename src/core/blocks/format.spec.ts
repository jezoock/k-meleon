import { describe, expect, it } from 'vitest';
import { fixtureModel } from '../../../test/fixtures/block-types';
import { escapeContent, readDelimiters, unescapeContent } from './format';
import type { Block, BlockTree } from './types';

const model = fixtureModel();
/** A tree as JSON blocks: what it holds, without ids. */
const shape = (tree: BlockTree) => model.toJSON(tree).blocks;
const read = (value: string) => shape(model.parse(value).tree);
const p = (value: string, textType = 'plain') => ({ type: 'paragraph', textType, value });

const EXAMPLE = `<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph {"textType":"markdown"} -->
Some **Markdown** source
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:heading {"level":3} -->
Title
<!-- /km:heading -->
<!-- km:image {"src":"/a.png","alt":"A"} /-->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:separator /-->`;

describe('reading and writing a value', () => {
  it('reads the example of the record, and writes it as it was', () => {
    const { tree, losses } = model.parse(EXAMPLE);
    expect(losses).toEqual([]);
    expect(shape(tree)).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'column', children: [p('Some **Markdown** source', 'markdown')] },
          {
            type: 'column',
            children: [
              { type: 'heading', attrs: { level: 3 }, textType: 'plain', value: 'Title' },
              { type: 'image', attrs: { src: '/a.png', alt: 'A' } },
            ],
          },
        ],
      },
      { type: 'separator' },
    ]);
    expect(model.serialize(tree)).toBe(EXAMPLE);
  });

  it('gives every block an id, unique in the tree', () => {
    const ids: string[] = [];
    const visit = (blocks: readonly Block[]) => blocks.forEach(block => (ids.push(block.id), block.kind === 'container' && visit(block.children)));
    visit(model.parse(EXAMPLE).tree.blocks);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect(model.serialize(model.parse(EXAMPLE).tree)).not.toMatch(/id/);
  });

  it('writes no attribute equal to its default, the text type only when it is not the default, and the others in the order of the type', () => {
    const value = '<!-- km:image {"alt":"x","src":"/b"} /-->\n<!-- km:heading {"level":2,"textType":"plain"} -->\nT\n<!-- /km:heading -->';
    expect(model.serialize(model.parse(value).tree)).toBe('<!-- km:image {"src":"/b","alt":"x"} /-->\n<!-- km:heading -->\nT\n<!-- /km:heading -->');
  });

  it('writes a leaf self-closing, and reads an empty pair as the same', () => {
    expect(read('<!-- km:separator --><!-- /km:separator -->')).toEqual([{ type: 'separator' }]);
    expect(read('<!-- km:separator -->\n  \n<!-- /km:separator -->')).toEqual([{ type: 'separator' }]);
    expect(model.serialize(model.parse('<!-- km:separator --><!-- /km:separator -->').tree)).toBe('<!-- km:separator /-->');
    expect(read('<!-- km:separator/-->')).toEqual([{ type: 'separator' }]);
  });

  it('reads an empty container, and a text block that closes itself as empty', () => {
    expect(read('<!-- km:columns -->\n<!-- km:column /-->\n<!-- km:column --><!-- /km:column -->\n<!-- /km:columns -->')).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'column', children: [] },
          { type: 'column', children: [] },
        ],
      },
    ]);
    expect(read('<!-- km:paragraph /-->')).toEqual([p('')]);
  });

  it('reads hand-edited whitespace: blank lines, indentation, CRLF, delimiters on one line', () => {
    const value =
      '\r\n\r\n  <!-- km:columns -->  <!-- km:column -->\r\n\t<!-- km:paragraph -->\r\nA\r\n<!-- /km:paragraph -->\r\n\r\n<!-- /km:column --><!-- km:column --><!-- /km:column -->\n\n<!-- /km:columns -->\n\n';
    expect(read(value)).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'column', children: [p('A')] },
          { type: 'column', children: [] },
        ],
      },
    ]);
    expect(read('<!--   km:paragraph   {"textType" : "markdown"}   -->x<!--\n/km:paragraph\n-->')).toEqual([p('x', 'markdown')]);
  });

  it('keeps the text of a text block as it is: line ends, spaces, indentation, a CR at its end', () => {
    for (const value of ['', ' ', '\n', '\n\n', 'a\n', '\na', '  indented\n\tcode  ', 'a\r\nb\r\n', '\r', 'a\r', '\r\n', '\u2028x\u00a0']) {
      const tree = model.parse(`<!-- km:paragraph -->\n${escapeContent(value)}${value.endsWith('\r') ? '\r\n' : '\n'}<!-- /km:paragraph -->`).tree;
      expect(shape(tree), JSON.stringify(value)).toEqual([p(value)]);
      const again = model.parse(model.serialize(tree)).tree;
      expect(shape(again), JSON.stringify(value)).toEqual([p(value)]);
    }
  });

  it('reads the text on the line of a delimiter, without a line end around it', () => {
    expect(read('<!-- km:paragraph -->a<!-- /km:paragraph -->')).toEqual([p('a')]);
    expect(read('<!-- km:paragraph -->\r\na\r\n<!-- /km:paragraph -->')).toEqual([p('a')]);
  });
});

describe('escaping the content of text blocks', () => {
  it.each([
    'Text with <!-- a comment --> and --> and <!--',
    '<!-- km:paragraph -->',
    '<!-- /km:paragraph -->',
    'a\n<!-- /km:paragraph -->\nb',
    '<!-- km:columns --><!-- km:column -->x',
    '<!--\\ km:paragraph -->',
    '<!--\\\\\\ /km:x -->',
    '<!--\n\t/km:paragraph -->',
    '<!-- KM:paragraph --> <!--km:paragraph --> <!-- km paragraph -->',
    '\\',
    '<!--',
    '<!-- km:',
    'x <!-- /km:',
  ])('writes %j so that it reads back exactly, and forges no delimiter', content => {
    const tree = model.parse('').tree;
    const result = model.apply(tree, { op: 'insert', parent: null, index: 0, block: (model.createBlock('paragraph', { value: content }) as { block: Block }).block });
    if (!result.ok) throw new Error(result.error.message);
    const value = model.serialize(result.tree);
    // One opening and one closing delimiter, whatever the content.
    expect(readDelimiters(value).children).toHaveLength(1);
    expect(readDelimiters(value).children[0].children).toEqual([]);
    expect(shape(model.parse(value).tree)).toEqual([p(content)]);
    expect(model.serialize(model.parse(value).tree)).toBe(value);
  });

  it('is minimal: ordinary content, Markdown and HTML with comments are written as they are', () => {
    for (const content of ['# Title\n\n- a\n- b', '<p>HTML <!-- a comment --></p>', 'a --> b', '<!--more-->', '<!-- note: km is a unit -->'])
      expect(escapeContent(content)).toBe(content);
    expect(escapeContent('<!-- km:x -->')).toBe('<!--\\ km:x -->');
    expect(escapeContent('<!--\\ km:x -->')).toBe('<!--\\\\ km:x -->');
    expect(escapeContent('<!--\n/km:x -->')).toBe('<!--\\\n/km:x -->');
  });

  it('is undone exactly', () => {
    for (const content of ['<!--\\\\ km:', '<!--\\ x', '<!--\\', '\\<!-- km:a', '<!-- km:a <!-- /km:a', '<!--\\\\\\\\\\\n km:'])
      expect(unescapeContent(escapeContent(content))).toBe(content);
    // What reading meets without having been escaped is kept.
    expect(unescapeContent('<!--\\x')).toBe('<!--\\x');
  });
});

describe('attributes in a delimiter', () => {
  it('survive --> and -- in their strings, written as \\u002d', () => {
    const created = model.createBlock('image', { attrs: { src: '/a--b', alt: 'x --> <!-- km:separator /--> y' } });
    if (!created.ok) throw new Error(created.error.message);
    const tree = model.parse('').tree;
    const result = model.apply(tree, { op: 'insert', parent: null, index: 0, block: created.block });
    if (!result.ok) throw new Error(result.error.message);
    const value = model.serialize(result.tree);
    expect(value).toBe('<!-- km:image {"src":"/a\\u002d\\u002db","alt":"x \\u002d\\u002d\\u003e \\u003c!\\u002d\\u002d km:separator /\\u002d\\u002d\\u003e y"} /-->');
    expect(value.slice(4, -3)).not.toMatch(/--|<|>/);
    expect(shape(model.parse(value).tree)).toEqual([{ type: 'image', attrs: { src: '/a--b', alt: 'x --> <!-- km:separator /--> y' } }]);
  });

  it('that are not a JSON object leave the block with its defaults, reported', () => {
    for (const json of ['{level:3}', '{"level":3}}', '{"a":1,}', '{}x}', '{"level":3} {}']) {
      const value = `<!-- km:heading ${json} -->\nT\n<!-- /km:heading -->`;
      const { tree, losses } = model.parse(value);
      expect(shape(tree), json).toEqual([{ type: 'heading', textType: 'plain', value: 'T' }]);
      expect(losses, json).toEqual([{ kind: 'attr', name: 'heading.*', count: 1, fallback: 'defaults' }]);
    }
  });

  it('that do not start with { and end with } make the comment text', () => {
    for (const json of ['{"level":3', '[3]', '"x"', 'level=3'])
      expect(read(`<!-- km:heading ${json} -->T<!-- /km:heading -->`), json).toEqual([p(`<!-- km:heading ${json} -->T<!-- /km:heading -->`)]);
  });

  it('that are not declared, or whose values are refused, are dropped, reported as conversions report losses', () => {
    const { tree, losses } = model.parse(
      '<!-- km:heading {"level":9,"color":"red","textType":"html"} -->\nT\n<!-- /km:heading -->\n<!-- km:image {"src":"javascript:alert(1)","alt":"a\\nb"} /-->',
    );
    expect(shape(tree)).toEqual([
      { type: 'heading', textType: 'plain', value: 'T' },
      { type: 'image', attrs: { alt: 'a b' } },
    ]);
    expect(losses).toEqual([
      { kind: 'attr', name: 'heading.level', count: 1, fallback: '2' },
      { kind: 'attr', name: 'heading.textType', count: 1, fallback: 'plain' },
      { kind: 'attr', name: 'heading.color', count: 1 },
      { kind: 'attr', name: 'image.src', count: 1, fallback: '""' },
      { kind: 'attr', name: 'image.alt', count: 1 },
    ]);
  });
});

describe('what does not match', () => {
  it('reads a value without delimiters as one block of the default type, holding all of it as it is', () => {
    for (const value of ['Plain text', '  two\nlines \n', '# Markdown\n\n**bold**', '<p>HTML</p><!-- a comment -->', '<!--km:paragraph-->', '<!-- km:paragraph'])
      expect(read(value), value).toEqual([p(value)]);
    expect(read('')).toEqual([]);
    expect(read(' \n\t\r\n')).toEqual([]);
    expect(shape(fixtureModel({ defaultTextType: 'markdown' }).parse('# Hi').tree)).toEqual([p('# Hi', 'markdown')]);
    expect(shape(fixtureModel({ defaultBlock: 'heading' }).parse('Hi').tree)).toEqual([{ type: 'heading', textType: 'plain', value: 'Hi' }]);
  });

  it('reads text outside delimiters as blocks of the default type, without the blank lines before and the spaces after', () => {
    expect(read('before\n<!-- km:separator /-->\n\n  middle  \n\n<!-- km:separator /-->after')).toEqual([
      p('before'),
      { type: 'separator' },
      p('  middle'),
      { type: 'separator' },
      p('after'),
    ]);
    expect(read('<!-- km:columns --><!-- km:column -->a<!-- km:separator /-->b<!-- /km:column --><!-- km:column /--><!-- /km:columns -->')).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'column', children: [p('a'), { type: 'separator' }, p('b')] },
          { type: 'column', children: [] },
        ],
      },
    ]);
  });

  it('keeps text a container cannot take as an opaque block of the default type, which stays one block', () => {
    const { tree } = model.parse('<!-- km:columns -->\nloose\n<!-- km:column /-->\n<!-- km:column /-->\n<!-- /km:columns -->');
    expect(shape(tree)).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'paragraph', source: '<!-- km:paragraph -->\nloose\n<!-- /km:paragraph -->' },
          { type: 'column', children: [] },
          { type: 'column', children: [] },
        ],
      },
    ]);
    const value = model.serialize(tree);
    expect(model.serialize(model.parse(value).tree)).toBe(value);
  });

  it('treats a closing delimiter that closes nothing, or with attributes, as text', () => {
    expect(read('<!-- /km:paragraph -->\n<!-- km:separator /-->')).toEqual([p('<!-- /km:paragraph -->'), { type: 'separator' }]);
    expect(read('<!-- km:paragraph -->a<!-- /km:paragraph {"x":1} -->b<!-- /km:paragraph -->')).toEqual([p('a<!-- /km:paragraph {"x":1} -->b')]);
    expect(read('<!-- km:paragraph -->a<!-- /km:heading -->b<!-- /km:paragraph -->')).toEqual([p('a<!-- /km:heading -->b')]);
  });

  it('ends a block left open where its parent ends, or at the end of the value, with what follows inside it', () => {
    expect(read('<!-- km:columns --><!-- km:column --><!-- km:paragraph -->a\n<!-- /km:column --><!-- km:column /--><!-- /km:columns -->')).toEqual([
      {
        type: 'columns',
        children: [
          { type: 'column', children: [p('a')] },
          { type: 'column', children: [] },
        ],
      },
    ]);
    expect(read('<!-- km:paragraph -->\nopen to the end\n')).toEqual([p('open to the end')]);
    expect(read('<!-- km:paragraph -->a\n<!-- km:paragraph -->b')).toEqual([p('a\n<!-- km:paragraph -->b')]);
    expect(read('<!-- km:columns -->\n<!-- km:column -->\n<!-- km:paragraph -->\nx\n<!-- /km:paragraph -->')).toEqual([
      { type: 'columns', children: [{ type: 'column', children: [p('x')] }] },
    ]);
  });

  it('closes the nearest open block of the name of a closing delimiter, and what is open inside it', () => {
    const raw = readDelimiters('<!-- km:a --><!-- km:b --><!-- km:a --><!-- km:c -->x<!-- /km:a -->y<!-- /km:b --><!-- /km:a -->');
    const a = raw.children[0];
    expect([a.name, a.closed]).toEqual(['a', true]);
    const b = a.children[0];
    expect([b.name, b.closed, b.children[0].name, b.children[0].closed, b.children[0].children[0].closed]).toEqual(['b', true, 'a', true, false]);
  });

  it('keeps a block of an unknown type as it is, attributes, content and nesting, and writes it back unchanged', () => {
    const unknown =
      '<!-- km:acme/gallery {"columns":3, "ids" : [1,2]} -->\n  <!-- km:paragraph -->\n  caption\n  <!-- /km:paragraph -->\n<!-- km:acme/item /-->\n<!-- /km:acme/gallery -->';
    const value = `<!-- km:separator /-->\n${unknown}\n<!-- km:acme/x {"a":"<"} /-->`;
    const { tree, losses } = model.parse(value);
    expect(losses).toEqual([]);
    expect(shape(tree)).toEqual([{ type: 'separator' }, { type: 'acme/gallery', source: unknown }, { type: 'acme/x', source: '<!-- km:acme/x {"a":"<"} /-->' }]);
    expect(model.serialize(tree)).toBe(value);
  });

  it('keeps a known block where it may not be, without a required attribute, or a leaf with content, as an opaque block', () => {
    const misplaced = '<!-- km:column -->\n<!-- km:paragraph -->a<!-- /km:paragraph -->\n<!-- /km:column -->';
    const nested = '<!-- km:columns --><!-- km:column /--><!-- km:column /--><!-- /km:columns -->';
    const value = `${misplaced}\n<!-- km:columns -->\n<!-- km:column -->\n${nested}\n<!-- /km:column -->\n<!-- km:paragraph -->x<!-- /km:paragraph -->\n<!-- /km:columns -->\n<!-- km:separator -->text<!-- /km:separator -->`;
    const { tree } = model.parse(value);
    expect(shape(tree)).toEqual([
      { type: 'column', source: misplaced },
      {
        type: 'columns',
        children: [
          { type: 'column', children: [{ type: 'columns', source: nested }] },
          { type: 'paragraph', source: '<!-- km:paragraph -->x<!-- /km:paragraph -->' },
        ],
      },
      { type: 'separator', source: '<!-- km:separator -->text<!-- /km:separator -->' },
    ]);
    expect(model.serialize(model.parse(model.serialize(tree)).tree)).toBe(model.serialize(tree));
    const required = fixtureModel();
    required.registry.register({ name: 'embed', label: 'Embed', attrs: { url: { type: 'string', format: 'url' } } });
    expect(shape(required.parse('<!-- km:embed /-->\n<!-- km:embed {"url":"javascript:x"} /-->\n<!-- km:embed {"url":"https://e.invalid/"} /-->').tree)).toEqual([
      { type: 'embed', source: '<!-- km:embed /-->' },
      { type: 'embed', source: '<!-- km:embed {"url":"javascript:x"} /-->' },
      { type: 'embed', attrs: { url: 'https://e.invalid/' } },
    ]);
  });

  it('closes an opaque block that was left open, so that it stays one block wherever it goes', () => {
    const { tree } = model.parse('<!-- km:acme/x -->\nleft open');
    expect(shape(tree)).toEqual([{ type: 'acme/x', source: '<!-- km:acme/x -->\nleft open\n<!-- /km:acme/x -->' }]);
  });

  it('reads an unknown block once its type is registered', () => {
    const value = '<!-- km:quote {"cite":"x"} -->\nQ\n<!-- /km:quote -->';
    const local = fixtureModel();
    expect(shape(local.parse(value).tree)).toEqual([{ type: 'quote', source: value }]);
    local.registry.register({ name: 'quote', label: 'Quote', attrs: { cite: { type: 'string', default: '' } }, text: { defaultType: 'plain' } });
    expect(shape(local.parse(value).tree)).toEqual([{ type: 'quote', attrs: { cite: 'x' }, textType: 'plain', value: 'Q' }]);
  });

  it('keeps text outside delimiters as an opaque block when the default block is not registered', () => {
    const local = fixtureModel({ defaultBlock: 'missing' });
    const { tree } = local.parse('free text');
    expect(shape(tree)).toEqual([{ type: 'missing', source: '<!-- km:missing -->\nfree text\n<!-- /km:missing -->' }]);
    expect(shape(local.parse(local.serialize(tree)).tree)).toEqual(shape(tree));
  });
});

describe('the value contract', () => {
  it('writes a value read again in its canonical form, which reads as the same tree', () => {
    const value = '<!--  km:heading {"textType":"plain","level":3}-->T<!-- /km:heading -->\n\n\n<!-- km:separator --><!-- /km:separator -->';
    const canonical = model.serialize(model.parse(value).tree);
    expect(canonical).toBe('<!-- km:heading {"level":3} -->\nT\n<!-- /km:heading -->\n<!-- km:separator /-->');
    expect(model.serialize(model.parse(canonical).tree)).toBe(canonical);
  });

  it('does not rewrite the source of a text block when another block changes', () => {
    const source = '  *Markdown*  with <!-- a comment -->\n\n    code\n';
    const value = `<!-- km:paragraph {"textType":"markdown"} -->\n${source}\n<!-- /km:paragraph -->\n<!-- km:heading -->\nT\n<!-- /km:heading -->`;
    const { tree } = model.parse(value);
    const result = model.apply(tree, { op: 'setAttrs', id: tree.blocks[1].id, attrs: { level: 4 } });
    if (!result.ok) throw new Error(result.error.message);
    expect(model.serialize(result.tree)).toContain(`-->\n${source}\n<!--`);
    expect(result.tree.blocks[0]).toBe(tree.blocks[0]);
  });
});

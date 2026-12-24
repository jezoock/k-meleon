// The block model against hostile input (KM-31): values and JSON that try unsafe URLs, prototype keys, forged or unclosed
// delimiters, malformed or huge attributes, unknown types and deep nesting never throw, never bring an unsafe value into a
// tree, and are read and written in time linear in their length.

import { describe, expect, it } from 'vitest';
import { fixtureModel, fixtureRegistry } from '../fixtures/block-types';
import { createBlockModel, defineBlockType, walkBlocks } from '../../src/core/blocks';
import type { Block, BlockOperation, BlockTree, ContainerBlock } from '../../src/core/blocks';
import { expectLinearTime } from '../helpers/timing';

const model = fixtureModel();
const shape = (tree: BlockTree) => model.toJSON(tree).blocks;

/** A model with a container that holds itself, for deep nesting of known blocks. */
const nesting = () => {
  const registry = fixtureRegistry();
  registry.register(defineBlockType({ name: 'group', label: 'Group', container: { groups: ['content'] } }));
  return createBlockModel({ registry });
};

const UNSAFE_URLS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\u0000script:alert(1)',
  '&#106;avascript:alert(1)',
  'javascript&colon;alert(1)',
  '%6A%61vascript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
  'file:///etc/passwd',
];

/** Every `src` of the images of a tree. */
const sources = (tree: BlockTree): unknown[] => {
  const found: unknown[] = [];
  walkBlocks(tree.blocks, block => block.kind === 'leaf' && block.type === 'image' && found.push(block.attrs.src));
  return found;
};

describe('URL attributes', () => {
  it.each(UNSAFE_URLS)('never hold %j, from a value, JSON, a new block or an operation', url => {
    const value = `<!-- km:image ${JSON.stringify({ src: url, alt: 'a' })} /-->`;
    const read = model.parse(value);
    expect(sources(read.tree)).toEqual(['']);
    expect(read.losses).toEqual([{ kind: 'attr', name: 'image.src', count: 1, fallback: '""' }]);
    const json = model.fromJSON({ format: 'k-meleon/blocks', version: 1, blocks: [{ type: 'image', attrs: { src: url } }] });
    expect(json.ok && sources(json.tree)).toEqual(['']);
    expect(model.createBlock('image', { attrs: { src: url } }).ok).toBe(false);
    const tree = read.tree;
    expect(model.apply(tree, { op: 'setAttrs', id: tree.blocks[0].id, attrs: { src: url } }).ok).toBe(false);
    const forged = { ...(tree.blocks[0] as Block), id: 'forged', attrs: { src: url, alt: '' } } as Block;
    expect(model.apply(tree, { op: 'insert', parent: null, index: 0, block: forged }).ok).toBe(false);
  });

  it('keep safe ones', () => {
    for (const url of ['/a.png', 'a.png', '../a.png', '#x', 'https://e.invalid/a.png', 'http://e.invalid/', '//e.invalid/a', '?q=1'])
      expect(sources(model.parse(`<!-- km:image ${JSON.stringify({ src: url })} /-->`).tree), url).toEqual([url]);
  });
});

describe('prototype keys', () => {
  it('are never copied from a value or from JSON, and pollute nothing', () => {
    const value = '<!-- km:heading {"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"prototype":{"polluted":1},"level":3} -->\nT\n<!-- /km:heading -->';
    const { tree, losses } = model.parse(value);
    expect(shape(tree)).toEqual([{ type: 'heading', attrs: { level: 3 }, textType: 'plain', value: 'T' }]);
    expect(losses.map(loss => loss.name)).toEqual(['heading.__proto__', 'heading.constructor', 'heading.prototype']);
    const attrs = (tree.blocks[0] as { attrs: object }).attrs;
    expect(Object.getPrototypeOf(attrs)).toBe(Object.prototype);
    expect(Object.keys(attrs)).toEqual(['level']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    const json = model.fromJSON(`{"format":"k-meleon/blocks","version":1,"blocks":[{"type":"heading","attrs":${value.slice(16, value.indexOf(' -->'))},"value":"T"}]}`);
    expect(json.ok && shape(json.tree)).toEqual(shape(tree));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('are not block types', () => {
    for (const name of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty']) {
      const value = `<!-- km:${name} /-->`;
      expect(shape(model.parse(value).tree), name).toEqual(
        name.startsWith('_') || /[A-Z]/.test(name) ? [{ type: 'paragraph', textType: 'plain', value }] : [{ type: name, source: value }],
      );
    }
  });
});

describe('forged delimiters in content', () => {
  const FORGERIES = [
    '<!-- /km:paragraph -->',
    '<!-- /km:column --><!-- /km:columns --><!-- km:image {"src":"javascript:alert(1)"} /-->',
    '<!-- km:paragraph {"textType":"html"} -->',
    '<!--\t/km:paragraph\t-->',
    '<!--\\ /km:paragraph -->',
    '<!--\\\\\\\\ km:x -->',
    '<!-- km:separator /-->',
    '--><!-- km:separator /--><!--',
  ];

  it('stay content: the content reads back exactly, in a text block of a column, and no block is forged', () => {
    for (const forgery of FORGERIES)
      for (const content of [forgery, `a\n${forgery}\nb`, forgery.repeat(3), `${forgery}\r`]) {
        const created = model.createBlock('columns');
        if (!created.ok) throw new Error(created.error.message);
        let tree = model.apply(model.parse('').tree, { op: 'insert', parent: null, index: 0, block: created.block }).tree as BlockTree;
        const column = (tree.blocks[0] as ContainerBlock).children[0];
        const paragraph = model.createBlock('paragraph', { value: content, textType: 'html' }).block as Block;
        tree = model.apply(tree, { op: 'insert', parent: column.id, index: 0, block: paragraph }).tree as BlockTree;
        const value = model.serialize(tree);
        const read = model.parse(value);
        expect(shape(read.tree), JSON.stringify(content)).toEqual(shape(tree));
        let count = 0;
        walkBlocks(read.tree.blocks, () => count++);
        expect(count, JSON.stringify(content)).toBe(4);
        expect(sources(read.tree)).toEqual([]);
      }
  });
});

describe('unclosed delimiters, malformed attributes, unknown types', () => {
  it('never throw, and keep the text', () => {
    const cases = [
      '<!-- km:columns --><!-- km:column --><!-- km:paragraph -->open',
      '<!-- km:paragraph {"textType":"markdown" -->x<!-- /km:paragraph -->',
      '<!-- km:paragraph {"textType":} -->x<!-- /km:paragraph -->',
      '<!-- km:paragraph {"a":"\\ud800"} -->x<!-- /km:paragraph -->',
      '<!-- km:heading {"level":1e999} -->x<!-- /km:heading -->',
      '<!-- km:x/y/z -->x<!-- /km:x/y/z -->',
      '<!-- km:acme/x {"__proto__":1} -->x',
      '<!-- km:',
      '<!-- km:paragraph',
      '<!-- km:paragraph {',
      '<!-- /km:',
      '<!---->',
      '<!--->',
    ];
    for (const value of cases) {
      const read = model.parse(value);
      const written = model.serialize(read.tree);
      expect(model.serialize(model.parse(written).tree), value).toBe(written);
      expect(written.replace(/\s/g, '').includes('x') || !value.includes('x'), value).toBe(true);
    }
  });

  it('keep an unknown block exactly as it was, hostile attributes and all', () => {
    const value = '<!-- km:acme/evil {"src":"javascript:alert(1)","__proto__":{"x":1}} -->\n<script>alert(1)</script>\n<!-- /km:acme/evil -->';
    const { tree } = model.parse(value);
    expect(shape(tree)).toEqual([{ type: 'acme/evil', source: value }]);
    expect(model.serialize(tree)).toBe(value);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('large and deep input', () => {
  it('reads blocks nested 100,000 deep without overflowing the stack, known or not, and keeps 1,024 levels', () => {
    const deepModel = nesting();
    for (const name of ['group', 'acme/box', 'paragraph']) {
      const value = `<!-- km:${name} -->`.repeat(100_000) + 'deep' + `<!-- /km:${name} -->`.repeat(100_000);
      const { tree } = deepModel.parse(value);
      const written = deepModel.serialize(tree);
      expect(written, name).toContain('deep');
      expect(deepModel.serialize(deepModel.parse(written).tree), name).toBe(written);
    }
    const { tree } = deepModel.parse('<!-- km:group -->'.repeat(2000) + 'deep');
    let depth = 0;
    let innermost: Block | undefined;
    walkBlocks(tree.blocks, (block, level) => level > depth && ((depth = level), (innermost = block)));
    expect(depth).toBe(1024);
    // The deepest group would hold blocks deeper than 1,024 levels: it keeps them as its source.
    expect(innermost?.kind).toBe('opaque');
  });

  it('reads JSON nested 100,000 deep, and huge, without throwing', () => {
    const deepJson = '{"format":"k-meleon/blocks","version":1,"blocks":[' + '{"type":"group","children":['.repeat(100_000) + ']}'.repeat(100_000) + ']}';
    const result = nesting().fromJSON(deepJson);
    expect(result.ok).toBe(true);
    expect(result.ok && result.losses).toEqual([{ kind: 'block', name: 'group', count: 1 }]);
    const wide = `{"format":"k-meleon/blocks","version":1,"blocks":[${'[[[[[[[[[[1]]]]]]]]]],'.repeat(100_000)}1]}`;
    expect(model.fromJSON(wide)).toMatchObject({ ok: true, losses: [{ kind: 'block', name: '(invalid)', count: 100_001 }] });
    const deepArray = `{"format":"k-meleon/blocks","version":1,"blocks":[{"type":"image","attrs":{"alt":${'['.repeat(100_000)}${']'.repeat(100_000)}}}]}`;
    expect(model.fromJSON(deepArray)).toMatchObject({ ok: true, losses: [{ kind: 'attr', name: 'image.alt', count: 1 }] });
  });

  it('keeps at most 100,000 blocks of a value; the rest is text, in one block', () => {
    const { tree, losses } = model.parse('<!-- km:separator /-->'.repeat(100_005));
    expect(tree.blocks).toHaveLength(100_000);
    expect(tree.blocks[99_999]).toMatchObject({ kind: 'text', value: '<!-- km:separator /-->'.repeat(6) });
    expect(losses).toEqual([{ kind: 'block', name: 'separator', count: 6, fallback: 'paragraph' }]);
  });

  it('drops attributes of a delimiter longer than 64 KiB, and reports it', () => {
    const { tree, losses } = model.parse(`<!-- km:image {"src":"/a","alt":"${'a'.repeat(70_000)}"} /-->`);
    expect(shape(tree)).toEqual([{ type: 'image' }]);
    expect(losses).toEqual([{ kind: 'attr', name: 'image.*', count: 1, fallback: 'defaults' }]);
  });
});

/** Reads a value and writes it. */
const roundTrip = (value: string) => model.serialize(model.parse(value).tree);

describe('reading and writing in linear time', () => {
  it.each<[string, (size: number) => string, number]>([
    ['100,000 delimiters', size => '<!-- km:paragraph -->\na\n<!-- /km:paragraph -->\n'.repeat(size / 2), 100_000],
    [
      'containers and leaves',
      size => '<!-- km:columns --><!-- km:column --><!-- km:separator /--><!-- /km:column --><!-- km:column /--><!-- /km:columns -->'.repeat(size / 6),
      100_000,
    ],
    ['deep nesting of known blocks', size => '<!-- km:group -->'.repeat(size) + 'x' + '<!-- /km:group -->'.repeat(size), 100_000],
    ['deep nesting of unknown blocks', size => '<!-- km:acme/box -->'.repeat(size) + 'x' + '<!-- /km:acme/box -->'.repeat(size), 100_000],
    ['nesting that never closes', size => '<!-- km:column -->'.repeat(size), 100_000],
    ['many unclosed text blocks', size => '<!-- km:paragraph -->a'.repeat(size), 100_000],
    ['many closings that close nothing', size => '<!-- /km:paragraph -->'.repeat(size), 100_000],
    ['many openings without -->', size => '<!-- km:acme/x {"a":1} '.repeat(size), 100_000],
    ['many openings before one -->', size => '<!-- km:x {"a":"'.repeat(size) + '"} -->', 100_000],
    ['long attribute JSON', size => `<!-- km:heading {"level":1,"x":"${'a'.repeat(size * 10)}"} -->T<!-- /km:heading -->`, 100_000],
    ['long attributes, many times', size => `<!-- km:image {"src":"/${'a'.repeat(500)}","alt":"${'b'.repeat(500)}"} /-->`.repeat(size / 50), 100_000],
    ['malformed attribute JSON', size => '<!-- km:heading {"level":[[[[{"a":} -->T<!-- /km:heading -->'.repeat(size / 4), 100_000],
    ['long whitespace in a delimiter', size => `<!--${' '.repeat(size * 10)}km:paragraph${' '.repeat(size * 10)}-->x`, 100_000],
    ['long whitespace after <!--', size => `<!--${' \n'.repeat(size)}`.repeat(4), 100_000],
    ['many <!-- in content', size => `<!-- km:paragraph -->${'<!--'.repeat(size)}<!-- /km:paragraph -->`, 100_000],
    ['many delimiters in content', size => `<!-- km:paragraph -->${'<!--\\\\\\ km:x -->'.repeat(size / 2)}<!-- /km:paragraph -->`, 100_000],
    ['many escapes in content', size => `<!-- km:paragraph -->${'<!--'.concat('\\'.repeat(50)).repeat(size / 10)}<!-- /km:paragraph -->`, 100_000],
    ['a long name', size => `<!-- km:${'a'.repeat(size * 10)} -->`, 100_000],
    ['text without delimiters', size => 'Some text <!-- a comment --> and more\n'.repeat(size), 100_000],
  ])('reads and writes %s', (name, input, size) => {
    const deepModel = nesting();
    expectLinearTime(input, value => deepModel.serialize(deepModel.parse(value).tree), size, name);
  });

  it('writes content full of what would read as delimiters', () => {
    expectLinearTime(
      size => {
        const block = model.createBlock('paragraph', { value: '<!-- km:paragraph --><!-- /km:paragraph -->'.repeat(size) });
        return model.apply(model.parse('').tree, { op: 'insert', parent: null, index: 0, block: block.block as Block }).tree as BlockTree;
      },
      tree => model.serialize(tree),
      50_000,
      'escaping',
    );
    expect(roundTrip('<!-- km:paragraph -->\n<!--\\ km:x\n<!-- /km:paragraph -->')).toBe('<!-- km:paragraph -->\n<!--\\ km:x\n<!-- /km:paragraph -->');
  });

  it.each<[string, (size: number) => string, number]>([
    [
      'many blocks',
      size => JSON.stringify({ format: 'k-meleon/blocks', version: 1, blocks: Array.from({ length: size }, (_, i) => ({ type: 'paragraph', textType: 'plain', value: `p${i}` })) }),
      50_000,
    ],
    ['deep JSON', size => '{"format":"k-meleon/blocks","version":1,"blocks":[' + '{"type":"group","children":['.repeat(size) + ']}'.repeat(size) + ']}', 100_000],
    ['deep unknown blocks', size => '{"format":"k-meleon/blocks","version":1,"blocks":[' + '{"type":"acme/box","children":['.repeat(size) + ']}'.repeat(size) + ']}', 100_000],
    [
      'opaque sources',
      size =>
        JSON.stringify({
          format: 'k-meleon/blocks',
          version: 1,
          blocks: Array.from({ length: size / 10 }, () => ({ type: 'acme/x', source: '<!-- km:acme/x -->\nx\n<!-- /km:acme/x -->' })),
        }),
      100_000,
    ],
  ])('reads JSON of %s', (name, input, size) => {
    const deepModel = nesting();
    expectLinearTime(input, json => deepModel.fromJSON(json), size, name);
  });

  // Containers 1,000 deep with a block beside each, and a large block at the bottom: each part is written once.
  const deepWithSiblings = (size: number) =>
    `${'<!-- km:group --><!-- km:separator /-->'.repeat(1000)}<!-- km:paragraph -->${'x'.repeat(size * 10)}<!-- /km:paragraph -->${'<!-- /km:group -->'.repeat(1000)}`;

  it('writes a value, and its JSON, at any depth', () => {
    const deepModel = nesting();
    expectLinearTime(
      size => deepModel.parse(deepWithSiblings(size)).tree,
      tree => deepModel.serialize(tree),
      100_000,
      'serialize, 1,000 deep',
    );
    expectLinearTime(
      size => deepModel.parse(deepWithSiblings(size)).tree,
      tree => deepModel.toJSON(tree),
      100_000,
      'toJSON, 1,000 deep',
    );
    expectLinearTime(
      size => JSON.stringify(deepModel.toJSON(deepModel.parse(deepWithSiblings(size)).tree)),
      json => deepModel.fromJSON(json),
      100_000,
      'fromJSON, 1,000 deep',
    );
    // Blocks of types not registered, written into the source of one opaque block.
    expectLinearTime(
      size =>
        `{"format":"k-meleon/blocks","version":1,"blocks":[${'{"type":"acme/g","children":[{"type":"separator"},'.repeat(1000)}${JSON.stringify({ type: 'paragraph', value: 'x'.repeat(size * 10) })}${']}'.repeat(1000)}]}`,
      json => deepModel.fromJSON(json),
      100_000,
      'fromJSON of blocks not registered, 1,000 deep',
    );
  });
});

describe('operations in linear time', () => {
  const deepModel = nesting();
  const parsed = (value: string) => deepModel.parse(value).tree;
  const paragraphs = (size: number) => parsed('<!-- km:paragraph -->\na\n<!-- /km:paragraph -->\n'.repeat(size));

  it.each<[string, (size: number) => BlockOperation[] | ((tree: BlockTree) => BlockOperation[]), (size: number) => BlockTree]>([
    ['removes', () => tree => tree.blocks.map(block => ({ op: 'remove', id: block.id })), paragraphs],
    ['removes, from the end', () => tree => [...tree.blocks].reverse().map(block => ({ op: 'remove', id: block.id })), paragraphs],
    ['text set, from the end', () => tree => [...tree.blocks].reverse().map(block => ({ op: 'setText', id: block.id, value: 'z' })), paragraphs],
    ['duplicates', () => tree => tree.blocks.map(block => ({ op: 'duplicate', id: block.id })), paragraphs],
    [
      'moves into groups',
      () => tree =>
        tree.blocks
          .filter(block => block.type === 'paragraph')
          .map((block, i) => ({ op: 'move', id: block.id, parent: tree.blocks[tree.blocks.length - 1 - (i % 100)].id, index: 0 })),
      size => parsed(`${'<!-- km:paragraph -->\na\n<!-- /km:paragraph -->\n'.repeat(size)}${'<!-- km:group /-->'.repeat(100)}`),
    ],
  ])('applies a list of %s', (name, list, input) => {
    expectLinearTime(
      size => {
        const tree = input(size);
        const operations = list(size);
        return { tree, operations: typeof operations === 'function' ? operations(tree) : operations };
      },
      ({ tree, operations }) => {
        const result = deepModel.apply(tree, operations);
        if (!result.ok) throw new Error(result.error.message);
      },
      20_000,
      name,
    );
  });

  it('undoes a list of removes', () => {
    expectLinearTime(
      size => {
        const tree = paragraphs(size);
        const result = deepModel.apply(
          tree,
          tree.blocks.map(block => ({ op: 'remove', id: block.id })),
        );
        if (!result.ok) throw new Error(result.error.message);
        return result;
      },
      result => {
        const undone = deepModel.apply(result.tree as BlockTree, result.inverse as BlockOperation[]);
        if (!undone.ok) throw new Error(undone.error.message);
      },
      20_000,
      'undo of removes',
    );
  });

  it('lists where a block can move', () => {
    expectLinearTime(
      size => parsed(`<!-- km:paragraph -->x<!-- /km:paragraph -->${'<!-- km:group /-->'.repeat(size)}`),
      tree => deepModel.moveTargets(tree, tree.blocks[0].id),
      20_000,
      'targets',
    );
    expectLinearTime(
      size => parsed(`<!-- km:group -->${'<!-- km:separator /-->'.repeat(size)}<!-- /km:group -->${'<!-- km:group /-->'.repeat(size / 10)}`),
      tree => deepModel.moveTargets(tree, tree.blocks[0].id),
      20_000,
      'targets of a large block',
    );
    expectLinearTime(
      size => parsed(`<!-- km:acme/big -->${'y'.repeat(size * 50)}<!-- /km:acme/big -->${'<!-- km:group /-->'.repeat(size / 10)}`),
      tree => deepModel.moveTargets(tree, tree.blocks[0].id),
      20_000,
      'targets of a large opaque block',
    );
  });
});

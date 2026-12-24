import { describe, expect, it } from 'vitest';
import { fixtureModel } from '../../../test/fixtures/block-types';
import type { BlockDocumentJson, BlockJson, BlockTree } from './types';

const model = fixtureModel();
const doc = (blocks: unknown[]) => ({ format: 'k-meleon/blocks', version: 1, blocks });
const read = (json: unknown) => {
  const result = model.fromJSON(json);
  if (!result.ok) throw new Error(result.error);
  return { blocks: model.toJSON(result.tree).blocks, losses: result.losses, tree: result.tree };
};

const VALUE = `<!-- km:heading {"level":1} -->
Title
<!-- /km:heading -->
<!-- km:columns -->
<!-- km:column -->
<!-- km:paragraph {"textType":"markdown"} -->
*A*
<!-- /km:paragraph -->
<!-- /km:column -->
<!-- km:column -->
<!-- km:image {"src":"/i.png"} /-->
<!-- /km:column -->
<!-- /km:columns -->
<!-- km:acme/x {"a":[1,2]} /-->`;

describe('the JSON form', () => {
  it('writes a tree without ids, attributes equal to their default left out', () => {
    const tree = model.parse(VALUE).tree;
    const json: BlockDocumentJson = model.toJSON(tree);
    expect(json).toEqual({
      format: 'k-meleon/blocks',
      version: 1,
      blocks: [
        { type: 'heading', attrs: { level: 1 }, textType: 'plain', value: 'Title' },
        {
          type: 'columns',
          children: [
            { type: 'column', children: [{ type: 'paragraph', textType: 'markdown', value: '*A*' }] },
            { type: 'column', children: [{ type: 'image', attrs: { src: '/i.png' } }] },
          ],
        },
        { type: 'acme/x', source: '<!-- km:acme/x {"a":[1,2]} /-->' },
      ],
    });
    expect(JSON.stringify(json)).not.toMatch(/"id"/);
  });

  it('reads what it wrote, as an object or as text, into the same tree', () => {
    const tree = model.parse(VALUE).tree;
    const json = model.toJSON(tree);
    for (const input of [json, JSON.stringify(json)]) {
      const result = read(input);
      expect(result.blocks).toEqual(json.blocks);
      expect(result.losses).toEqual([]);
      expect(model.serialize(result.tree)).toBe(model.serialize(tree));
    }
  });

  it.each<[string, unknown, RegExp]>([
    ['text that is not JSON', '{"format":', /not JSON/],
    ['an array', [], /is an object/],
    ['null', null, /is an object/],
    ['another format', { format: 'other', version: 1, blocks: [] }, /not of the format/],
    ['a later version', { format: 'k-meleon/blocks', version: 2, blocks: [] }, /version 2/],
    ['no version', { format: 'k-meleon/blocks', blocks: [] }, /version undefined/],
    ['no blocks', { format: 'k-meleon/blocks', version: 1 }, /no "blocks" list/],
  ])('refuses %s, without throwing', (_name, input, message) => {
    const result = model.fromJSON(input);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(message);
  });

  it('reads attributes against their type: refused or unknown ones are dropped for their default, and reported', () => {
    const { blocks, losses } = read(
      doc([
        { type: 'heading', attrs: { level: 12, color: 'red' }, textType: 'html', value: 'T' },
        { type: 'image', attrs: { src: 'javascript:alert(1)', alt: 3 } },
        { type: 'image', attrs: 'src=x' },
        { type: 'paragraph', attrs: { textType: 'markdown' }, value: 'p' },
      ]),
    );
    expect(blocks).toEqual([{ type: 'heading', textType: 'plain', value: 'T' }, { type: 'image' }, { type: 'image' }, { type: 'paragraph', textType: 'plain', value: 'p' }]);
    expect(losses).toEqual([
      { kind: 'attr', name: 'heading.level', count: 1, fallback: '2' },
      { kind: 'attr', name: 'heading.textType', count: 1, fallback: 'plain' },
      { kind: 'attr', name: 'heading.color', count: 1 },
      { kind: 'attr', name: 'image.src', count: 1, fallback: '""' },
      { kind: 'attr', name: 'image.alt', count: 1, fallback: '""' },
      { kind: 'attr', name: 'image.*', count: 1, fallback: 'defaults' },
      { kind: 'attr', name: 'paragraph.textType', count: 1 },
    ]);
  });

  it('never copies __proto__, constructor or prototype keys', () => {
    const json = JSON.parse(
      '{"format":"k-meleon/blocks","version":1,"blocks":[{"type":"heading","attrs":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"prototype":1,"level":3},"textType":"plain","value":"x","__proto__":{"kind":"leaf"}}]}',
    );
    const { blocks, losses, tree } = read(json);
    expect(blocks).toEqual([{ type: 'heading', attrs: { level: 3 }, textType: 'plain', value: 'x' }]);
    expect(losses.map(loss => loss.name)).toEqual(['heading.__proto__', 'heading.constructor', 'heading.prototype']);
    expect(Object.getPrototypeOf(tree.blocks[0].kind === 'text' && tree.blocks[0].attrs)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const custom = fixtureModel();
    custom.registry.register({ name: 'data', label: 'Data', attrs: { value: { type: 'json', default: null } } });
    const result = custom.fromJSON(JSON.parse('{"format":"k-meleon/blocks","version":1,"blocks":[{"type":"data","attrs":{"value":{"a":{"__proto__":{"polluted":1}}}}}]}'));
    expect(result.ok && custom.toJSON(result.tree).blocks).toEqual([{ type: 'data' }]);
    expect(result.ok && result.losses).toEqual([{ kind: 'attr', name: 'data.value', count: 1, fallback: 'null' }]);
  });

  it('keeps a block of an unknown type, or where it may not be, or without a required attribute, as an opaque block that reads back as itself', () => {
    const custom = fixtureModel();
    custom.registry.register({ name: 'embed', label: 'Embed', attrs: { url: { type: 'string', format: 'url' } } });
    const result = custom.fromJSON(
      doc([
        { type: 'acme/gallery', attrs: { n: 2 }, children: [{ type: 'paragraph', textType: 'markdown', value: '<!-- km:x -->' }, { type: 'acme/item' }] },
        { type: 'acme/text', textType: 'markdown', value: 'a' },
        { type: 'column', children: [] },
        { type: 'embed', attrs: { url: 'javascript:x' } },
      ]),
    );
    if (!result.ok) throw new Error(result.error);
    const blocks = custom.toJSON(result.tree).blocks as { type: string; source: string }[];
    expect(blocks.map(block => [block.type, block.source])).toEqual([
      [
        'acme/gallery',
        '<!-- km:acme/gallery {"n":2} -->\n<!-- km:paragraph {"textType":"markdown"} -->\n<!--\\ km:x -->\n<!-- /km:paragraph -->\n<!-- km:acme/item /-->\n<!-- /km:acme/gallery -->',
      ],
      ['acme/text', '<!-- km:acme/text {"textType":"markdown"} -->\na\n<!-- /km:acme/text -->'],
      ['column', '<!-- km:column -->\n<!-- /km:column -->'],
      ['embed', '<!-- km:embed {"url":"javascript:x"} /-->'],
    ]);
    expect(result.losses).toEqual([]);
    const value = custom.serialize(result.tree);
    expect(custom.toJSON(custom.parse(value).tree).blocks).toEqual(blocks);
  });

  it('reads the source of an opaque block where it is: as a block, once it can be one', () => {
    const { blocks } = read(
      doc([
        { type: 'paragraph', source: '<!-- km:paragraph -->\nnow known\n<!-- /km:paragraph -->' },
        { type: 'x', source: 'loose text' },
      ]),
    );
    expect(blocks).toEqual([
      { type: 'paragraph', textType: 'plain', value: 'now known' },
      { type: 'paragraph', textType: 'plain', value: 'loose text' },
    ]);
  });

  it('drops entries that are not blocks, and reports them', () => {
    const { blocks, losses } = read(doc([1, null, 'paragraph', [], { type: 'Bad Name' }, { type: 'x', source: 5 }, { type: 'separator', children: [{ type: 'paragraph' }] }]));
    expect(blocks).toEqual([{ type: 'separator', source: '<!-- km:separator -->\n<!-- km:paragraph /-->\n<!-- /km:separator -->' }]);
    expect(losses).toEqual([
      { kind: 'block', name: '(invalid)', count: 5 },
      { kind: 'block', name: 'x', count: 1 },
    ]);
  });

  it('never throws on a hostile object', () => {
    const hostile = { format: 'k-meleon/blocks', version: 1, blocks: [{}] };
    Object.defineProperty(hostile.blocks[0], 'type', {
      enumerable: true,
      get: () => {
        throw new Error('boom');
      },
    });
    expect(model.fromJSON(hostile)).toMatchObject({ ok: false, error: expect.stringMatching(/boom/) });
    const proxy = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          throw new Error('trap');
        },
      },
    );
    expect(model.fromJSON(proxy)).toMatchObject({ ok: false });
  });
});

/** A JSON tree of columns nested `depth` deep, through column > columns, for the bounds. */
const deep = (depth: number): BlockJson => {
  let block: BlockJson = { type: 'paragraph', textType: 'plain', value: 'deep' };
  for (let i = 0; i < depth; i++) block = { type: 'acme/box', children: [block] };
  return block;
};

describe('the bounds of the JSON form', () => {
  it('drops blocks deeper than 1,024 levels, and reports them', () => {
    const result = model.fromJSON(doc([deep(5000)]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.losses).toEqual([{ kind: 'block', name: 'acme/box', count: 1 }]);
    const opaque = result.tree.blocks[0];
    expect(opaque.kind).toBe('opaque');
  });

  it('keeps at most 100,000 blocks, and reports the others', () => {
    const blocks = Array.from({ length: 100_010 }, () => ({ type: 'separator' }));
    const result = model.fromJSON(doc(blocks));
    if (!result.ok) throw new Error(result.error);
    expect(result.tree.blocks).toHaveLength(100_000);
    expect(result.losses).toEqual([{ kind: 'block', name: 'separator', count: 10 }]);
  });

  it('refuses attributes longer than 64 KiB of JSON, or nested deeper than 64 levels', () => {
    const custom = fixtureModel();
    custom.registry.register({ name: 'data', label: 'Data', attrs: { value: { type: 'json', default: null } } });
    let nested: unknown = 1;
    for (let i = 0; i < 100; i++) nested = [nested];
    const result = custom.fromJSON(
      doc([
        { type: 'data', attrs: { value: 'x'.repeat(70_000) } },
        { type: 'data', attrs: { value: nested } },
      ]),
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.tree.blocks.map(block => block.kind)).toEqual(['leaf', 'leaf']);
    expect(result.losses).toEqual([
      { kind: 'attr', name: 'data.*', count: 1, fallback: 'defaults' },
      { kind: 'attr', name: 'data.value', count: 1, fallback: 'null' },
    ]);
  });
});

describe('the JSON form and the string value', () => {
  it('give the same tree', () => {
    const fromValue: BlockTree = model.parse(VALUE).tree;
    const result = model.fromJSON(model.toJSON(fromValue));
    if (!result.ok) throw new Error(result.error);
    expect(model.serialize(result.tree)).toBe(model.serialize(fromValue));
  });
});

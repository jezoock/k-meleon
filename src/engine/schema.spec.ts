import { describe, expect, it } from 'vitest';
import { DOMSerializer } from 'prosemirror-model';
import type { TextType } from '../core';
import { markdown, markdownWithMentions, screenplay, textTypes } from '../../test/fixtures/text-types';
import { plain } from '../types/plain';
import { markdown as markdownType } from '../types/markdown';
import { compileSchema } from './schema';

describe('compileSchema', () => {
  it('compiles plain: a document of paragraphs without marks', () => {
    const schema = compileSchema(plain);
    expect(Object.keys(schema.nodes)).toEqual(['doc', 'paragraph', 'text']);
    expect(Object.keys(schema.marks)).toEqual([]);
    expect(schema.topNodeType.contentMatch.defaultType?.name).toBe('paragraph');
    expect(schema.nodes.paragraph.isTextblock).toBe(true);
    expect(schema.nodes.paragraph.spec.marks).toBe('');
  });

  it.each(textTypes.map(type => [type.name, type] as const))('compiles the schema of the %s fixture', (_name, type) => {
    expect(() => compileSchema(type as TextType)).not.toThrow();
  });

  it('compiles the Markdown type: its marks, inline code as raw (no input rules in it), the blocks that keep their type when pasted', () => {
    const schema = compileSchema(markdownType);
    expect(Object.keys(schema.marks)).toEqual(['bold', 'italic', 'strike', 'code', 'link']);
    expect(schema.marks.code.spec.code).toBe(true);
    expect(schema.nodes.codeBlock.spec.code).toBe(true);
    for (const name of ['heading', 'blockquote', 'listItem', 'codeBlock']) expect(schema.nodes[name].spec.defining, name).toBe(true);
    expect(schema.nodes.listItem.spec.content).toBe('block+');
  });

  it('puts the default block first, so that it is the one the engine fills with', () => {
    const type = { ...plain, schema: { blocks: { heading: {}, line: {} } }, syntax: { defaultBlock: 'line' } } satisfies TextType;
    expect(compileSchema(type).topNodeType.contentMatch.defaultType?.name).toBe('line');
  });

  it('refuses a schema without its default block', () => {
    const type = { ...plain, schema: { blocks: { line: {} } } } satisfies TextType;
    expect(() => compileSchema(type)).toThrow(/no block "paragraph"/);
  });

  it('compiles attributes, groups, marks and atoms', () => {
    const schema = compileSchema(markdownWithMentions);
    expect(schema.nodes.heading.create({ level: 2 }).attrs).toEqual({ level: 2 });
    expect(() => schema.nodes.heading.create({ level: 'two' })).toThrow(/level/);
    expect(schema.nodes.listItem.spec.content).toBe('paragraph block*');
    expect(schema.nodes.codeBlock.spec.code).toBe(true);
    expect(schema.marks.code.excludes(schema.marks.bold)).toBe(true);
    expect(schema.marks.link.spec.inclusive).toBe(false);
    const entity = schema.nodes.entity.create({ kind: 'user', id: '42', label: '@Léa' });
    expect(entity.isInline && entity.isAtom).toBe(true);
    expect(schema.text('Hi ').textContent + schema.nodes.paragraph.create(null, [schema.text('Hi '), entity]).textContent).toBe('Hi Hi @Léa');
  });

  it('renders the standard vocabulary, render specs, and other nodes as km-<kind>-<name>', () => {
    const render = (type: TextType, json: object) => {
      const schema = compileSchema(type);
      const element = DOMSerializer.fromSchema(schema).serializeNode(schema.nodeFromJSON(json)) as HTMLElement;
      return element.outerHTML;
    };
    expect(render(markdown, { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'T', marks: [{ type: 'bold' }] }] })).toBe('<h3><strong>T</strong></h3>');
    expect(render(screenplay, { type: 'sceneHeading', content: [{ type: 'text', text: 'INT.' }] })).toMatch(/^<(div|p|h\d)( data-number)? class="[^"]*">INT.<\/\1>$/);
    const custom = { ...plain, schema: { blocks: { paragraph: {}, aside: { content: 'paragraph+' } } } } satisfies TextType;
    expect(render(custom, { type: 'aside', content: [{ type: 'paragraph' }] })).toBe('<div class="km-block-aside"><p></p></div>');
  });
});

import { describe, expect, it } from 'vitest';
import { checkSchema, checkSyntax, readValue, writeValue } from '../../core/format';
import { inputRulesOf } from '../../core/input-rules';
import { CORE_COMMAND_IDS, createTextTypeRegistry } from '../../core';
import type { KeyBinding, KmDocument, ToolbarItem } from '../../core';
import { BUILT_IN_TYPES } from '../../built-in-types';
import { markdown } from './index';
import defaults from './index';

const commandIds = (markdown.commands ?? []).map(command => command.id);
const buttons = (items: readonly ToolbarItem[]): string[] => items.flatMap(item => (item === 'separator' ? [] : 'items' in item ? buttons(item.items) : [item.command]));

describe('the Markdown type', () => {
  it('is a data module: exported by name and as the default, with its name and MIME type', () => {
    expect(defaults).toBe(markdown);
    expect(markdown).toMatchObject({ name: 'markdown', mimeType: 'text/markdown' });
    expect(JSON.parse(JSON.stringify(markdown))).toEqual(markdown);
  });

  it('has a valid schema and syntax', () => {
    expect(() => checkSchema(markdown)).not.toThrow();
    expect(() => checkSyntax(markdown)).not.toThrow();
  });

  it('is one of the built-in types, loaded on demand', async () => {
    expect(BUILT_IN_TYPES.map(([name]) => name)).toContain('markdown');
    const registry = createTextTypeRegistry();
    BUILT_IN_TYPES.forEach(([name, loader]) => registry.register(name, loader));
    expect(await registry.load('markdown')).toBe(markdown);
  });

  it('has a command for each toolbar button and key binding', () => {
    const known = new Set<string>([...commandIds, ...CORE_COMMAND_IDS]);
    for (const command of buttons(markdown.toolbar ?? [])) expect(known.has(command), command).toBe(true);
    for (const binding of Object.values(markdown.keymap ?? {}) as KeyBinding[])
      expect(known.has(typeof binding === 'string' ? binding : binding.command), JSON.stringify(binding)).toBe(true);
  });

  it('has the toolbar of the rich text fixture plus strikethrough, code block and horizontal rule', () => {
    const shown = buttons(markdown.toolbar ?? []);
    for (const command of ['bold', 'italic', 'strike', 'code', 'link', 'heading-1', 'bullet-list', 'ordered-list', 'blockquote', 'code-block', 'horizontal-rule'])
      expect(shown).toContain(command);
    const icons = JSON.stringify(markdown.toolbar);
    expect(icons).toContain('"strikethrough"');
    expect(icons).toContain('"horizontal-rule"');
  });

  it('has a label for the name of every block, mark and atom, and command', () => {
    const labels = markdown.labels ?? {};
    for (const spec of [markdown.schema.blocks, markdown.schema.marks ?? {}, markdown.schema.atoms ?? {}])
      for (const [name, node] of Object.entries(spec)) expect(labels[(node as { label?: string }).label ?? name], name).toBeTruthy();
  });

  it('derives its input rules from its syntax', () => {
    expect(inputRulesOf(markdown).length).toBeGreaterThan(10);
  });

  it('links: the link command sets the link mark with the arguments it is given, and asks for them with a prompt', () => {
    const link = (markdown.commands ?? []).find(command => command.id === 'link');
    expect(link?.run).toEqual([{ op: 'addMark', mark: 'link', extend: true, insert: { text: 'text', fallback: 'href' } }]);
    expect(link?.prompt?.fields).toEqual([
      { name: 'href', label: 'url', kind: 'url', required: true, from: { mark: 'link' } },
      { name: 'text', label: 'text', kind: 'text', atCaretOutside: 'link' },
      { name: 'title', label: 'title', kind: 'text', from: { mark: 'link' } },
    ]);
    expect(link?.prompt?.remove).toEqual({ command: 'unlink', label: 'removeLink' });
    expect((markdown.commands ?? []).find(command => command.id === 'unlink')?.run).toEqual([{ op: 'removeMark', mark: 'link', extend: true }]);
    expect(markdown.keymap?.['Mod-k']).toBe('link');
    expect(markdown.keymap?.['Alt-Shift-k']).toBe('unlink');
  });

  describe('values', () => {
    const doc = (source: string) => readValue(markdown, source);

    it('reads and writes the subset', () => {
      const source =
        '# Title\n\nSome **bold**, *italic*, ~~strike~~ and `code`, a [link](https://example.com "t"), an ![image](/i.png).\\\nA hard break.\n\n> quote\n\n- a\n- b\n\n3. c\n\n```js\nlet x;\n```\n\n---';
      expect(writeValue(markdown, doc(source))).toBe(source);
    });

    it('writes a destination with spaces or parentheses in angle brackets, others as they are', () => {
      const written = (href: string) =>
        writeValue(markdown, {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href, title: null } }] }] }],
        } as KmDocument);
      expect(written('https://example.com/a')).toBe('[x](https://example.com/a)');
      expect(written('/a b')).toBe('[x](</a b>)');
      expect(written('/a(b)')).toBe('[x](</a(b)>)');
    });

    it('writes setext headings, indented code and autolinks as ATX, fenced and inline links', () => {
      expect(writeValue(markdown, doc('Title\n=====\n\n    code\n\n<https://example.com>'))).toBe('# Title\n\n```\ncode\n```\n\n[https://example.com](https://example.com)');
    });

    it('reads what it does not support as text', () => {
      expect(JSON.stringify(doc('<div>*x*</div>'))).not.toContain('"div"');
      expect(doc('[ref]: /url').content?.[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: '[ref]: /url' }] });
      expect(doc('| a | b |\n| - | - |').content?.[0].type).toBe('paragraph');
      expect(doc('- [ ] task').content?.[0].type).toBe('bulletList');
      expect(JSON.stringify(doc('- [ ] task'))).toContain('[ ] task');
    });

    it('round-trips what is read as text', () => {
      for (const source of ['<div>x</div>', '[ref]: /url', '| a | b |', '<span>inline</span> html']) {
        const written = writeValue(markdown, doc(source));
        expect(doc(written)).toEqual(doc(source));
      }
    });
  });
});

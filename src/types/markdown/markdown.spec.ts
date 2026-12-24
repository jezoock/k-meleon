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
      expect(JSON.stringify(doc('- [] task'))).toContain('[] task');
    });

    it('round-trips what is read as text', () => {
      for (const source of ['<div>x</div>', '[ref]: /url', '| a | b |', '<span>inline</span> html']) {
        const written = writeValue(markdown, doc(source));
        expect(doc(written)).toEqual(doc(source));
      }
    });
  });
});

// The info string of a fence: `language` takes its first word, one token, `info` what follows it (KM-37).
describe('the info string of a code block', () => {
  const read = (source: string) => readValue(markdown, source);
  const write = (document: KmDocument) => writeValue(markdown, document);
  const code = (language: string | null, info: string | null) =>
    ({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language, info }, content: [{ type: 'text', text: 'x' }] }] }) as KmDocument;
  const fence = (info: string, mark = '```') => `${mark}${info}\nx\n${mark}`;

  it.each([
    ['nothing', fence(''), null, null, fence('')],
    ['a language', fence('js'), 'js', null, fence('js')],
    ['spaces only after the language', fence('js   '), 'js', null, fence('js')],
    ['a rest with quotes', fence('js title="a b" {1,3}'), 'js', 'title="a b" {1,3}', fence('js title="a b" {1,3}')],
    ['spaces around and between', '~~~~   js    a  b  \nx\n~~~~', 'js', 'a  b', fence('js a  b')],
    ['braces', fence(' {.haskell}', '~~~'), '.haskell', '{.haskell}', fence('{.haskell}')],
    ['braces after the language', fence('js {.numbered}'), 'js', '{.numbered}', fence('js {.numbered}')],
    ['a first word that is not a token', fence('js,linenos=1 x'), 'js', 'js,linenos=1 x', fence('js,linenos=1 x')],
    ['no token at all', fence('{} !'), null, '{} !', fence('{} !')],
    ['non-ASCII', fence('föö'), 'f', 'föö', fence('föö')],
    ['non-ASCII after the language', fence('js título="ñ 𝒳"'), 'js', 'título="ñ 𝒳"', fence('js título="ñ 𝒳"')],
    ['a backtick', fence('js `a`', '~~~'), 'js', '`a`', fence('js `a`', '~~~')],
    ['a tilde', fence('js ~a'), 'js', '~a', fence('js ~a')],
    ['a backtick and a tilde', fence('js &#96;~'), 'js', '`~', fence('js &#96;~')],
    ['an entity', fence('js a&ouml;b'), 'js', 'aöb', fence('js aöb')],
    ['a reference written as text', fence('js &amp;amp;'), 'js', '&amp;', fence('js \\&amp;')],
    ['an ampersand', fence('js a & b'), 'js', 'a & b', fence('js a & b')],
    ['escapes', fence('js a\\"b \\[1\\] \\<c>'), 'js', 'a"b [1] <c>', fence('js a"b [1] <c>')],
    ['a backslash', fence('js C:\\dir'), 'js', 'C:\\dir', fence('js C:\\dir')],
    ['a backslash before punctuation', fence('js a\\\\*'), 'js', 'a\\*', fence('js a\\\\*')],
    ['the language again', fence('x x'), 'x', 'x x', fence('x x')],
    ['the language in braces again', fence('js {js}'), 'js', 'js {js}', fence('js {js}')],
    ['control characters and tabs', fence('js a\u0000b\tc\u0007\u0085d'), 'js', 'ab c d', fence('js ab c d')],
    ['a line end as a reference', fence('js a&#10;```', '~~~'), 'js', 'a ```', fence('js a ```', '~~~')],
    ['a space as a reference', fence('js&#32;a'), 'js', 'a', fence('js a')],
  ])('%s', (_name, source, language, info, written) => {
    expect(read(source)).toEqual(code(language, info));
    expect(write(read(source))).toBe(written);
    expect(read(written)).toEqual(code(language, info));
  });

  it('keeps at most 1,024 characters after the language: a longer rest is dropped', () => {
    const kept = 'a'.repeat(1024);
    expect(read(fence(`js ${kept}`))).toEqual(code('js', kept));
    expect(write(read(fence(`js ${kept}`)))).toBe(fence(`js ${kept}`));
    expect(read(fence(`js ${kept}b`))).toEqual(code('js', null));
    // The whole info string, where the first word is not a token.
    expect(read(fence(`{${'a'.repeat(1024)}}`))).toEqual(code('a'.repeat(1024), null));
  });

  it('writes a document whose attributes a source would not give, and what is written is stable', () => {
    // A rest without a language: it reads as its first word and what follows.
    expect(write(code(null, 'js  a'))).toBe(fence('js a'));
    expect(write(code(null, '{} a'))).toBe(fence('{} a'));
    // The language changed where `info` is the whole info string.
    expect(write(code('py', '{.haskell}'))).toBe(fence('py {.haskell}'));
    // An `info` that starts with the token of the language is the whole info string.
    expect(write(code('js', 'js'))).toBe(fence('js'));
    expect(write(code('js', 'a\n```\n# not a heading'))).toBe(fence('js a ``` # not a heading', '~~~'));
    expect(write(code('js', '  '))).toBe(fence('js'));
    expect(write(code('js', 'a'.repeat(1025)))).toBe(fence('js'));
  });

  it('writes what it reads in one pass, whatever the info string', () => {
    const tokens = [
      'js',
      'x',
      ' ',
      ' ',
      '  ',
      '\t',
      '{',
      '}',
      '.',
      '-',
      '=',
      '"',
      "'",
      '\\',
      '`',
      '~',
      '&',
      'amp;',
      '#96;',
      '#126;',
      '#32;',
      '#9;',
      '&ouml;',
      'é',
      '𝒳',
      '<',
      '>',
      '[',
      ']',
      '*',
      '!',
      '\u0000',
      '\u00a0',
    ];
    let seed = 37;
    const next = (bound: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % bound;
    };
    const random = () => Array.from({ length: next(12) }, () => tokens[next(tokens.length)]).join('');
    for (let i = 0; i < 4000; i++) {
      const sources = [fence(random(), '~~~'), fence(random())];
      const documents = [...sources.map(read), code(next(3) ? ['js', 'x', '.x'][next(3)] : null, random() || null)];
      for (const [index, document] of documents.entries()) {
        const written = write(document);
        const again = read(written);
        expect(write(again), JSON.stringify([sources[index] ?? document, written])).toBe(written);
        // What a source reads as is kept.
        if (index < 2 && document.content[0].type === 'codeBlock') expect(again, JSON.stringify([sources[index], written])).toEqual(document);
      }
    }
  });
});

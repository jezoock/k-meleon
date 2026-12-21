import { describe, expect, it } from 'vitest';
import { createWiki, wiki } from './wiki';
import { readValue, writeValue } from '../../src/core/format';
import { expectLinearTime } from '../../test/helpers/timing';
import { blocksOf, linksOf, rewrite, selected, toolbarCommands } from './helpers';

describe('the wiki example', () => {
  it.each([
    "'''bold''' and ''italic'' and '''''both'''''",
    "don't l''amour''",
    '== Two ==\n\n=== Three ===\n\n====== Six ======',
    '* one\n** nested\n*# numbered in it\n* two',
    '# one\n# two',
    '[[Main Page]] and [[Talk:Cats|the talk]]',
    '[https://example.com/a?b=1 a label] [mailto:a@b.example mail] [https://example.org]',
    'before\n\n----\n\nafter',
    'one line<br />another',
  ])('writes back what it reads: %j', source => {
    expect(rewrite(wiki, source)).toBe(source);
  });

  it('reads other layouts, writes one', () => {
    expect(rewrite(wiki, '==Title==\ntext\nmore text\n*a\n-----')).toBe('== Title ==\n\ntext more text\n\n* a\n\n----');
  });

  it.each([
    "two apostrophes &#39;&#39; in text, and '''bold''' &#39;",
    '&#91;[not a link]] &#91;https://example.com not one either]',
    '&#61;= not a heading ==',
    '&#42; not a list',
    '&#35; not a list either',
    "''it's''&#39; quoted",
  ])('keeps text that looks like markup as text: %j', source => {
    const once = rewrite(wiki, source);
    expect(blocksOf(wiki, once)).toEqual(blocksOf(wiki, source));
    expect(rewrite(wiki, once)).toBe(once);
  });

  it('maps internal links to a URL under a base, and back', () => {
    expect(linksOf(wiki, '[[Main Page]] [[Café|c]]')).toEqual(['/wiki/Main_Page', '/wiki/Caf%C3%A9']);
    expect(rewrite(wiki, '[[Café|c]]')).toBe('[[Café|c]]');
    const other = createWiki({ linkBase: 'https://w.example/p/' });
    expect(linksOf(other, '[[A B]]')).toEqual(['https://w.example/p/A_B']);
    expect(rewrite(other, '[[A B]]')).toBe('[[A B]]');
  });

  it('makes no link of an unsafe URL', () => {
    expect(linksOf(wiki, '[javascript:alert(1) x] [data:text/html,x y]')).toEqual([]);
    // A page title that looks like a scheme is a page under the base: a relative URL, safe.
    expect(linksOf(wiki, '[[javascript:alert(1)]]')).toEqual(['/wiki/javascript:alert(1)']);
  });

  it('has a button for commands that exist, each of which runs', () => {
    expect(toolbarCommands(wiki)).toContain('heading-2');
    const cases: [string, string][] = [
      ['bold', "'''text'''"],
      ['italic', "''text''"],
      ['heading-2', '== text =='],
      ['heading-3', '=== text ==='],
      ['bullet-list', '* text'],
      ['ordered-list', '# text'],
    ];
    for (const [command, written] of cases) {
      const engine = selected(wiki, 'text');
      expect(engine.exec(command), command).toBe(true);
      expect(engine.getValue(), command).toBe(written);
    }
    const engine = selected(wiki, 'text');
    expect(engine.exec('link', { href: 'javascript:alert(1)' })).toBe(false);
    expect(engine.exec('link', { href: '/wiki/Some_Page' })).toBe(true);
    expect(engine.getValue()).toBe('[[Some Page|text]]');
  });
});

describe('wiki text on inputs that could take more than linear time', () => {
  const inputs: Record<string, [size: number, input: (n: number) => string]> = {
    'a heading of spaces': [50_000, n => '==' + ' '.repeat(n) + 'x'],
    'a heading of spaces and =': [50_000, n => '==' + ' ='.repeat(n) + 'x'],
    'unclosed [[a': [50_000, n => '[[a'.repeat(n)],
    'unclosed [a ': [50_000, n => '[a '.repeat(n)],
    'list markers': [50_000, n => '*'.repeat(n)],
    'unclosed [http': [50_000, n => '[http://a '.repeat(n)],
  };

  it.each(Object.keys(inputs))('reads and writes %s in linear time', name => {
    const [largest, input] = inputs[name];
    expectLinearTime(input, source => readValue(wiki, source), largest, 'read');
    expectLinearTime(
      size => readValue(wiki, input(size)),
      document => writeValue(wiki, document),
      largest,
      'write',
    );
  });

  it('nests lists 32 deep at most: further markers are text', () => {
    const source = `${'*'.repeat(2000)} deep`;
    const written = rewrite(wiki, source);
    expect(
      written
        .split('\n')
        .at(-1)
        ?.startsWith(`${'*'.repeat(32)} &#42;`),
    ).toBe(true);
    expect(rewrite(wiki, written)).toBe(written);
  });

  it('writes lists of a document nested deeper than that at that depth', () => {
    type Node = { type: string; content?: Node[]; text?: string };
    let list: Node | undefined;
    for (let depth = 0; depth < 100; depth++) {
      const paragraph: Node = { type: 'paragraph', content: [{ type: 'text', text: `${depth}` }] };
      list = { type: 'bulletList', content: [{ type: 'listItem', content: list ? [paragraph, list] : [paragraph] }] };
    }
    const lines = writeValue(wiki, { type: 'doc', content: [list as Node] }).split('\n');
    expect(lines).toHaveLength(100);
    expect(Math.max(...lines.map(line => line.indexOf(' ')))).toBe(32);
  });
});

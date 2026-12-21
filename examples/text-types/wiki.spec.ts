import { describe, expect, it } from 'vitest';
import { createWiki, wiki } from './wiki';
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

import { describe, expect, it } from 'vitest';
import { bbcode } from './bbcode';
import { readValue, writeValue } from '../../src/core/format';
import { expectLinearTime } from '../../test/helpers/timing';
import { blocksOf, linksOf, rewrite, selected, toolbarCommands } from './helpers';

describe('the BBCode example', () => {
  it.each([
    'plain text',
    '[b]bold[/b] [i]italic[/i] [u]underline[/u] [s]strike[/s]',
    '[b]bold [i]and italic[/i][/b]',
    '[url=https://example.com/a?b=1]a link[/url]',
    '[quote]\nfirst\n[quote]\nnested\n[/quote]\n[/quote]',
    '[code]\n  [b]not bold[/b]\n[/code]',
    '[list]\n[*]one\n[*]two\n[/list]',
    '[list=1]\n[*]one\n  [list]\n  [*]nested\n  [/list]\n[*]two\n[/list]',
    '[list=3]\n[*]three\n[/list]',
    'a\n\nb',
  ])('writes back what it reads: %j', source => {
    expect(rewrite(bbcode, source)).toBe(source);
  });

  it.each([
    ['[B]a[/b] [I]b[/I] [U]c[/U] [S]d[/S]', '[b]a[/b] [i]b[/i] [u]c[/u] [s]d[/s]'],
    ['[URL=https://a.example]x[/Url]', '[url=https://a.example]x[/url]'],
    ['[url]https://a.example[/url]', '[url=https://a.example]https://a.example[/url]'],
    ['[Quote]q[/QUOTE]', '[quote]\nq\n[/quote]'],
    ['[CODE]x [B][/Code]', '[code]\nx [B]\n[/code]'],
    ['[list][*]one[*] two[/list]', '[list]\n[*]one\n[*]two\n[/list]'],
    ['[LIST=1]\n[*]one\n[/LIST]', '[list=1]\n[*]one\n[/list]'],
  ])('reads any case and layout, writes one form: %j', (source, written) => {
    expect(rewrite(bbcode, source)).toBe(written);
    expect(rewrite(bbcode, written)).toBe(written);
  });

  it.each([
    '\\[b]',
    '\\[b]not bold\\[/b]',
    '\\[B]nor this\\[/B]',
    'a \\[quote] and \\[list] in a line',
    '\\[code]',
    '\\[*] a',
    '[b]\\[i][/b]',
    '\\\\\\[b] after a backslash',
    'C:\\new and array[0] [x] [',
    '[code]\n\\[b]\n[/code]',
  ])('reads an escaped tag as text and writes it back: %j', source => {
    expect(rewrite(bbcode, source)).toBe(source);
  });

  it('escapes the text of a document that would read back as tags, in any case', () => {
    const texts = ['[b]x[/b]', '[B]x[/b]', 'see [quote] here', '[url=https://a.example]x[/url]', '\\[b]', '\\\\[i]', '[*]item', '[code]', 'end\\'];
    for (const text of texts) {
      const document = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text' as const, text }] }] };
      const written = writeValue(bbcode, document);
      expect(readValue(bbcode, written), written).toEqual(document);
    }
    expect(rewrite(bbcode, '\\[b]x\\[/b]')).toBe('\\[b]x\\[/b]');
  });

  it('keeps the text of an unsafe URL, not the link', () => {
    for (const source of ['[url=javascript:alert(1)]x[/url]', '[url=JavaScript:alert(1)]x[/url]', '[url]data:text/html,x[/url]', '[url=&#106;avascript:x]x[/url]']) {
      expect(linksOf(bbcode, source), source).toEqual([]);
      expect(rewrite(bbcode, source), source).not.toContain('[url');
    }
    expect(linksOf(bbcode, '[url]/relative[/url] [url=mailto:a@b.example]m[/url]')).toEqual(['/relative', 'mailto:a@b.example']);
  });

  it('has a button for commands that exist, each of which runs', () => {
    expect(toolbarCommands(bbcode)).toContain('ordered-list');
    const cases: [string, string][] = [
      ['bold', '[b]text[/b]'],
      ['italic', '[i]text[/i]'],
      ['underline', '[u]text[/u]'],
      ['strike', '[s]text[/s]'],
      ['blockquote', '[quote]\ntext\n[/quote]'],
      ['code-block', '[code]\ntext\n[/code]'],
      ['bullet-list', '[list]\n[*]text\n[/list]'],
      ['ordered-list', '[list=1]\n[*]text\n[/list]'],
    ];
    for (const [command, written] of cases) {
      const engine = selected(bbcode, 'text');
      expect(engine.exec(command), command).toBe(true);
      expect(engine.getValue(), command).toBe(written);
    }
  });

  it('links and unlinks, refusing an unsafe URL', () => {
    const engine = selected(bbcode, 'text');
    expect(engine.exec('link', { href: 'javascript:alert(1)' })).toBe(false);
    expect(engine.exec('link', { href: 'https://example.com' })).toBe(true);
    expect(engine.getValue()).toBe('[url=https://example.com]text[/url]');
    expect(engine.exec('unlink')).toBe(true);
    expect(engine.getValue()).toBe('text');
  });

  it('reads a list as list items', () => {
    expect(blocksOf(bbcode, '[list]\n[*]a\n[/list]')).toMatchObject([{ type: 'bulletList', content: [{ type: 'listItem' }] }]);
  });
});

describe('BBCode on inputs a regex could take quadratic time on', () => {
  const inputs: Record<string, (n: number) => string> = {
    'quotes': n => '[quote]'.repeat(n),
    'lists': n => '[list]'.repeat(n),
    'items': n => '[list]' + '[*]'.repeat(n),
    'unclosed [url=': n => '[url='.repeat(n),
    'escaped tags': n => '\\[b]'.repeat(n),
    'backslashes': n => '\\'.repeat(n) + 'x',
    'backslashes before tags': n => ('\\'.repeat(20) + '[quote]').repeat(n / 10),
  };

  it.each(Object.keys(inputs))('reads and writes %s in linear time', name => {
    expectLinearTime(inputs[name], source => readValue(bbcode, source), 50_000, 'read');
    expectLinearTime(
      size => readValue(bbcode, inputs[name](size)),
      document => writeValue(bbcode, document),
      50_000,
      'write',
    );
  });
});

// Performance guard: reading and writing stay about linear on adversarial input (the reviewers' probes of KM-11). Every input is
// about 200 KB; reading and writing each take well under a second (a bound loose enough for a loaded CI machine).

import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';

const N = 200_000;
const rep = (s: string, n = Math.ceil(N / s.length)) => s.repeat(n).slice(0, N);
const inputs: Record<string, string> = {
  'plain': rep('hello world\n\n'),
  'para lines': rep('hello world\n'),
  'quote+heading no blank': rep('> q\n# h\n'),
  'list+heading no blank': rep('- q\n# h\n'),
  'quote alt lazy': rep('> a\nb\n'),
  'list alt lazy': rep('- a\nb\n'),
  'list alt lazy2': rep('- a\n  b\nc\n'),
  'nested quote lazy': rep('> > > a\nb\n'),
  'one long quote lazy': '> a\n' + rep('b\n'),
  'one long quote': rep('> b\n'),
  'big list': rep('- item\n'),
  'big list loose': rep('- item\n\n'),
  'big ordered': rep('1. item\n'),
  'nested list': rep('- a\n  - b\n    - c\n      - d\n'),
  'deep nesting >': '> '.repeat(50000) + 'x',
  'deep nesting -': '- '.repeat(50000) + 'x',
  'deep nesting spaces': rep('  '.repeat(40) + '- x\n'),
  'amp': '&'.repeat(N),
  'amp#': '&#'.repeat(N / 2),
  'amp ent': rep('&amp'),
  'amp unterminated names': rep('&abcdefghijklmnopqrstuvwxyz'),
  'unclosed [': '['.repeat(N),
  'unclosed [x](': rep('[x]('),
  'unclosed ![': rep('!['),
  'unclosed <': '<'.repeat(N),
  '<http: x': rep('<http://a '),
  'star': '*'.repeat(N),
  'star a': rep('*a '),
  '**a': rep('**a '),
  'a*': rep('a* '),
  'tilde': '~'.repeat(N),
  'backtick': '`'.repeat(N),
  'backtick alt': rep('` '),
  'backtick runs': rep('`` ` '),
  'underscore': '_'.repeat(N),
  'bracket text': rep('[a'),
  'link many': rep('[a](b) '),
  'link angle unclosed': rep('[a](<b '),
  'link paren': rep('[a](b(c(d '),
  'link balanced': '[a](' + '('.repeat(N),
  'link title': rep('[a](b "c '),
  'backslash': '\\'.repeat(N),
  'setext': rep('a\n===\n'),
  'setext long': rep('a\n') + '===\n',
  'indent code': rep('    code\n'),
  'indent code blank': rep('    code\n\n'),
  'tabs': rep('\t'),
  'spaces': ' '.repeat(N),
  'spaces nl': rep('   \n'),
  'blank lines': '\n'.repeat(N),
  'hr': rep('---\n'),
  'hr spaces': rep('* * * '),
  'hr one line': '-'.repeat(N),
  'hr one line spaced': '- '.repeat(N / 2),
  'fence unclosed': '```\n' + rep('a\n'),
  'fence many': rep('```\n'),
  'fence many2': rep('```a\nx\n'),
  'fence tilde': rep('~~~\n'),
  'heading #': rep('#'),
  'heading closing': '# a ' + '#'.repeat(N),
  'heading closing sp': '# a' + ' #'.repeat(N / 2),
  'heading many': rep('# a ###\n'),
  'hard break': rep('a  \n'),
  'hard break bs': rep('a\\\n'),
  'image': rep('![a](b) '),
  'autolink': rep('<http://a.b> '),
  'autolink long': '<http://' + 'a'.repeat(N),
  'entity many': rep('&amp; &lt; &#35; &#x41; '),
  'emph nest': '*a '.repeat(N / 3) + 'b' + '* '.repeat(N / 3),
  'emph nest2': '**_'.repeat(N / 3),
  'emph mix': rep('*a **b '),
  'delim code': rep('`a *b` '),
  'ol bad': rep('1.\n'),
  'ol numbers': rep('123456789. x\n'),
  'quote empty': rep('>\n'),
  'quote > only': '>'.repeat(N),
  'list empty': rep('-\n'),
  'list empty2': rep('-\n\n'),
  'list blank cont': rep('- a\n\n  b\n\n'),
  'list siblings quotes': rep('- > a\n'),
  'lazy in list in quote': rep('> - a\nb\n'),
  'lazy long para in item': '- a\n' + rep('b\n'),
  'lazy long para in item+quote': '> - a\n' + rep('b\n'),
  'unicode': rep('é€𝒳 '),
  'ws middle': 'a' + ' '.repeat(N) + 'b',
  'ws middle tab': 'a' + '\t'.repeat(N) + 'b',
  'ws middle heading': '# a' + ' '.repeat(N) + 'b',
  'ws middle quote': '> a' + ' '.repeat(N) + 'b',
  'ws middle nl': 'a' + ' \n'.repeat(N / 2) + 'b',
  'ws middle code': '`a' + ' '.repeat(N) + 'b`',
  'ws trailing then text': ('a' + ' '.repeat(1000) + 'b').repeat(N / 1000),
  'image brackets': '!['.repeat(N / 12) + '](a)'.repeat(N / 12),
  'image brackets 4000': '!['.repeat(4000) + '](a)'.repeat(4000),
  'image brackets 16000': '!['.repeat(16000) + '](a)'.repeat(16000),
  'link image brackets': '[!['.repeat(N / 16) + '](a)](b)'.repeat(N / 16),
  'hard break many': rep('a  \n'),
  'hard break bs many': rep('a\\\n'),
  'ws middle nl2': 'a' + ' '.repeat(N) + '\nb',
  'spaces nl 160': rep('   \n'),
  'heading ws': '# a' + ' '.repeat(N) + 'b',
  'ws before hardbreak': 'a' + ' '.repeat(N) + '\nb',
};

/** The slowest allowed, in milliseconds, for a read or a write of one input. */
const LIMIT = 1000;

describe('reading and writing 200 KB of adversarial Markdown', () => {
  it.each(Object.entries(inputs))('%s', (_name, source) => {
    const t0 = performance.now();
    const document = readValue(markdown, source);
    const t1 = performance.now();
    const written = writeValue(markdown, document);
    const t2 = performance.now();
    expect(t1 - t0, 'read').toBeLessThan(LIMIT);
    expect(t2 - t1, 'write').toBeLessThan(LIMIT);
    expect(written.length).toBeGreaterThanOrEqual(0);
  });
});

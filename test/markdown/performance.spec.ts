// Performance guard: reading and writing stay about linear on adversarial input (the reviewers' probes of KM-11). Every input is
// about 200 KB, timed against the same one four times smaller (test/helpers/timing.ts): no budget in milliseconds, which a
// loaded CI machine would miss.

import { describe, it } from 'vitest';
import { readValue, writeValue } from '../../src/core/format';
import { markdown } from '../../src/types/markdown';
import { expectLinearTime } from '../helpers/timing';

const SIZE = 200_000;

/** The inputs, about `N` characters long. */
const inputsOf = (N: number): Record<string, string> => {
  const rep = (s: string, n = Math.ceil(N / s.length)) => s.repeat(n).slice(0, N);
  return {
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
    'image brackets 4000': '!['.repeat(N / 50) + '](a)'.repeat(N / 50),
    'image brackets 16000': '!['.repeat((N * 2) / 25) + '](a)'.repeat((N * 2) / 25),
    'link image brackets': '[!['.repeat(N / 16) + '](a)](b)'.repeat(N / 16),
    'hard break many': rep('a  \n'),
    'hard break bs many': rep('a\\\n'),
    'ws middle nl2': 'a' + ' '.repeat(N) + '\nb',
    'spaces nl 160': rep('   \n'),
    'heading ws': '# a' + ' '.repeat(N) + 'b',
    'ws before hardbreak': 'a' + ' '.repeat(N) + '\nb',
  };
};

/** The inputs of a size, built once: they are large. */
const built = new Map<number, Record<string, string>>();
const inputs = (size: number): Record<string, string> => built.get(size) ?? (built.set(size, inputsOf(size)).get(size) as Record<string, string>);

describe('reading and writing 200 KB of adversarial Markdown', () => {
  it.each(Object.keys(inputsOf(100)))(
    '%s',
    name => {
      const input = (size: number) => inputs(size)[name];
      expectLinearTime(input, source => readValue(markdown, source), SIZE, 'read');
      const documents = new Map<number, ReturnType<typeof readValue>>();
      const document = (size: number) => documents.get(size) ?? (documents.set(size, readValue(markdown, input(size))).get(size) as ReturnType<typeof readValue>);
      expectLinearTime(document, value => writeValue(markdown, value), SIZE, 'write');
      // A test of growth, not of speed: a paragraph of 100,000 lines, each a node (soft breaks), takes a few seconds on a busy
      // machine, past the default of 5.
    },
    60_000,
  );
});

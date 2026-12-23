// The golden check of KM-29 (performance): what each text type reads and writes, byte for byte, on the corpora of the
// benchmark (test/helpers/corpora.ts, at a small size), the CommonMark cases, adversarial inputs, and seeded random values and
// documents. The outputs are hashed in groups (cases.json), recorded before the optimizations: any change of behaviour shows
// as a group whose hash differs. The benchmark checks the corpora at every size (npm run bench -- --golden check).
//
// To record them again, on purpose (a change of behaviour that is wanted): GOLDEN_UPDATE=1 npx vitest run test/golden

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bbcode } from '../../examples/text-types/bbcode';
import { wiki } from '../../examples/text-types/wiki';
import type { KmDocument, KmMark, KmNode, TextType } from '../../src/core';
import { readValue, writeValue } from '../../src/core/format';
import { html as htmlType } from '../../src/types/html';
import { rtf as rtfType } from '../../src/types/rtf';
import { markdown } from '../../src/types/markdown';
import { plain } from '../../src/types/plain';
import { screenplay } from '../../src/types/screenplay';
import { paginateScreenplay } from '../../src/types/screenplay/paginate';
import { html, rtf } from '../fixtures/text-types';
import { corpora } from '../helpers/corpora';
import { cases } from '../markdown/cases';
import { RTF_ATTACKS, rtfFuzzCases } from '../helpers/rtf-safety';
import { FIXTURES as RTF_FIXTURES, rtfDocuments } from '../rtf/fixtures';

const FILE = new URL('./cases.json', import.meta.url);
/** How many inputs a hash covers. */
const GROUP = 50;

/** A small deterministic generator (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** `count` strings of tokens drawn from a list, seeded. */
const strings = (seed: number, count: number, tokens: readonly string[], maxTokens = 24): string[] => {
  const next = random(seed);
  return Array.from({ length: count }, () => Array.from({ length: Math.floor(next() * maxTokens) }, () => tokens[Math.floor(next() * tokens.length)]).join(''));
};

const MARKDOWN_TOKENS = [
  'a',
  'b c',
  ' ',
  '  ',
  '\t',
  '\n',
  '\n\n',
  '*',
  '**',
  '_',
  '__',
  '~~',
  '`',
  '``',
  '[',
  ']',
  '(',
  ')',
  '<',
  '>',
  '!',
  '#',
  '# ',
  '- ',
  '+ ',
  '* ',
  '1. ',
  '2) ',
  '> ',
  '    ',
  '```',
  '~~~',
  '---',
  '===',
  '\\',
  '&amp;',
  '&',
  '&#35;',
  '<a@b.c>',
  '<http://x.y>',
  'http://z',
  '[x](u)',
  '![i](s "t")',
  '[ ] ',
  '[x] ',
  '- [ ] ',
  '"',
  "'",
  'é',
  '𝒳',
  '|',
  ':',
  '@',
  '.',
  '$',
];
const WIKI_TOKENS = [
  'a',
  'b c',
  ' ',
  '\n',
  '\n\n',
  "''",
  "'''",
  '[[',
  ']]',
  '[[P]]',
  '[[P|l]]',
  '[',
  ']',
  '[http://a ',
  '[https://b c]',
  '|',
  '=',
  '== ',
  ' ==',
  '*',
  '# ',
  '* ',
  '**',
  '----',
  '&lt;',
  '&',
  '<',
  'é',
];
const BBCODE_TOKENS = [
  'a',
  'b c',
  ' ',
  '\n',
  '\n\n',
  '[b]',
  '[/b]',
  '[i]',
  '[/i]',
  '[u]',
  '[/u]',
  '[s]',
  '[/S]',
  '[url=http://a]',
  '[url]',
  '[/url]',
  'http://b',
  '[quote]',
  '[/quote]',
  '[code]',
  '[/code]',
  '[list]',
  '[list=1]',
  '[*]',
  '[/list]',
  '[',
  ']',
  '\\',
  '=',
  'é',
];
const FOUNTAIN_TOKENS = [
  'INT. HOUSE - DAY',
  'EXT. PARK #12#',
  'BOB',
  'ALICE (V.O.)',
  'CAROL ^',
  '(beat)',
  'Hello *there* _you_ **all**',
  '',
  '',
  '> THE END <',
  '> CUT TO:',
  'CUT TO:',
  '===',
  '# Act',
  '## Scene',
  '= synopsis',
  '[[note]]',
  '/* bone',
  'yard */',
  '~lyrics',
  '!forced',
  '@mcclane',
  '.FORCED',
  'Title: x',
  'Author: y',
  '  indented',
  'text \\* star',
  'a\\',
  'FADE OUT.',
];
const HTML_TOKENS = [
  'a',
  ' ',
  '\n',
  '<p>',
  '</p>',
  '<b>',
  '</b>',
  '<em>',
  '</em>',
  '<a href="u">',
  '</a>',
  '<br>',
  '<h2>',
  '</h2>',
  '<ul>',
  '<li>',
  '</ul>',
  '&amp;',
  '&lt;',
  '<',
  '>',
  '<pre>',
  '</pre>',
  '<!-- c -->',
];
/** What the HTML type (KM-12) has beyond the tokens of the fixture. */
const HTML_TYPE_TOKENS = [
  ...HTML_TOKENS,
  '<u>',
  '</u>',
  '<s>',
  '<code>',
  '</code>',
  '<blockquote>',
  '<ol start="3">',
  '</ol>',
  '<img src="i.png" alt="A">',
  '<img src="javascript:x" alt="B">',
  '<a href="javascript:x">',
  '<hr>',
  '<input type="checkbox" checked>',
  '<pre><code class="language-js">',
  '<div>',
  '<script>',
  '</script>',
];
const RTF_TOKENS = ['a', ' ', '\\par ', '\\b ', '\\b0 ', '\\i ', '\\i0 ', '{', '}', '\\\\', '\\{', '\\u233?', '\\line '];

/** Random Markdown documents: blocks and inline content of the schema, with marks, as an editor could make them. */
const documents = (seed: number, count: number): KmDocument[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const markChoices: KmMark[] = [
    { type: 'bold' },
    { type: 'italic' },
    { type: 'strike' },
    { type: 'code' },
    { type: 'link', attrs: { href: 'https://e.x/a', title: null } },
    { type: 'link', attrs: { href: 'a b', title: 'T "q"' } },
    { type: 'link', attrs: { href: 'mailto:a@b.c', title: null } },
  ];
  const texts = ['a', 'b c', ' ', '  x', 'y ', '*', '_', '`', '[', ']', '#', '- ', '1. ', '> ', '\\', '&amp;', '<', 'é', 'a@b.c', 'http://u.v', '~~', '\t', '!'];
  const inline = (): KmNode[] =>
    Array.from({ length: 1 + Math.floor(next() * 8) }, () => {
      const roll = next();
      const marks = markChoices.filter(() => next() < 0.15);
      const withMarks = marks.length ? { marks } : {};
      if (roll < 0.08) return { type: 'softBreak', ...withMarks } as KmNode;
      if (roll < 0.12) return { type: 'hardBreak', ...withMarks } as KmNode;
      if (roll < 0.14) return { type: 'image', attrs: { src: 'i.png', alt: pick(texts), title: null }, ...withMarks } as KmNode;
      return { type: 'text', text: Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(texts)).join(''), ...withMarks } as KmNode;
    });
  const block = (depth: number): KmNode => {
    const roll = next();
    if (depth < 3 && roll < 0.12) return { type: 'blockquote', content: Array.from({ length: 1 + Math.floor(next() * 3) }, () => block(depth + 1)) } as KmNode;
    if (depth < 3 && roll < 0.27) {
      const type = next() < 0.5 ? 'bulletList' : 'orderedList';
      const checked = next() < 0.3 ? next() < 0.5 : null;
      return {
        type,
        attrs: { ...(type === 'orderedList' ? { start: 1 + Math.floor(next() * 3) } : {}), tight: next() < 0.6 },
        content: Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
          type: 'listItem',
          attrs: { checked },
          content: Array.from({ length: 1 + Math.floor(next() * 2) }, () => block(depth + 1)),
        })),
      } as KmNode;
    }
    if (roll < 0.35) return { type: 'heading', attrs: { level: 1 + Math.floor(next() * 6) }, content: inline() } as KmNode;
    if (roll < 0.42)
      return { type: 'codeBlock', attrs: { language: next() < 0.5 ? null : 'js' }, content: [{ type: 'text', text: pick(['x', '```', 'a\n\nb', '  y\n']) }] } as KmNode;
    if (roll < 0.45) return { type: 'horizontalRule' } as KmNode;
    return { type: 'paragraph', content: inline() } as KmNode;
  };
  return Array.from({ length: count }, () => ({ type: 'doc', content: Array.from({ length: 1 + Math.floor(next() * 4) }, () => block(0)) }) as KmDocument);
};

/** Adversarial snippets (those of test/markdown/performance.spec.ts, short). */
const ADVERSARIAL = [
  'hello world\n',
  '> a\nb\n',
  '- a\nb\n',
  '- a\n  b\nc\n',
  '> > > a\nb\n',
  '- a\n  - b\n    - c\n',
  '&#',
  '[x](',
  '![',
  '<http://a ',
  '*a ',
  '**_',
  '` ',
  '`` ` ',
  '[a](<b ',
  '[a](b(c(d ',
  '[a](b "c ',
  'a\n===\n',
  '    code\n\n',
  '```a\nx\n',
  '# a ###\n',
  'a  \n',
  'a\\\n',
  '*a **b ',
  '1.\n',
  '>\n',
  '-\n\n',
  '- a\n\n  b\n\n',
  '- > a\n',
  '> - a\nb\n',
  'é€𝒳 ',
  '![[![',
];

type Input = { type: TextType; source?: string; document?: KmDocument; pages?: boolean };

/** The inputs, by group name. */
const inputs = (): Record<string, Input[]> => {
  const groups: Record<string, Input[]> = {};
  const add = (name: string, list: Input[]) => (groups[name] = list);
  const types: Record<string, TextType> = { plain, markdown, screenplay, bbcode, wiki };
  for (const corpus of corpora)
    add(`corpus ${corpus.name}`, [{ type: types[corpus.type], source: corpus.value(Math.ceil(corpus.sizes[0] / 10)), pages: corpus.type === 'screenplay' }]);
  add(
    'markdown cases',
    cases.map(({ source }) => ({ type: markdown, source })),
  );
  add(
    'markdown adversarial',
    ADVERSARIAL.flatMap(snippet => [snippet, snippet.repeat(7), snippet.repeat(40)]).map(source => ({ type: markdown, source })),
  );
  add(
    'markdown random',
    strings(1, 3000, MARKDOWN_TOKENS).map(source => ({ type: markdown, source })),
  );
  add(
    'markdown documents',
    documents(2, 1500).map(document => ({ type: markdown, document })),
  );
  add(
    'plain random',
    strings(3, 300, ['a', ' ', '\n', '\n\n', '\t', 'é', '*', '\r\n']).map(source => ({ type: plain, source })),
  );
  add(
    'wiki random',
    strings(4, 1500, WIKI_TOKENS).map(source => ({ type: wiki, source })),
  );
  add(
    'bbcode random',
    strings(5, 1500, BBCODE_TOKENS).map(source => ({ type: bbcode, source })),
  );
  add(
    'screenplay random',
    strings(
      6,
      800,
      FOUNTAIN_TOKENS.map(line => `${line}\n`),
      30,
    ).map(source => ({ type: screenplay, source, pages: true })),
  );
  add(
    'html random',
    strings(7, 400, HTML_TOKENS).map(source => ({ type: html, source })),
  );
  add(
    'html type random',
    strings(9, 400, HTML_TYPE_TOKENS).map(source => ({ type: htmlType, source })),
  );
  add(
    'rtf random',
    strings(8, 300, RTF_TOKENS).map(source => ({ type: rtf, source: `{\\rtf1 ${source}}` })),
  );
  add(
    'rtf type fixtures',
    [...RTF_FIXTURES.map(fixture => fixture.rtf), ...RTF_ATTACKS.map(vector => vector.rtf)].map(source => ({ type: rtfType, source })),
  );
  add(
    'rtf type random',
    [...strings(10, 300, RTF_TOKENS).map(source => `{\\rtf1 ${source}}`), ...rtfFuzzCases(11, 300)].map(source => ({ type: rtfType, source })),
  );
  add(
    'rtf type documents',
    rtfDocuments(12, 300).map(document => ({ type: rtfType, document })),
  );
  return groups;
};

/** What a text type does with an input: the document read (JSON), the value written, and the pages of a screenplay. */
const outputs = ({ type, source, document, pages }: Input): string => {
  const read = source === undefined ? (document as KmDocument) : readValue(type, source);
  const written = writeValue(type, read);
  const parts = [JSON.stringify(read), written];
  // A document given to write: what its value reads back as, too.
  if (source === undefined) parts.push(JSON.stringify(readValue(type, written)));
  if (pages) parts.push(JSON.stringify(paginateScreenplay(read)));
  return parts.join('\u0000');
};

const hashes = (): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [name, list] of Object.entries(inputs())) {
    for (let start = 0; start < list.length; start += GROUP) {
      const hash = createHash('sha256');
      for (const input of list.slice(start, start + GROUP)) hash.update(outputs(input)).update('\u0001');
      result[list.length > GROUP ? `${name} ${start}` : name] = hash.digest('hex').slice(0, 24);
    }
  }
  return result;
};

describe('the golden outputs of reading and writing', () => {
  it('are those recorded', () => {
    const actual = hashes();
    if (process.env.GOLDEN_UPDATE) writeFileSync(FILE, JSON.stringify(actual, null, 2) + '\n');
    const expected = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>;
    expect(actual).toEqual(expected);
  }, 30_000);
});

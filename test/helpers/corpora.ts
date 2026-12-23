// The corpora of the benchmark (scripts/bench.mjs) and of the golden check (test/golden/golden.spec.ts): deterministic
// values of each text type, realistic or adversarial, at a size. A seeded generator draws the realistic ones, so that the
// same size always gives the same string.

/** A text type the corpora are for. */
export type CorpusType = 'plain' | 'markdown' | 'screenplay' | 'bbcode' | 'wiki';

export interface Corpus {
  name: string;
  type: CorpusType;
  /** What the size counts (`lines`, `sections`, `pages`…). */
  unit: string;
  /** The value at a size. */
  value: (size: number) => string;
  /** The sizes the benchmark times, smallest first; the golden check uses the first. */
  sizes: readonly number[];
}

/** A small deterministic generator (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const WORDS = (
  'the of and a to in is you that it he was for on are as with his they at be this have from or one had by word but not what all ' +
  'were we when your can said there use an each which she do how their if will up other about out many then them these so some her ' +
  'would make like him into time has look two more write go see number no way could people my than first water been call who oil ' +
  'its now find long down day did get come made may part editor value schema block mark atom syntax reader writer document'
).split(' ');

/** Lines of `count` lines, each `line(i)`, joined by line ends. */
const lines = (count: number, line: (i: number) => string): string => {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(line(i));
  return out.join('\n');
};

/** A writer of words, sentences and soft-wrapped paragraphs. */
const prose = (seed: number) => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const words = (min: number, max: number) => Array.from({ length: min + Math.floor(next() * (max - min + 1)) }, () => pick(WORDS));
  return { next, pick, words };
};

/** A soft-wrapped paragraph: lines of at most `width` characters. */
const wrap = (words: string[], width: number): string => {
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && line.length + 1 + word.length > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out.join('\n');
};

/** A long Markdown document, as people write them: `size` sections of headings, prose, lists, tasks, quotes, code and links. */
export const markdownDocument = (size: number): string => {
  const { next, pick, words } = prose(1);
  const inline = (min: number, max: number) =>
    words(min, max)
      .map(word => {
        const roll = next();
        if (roll < 0.04) return `**${word}**`;
        if (roll < 0.08) return `*${word}*`;
        if (roll < 0.1) return `\`${word}()\``;
        if (roll < 0.12) return `[${word}](https://example.com/${word})`;
        if (roll < 0.125) return `<${word}@example.com>`;
        if (roll < 0.13) return `~~${word}~~`;
        return word;
      })
      .join(' ');
  const paragraph = () => wrap(inline(25, 90).split(' '), 72);
  const blocks: string[] = [];
  for (let section = 0; section < size; section++) {
    blocks.push(`${'#'.repeat(1 + (section % 3))} ${words(2, 6).join(' ')}`);
    blocks.push(paragraph());
    const kind = section % 6;
    if (kind === 0) blocks.push(lines(3 + Math.floor(next() * 5), () => `- ${inline(3, 12)}`));
    if (kind === 1) blocks.push(lines(3 + Math.floor(next() * 4), i => `${i + 1}. ${inline(3, 12)}`));
    if (kind === 2) blocks.push(lines(4, i => `- [${i % 2 ? 'x' : ' '}] ${inline(2, 8)}`));
    if (kind === 3) blocks.push(`> ${wrap(inline(15, 40).split(' '), 70).replace(/\n/g, '\n> ')}\nlazy ${pick(WORDS)} continuation`);
    if (kind === 4) blocks.push('```ts\n' + lines(4 + Math.floor(next() * 6), i => `${'  '.repeat(i % 3)}const ${pick(WORDS)} = ${pick(WORDS)}(${i});`) + '\n```');
    if (kind === 5)
      blocks.push(`- ${inline(3, 8)}\n\n  ${wrap(inline(10, 20).split(' '), 70).replace(/\n/g, '\n  ')}\n\n  - ${inline(2, 6)}\n  - ${inline(2, 6)}\n\n- ${inline(3, 8)}`);
    blocks.push(paragraph());
    if (section % 4 === 3) blocks.push('---');
    if (section % 5 === 0) blocks.push(`${words(5, 10).join(' ')}  \n${words(5, 10).join(' ')}`);
  }
  return blocks.join('\n\n') + '\n';
};

/** A BBCode forum thread: `size` posts. */
export const bbcodeThread = (size: number): string => {
  const { next, words } = prose(2);
  const text = (min: number, max: number) =>
    words(min, max)
      .map(word => {
        const roll = next();
        if (roll < 0.05) return `[b]${word}[/b]`;
        if (roll < 0.1) return `[i]${word}[/i]`;
        if (roll < 0.12) return `[u]${word}[/u]`;
        if (roll < 0.14) return `[url=https://example.com/${word}]${word}[/url]`;
        if (roll < 0.15) return `[url]https://example.com/${word}[/url]`;
        return word;
      })
      .join(' ');
  const posts: string[] = [];
  for (let post = 0; post < size; post++) {
    if (post % 3 === 1) posts.push(`[quote]\n${text(10, 30)}\n[/quote]`);
    posts.push(text(20, 60));
    if (post % 4 === 2) posts.push(`[list]\n${lines(3, () => `[*]${text(2, 8)}`)}\n[/list]`);
    if (post % 4 === 3) posts.push(`[list=1]\n${lines(3, () => `[*]${text(2, 8)}`)}\n[/list]`);
    if (post % 7 === 5) posts.push(`[code]\n${lines(3, i => `if (a[${i}]) b[${i}] = c;`)}\n[/code]`);
  }
  return posts.join('\n\n');
};

/** A wiki article: `size` sections. */
export const wikiArticle = (size: number): string => {
  const { next, words } = prose(3);
  const text = (min: number, max: number) =>
    words(min, max)
      .map(word => {
        const roll = next();
        if (roll < 0.05) return `'''${word}'''`;
        if (roll < 0.1) return `''${word}''`;
        if (roll < 0.14) return `[[${word} page]]`;
        if (roll < 0.16) return `[[${word}|the ${word}]]`;
        if (roll < 0.18) return `[https://example.com/${word} ${word}]`;
        return word;
      })
      .join(' ');
  const blocks: string[] = [];
  for (let section = 0; section < size; section++) {
    blocks.push(`${'='.repeat(2 + (section % 3))} ${words(2, 5).join(' ')} ${'='.repeat(2 + (section % 3))}`);
    blocks.push(text(30, 80));
    if (section % 3 === 0) blocks.push(lines(4, i => `${i % 2 ? '**' : '*'} ${text(3, 10)}`));
    if (section % 3 === 1) blocks.push(lines(3, () => `# ${text(3, 10)}`));
    blocks.push(text(20, 50));
    if (section % 5 === 4) blocks.push('----');
  }
  return blocks.join('\n\n');
};

/** A Fountain screenplay of about `size` pages (US Letter). */
export const screenplayScript = (size: number): string => {
  const { next, pick, words } = prose(4);
  const upper = (list: string[]) => list.join(' ').toUpperCase();
  const characters = ['ALICE', 'BOB', 'CAROL', 'DAVE', 'EVE', 'MALLORY'];
  const out: string[] = ['Title: The Long Benchmark', 'Credit: Written by', 'Author: A. Writer', 'Draft date: 2026-12-22', ''];
  // About 3 scenes a page.
  const scenes = Math.round(size * 3.07);
  for (let scene = 0; scene < scenes; scene++) {
    out.push(`${pick(['INT.', 'EXT.', 'INT./EXT.'])} ${upper(words(1, 3))} - ${pick(['DAY', 'NIGHT', 'LATER', 'CONTINUOUS'])}${scene % 9 === 0 ? ` #${scene + 1}#` : ''}`, '');
    out.push(
      words(12, 40)
        .join(' ')
        .replace(/^./, char => char.toUpperCase()) + '.',
      '',
    );
    const speeches = 1 + Math.floor(next() * 3);
    for (let speech = 0; speech < speeches; speech++) {
      out.push(pick(characters) + (next() < 0.1 ? ' (V.O.)' : ''));
      if (next() < 0.25) out.push(`(${words(1, 3).join(' ')})`);
      const line = words(6, 30)
        .map(word => (next() < 0.05 ? `*${word}*` : next() < 0.02 ? `_${word}_` : word))
        .join(' ');
      out.push(line.replace(/^./, char => char.toUpperCase()) + '.', '');
    }
    if (scene % 7 === 6) out.push('CUT TO:', '');
    if (scene % 40 === 39) out.push('[[A note about the scene.]]', '');
  }
  return out.join('\n');
};

/** A block of lines repeated to make `size` lines (a whole number of blocks, at least `size` lines). */
const repeated = (block: string) => {
  const per = block.split('\n').length - 1;
  return (size: number) => block.repeat(Math.ceil(size / per));
};

/** The corpora of the benchmark. */
export const corpora: readonly Corpus[] = [
  { name: 'markdown document', type: 'markdown', unit: 'sections', value: markdownDocument, sizes: [100, 400, 1600] },
  // 160k-line cases: a paragraph of lines (soft breaks), lazy quote lines, email autolinks, soft breaks with marks, loose lists.
  { name: 'lines', type: 'markdown', unit: 'lines', value: repeated('hello world\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'paragraphs', type: 'markdown', unit: 'lines', value: repeated('hello world\n\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'lazy quote', type: 'markdown', unit: 'lines', value: repeated('> a\nb\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'emails', type: 'markdown', unit: 'lines', value: repeated('<a@b.c>\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'soft breaks', type: 'markdown', unit: 'lines', value: repeated('a *b* `c`\nd [e](f)\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'nested loose lists', type: 'markdown', unit: 'lines', value: repeated('- a\n\n  - b\n\n    - c\n\n'), sizes: [10_000, 40_000, 160_000] },
  { name: 'plain text', type: 'plain', unit: 'lines', value: (size: number) => lines(size, i => `line ${i} of some plain text`), sizes: [10_000, 40_000, 160_000] },
  { name: 'bbcode thread', type: 'bbcode', unit: 'posts', value: bbcodeThread, sizes: [100, 400, 1600] },
  { name: 'wiki article', type: 'wiki', unit: 'sections', value: wikiArticle, sizes: [100, 400, 1600] },
  { name: 'wiki unclosed [http', type: 'wiki', unit: 'repeats', value: (size: number) => '[http://a '.repeat(size), sizes: [12_500, 50_000, 200_000] },
  { name: 'screenplay', type: 'screenplay', unit: 'pages', value: screenplayScript, sizes: [30, 120, 480] },
];

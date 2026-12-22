// The benchmark of k-meleon (npm run bench; not part of CI): reading and writing each text type on the corpora of
// test/helpers/corpora.ts at several sizes, in Node, then the paths of the editor on a large document in Chromium (initial
// load, a keystroke, the source view, select-all and copy, the print layout of a screenplay). Each time is the median of
// several runs, after a warm-up, with the spread (fastest and slowest). How to read it, and the results: docs/performance.md.
//
//   npm run bench [-- --runs 5] [--filter <regex>] [--node] [--browser] [--largest] [--json <file>] [--compare <file>]
//   npm run bench -- --golden check|write      the outputs of every corpus at every size, as hashes (test/golden/corpora.json)
//
// --node or --browser: that part only. --largest: the largest size of each corpus only. --json: the results as JSON, for
// --compare, which adds the speed-up against such a file. The browser part needs the build (npm run build).
// PLAYWRIGHT_CHROMIUM_EXECUTABLE: a Chromium of the machine, instead of the one `npx playwright install chromium` downloads.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const RUNS = Number(option('--runs') ?? 5);
const filter = option('--filter') ? new RegExp(option('--filter'), 'i') : null;
const largest = args.includes('--largest');
const golden = option('--golden');
const onlyNode = args.includes('--node');
const onlyBrowser = args.includes('--browser');
const runNode = !onlyBrowser || onlyNode;
const runBrowser = !golden && (!onlyNode || onlyBrowser);
const GOLDEN_FILE = join(root, 'test/golden/corpora.json');

if (!globalThis.gc) console.warn('No gc(): run with node --expose-gc (npm run bench does) for steadier times.');

/** The sources the benchmark needs, bundled for Node (TypeScript, the `k-meleon` imports of the examples resolved). */
const bundle = async () => {
  const { rolldown } = await import('rolldown');
  const out = join(root, 'node_modules/.cache/k-meleon-bench');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const entry = join(out, 'entry.ts');
  const src = path => JSON.stringify(join(root, path));
  writeFileSync(
    entry,
    [
      `export { readValue, writeValue } from ${src('src/core/format.ts')};`,
      `export { plain } from ${src('src/types/plain/index.ts')};`,
      `export { markdown } from ${src('src/types/markdown/index.ts')};`,
      `export { screenplay } from ${src('src/types/screenplay/index.ts')};`,
      `export { paginateScreenplay } from ${src('src/types/screenplay/paginate.ts')};`,
      `export { bbcode } from ${src('examples/text-types/bbcode.ts')};`,
      `export { wiki } from ${src('examples/text-types/wiki.ts')};`,
      `export { corpora } from ${src('test/helpers/corpora.ts')};`,
    ].join('\n'),
  );
  const build = await rolldown({
    input: entry,
    platform: 'node',
    logLevel: 'silent',
    resolve: { alias: { 'k-meleon': join(root, 'src/index.ts') } },
  });
  await build.write({ dir: out, format: 'esm', entryFileNames: 'bench.mjs', sourcemap: true });
  await build.close();
  return import(pathToFileURL(join(out, 'bench.mjs')).href);
};

const median = samples => {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** A measure: the median of the samples, the fastest and the slowest. */
const summary = samples => ({ median: median(samples), min: Math.min(...samples), max: Math.max(...samples), runs: samples.length });

/** Times `work` `RUNS` times after a warm-up run, a garbage collection before each when it can. */
const time = work => {
  work();
  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    globalThis.gc?.();
    const start = performance.now();
    work();
    samples.push(performance.now() - start);
  }
  return summary(samples);
};

const ms = value => (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2));
const format = ({ median, min, max }) => `${ms(median)} ms (${ms(min)}–${ms(max)})`;

const results = [];
const record = (group, name, size, unit, measure) => {
  const entry = { group, name, size, unit, ...measure };
  results.push(entry);
  console.log(`${group.padEnd(8)} ${`${name} ${size.toLocaleString('en')} ${unit}`.padEnd(42)} ${format(measure)}`);
};

const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 32);

const node = async () => {
  const modules = await bundle();
  const { readValue, writeValue, paginateScreenplay, corpora } = modules;
  const goldenHashes = golden === 'check' ? JSON.parse(readFileSync(GOLDEN_FILE, 'utf8')) : {};
  const written = {};
  let mismatches = 0;
  for (const corpus of corpora) {
    if (filter && !filter.test(corpus.name)) continue;
    const type = modules[corpus.type];
    for (const size of largest ? corpus.sizes.slice(-1) : corpus.sizes) {
      const value = corpus.value(size);
      if (golden) {
        const document = readValue(type, value);
        const outputs = { read: hash(JSON.stringify(document)), write: hash(writeValue(type, document)) };
        if (corpus.type === 'screenplay') outputs.pages = hash(JSON.stringify(paginateScreenplay(document)));
        const key = `${corpus.name} ${size}`;
        written[key] = outputs;
        const expected = goldenHashes[key];
        const same = expected && JSON.stringify(expected) === JSON.stringify(outputs);
        if (golden === 'check' && !same) mismatches++;
        console.log(`${golden === 'check' ? (same ? 'same     ' : 'DIFFERENT') : 'written  '} ${key}`);
        continue;
      }
      const label = `${corpus.name} (${(value.length / 1024).toFixed(0)} KB)`;
      let document;
      record(
        'read',
        label,
        size,
        corpus.unit,
        time(() => (document = readValue(type, value))),
      );
      record(
        'write',
        label,
        size,
        corpus.unit,
        time(() => writeValue(type, document)),
      );
      if (corpus.type === 'screenplay')
        record(
          'paginate',
          label,
          size,
          corpus.unit,
          time(() => paginateScreenplay(document)),
        );
    }
  }
  if (golden === 'write') {
    mkdirSync(join(root, 'test/golden'), { recursive: true });
    writeFileSync(GOLDEN_FILE, JSON.stringify(written, null, 2) + '\n');
    console.log(`Written: ${GOLDEN_FILE}`);
  }
  if (golden === 'check') {
    if (mismatches) {
      console.error(`${mismatches} outputs differ from ${GOLDEN_FILE}`);
      process.exitCode = 1;
    } else console.log('Every output is the same as the golden one.');
  }
  return modules;
};

/** The editor in Chromium: the build of the components, served with the theme of dot-stash. */
const browser = async corpora => {
  if (!existsSync(join(root, 'dist/k-meleon/k-meleon.esm.js'))) throw new Error('The browser part needs the build: run npm run build first.');
  const { chromium } = await import('playwright');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
  const page$ =
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/node_modules/dot-stash/dist/css/default.css">' +
    '<script type="module" src="/dist/k-meleon/k-meleon.esm.js"></script></head><body></body></html>';
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (pathname === '/') return response.writeHead(200, { 'Content-Type': 'text/html' }).end(page$);
    const file = normalize(join(root, pathname));
    const allowed = [join(root, 'dist') + sep, join(root, 'node_modules/dot-stash') + sep].some(prefix => file.startsWith(prefix));
    if (!allowed || !existsSync(file) || statSync(file).isDirectory()) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(response);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const chromiumBrowser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined, args: ['--js-flags=--expose-gc'] });
  try {
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', error => console.error(`pageerror: ${error.message}`));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => customElements.whenDefined('km-editor'));
    // The helpers of the page: an editor of a type, and the time to the next frame painted.
    await page.evaluate(() => {
      const frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      window.bench = {
        frame,
        async editor(type) {
          document.body.replaceChildren();
          const editor = document.createElement('km-editor');
          editor.type = type;
          document.body.append(editor);
          await editor.componentOnReady();
          while (!editor.classList.contains(`km-editor--${type}`)) await frame();
          await frame();
          window.gc?.();
          return editor;
        },
        content: () => document.querySelector('.km-editor__content'),
      };
    });
    const sample = async (runs, work) => {
      const samples = [];
      for (let i = 0; i < runs; i++) samples.push(await work(i));
      return summary(samples);
    };
    const cases = [
      { name: 'markdown document', type: 'markdown', size: 400 },
      { name: 'plain text', type: 'plain', size: 10_000 },
      { name: 'screenplay', type: 'screenplay', size: 120 },
    ];
    for (const { name, type, size } of cases) {
      if (filter && !filter.test(name)) continue;
      const corpus = corpora.find(entry => entry.name === name);
      const value = corpus.value(size);
      const label = `${name} (${(value.length / 1024).toFixed(0)} KB)`;
      const measure = (what, measured) => record('browser', `${label}: ${what}`, size, corpus.unit, measured);
      // Initial load: the value set, to the next frame painted.
      measure(
        'load',
        await sample(RUNS, () =>
          page.evaluate(
            async ({ type, value }) => {
              const editor = await window.bench.editor(type);
              const start = performance.now();
              editor.value = value;
              await window.bench.frame();
              return performance.now() - start;
            },
            { type, value },
          ),
        ),
      );
      // A keystroke at the end of the document: from keydown to a kmInput listener that reads the value, then to the next frame.
      await page.evaluate(
        async ({ type, value }) => {
          const editor = await window.bench.editor(type);
          editor.value = value;
          await window.bench.frame();
          await editor.setFocus({ at: 'end' });
          await window.bench.frame();
          window.bench.typed = editor;
          window.bench.keys = [];
          window.bench.content().addEventListener('keydown', () => window.bench.keys.push({ down: performance.now() }), true);
          editor.addEventListener('kmInput', event => {
            void event.detail.value;
            const key = window.bench.keys[window.bench.keys.length - 1];
            if (key) key.input = performance.now();
          });
        },
        { type, value },
      );
      const keys = [];
      const frames = [];
      for (let i = 0; i < RUNS + 1; i++) {
        await page.keyboard.press('x');
        const timing = await page.evaluate(async () => {
          await window.bench.frame();
          const key = window.bench.keys[window.bench.keys.length - 1];
          return { input: key.input - key.down, frame: performance.now() - key.down };
        });
        // The first one is the warm-up.
        if (i) {
          keys.push(timing.input);
          frames.push(timing.frame);
        }
      }
      measure('keystroke to kmInput value', summary(keys));
      measure('keystroke to next frame', summary(frames));
      // The source view, open then closed again.
      const toggles = { open: [], close: [] };
      for (let i = 0; i < RUNS; i++) {
        const timing = await page.evaluate(async () => {
          const editor = window.bench.typed;
          let start = performance.now();
          if (!(await editor.exec('toggle-source'))) return null;
          await window.bench.frame();
          const open = performance.now() - start;
          start = performance.now();
          await editor.exec('toggle-source');
          await window.bench.frame();
          return { open, close: performance.now() - start };
        });
        if (!timing) break;
        toggles.open.push(timing.open);
        toggles.close.push(timing.close);
      }
      if (toggles.open.length) {
        measure('source view open', summary(toggles.open));
        measure('source view close', summary(toggles.close));
      }
      // Select-all, then copy: the copy event the browser sends, with a clipboard.
      measure(
        'select-all and copy',
        await sample(RUNS, () =>
          page.evaluate(async () => {
            const editor = window.bench.typed;
            const start = performance.now();
            await editor.exec('select-all');
            const clipboardData = new DataTransfer();
            window.bench.content().dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
            await window.bench.frame();
            return performance.now() - start;
          }),
        ),
      );
      if (type === 'screenplay')
        measure(
          'printLayout()',
          await sample(RUNS, () =>
            page.evaluate(async () => {
              const start = performance.now();
              await window.bench.typed.printLayout();
              return performance.now() - start;
            }),
          ),
        );
    }
  } finally {
    await chromiumBrowser.close();
    server.close();
  }
};

let corpora;
if (runNode) corpora = (await node()).corpora;
if (runBrowser) {
  corpora ??= (await bundle()).corpora;
  await browser(corpora);
}

if (option('--json')) writeFileSync(resolve(option('--json')), JSON.stringify(results, null, 2) + '\n');
if (option('--compare')) {
  const before = JSON.parse(readFileSync(resolve(option('--compare')), 'utf8'));
  const key = entry => `${entry.group}|${entry.name}|${entry.size}`;
  const old = new Map(before.map(entry => [key(entry), entry]));
  console.log('\n| Case | Size | Before (ms) | After (ms) | Speed-up |\n| --- | ---: | ---: | ---: | ---: |');
  for (const entry of results) {
    const previous = old.get(key(entry));
    if (!previous) continue;
    console.log(
      `| ${entry.group}: ${entry.name} | ${entry.size.toLocaleString('en')} ${entry.unit} | ${ms(previous.median)} | ${ms(entry.median)} | ${(previous.median / entry.median).toFixed(1)}× |`,
    );
  }
}

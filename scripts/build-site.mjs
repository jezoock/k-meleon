// Builds the website (npm run build:site), published on GitHub Pages by .github/workflows/pages.yml: the landing page, the
// playground, the block builder and the autocompletion (site/), the lazy build of k-meleon and its themes, the block model, the
// French texts and the autocompletion that those pages import, the example text types of the playground (examples/text-types/) and the example block type of the block builder page
// (examples/blocks/), and the integration
// examples, built with a relative base path.
//
//   node scripts/build-site.mjs [--skip-build] [--skip-examples] [--out site/dist]
//
// --skip-build     does not run `npm run build` (the dist/ of the last build is used)
// --skip-examples  does not build the examples (`node scripts/examples.mjs --site`): the ones already built are published,
//                  and the landing page links to the others all the same
//
// The site is served from a sub-path (https://<user>.github.io/k-meleon/), so every URL in it is relative.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const out = resolve(root, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'site/dist');
const sourceDir = join(root, 'site');

const run = (command, commandArgs) => {
  console.log(`\n$ ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\nFailed: ${command} ${commandArgs.join(' ')}`);
    process.exit(result.status ?? 1);
  }
};

if (!flag('--skip-build')) run('npm', ['run', 'build']);
// Builds, packs and builds the examples with a relative base path (dist-site/ of each).
if (!flag('--skip-examples')) run('node', ['scripts/examples.mjs', '--site', '--skip-build']);

for (const file of ['dist/k-meleon/k-meleon.esm.js', 'dist/css/k-meleon.css', 'node_modules/dot-stash/dist/css/default.css']) {
  if (!existsSync(join(root, file))) {
    console.error(`${file} is missing: run npm run build (without --skip-build).`);
    process.exit(1);
  }
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The pages and their assets: everything of site/ but the output folder.
for (const entry of readdirSync(sourceDir)) {
  if (entry !== 'dist') cpSync(join(sourceDir, entry), join(out, entry), { recursive: true });
}

// The example text types of the playground, over its source module: one file, with the core of the built package.
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  publicDir: false,
  resolve: { alias: [{ find: /^k-meleon$/, replacement: join(root, 'dist/index.js') }] },
  build: {
    outDir: join(out, 'playground'),
    emptyOutDir: false,
    lib: { entry: join(sourceDir, 'playground/types.js'), formats: ['es'], fileName: () => 'types.js' },
  },
});

// The example block type of the block builder page, the same way, over the block model of the built package.
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  publicDir: false,
  resolve: { alias: [{ find: /^k-meleon\/blocks$/, replacement: join(root, 'dist/blocks/index.js') }] },
  build: {
    outDir: join(out, 'blocks'),
    emptyOutDir: false,
    lib: { entry: join(sourceDir, 'blocks/types.js'), formats: ['es'], fileName: () => 'types.js' },
  },
});

// The script tag integration: the lazy build, with its chunks beside the entry, and the themes.
cpSync(join(root, 'dist/k-meleon'), join(out, 'k-meleon'), { recursive: true });
mkdirSync(join(out, 'css'), { recursive: true });
for (const file of ['dist/css/k-meleon.css', 'node_modules/dot-stash/dist/css/default.css', 'node_modules/dot-stash/dist/css/LICENSE-icons.txt']) {
  cpSync(join(root, file), join(out, 'css', file.split('/').pop()));
}

// The block model and the French texts, which the block builder page imports (k-meleon/blocks, k-meleon/labels/fr).
cpSync(join(root, 'dist/blocks'), join(out, 'blocks-model'), { recursive: true });
// The autocompletion (k-meleon/autocomplete), which the autocompletion page imports: a module of its own, without imports.
cpSync(join(root, 'dist/autocomplete'), join(out, 'autocomplete-lib'), { recursive: true });
cpSync(join(root, 'dist/labels'), join(out, 'labels'), { recursive: true });
cpSync(join(root, 'examples/blocks/callout.css'), join(out, 'blocks/callout.css'));

// Courier Prime, the optional font of the screenplay type, which the playground loads.
cpSync(join(root, 'dist/fonts'), join(out, 'css/fonts'), { recursive: true });

// The examples: the built ones as they are; the plain HTML one has no build, so it gets the files of the package it loads from
// node_modules/k-meleon/ (a folder that static hosts may skip) under vendor/k-meleon/ instead.
const examples = [];
const examplesDir = join(root, 'examples');
const html = join(examplesDir, 'html');
const htmlOut = join(out, 'examples/html');
mkdirSync(htmlOut, { recursive: true });
for (const entry of readdirSync(html)) {
  if (['node_modules', 'package.json', 'package-lock.json', 'README.md'].includes(entry)) continue;
  cpSync(join(html, entry), join(htmlOut, entry), { recursive: true });
}
const vendor = join(htmlOut, 'vendor/k-meleon');
for (const entry of ['index.js', 'esm', 'k-meleon', 'blocks', 'text-types', 'css']) {
  cpSync(join(root, 'dist', entry), join(vendor, 'dist', entry), { recursive: true });
}
for (const file of readdirSync(htmlOut).filter(name => /\.(html|js|css)$/.test(name))) {
  const path = join(htmlOut, file);
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('node_modules/k-meleon/', 'vendor/k-meleon/'));
}
examples.push('html');

const built = { vite: 'dist-site', react: 'dist-site', vue: 'dist-site', angular: 'dist-site/browser' };
for (const [name, folder] of Object.entries(built)) {
  const from = join(examplesDir, name, folder);
  if (!existsSync(join(from, 'index.html'))) {
    console.warn(`examples/${name} is not built for the site (${from}): not published.`);
    continue;
  }
  cpSync(from, join(out, 'examples', name), { recursive: true });
  examples.push(name);
}

// No Jekyll on GitHub Pages: the files are served as they are.
writeFileSync(join(out, '.nojekyll'), '');
console.log(`\nWebsite written to ${out.slice(root.length + 1)}: ${examples.join(', ')} examples.`);

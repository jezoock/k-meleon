// Compiles the theme (scss/themes/default/index.scss) with Dart Sass, with `node_modules` as a load path (the engine of
// dot-stash: `@use 'dot-stash/scss/engine'`), as dot-stash documents it.
//
//   node scripts/build-css.mjs          dist/css/k-meleon.css (`npm run build:css`, after Stencil: it empties dist/), and a copy in
//                                       .stencil/, which the build of the demo page (www/) copies (stencil.config.ts)
//   node scripts/build-css.mjs --cache  the copy only (before Stencil runs: `prebuild`, `prestart`)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { css } = sass.compile(join(root, 'scss/themes/default/index.scss'), { loadPaths: [join(root, 'node_modules')], style: 'compressed' });

const targets = [join(root, '.stencil/k-meleon.css'), ...(process.argv.includes('--cache') ? [] : [join(root, 'dist/css/k-meleon.css')])];
for (const target of targets) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${css}\n`);
}
console.log(`k-meleon.css: ${Buffer.byteLength(css)} bytes`);

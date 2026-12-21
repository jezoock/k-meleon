// Compiles the theme (scss/themes/default/index.scss) with Dart Sass, with `node_modules` as a load path (the engine of
// dot-stash: `@use 'dot-stash/scss/engine'`), as dot-stash documents it.
//
//   node scripts/build-css.mjs          dist/css/k-meleon.css (`npm run build:css`, after Stencil: it empties dist/), and a copy in
//                                       .stencil/, which the build of the demo page (www/) copies (stencil.config.ts)
//   node scripts/build-css.mjs --cache  the copy only (before Stencil runs: `prebuild`, `prestart`)
//
// Without --cache, it also makes dist/fonts/: Courier Prime, the font of the `screenplay` type, from @fontsource/courier-prime
// (OFL-1.1): an optional stylesheet, its woff2 files (Latin and Latin extended) and the license.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

if (!process.argv.includes('--cache')) {
  const source = join(root, 'node_modules/@fontsource/courier-prime');
  const fonts = join(root, 'dist/fonts');
  mkdirSync(fonts, { recursive: true });
  const faces = [];
  // 400.css…: the faces of each weight and style, one per subset, with its `unicode-range`.
  for (const style of ['400', '400-italic', '700', '700-italic']) {
    // The woff2 files only, next to the stylesheet.
    const css = readFileSync(join(source, `${style}.css`), 'utf8').replace(/src: url\(\.\/files\/([^)]+\.woff2)\)[^;]*;/g, (_, file) => {
      copyFileSync(join(source, 'files', file), join(fonts, file));
      return `src: url(./${file}) format('woff2');`;
    });
    if (css.includes('./files/')) throw new Error(`${style}.css of @fontsource/courier-prime has a face with no woff2 source`);
    faces.push(css.trim());
  }
  writeFileSync(join(fonts, 'courier-prime.css'), `/* Courier Prime, SIL Open Font License 1.1: see OFL.txt. */\n${faces.join('\n\n')}\n`);
  copyFileSync(join(source, 'LICENSE'), join(fonts, 'OFL.txt'));
  console.log('fonts/courier-prime.css');
}

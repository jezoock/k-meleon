// Builds the entry point of the block model: src/core/blocks/index.ts → dist/blocks/index.js (`k-meleon/blocks`, package.json
// "exports"; docs/adr/0007-block-model.md). Its declarations are those Stencil writes for the core, in
// dist/types/core/blocks/. The module imports nothing: the few checks it shares with the core (URL safety, attribute values)
// are bundled in it, so that the main bundle does not change and the model runs in Node without the editor.
//
// Run by `npm run build` after Stencil, which empties dist/.

import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist/blocks');

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: { index: join(root, 'src/core/blocks/index.ts') },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
  },
});

// An ES module, said to Node by a `package.json` of the folder, as for the text types.
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

console.log('Built the block model in dist/blocks/: index.js');

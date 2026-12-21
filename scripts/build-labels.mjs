// Builds one entry point per label table: src/labels/<lang>.ts → dist/labels/<lang>.js and <lang>.d.ts
// (`k-meleon/labels/<lang>`, package.json "exports"), apart from the components so that an application loads only the language
// it uses. A table is data that imports types only, so its module imports nothing.
//
// Run by `npm run build` after Stencil, which empties dist/.

import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const labelsDir = join(root, 'src/labels');
const outDir = join(root, 'dist/labels');

const names = readdirSync(labelsDir)
  .filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map(file => file.slice(0, -3));

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: Object.fromEntries(names.map(name => [name, join(labelsDir, `${name}.ts`)])),
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
  },
});

// ES modules, said to Node by a `package.json` of the folder, as for the text types.
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

for (const name of names) {
  writeFileSync(
    join(outDir, `${name}.d.ts`),
    `import type { EditorLabels } from 'k-meleon';\n\n/** The "${name}" label table, for the \`labels\` of \`<km-editor>\`. */\nexport declare const ${name}: EditorLabels;\nexport default ${name};\n`,
  );
}

console.log(`Built ${names.length} label table${names.length === 1 ? '' : 's'} in dist/labels/: ${names.join(', ')}`);

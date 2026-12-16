// Builds one entry point per text type: src/types/<name>/index.ts → dist/text-types/<name>.js and <name>.d.ts
// (`k-meleon/types/<name>`, package.json "exports"). Stencil builds the components and keeps its own declarations in
// dist/types/, so the types are built apart, with Vite's library mode (docs/adr/0005-packaging-and-entry-points.md).
//
// A type module is data: it imports from the core, which is the package's main entry `k-meleon` (kept external, never
// copied into a type), and it registers nothing when imported: the application does (`registerTextType()`).
//
// Run by `npm run build` after Stencil, which empties dist/.

import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const typesDir = join(root, 'src/types');
const outDir = join(root, 'dist/text-types');
const coreIndex = join(root, 'src/core/index.ts');

/** The text types: the folders of src/types/ that have an index. */
const names = readdirSync(typesDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(typesDir, entry.name, 'index.ts')))
  .map(entry => entry.name);

/** `block-builder` → `blockBuilder`: the named export of a type, as the loader contract of the registry reads it. */
const camelCase = name => name.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());

// The core is `k-meleon` for the people who install the package: an import of its index stays an import of `k-meleon`.
const coreIsExternal = {
  name: 'core-is-k-meleon',
  async resolveId(source, importer, options) {
    if (!importer || !source.startsWith('.')) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return resolved?.id === coreIndex ? { id: 'k-meleon', external: true } : null;
  },
};

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [coreIsExternal],
  build: {
    outDir,
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: Object.fromEntries(names.map(name => [name, join(typesDir, name, 'index.ts')])),
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: { external: [/^k-meleon(\/|$)/] },
  },
});

// The modules are ES modules: a `package.json` of their own folder says so to Node, which would otherwise guess from the
// syntax (and, before Node 22.7, fail), as the root package.json has no "type".
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

// The declarations: every type is a `TextType`, its default export and a named export (`plain`, `blockBuilder`).
for (const name of names) {
  const exported = camelCase(name);
  writeFileSync(
    join(outDir, `${name}.d.ts`),
    `import type { TextType } from 'k-meleon';\n\n/** The "${name}" text type. */\nexport declare const ${exported}: TextType;\nexport default ${exported};\n`,
  );
}

console.log(`Built ${names.length} text type${names.length === 1 ? '' : 's'} in dist/text-types/: ${names.join(', ')}`);

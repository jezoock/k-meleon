// Checks the entry points of the text types as an application gets them (run by CI after `npm run build`): each folder of
// src/types/ has a module and declarations in dist/text-types/, `k-meleon/types/<name>` resolves through the "exports" of
// package.json and imports in Node ESM, as its default export and as a named export, importing it registers nothing, and
// the module imports nothing but `k-meleon` (the core stays external: no relative import, no other package, so no copy of the
// core or of ProseMirror inside a type). Then the entry point of the block model, `k-meleon/blocks`: its module imports
// nothing, it has declarations, it reads and writes a value in Node, and importing it creates no registry.
//
// The entries are imported as a consumer does: from a temporary directory whose node_modules/k-meleon is the package (a
// symlink to this repository, hence `--preserve-symlinks`, which `npm run check:build` passes), so that what a type
// imports (`k-meleon`) resolves through node_modules too. `--no-experimental-detect-module`: the modules must not depend on
// Node guessing that they are ES modules.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const names = readdirSync(join(root, 'src/types'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(root, 'src/types', entry.name, 'index.ts')))
  .map(entry => entry.name);
const camelCase = name => name.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());

const problems = [];
const expect = (condition, problem) => condition || problems.push(problem);
const hasContent = file => existsSync(file) && statSync(file).size > 0;

/** The module specifiers a JavaScript module imports or re-exports (static, dynamic, `export … from`). */
const specifiers = source =>
  [...source.matchAll(/(?:\bimport|\bexport)\s*(?:[^'"()]*?\bfrom\s*)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1] ?? match[2]);

const pack = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
expect(pack.exports?.['./types/*']?.import === './dist/text-types/*.js', 'package.json "exports": "./types/*" does not map to ./dist/text-types/*.js');
expect(pack.exports?.['./types/*']?.types === './dist/text-types/*.d.ts', 'package.json "exports": "./types/*" has no "types" for ./dist/text-types/*.d.ts');
expect(names.length > 0, 'no text type found in src/types/');

// A consumer: node_modules/k-meleon, and a module of the consumer that imports the entries.
const consumer = mkdtempSync(join(tmpdir(), 'k-meleon-consumer-'));
try {
  mkdirSync(join(consumer, 'node_modules'));
  symlinkSync(root, join(consumer, 'node_modules/k-meleon'), 'dir');
  writeFileSync(join(consumer, 'package.json'), '{ "type": "module" }\n');
  writeFileSync(join(consumer, 'import.mjs'), `export const load = name => import(\`k-meleon/types/\${name}\`);\nexport const loadBlocks = () => import('k-meleon/blocks');\n`);
  const { load, loadBlocks } = await import(pathToFileURL(join(consumer, 'import.mjs')).href);

  for (const name of names) {
    const file = join(root, 'dist/text-types', `${name}.js`);
    expect(hasContent(file), `dist/text-types/${name}.js is missing or empty`);
    expect(hasContent(join(root, 'dist/text-types', `${name}.d.ts`)), `dist/text-types/${name}.d.ts is missing or empty`);
    if (hasContent(file)) {
      for (const specifier of specifiers(readFileSync(file, 'utf8'))) {
        expect(
          specifier === 'k-meleon',
          `dist/text-types/${name}.js imports "${specifier}": a text type may import only "k-meleon" (the core stays external, nothing is bundled from src/core/ or src/engine/)`,
        );
      }
    }
    try {
      const module = await load(name);
      const type = module.default;
      expect(type && typeof type === 'object' && type.name === name, `k-meleon/types/${name}: the default export is not the "${name}" text type`);
      expect(module[camelCase(name)] === type, `k-meleon/types/${name}: no named export "${camelCase(name)}" equal to the default export`);
      expect(type && typeof type.schema === 'object', `k-meleon/types/${name}: the text type has no schema`);
    } catch (error) {
      problems.push(`k-meleon/types/${name} does not import in Node ESM: ${error.message}`);
    }
  }

  // The block model (docs/adr/0007-block-model.md): a module that imports nothing, and the declarations Stencil wrote for it.
  expect(pack.exports?.['./blocks']?.import === './dist/blocks/index.js', 'package.json "exports": "./blocks" does not map to ./dist/blocks/index.js');
  expect(pack.exports?.['./blocks']?.types === './dist/types/core/blocks/index.d.ts', 'package.json "exports": "./blocks" has no "types" for ./dist/types/core/blocks/index.d.ts');
  const blocksFile = join(root, 'dist/blocks/index.js');
  expect(hasContent(blocksFile), 'dist/blocks/index.js is missing or empty');
  expect(hasContent(join(root, 'dist/types/core/blocks/index.d.ts')), 'dist/types/core/blocks/index.d.ts is missing or empty');
  if (hasContent(blocksFile))
    for (const specifier of specifiers(readFileSync(blocksFile, 'utf8')))
      problems.push(`dist/blocks/index.js imports "${specifier}": the block model imports nothing (no Stencil, no ProseMirror, no copy of the core)`);
  try {
    const blocks = await loadBlocks();
    for (const name of ['createBlockModel', 'createBlockTypeRegistry', 'defineBlockType', 'getBlockTypeRegistry', 'registerBlockType'])
      expect(typeof blocks[name] === 'function', `k-meleon/blocks: no ${name}()`);
    expect(globalThis[Symbol.for('k-meleon.block-type-registry.v1')] === undefined, 'importing k-meleon/blocks created the registry of block types');
    const registry = blocks.createBlockTypeRegistry([blocks.defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } })]);
    const model = blocks.createBlockModel({ registry });
    const value = '<!-- km:paragraph -->\nText\n<!-- /km:paragraph -->';
    expect(model.serialize(model.parse(value).tree) === value, 'k-meleon/blocks: a value does not read and write back as itself');
  } catch (error) {
    problems.push(`k-meleon/blocks does not import in Node ESM: ${error.message}`);
  }
} finally {
  rmSync(consumer, { recursive: true, force: true });
}

// The declarations of the package root give the types of the events of the components (`KmEditorCustomEvent`): the file the
// "types" of package.json names re-exports them from the generated declarations of the components, which define them.
const rootTypes = join(root, 'dist/types/index.d.ts');
const componentTypes = join(root, 'dist/types/components.d.ts');
expect(pack.types === './dist/types/index.d.ts' || pack.types === 'dist/types/index.d.ts', 'package.json "types" is not dist/types/index.d.ts');
expect(
  hasContent(rootTypes) && /export type \{[^}]*\bKmEditorCustomEvent\b[^}]*\} from '\.\/components'/.test(readFileSync(rootTypes, 'utf8')),
  'dist/types/index.d.ts does not export KmEditorCustomEvent',
);
expect(
  hasContent(componentTypes) && /export interface KmEditorCustomEvent<T>/.test(readFileSync(componentTypes, 'utf8')),
  'dist/types/components.d.ts does not define KmEditorCustomEvent',
);
// Every `Km…CustomEvent` the generated declarations define is exported by the root, so that a new event of a component does not go unexported.
const defined = hasContent(componentTypes) ? [...readFileSync(componentTypes, 'utf8').matchAll(/export interface (Km\w+CustomEvent)</g)].map(match => match[1]) : [];
for (const name of defined) expect(hasContent(rootTypes) && new RegExp(`\\b${name}\\b`).test(readFileSync(rootTypes, 'utf8')), `dist/types/index.d.ts does not export ${name}`);

// The label tables (`k-meleon/labels/<lang>`): a module and declarations each, the module importing nothing.
expect(pack.exports?.['./labels/*']?.import === './dist/labels/*.js', 'package.json "exports": "./labels/*" does not map to ./dist/labels/*.js');
for (const file of readdirSync(join(root, 'src/labels')).filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))) {
  const name = file.slice(0, -3);
  const module = join(root, 'dist/labels', `${name}.js`);
  expect(hasContent(module), `dist/labels/${name}.js is missing or empty`);
  expect(hasContent(join(root, 'dist/labels', `${name}.d.ts`)), `dist/labels/${name}.d.ts is missing or empty`);
  if (!hasContent(module)) continue;
  expect(specifiers(readFileSync(module, 'utf8')).length === 0, `dist/labels/${name}.js imports a module: a label table is data only`);
  const table = (await import(pathToFileURL(module).href)).default;
  expect(typeof table?.bold === 'string', `dist/labels/${name}.js: the default export is not a label table`);
}

// Importing a type module registers nothing: the page's registry is not even created.
expect(globalThis[Symbol.for('k-meleon.text-type-registry.v1')] === undefined, 'importing a text type module created or changed the registry');

if (problems.length) {
  problems.forEach(problem => console.error(`::error::${problem}`));
  process.exit(1);
}
console.log(
  `The package root exports ${defined.join(', ')}. The ${names.length} text type entr${names.length === 1 ? 'y' : 'ies'} resolve and import in Node ESM, importing only k-meleon: ${names.map(name => `k-meleon/types/${name}`).join(', ')}. k-meleon/blocks imports nothing, and reads and writes a value.`,
);

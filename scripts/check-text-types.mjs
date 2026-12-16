// Checks the entry points of the text types as an application gets them (run by CI after `npm run build`): each folder of
// src/types/ has a module and declarations in dist/text-types/, `k-meleon/types/<name>` resolves through the "exports" of
// package.json (the package imports itself by its name) and imports in Node ESM, as its default export and as a named
// export, and importing it registers nothing. Run with `--no-experimental-detect-module` (npm run check:build): the modules
// must not depend on Node guessing that they are ES modules.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const names = readdirSync(join(root, 'src/types'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(root, 'src/types', entry.name, 'index.ts')))
  .map(entry => entry.name);
const camelCase = name => name.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());

const problems = [];
const expect = (condition, problem) => condition || problems.push(problem);
const hasContent = file => existsSync(file) && statSync(file).size > 0;

const pack = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
expect(pack.exports?.['./types/*']?.import === './dist/text-types/*.js', 'package.json "exports": "./types/*" does not map to ./dist/text-types/*.js');
expect(pack.exports?.['./types/*']?.types === './dist/text-types/*.d.ts', 'package.json "exports": "./types/*" has no "types" for ./dist/text-types/*.d.ts');
expect(names.length > 0, 'no text type found in src/types/');

for (const name of names) {
  expect(hasContent(join(root, 'dist/text-types', `${name}.js`)), `dist/text-types/${name}.js is missing or empty`);
  expect(hasContent(join(root, 'dist/text-types', `${name}.d.ts`)), `dist/text-types/${name}.d.ts is missing or empty`);
  try {
    const module = await import(`k-meleon/types/${name}`);
    const type = module.default;
    expect(type && typeof type === 'object' && type.name === name, `k-meleon/types/${name}: the default export is not the "${name}" text type`);
    expect(module[camelCase(name)] === type, `k-meleon/types/${name}: no named export "${camelCase(name)}" equal to the default export`);
    expect(type && typeof type.schema === 'object', `k-meleon/types/${name}: the text type has no schema`);
  } catch (error) {
    problems.push(`k-meleon/types/${name} does not import in Node ESM: ${error.message}`);
  }
}

// Importing a type module registers nothing: the page's registry is not even created.
expect(globalThis[Symbol.for('k-meleon.text-type-registry')] === undefined, 'importing a text type module created or changed the registry');

if (problems.length) {
  problems.forEach(problem => console.error(`::error::${problem}`));
  process.exit(1);
}
console.log(`The ${names.length} text type entr${names.length === 1 ? 'y' : 'ies'} resolve and import in Node ESM: ${names.map(name => `k-meleon/types/${name}`).join(', ')}`);

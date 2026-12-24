// Removes from dist/components/ (`k-meleon/components/*.js`) the dot-stash components that Stencil writes there because
// km-block-builder uses one of them (ds-sortable): the output for custom elements has a module for every component of a
// collection it reads, used or not. k-meleon's own modules stay, with every module they import (ds-sortable's code included,
// which km-block-builder defines with itself); the `ds-*` entry modules and the modules nothing imports any more go.
//
// Run by `npm run build` right after Stencil.

import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'dist/components');

const files = readdirSync(dir);
const modules = files.filter(file => file.endsWith('.js'));
const isForeign = file => file.startsWith('ds-');
/** The modules of the folder a module imports, statically or not. */
const importsOf = file => [...readFileSync(join(dir, file), 'utf8').matchAll(/(?:from|import)\s*\(?\s*["']\.\/([\w.-]+\.js)["']/g)].map(match => match[1]);

const kept = new Set();
const queue = modules.filter(file => !isForeign(file));
while (queue.length) {
  const file = queue.pop();
  if (kept.has(file) || !modules.includes(file)) continue;
  kept.add(file);
  queue.push(...importsOf(file));
}

const removed = [];
for (const file of files) {
  const module = file.replace(/\.d\.ts$/, '.js');
  const drop = file.endsWith('.js') ? !kept.has(file) : file.endsWith('.d.ts') && isForeign(file) && !kept.has(module);
  if (!drop) continue;
  rmSync(join(dir, file));
  removed.push(file);
}
console.log(`dist/components: ${removed.length} modules and declarations of unused dot-stash components removed, ${kept.size} modules kept.`);

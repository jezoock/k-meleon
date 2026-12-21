// Builds the examples as a consumer would (run by `npm run examples`, and by CI): builds the package, packs it with `npm pack`
// (the archive a release will be), installs that archive in each example (examples/<name>/package.json depends on
// `file:../.pack/k-meleon.tgz`), and builds the example.
//
//   node scripts/examples.mjs [--skip-build] [--skip-pack] [--only html,react,...] [--site]
//
// --skip-build  does not run `npm run build` (the dist/ of the last build is packed)
// --skip-pack   keeps examples/.pack/k-meleon.tgz as it is (it must exist)
// --only        the examples to install and build, by folder name
// --site        builds the examples for the website (scripts/build-site.mjs): with a relative base path, so that they work under
//               any URL (https://<user>.github.io/k-meleon/examples/<name>/), into dist-site/ (dist/ is left as it is)
//
// The lockfiles of the examples are not committed (.gitignore): the archive has a new integrity hash with every build, so a
// lockfile would be wrong at once, and Angular's alone is thousands of lines. The examples are installed without one
// (`--no-package-lock`), and node_modules/k-meleon is removed first so that npm unpacks the archive again.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const examplesDir = join(root, 'examples');
const packDir = join(examplesDir, '.pack');
const archive = join(packDir, 'k-meleon.tgz');

const args = process.argv.slice(2);
const flag = name => args.includes(name);
// What `--site` adds to `npm run build`, by example: the base path and the output folder (`out` is where the files end up).
// Examples without an entry have no build, or already use relative paths (html).
const siteBuilds = {
  vite: { args: ['--base=./', '--outDir', 'dist-site'] },
  react: { args: ['--base=./', '--outDir', 'dist-site'] },
  vue: { args: ['--base=./', '--outDir', 'dist-site'] },
  angular: { args: ['--base-href', './', '--output-path', 'dist-site'] },
};
const site = flag('--site');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;

const run = (command, commandArgs, cwd) => {
  console.log(`\n$ ${command} ${commandArgs.join(' ')}   (${cwd === root ? '.' : cwd.slice(root.length + 1)})`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\nFailed: ${command} ${commandArgs.join(' ')}`);
    process.exit(result.status ?? 1);
  }
};

const names = readdirSync(examplesDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(examplesDir, entry.name, 'package.json')))
  .map(entry => entry.name)
  .filter(name => !only || only.includes(name))
  .sort();
if (names.length === 0) {
  console.error('No example to build.');
  process.exit(1);
}

const started = Date.now();
const timings = [];
const timed = (label, task) => {
  const start = Date.now();
  task();
  timings.push([label, (Date.now() - start) / 1000]);
};

if (!flag('--skip-build')) timed('build', () => run('npm', ['run', 'build'], root));

if (!flag('--skip-pack')) {
  timed('pack', () => {
    rmSync(packDir, { recursive: true, force: true });
    mkdirSync(packDir, { recursive: true });
    run('npm', ['pack', '--pack-destination', packDir], root);
    const packed = readdirSync(packDir).find(file => /^k-meleon-.*\.tgz$/.test(file));
    if (!packed) throw new Error('npm pack wrote no archive');
    // A fixed name, which the dependency of every example names.
    renameSync(join(packDir, packed), archive);
  });
}
if (!existsSync(archive)) {
  console.error(`${archive} is missing: run without --skip-pack.`);
  process.exit(1);
}

for (const name of names) {
  const dir = join(examplesDir, name);
  timed(`${name}: install`, () => {
    rmSync(join(dir, 'node_modules', 'k-meleon'), { recursive: true, force: true });
    run('npm', ['install', '--no-package-lock', '--no-audit', '--no-fund', '--prefer-offline'], dir);
  });
  const { scripts = {} } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (scripts.build) {
    const extra = site && siteBuilds[name] ? ['--', ...siteBuilds[name].args] : [];
    timed(`${name}: build`, () => run('npm', ['run', 'build', ...extra], dir));
  }
}

console.log('\nTimings (seconds):');
for (const [label, seconds] of timings) console.log(`  ${label.padEnd(20)} ${seconds.toFixed(1)}`);
console.log(`  ${'total'.padEnd(20)} ${((Date.now() - started) / 1000).toFixed(1)}`);

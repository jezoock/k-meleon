// Writes the reports of the public API into api/, or checks that the committed ones are those of the build (npm run api,
// npm run check:api; what a report holds: scripts/api/reports.mjs):
//
//   node scripts/api-report.mjs [--check]
//
// It reads the build (dist/, loader/, .stencil/api-docs.json) and does not build: `npm run api` builds first, CI runs
// `check:api` after its build. With --check, the reports are written into a temporary folder and compared with api/: a
// difference is printed and the script exits with code 1.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareReports, generateReports } from './api/reports.mjs';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--check' && !arg.startsWith('--root='))) {
  console.error('Usage: node scripts/api-report.mjs [--check] [--root=<folder>]');
  process.exit(2);
}
// --root: another package than this repository (the tests).
const root = args.find(arg => arg.startsWith('--root='))?.slice(7) ?? fileURLToPath(new URL('..', import.meta.url));
const committed = join(root, 'api');

if (!args.includes('--check')) {
  generateReports({ root, outDir: committed });
  console.log('Wrote the reports of the public API into api/.');
} else {
  const generated = mkdtempSync(join(tmpdir(), 'k-meleon-api-check-'));
  try {
    generateReports({ root, outDir: generated });
    const differences = compareReports(committed, generated);
    const messages = { missing: 'is not committed', gone: 'is of an entry point that is gone', changed: 'differs from the build' };
    for (const { file, kind } of differences) {
      console.error(`\napi/${file} ${messages[kind]}.`);
      if (kind === 'gone') continue;
      // git, for a unified diff on every system.
      const before = kind === 'missing' ? '/dev/null' : join(committed, file);
      const diff = spawnSync('git', ['--no-pager', 'diff', '--no-index', '--no-color', before, join(generated, file)], { encoding: 'utf8' });
      console.error(diff.stdout.slice(diff.stdout.indexOf('@@')));
    }
    if (differences.length) {
      console.error('The public API changed, or the reports are stale. Run `npm run api`, commit api/ and say in CHANGELOG.md how the API changed.');
      process.exitCode = 1;
    } else {
      console.log('The reports of api/ are those of the build.');
    }
  } finally {
    rmSync(generated, { recursive: true, force: true });
  }
}

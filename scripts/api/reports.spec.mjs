// The reports of the public API (reports.mjs): what the reports are read from, and what check:api catches, on a package of a
// few lines written in a temporary folder. API Extractor itself is not tested.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { elementsReport, entryPoints, stripComments } from './reports.mjs';

const script = fileURLToPath(new URL('../api-report.mjs', import.meta.url));
let root;

const write = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const read = file => readFileSync(join(root, file), 'utf8');
/** The command, on the package of the test. */
const run = (...args) => spawnSync(process.execPath, [script, `--root=${root}`, ...args], { encoding: 'utf8' });

const docs = {
  components: [
    {
      tag: 'x-box',
      docsTags: [],
      props: [{ name: 'size', type: 'number', attr: 'size', mutable: false, reflectToAttr: false, required: false, optional: false, default: '1', docsTags: [] }],
      methods: [{ name: 'open', signature: 'open() => Promise<void>', docsTags: [{ name: 'experimental' }] }],
      events: [{ event: 'xOpen', detail: 'string', bubbles: true, composed: true, cancelable: false, docsTags: [] }],
      slots: [],
      parts: [],
      styles: [],
    },
  ],
};

const INDEX = `/** The options. */\nexport interface Options {\n  /** The name. */\n  name: string;\n}\n/**\n * Opens.\n * @experimental\n */\nexport declare const launch: (options: Options) => void;\n`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'k-meleon-api-test-'));
  write(
    'package.json',
    JSON.stringify({ name: 'pkg', version: '1.0.0', exports: { '.': { types: './dist/index.d.ts' }, './types/*': { types: './dist/types/*.d.ts' }, './css': './dist/a.css' } }),
  );
  write('dist/index.d.ts', INDEX);
  write('dist/types/a.d.ts', `import type { Options } from 'pkg';\nexport declare const a: Options;\n`);
  write('.stencil/api-docs.json', JSON.stringify(docs));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the entry points', () => {
  it('are the exports of package.json with types, a pattern standing for the files of the build', () => {
    expect(entryPoints(root)).toEqual([
      { name: 'pkg', specifier: 'pkg', types: 'dist/index.d.ts' },
      { name: 'types-a', specifier: 'pkg/types/a', types: 'dist/types/a.d.ts' },
    ]);
  });

  it('must be built', () => {
    rmSync(join(root, 'dist/index.d.ts'));
    expect(() => entryPoints(root)).toThrow(/npm run build/);
  });
});

describe('the comments of the declarations', () => {
  it('are reduced to the tags that concern a consumer', () => {
    const text = `/// <reference types="node" />\n/** Prose about \`@experimental\` things. */\nexport interface A {\n  // a remark\n  /** Old. @deprecated use b */\n  a: string; /* trailing */\n  /**\n   * Prose.\n   * @default 1\n   * @experimental\n   */\n  b: '/** not a comment */';\n}\n`;
    expect(stripComments(text)).toBe(`/// <reference types="node" />\n\nexport interface A {\n  \n  /** @deprecated */\n  a: string; \n  /** @experimental */\n  b: '/** not a comment */';\n}\n`);
  });
});

describe('the elements report', () => {
  it('lists properties, methods and events with their marks', () => {
    const report = elementsReport(docs);
    expect(report).toContain('size: number; // attribute: size, default: 1\n');
    expect(report).toContain('// @experimental\nopen() => Promise<void>;\n');
    expect(report).toContain('xOpen: CustomEvent<string>; // bubbles, composed\n');
  });
});

describe('npm run check:api', { timeout: 60_000 }, () => {
  beforeEach(() => {
    const written = run();
    expect(written.stderr).toBe('');
  });

  it('passes on the build the reports were made from, whatever its doc comments say', () => {
    expect(readdirSync(join(root, 'api'))).toEqual(['elements.api.md', 'pkg.api.md', 'types-a.api.md']);
    expect(read('api/pkg.api.md')).toContain('// @experimental\nexport const launch');
    expect(read('api/pkg.api.md')).not.toContain('The name.');
    expect(read('api/types-a.api.md')).toContain("from 'pkg';");
    write('dist/index.d.ts', INDEX.replace('The name.', 'The name,\n   * on two lines.'));
    expect(run('--check').status).toBe(0);
  });

  it('passes on a new version of the package', () => {
    write('dist/index.d.ts', `${INDEX}export declare const VERSION = "1.0.0";\n`);
    run();
    write('package.json', read('package.json').replace('1.0.0', '1.1.0'));
    write('dist/index.d.ts', `${INDEX}export declare const VERSION = "1.1.0";\n`);
    expect(run('--check').status).toBe(0);
  });

  it('fails with a diff on a changed signature', () => {
    write('dist/index.d.ts', INDEX.replace('name: string;', 'name: string;\n  size?: number;'));
    const checked = run('--check');
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain('api/pkg.api.md differs from the build');
    expect(checked.stderr).toContain('+    size?: number;');
    expect(checked.stderr).toContain('npm run api');
    expect(read('api/pkg.api.md')).not.toContain('size?');
  });

  it('fails on a removed mark', () => {
    write('dist/index.d.ts', INDEX.replace(' * @experimental\n', ''));
    expect(run('--check').stderr).toContain('-// @experimental');
  });

  it('fails on a missing report, and on the report of an entry point that is gone', () => {
    rmSync(join(root, 'api/pkg.api.md'));
    rmSync(join(root, 'dist/types/a.d.ts'));
    write('dist/types/b.d.ts', 'export declare const b: string;\n');
    const checked = run('--check');
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain('api/pkg.api.md is not committed');
    expect(checked.stderr).toContain('api/types-b.api.md is not committed');
    expect(checked.stderr).toContain('api/types-a.api.md is of an entry point that is gone');
    run();
    expect(readdirSync(join(root, 'api'))).toEqual(['elements.api.md', 'pkg.api.md', 'types-b.api.md']);
  });
});

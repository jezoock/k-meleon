// @ts-check
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      'dist/',
      'www/',
      'loader/',
      '.stencil/',
      'src/components.d.ts',
      'examples/**/dist/',
      'examples/**/dist-site/',
      'site/dist/',
      'examples/**/.angular/',
      'examples/.pack/',
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // `h` is the JSX factory: it must be imported even though the source never calls it.
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^h$' }],
    },
  },
  {
    // The examples (examples/) and the website (site/, and the page callbacks of its smoke test): browser code, JavaScript included (examples/html). Each one has its own package.json and
    // tsconfig.json, and is type-checked by its own build (`npm run examples`); the root `npm run typecheck` leaves them out.
    files: ['examples/**/*.{js,ts,tsx}', 'site/**/*.js', 'scripts/test-site.mjs'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // The layers (docs/architecture.md): the core and the text types know neither Stencil, nor ProseMirror, nor the layers
    // built on them (the engine adapter, the components).
    files: ['src/core/**/*.{ts,tsx}', 'src/types/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@stencil/*'], message: 'The core and the text types do not depend on Stencil.' },
            { group: ['prosemirror-*'], message: 'Only src/engine/ imports ProseMirror (docs/adr/0001-engine-encapsulation.md).' },
            { group: ['**/engine', '**/engine/**', '**/components', '**/components/**'], message: 'The core and the text types are below the engine and the components.' },
            { group: ['commonmark', 'commonmark/**'], message: 'commonmark is the oracle of the tests (test/markdown/): it is never imported from src/, nor bundled.' },
          ],
        },
      ],
    },
  },
  {
    // The components reach the engine through src/engine/ only.
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['prosemirror-*'], message: 'Only src/engine/ imports ProseMirror (docs/adr/0001-engine-encapsulation.md).' },
            { group: ['commonmark', 'commonmark/**'], message: 'commonmark is the oracle of the tests (test/markdown/): it is never imported from src/, nor bundled.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/engine/**/*.ts', 'src/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['commonmark', 'commonmark/**'], message: 'commonmark is the oracle of the tests (test/markdown/): it is never imported from src/, nor bundled.' }] },
      ],
    },
  },
  {
    // The configuration files and the build scripts, run by Node.
    files: ['*.mjs', '*.mts', 'scripts/**/*.mjs', 'stencil.config.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // The mobile test of the examples and the benchmark: Node, with callbacks that Playwright runs in the page (`page.evaluate()`).
    files: ['scripts/test-examples-mobile.mjs', 'scripts/bench.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
);

// Builds the entry point of the autocompletion: src/autocomplete/index.ts → dist/autocomplete/index.js and index.d.ts
// (`k-meleon/autocomplete`, package.json "exports"; docs/adr/0011-autocomplete.md). Apart from the main entry, so that an
// application without autocompletion loads none of it. The plugin is plain code on the public plugin contract: it imports no
// component and no runtime of Stencil (the editor defines `<ds-suggestions>`, src/components/km-editor/suggestion-list.ts). An
// import of the core's index stays an import of `k-meleon`; the few pure helpers it shares with the core (the checks of an
// entity, the folding of text) are bundled in it, as in `k-meleon/blocks`. Its types are those of the core.
//
// Run by `npm run build` after Stencil, which empties dist/.

import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist/autocomplete');
const coreIndex = join(root, 'src/core/index.ts');

// The core is `k-meleon` for the people who install the package (as for the text types).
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
      entry: { index: join(root, 'src/autocomplete/index.ts') },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: { external: [/^k-meleon(\/|$)/] },
  },
});

// An ES module, said to Node by a `package.json` of the folder, as for the text types.
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

writeFileSync(
  join(outDir, 'index.d.ts'),
  `import type { AutocompleteTrigger, CharacterNamesOptions, CreateAutocomplete, DataProvider, JsonSourceOptions, StaticSourceOptions, StaticSuggestion } from 'k-meleon';

export type {
  AutocompleteInsert,
  AutocompleteMatch,
  AutocompleteOptions,
  AutocompleteTrigger,
  CharacterNamesOptions,
  DataProvider,
  JsonSourceOptions,
  SearchOptions,
  StaticSourceOptions,
  StaticSuggestion,
  Suggestion,
} from 'k-meleon';

/**
 * Creates the autocompletion plugin, for \`<km-editor>.plugins\` or \`TextType.plugins\`: a list of suggestions while a trigger is
 * typed (\`@lé\`), and an entity (or text) in its place once one is chosen. Throws a \`TypeError\` for options it cannot run.
 * @experimental
 */
export declare const createAutocomplete: CreateAutocomplete;

/**
 * A provider over a list in memory: suggestions, or strings. Matching ignores case and accents: the start of a label first,
 * then the start of a word, then \`keywords\`.
 * @experimental
 */
export declare const staticSource: (items: readonly (StaticSuggestion | string)[], options?: StaticSourceOptions) => DataProvider;

/**
 * A provider over a JSON endpoint, or over a JSON file fetched once and filtered in the page (\`filter\`). Throws a
 * \`TypeError\` for options it cannot run.
 * @experimental
 */
export declare const jsonSource: (options: JsonSourceOptions) => DataProvider;

/**
 * A trigger for the character lines of a screenplay: the characters of the script (in a block builder, of every screenplay block
 * of the page) and \`names\`, inserted as text.
 * @experimental
 */
export declare const characterNames: (options?: CharacterNamesOptions) => AutocompleteTrigger;

/** The English texts of the list, by label key of the editor (\`labels\` of \`<km-editor>\` translates them). */
export declare const AUTOCOMPLETE_LABELS: {
  readonly autocompleteList: string;
  readonly autocompleteLoading: string;
  readonly autocompleteEmpty: string;
  readonly autocompleteCountOne: string;
  readonly autocompleteCount: string;
};
`,
);

console.log('Built the autocompletion in dist/autocomplete/: index.js');

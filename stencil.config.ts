import { Config } from '@stencil/core';
import { sass } from '@stencil/sass';

export const config: Config = {
  namespace: 'k-meleon',
  srcDir: './src',
  // Runs once before the components load, in the lazy builds (`dist`, `www`): pre-registers the built-in text types as lazy
  // loaders (src/global.ts). The `dist-custom-elements` target would also run it, from its index module: see `includeGlobalScripts`.
  globalScript: 'src/global.ts',
  // tsconfig.json without the tests (tsconfig.build.json): the build compiles every TypeScript file of the program it gets,
  // and would publish the test helpers (test/) that the test files import. tsconfig.json, which covers the tests too, is
  // the one of the editors and of `npm run typecheck`. Both resolve modules as a bundler does (`exports` of package.json):
  // Stencil finds the components of the `dot-stash` collection through the `dot-stash/components/<tag>.js` imports only so.
  tsconfig: 'tsconfig.build.json',
  minifyJs: true,
  // km-block-builder uses ds-sortable of dot-stash (a collection): the lazy build defines that one only, not every component of
  // the collection. The output for custom elements still writes them all; scripts/prune-components.mjs removes them.
  excludeUnusedDependencies: true,
  // The chunks of the lazy build: the editor with its toolbar, the builder, and each list of dot-stash apart, loaded when the page
  // first shows one. ds-suggestions (with ds-icon, which it renders) is a dependency of km-editor, for the autocompletion
  // (src/components/km-editor/suggestion-list.ts): without its own chunk, every editor would load it.
  bundles: [{ components: ['km-editor', 'km-toolbar'] }, { components: ['km-block-builder'] }, { components: ['ds-sortable'] }, { components: ['ds-suggestions', 'ds-icon'] }],
  extras: {
    appendChildSlotFix: true,
    cloneNodeFix: true,
  },
  // `node_modules` is a load path of Sass, as dot-stash documents it ("From the installed package"): the stylesheets of the
  // components use its engine (`@use 'dot-stash/scss/engine'`, the icons).
  plugins: [sass({ includePaths: ['node_modules'] })],
  outputTargets: [
    // The components as data (tags, props, methods, events, slots, parts, custom properties), which scripts/api-report.mjs
    // writes into api/elements.api.md. In .stencil/: an intermediate file, not published.
    { type: 'docs-json', file: '.stencil/api-docs.json' },
    {
      type: 'www',
      // No generated service worker: Workbox would load its runtime from a third-party CDN.
      serviceWorker: null,
      // The theme of dot-stash, for the dev page of www/ (src/index.html), served by npm start.
      copy: [
        // The theme of k-meleon, compiled by scripts/build-css.mjs --cache (`prebuild`, `prestart`).
        { src: '../.stencil/k-meleon.css', dest: 'css/k-meleon.css' },
        { src: '../node_modules/dot-stash/dist/css/default.css', dest: 'css/default.css' },
        { src: '../node_modules/dot-stash/dist/css/LICENSE-icons.txt', dest: 'css/LICENSE-icons.txt' },
      ],
    },
    {
      type: 'dist',
      dir: 'dist',
      // Matches the "loader/" entry of package.json "files".
      esmLoaderPath: '../loader',
    },
    {
      // Standalone custom elements, imported one by one (`k-meleon/components/<tag>.js`, package.json "exports"): each
      // module exports its class and a `defineCustomElement()` that registers it and the components it renders. The
      // bundler of the project bundles them, so no chunk has to be copied (unlike the lazy build of `dist`).
      type: 'dist-custom-elements',
      // Inside dist/, which the "files" of package.json already publishes.
      dir: 'dist/components',
      // `@stencil/core/*` stays an import: a project that has its own Stencil runtime shares it instead of bundling a copy.
      externalRuntime: true,
      // No registration as a side effect of an import: the project defines what it uses.
      customElementsExportBehavior: 'default',
      // Without the global script, which this target would run as a side effect of importing `k-meleon/components` (its index
      // module): the application registers the text types it uses, so that its bundler includes only those (ADR 0005).
      includeGlobalScripts: false,
      // dist/components/<tag>.d.ts, typed with dist/types/components.d.ts.
      generateTypeDeclarations: true,
    },
  ],
};

// Checks the package as a project installs it from the address of its archive (npm run check:package), as the archive
// attached to a GitHub release (.github/workflows/release.yml) is installed:
//
//   node scripts/check-package.mjs [<archive>]
//
//   <archive>  the archive of npm pack to check (k-meleon-<version>.tgz). Without it, the script packs the package
//              (npm pack, in a temporary folder): run npm run build first, the package is the build.
//
// The script serves the archive over HTTP on 127.0.0.1, installs it by its address in a new, empty project
// (`npm install http://127.0.0.1:<port>/k-meleon-<version>.tgz`), then checks in that project what the README and
// docs/integration.md promise: the entry points `k-meleon`, `k-meleon/loader`, `k-meleon/labels/fr`, `k-meleon/blocks`, `k-meleon/autocomplete` and `k-meleon/types/<name>` as ES modules
// and CommonJS, the standalone custom elements (`k-meleon/components/<tag>.js`) and their declarations, the stylesheet of
// the default theme and the theme's SCSS (compiled by the Sass of the repository, with the Node package importer and the
// dot-stash engine of the installed package), and the types, compiled by the TypeScript of the repository with the module
// resolution `bundler`. Then a production build: a small Vite project, which defines `km-editor` and `km-toolbar` and
// registers the Markdown type lazily, is built with the Vite of the repository, served, and opened in Chromium (the one of
// Playwright, PLAYWRIGHT_CHROMIUM_EXECUTABLE when it is set, as for the browser tests), where the editor must render, the
// Markdown type must load and render a heading, an autocompletion (`k-meleon/autocomplete`) must show its list (`<ds-suggestions>`,
// whose code the editor loads when the list first opens, and not before) and insert a choice, and no request may fail. Keys
// typed while that code loads must do what they do once it is there, and a project that defined `<ds-suggestions>` itself,
// with the one of dot-stash, must keep its own, without the code of the editor's. The same autocompletion is
// checked with the lazy build (`k-meleon/dist/k-meleon/k-meleon.esm.js`, the components of `k-meleon/loader`), served as it is
// installed: the list is defined there by the loader, once, with the one runtime of the build. The package has no dependency of its own but
// dot-stash, which npm installs from its release: @stencil/core (the optional peer dependency of the components) is linked
// from the repository, as Vite, Sass, TypeScript and Playwright are. The temporary folders are deleted at the end. Exits
// with code 1 when a check fails. CI runs it (.github/workflows/release.yml).

/* global customElements, document, getComputedStyle, window -- used by the functions that Playwright runs in the page (checkViteBuild) */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as sass from 'sass';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = promisify(execFile);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/** Runs npm in a folder; its output, or an error with it. */
const runNpm = async (args, cwd) => {
  try {
    // The address is local: no proxy of the machine between npm and the server.
    const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
    return (await run(npm, args, { cwd, env, shell: process.platform === 'win32', maxBuffer: 16 * 1024 * 1024 })).stdout;
  } catch (error) {
    throw new Error(`npm ${args.join(' ')} failed:\n${error.stderr || error.stdout || error.message}`, { cause: error });
  }
};

/** Serves one file over HTTP on 127.0.0.1 (a free port); resolves with its address and a function that stops the server. */
const serve = file =>
  new Promise((resolve, reject) => {
    const name = `/${path.basename(file)}`;
    const server = http.createServer((request, response) => {
      if (request.url !== name) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/gzip', 'content-length': fs.statSync(file).size });
      fs.createReadStream(file).pipe(response);
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}${name}`, close: () => new Promise(done => server.close(done)) });
    });
  });

/** The entry points the package exports (package.json "exports", without the types and the stylesheets). */
const ENTRY_POINTS = [
  'k-meleon',
  'k-meleon/autocomplete',
  'k-meleon/blocks',
  'k-meleon/labels/fr',
  'k-meleon/loader',
  'k-meleon/types/html',
  'k-meleon/types/markdown',
  'k-meleon/types/plain',
  'k-meleon/types/rtf',
  'k-meleon/types/screenplay',
];

/** The checks of the installed package, run by Node in the project: the entry points, the components, the stylesheet. */
const ENTRY_POINTS_CHECK = `
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const failures = [];
const check = (condition, message) => condition || failures.push(message);

const core = await import('k-meleon');
check(typeof core.VERSION === 'string' && core.VERSION.length > 0, 'import of k-meleon: no VERSION');
check(typeof core.registerTextType === 'function' && typeof core.defineTextType === 'function', 'import of k-meleon: no registerTextType, defineTextType');
check(typeof require('k-meleon').registerTextType === 'function', 'require of k-meleon: no registerTextType');
const blocks = await import('k-meleon/blocks');
check(typeof blocks.createBlockModel === 'function' && typeof blocks.defineBlockType === 'function', 'import of k-meleon/blocks: no createBlockModel, defineBlockType');
const fr = await import('k-meleon/labels/fr');
check(fr.default?.bold === 'Gras' && fr.fr === fr.default, 'import of k-meleon/labels/fr: no French table');
const autocomplete = await import('k-meleon/autocomplete');
const plugin = autocomplete.createAutocomplete?.({ triggers: [{ trigger: '@', kind: 'user', provider: { search: () => [] } }] });
check(plugin?.name === 'autocomplete' && typeof plugin.setup === 'function', 'import of k-meleon/autocomplete: no createAutocomplete');
const list = autocomplete.staticSource?.(['L\u00e9a', 'Paul']).search('le', { signal: new AbortController().signal, limit: 8 });
check(list?.length === 1 && list[0].id === 'L\u00e9a', 'staticSource of k-meleon/autocomplete: ' + JSON.stringify(list));
const served = autocomplete.jsonSource?.({ url: 'https://example.com/?q={query}', fetch: async () => new Response('[{"id":1,"label":"A"}]', { headers: { 'content-type': 'application/json' } }) });
const answered = await served?.search('a', { signal: new AbortController().signal, limit: 8 });
check(answered?.[0]?.id === '1', 'jsonSource of k-meleon/autocomplete: ' + JSON.stringify(answered));
check(autocomplete.characterNames?.().block === 'character', 'import of k-meleon/autocomplete: no characterNames');
// The plugin is plain code on the plugin contract: it imports no component and no runtime of Stencil.
const autocompleteSource = fs.readFileSync(fileURLToPath(import.meta.resolve('k-meleon/autocomplete')), 'utf8');
check(!/^\\s*import\\b|\\bimport\\(/m.test(autocompleteSource), 'k-meleon/autocomplete imports a module: ' + (autocompleteSource.match(/^\\s*import\\b.*$/m) ?? [''])[0]);
const loader = await import('k-meleon/loader');
check(typeof loader.defineCustomElements === 'function', 'import of k-meleon/loader: no defineCustomElements');
check(typeof require('k-meleon/loader').defineCustomElements === 'function', 'require of k-meleon/loader: no defineCustomElements');
for (const name of ['html', 'markdown', 'plain', 'rtf', 'screenplay']) {
  const type = await import('k-meleon/types/' + name);
  check(Object.keys(type).length > 0, 'import of k-meleon/types/' + name + ': no export');
}
// A pattern that does not compile is refused in the built code too (a minifier once removed the check).
let refused = false;
try {
  core.defineTextType({ name: 'pattern-check', label: 'x', schema: { blocks: { paragraph: {} } }, inputRules: [{ match: '(', text: 'x' }] });
} catch {
  refused = true;
}
check(refused, 'defineTextType of k-meleon: an input rule whose pattern does not compile is accepted');
// The entities of a stored value, read in Node (a server that notifies the people mentioned).
const { markdown } = await import('k-meleon/types/markdown');
const entities = core.readEntities?.(markdown, 'hi [@L\u00e9a](km:user/a%2Fb)');
check(JSON.stringify(entities) === JSON.stringify([{ kind: 'user', id: 'a/b', label: '@L\u00e9a' }]), 'readEntities of k-meleon: ' + JSON.stringify(entities));

// The standalone custom elements: one module and one declaration file per tag of the typings.
const typings = fs.readFileSync(fileURLToPath(import.meta.resolve('k-meleon/dist/types/components.d.ts')), 'utf8');
const tags = [...typings.matchAll(/^\\s+"(km-[a-z-]+)": HTML/gm)].map(match => match[1]);
check(tags.length >= 2, 'k-meleon/dist/types/components.d.ts: ' + tags.length + ' tags only');
for (const tag of tags) {
  const file = 'k-meleon/components/' + tag + '.js';
  let module;
  try {
    module = fileURLToPath(import.meta.resolve(file));
  } catch {
    failures.push(file + ': not exported by package.json');
    continue;
  }
  check(fs.existsSync(module) && /defineCustomElement/.test(fs.readFileSync(module, 'utf8')), file + ': missing, or no defineCustomElement');
  check(fs.existsSync(module.replace(/\\.js$/, '.d.ts')), file + ': no declaration file next to it');
}
for (const file of [
  'k-meleon/dist/css/k-meleon.css',
  'k-meleon/dist/text-types/markdown.js',
  'k-meleon/scss/themes/default/index.scss',
  'k-meleon/fonts/courier-prime.css',
  'k-meleon/fonts/OFL.txt',
]) {
  const resolved = fileURLToPath(import.meta.resolve(file));
  check(fs.existsSync(resolved) && fs.statSync(resolved).size > 0, file + ': missing or empty');
}
if (failures.length) {
  console.error(failures.join('\\n'));
  process.exit(1);
}
`;

/** A module of the project that uses the types of the package (tsc --noEmit fails on a missing or wrong type). */
const TYPES_CHECK = `
import { defineTextType, registerTextType, VERSION, type KmEditorCustomEvent } from 'k-meleon';
import { defineCustomElements } from 'k-meleon/loader';
import { defineCustomElement as defineEditor } from 'k-meleon/components/km-editor.js';
import { defineCustomElement as defineToolbar } from 'k-meleon/components/km-toolbar.js';
import type { ValueChangeDetail } from 'k-meleon';
import fr from 'k-meleon/labels/fr';
import { createBlockModel, createBlockTypeRegistry, defineBlockType, registerBlockType, type BlockTree } from 'k-meleon/blocks';
import { characterNames, createAutocomplete, jsonSource, staticSource, type DataProvider, type JsonSourceOptions, type Suggestion } from 'k-meleon/autocomplete';

defineCustomElements();
defineEditor();
defineToolbar();
const editor: HTMLKmEditorElement | null = document.querySelector('km-editor');
if (editor) editor.labels = fr;
const people: DataProvider = { search: async (query, { signal, limit }): Promise<Suggestion[]> => (signal.aborted ? [] : [{ id: '42', label: query }].slice(0, limit)) };
if (editor) editor.plugins = [createAutocomplete({ triggers: [{ trigger: '@', kind: 'user', provider: people, onChoose: (suggestion, match) => void [suggestion.id, match.from] }] })];
const version: string = VERSION;
const json: JsonSourceOptions = { url: (query, { limit }) => new URL('https://example.com/?q=' + query + '&n=' + limit), filter: false, credentials: 'omit' };
const builder: HTMLKmBlockBuilderElement | null = document.querySelector('km-block-builder');
if (builder) {
  builder.plugins = [createAutocomplete({ triggers: [{ trigger: '#', kind: 'tag', provider: staticSource(['design'], { anywhere: true }) }, { trigger: '@', kind: 'user', provider: jsonSource(json) }, characterNames({ names: ['June'] })] })];
  void builder.getEntities().then(entities => entities.map(entity => entity.id));
}
const onInput = (event: KmEditorCustomEvent<ValueChangeDetail>): void => void event.detail;
registerTextType('markdown', () => import('k-meleon/types/markdown'));
const blockModel = createBlockModel({ registry: createBlockTypeRegistry([defineBlockType({ name: 'paragraph', label: 'Paragraph', text: { defaultType: 'plain' } })]) });
const blockTree: BlockTree = blockModel.parse('Text').tree;
const blockValue: string = blockModel.serialize(blockTree);
registerBlockType({ name: 'acme/box', label: 'Box', container: { types: ['paragraph'] }, render: { html: ({ content }) => ({ tag: 'aside', children: [content] }) } });
export { blockValue, defineTextType, editor, onInput, version };
`;

const TSCONFIG = {
  compilerOptions: {
    target: 'es2022',
    module: 'esnext',
    moduleResolution: 'bundler',
    lib: ['es2022', 'dom', 'dom.iterable'],
    strict: true,
    noEmit: true,
    types: [],
  },
  files: ['index.ts'],
};

/** The theme (README: Theming) compiled by the SCSS engine of the installed package: a load path, and the Node importer. */
const SCSS_CHECK = {
  file: 'theme.scss',
  source: `@use 'pkg:k-meleon/scss/themes/default';\n`,
  expected: ['--km-'],
};

/** Compiles the theme of the installed package in the project; throws with what failed. */
const checkScss = project => {
  fs.writeFileSync(path.join(project, SCSS_CHECK.file), SCSS_CHECK.source);
  const warnings = [];
  let result;
  try {
    result = sass.compile(path.join(project, SCSS_CHECK.file), {
      loadPaths: [path.join(project, 'node_modules')],
      importers: [new sass.NodePackageImporter(project)],
      logger: { warn: message => warnings.push(message), debug: message => warnings.push(message) },
    });
  } catch (error) {
    throw new Error(`the theme of the installed package (${SCSS_CHECK.file}):\n${error.message}`, { cause: error });
  }
  const failures = [...warnings.map(warning => `warning: ${warning}`), ...SCSS_CHECK.expected.filter(text => !result.css.includes(text)).map(text => `no ${text} in the CSS`)];
  if (failures.length) {
    throw new Error(`the theme of the installed package (${SCSS_CHECK.file}):\n${failures.join('\n')}`);
  }
};

/** The page of the Vite project: the editor and its toolbar, with the default theme of the package. */
const VITE_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>k-meleon custom elements</title>
    <link rel="icon" href="data:," />
  </head>
  <body>
    <km-toolbar id="toolbar" for="editor"></km-toolbar>
    <km-editor id="editor" value="Plain text"></km-editor>
    <km-editor id="mentions"></km-editor>
    <script type="module" src="./main.js"></script>
  </body>
</html>
`;

/** An autocompletion on the editor `#mentions`, which inserts its choice as text (the plain type has no entity). */
const AUTOCOMPLETE_SETUP = `
const mentions = document.querySelector('#mentions');
const people = [{ id: '42', label: 'L\\u00e9a' }, { id: '7', label: 'L\\u00e9on' }];
mentions.plugins = [createAutocomplete({ triggers: [{ trigger: '@', insert: 'text', provider: { search: query => people.filter(person => person.label.toLowerCase().startsWith(query)) } }] })];
mentions.dataset.ready = 'true';`;

/**
 * Types `@l` in the editor `#mentions` of a page: its list must show the two people, with the combobox attributes on the
 * text, and Enter must insert the first one. What failed, if anything.
 */
const checkAutocompletion = async page => {
  try {
    await page.waitForFunction(() => document.querySelector('#mentions')?.dataset.ready === 'true' && !!document.querySelector('#mentions [contenteditable="true"]'), null, {
      timeout: 15000,
    });
    await page.click('#mentions [contenteditable="true"]');
    await page.keyboard.type('@l');
    await page.waitForFunction(() => document.querySelectorAll('#mentions ds-suggestions .ds-suggestions__option').length === 2, null, { timeout: 15000 });
  } catch {
    // The report below says which part failed.
  }
  const open = await page.evaluate(() => ({
    defined: !!customElements.get('ds-suggestions'),
    options: [...document.querySelectorAll('#mentions ds-suggestions .ds-suggestions__label')].map(label => label.textContent),
    role: document.querySelector('#mentions [contenteditable="true"]')?.getAttribute('role'),
    active: !!document.getElementById(document.querySelector('#mentions [contenteditable="true"]')?.getAttribute('aria-activedescendant') ?? ''),
    themed:
      getComputedStyle(document.querySelector('#mentions ds-suggestions') ?? document.body)
        .getPropertyValue('--ds-suggestions-background')
        .trim() !== '',
  }));
  await page.keyboard.press('Enter');
  const value = await page.evaluate(() => document.querySelector('#mentions')?.value);
  return [
    ...(open.defined ? [] : ['ds-suggestions is not defined']),
    ...(open.options.join() === 'L\u00e9a,L\u00e9on' ? [] : [`the list of the autocompletion shows ${JSON.stringify(open.options)}`]),
    ...(open.role === 'combobox' && open.active ? [] : [`the text is no combobox pointing to its active option (role ${open.role})`]),
    ...(open.themed ? [] : ['the theme of the package does not style the list']),
    ...(value === '@L\u00e9a ' ? [] : [`the choice of the autocompletion gives the value ${JSON.stringify(value)}`]),
  ];
};

/** The module of the Vite project: the components are imported one by one, and the Markdown type is loaded on demand. */
const VITE_MAIN = `import 'k-meleon/dist/css/k-meleon.css';
import { registerTextType } from 'k-meleon';
import { createAutocomplete } from 'k-meleon/autocomplete';
import { defineCustomElement as defineEditor } from 'k-meleon/components/km-editor.js';
import { defineCustomElement as defineToolbar } from 'k-meleon/components/km-toolbar.js';

registerTextType('markdown', () => import('k-meleon/types/markdown'));
defineEditor();
defineToolbar();

const editor = document.querySelector('km-editor');
editor.addEventListener('kmTypeChange', () => {
  editor.dataset.typeChanged = editor.type;
});
editor.type = 'markdown';
editor.value = '# Heading';
${AUTOCOMPLETE_SETUP}
`;

/** A project that defines `<ds-suggestions>` itself, from dot-stash, before the editor. */
const HOST_LIST_MAIN = `import { defineCustomElement as defineList } from 'dot-stash/components/ds-suggestions.js';
defineList();
window.hostList = customElements.get('ds-suggestions');
${VITE_MAIN}`;

/** A text only the code of ds-suggestions has: which responses bring it. */
const LIST_CODE = 'ds-suggestions__status';

/** Collects the addresses of the JavaScript files a page loads that hold the code of ds-suggestions. */
const watchListCode = page => {
  const urls = [];
  page.on('response', response => {
    if (!new URL(response.url()).pathname.endsWith('.js')) return;
    void response.text().then(
      body => body.includes(LIST_CODE) && urls.push(response.url()),
      () => {},
    );
  });
  return urls;
};

/** The page of the lazy build of the installed package, served as it is (the components of `k-meleon/loader`, by a script). */
const LAZY_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>k-meleon lazy build</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="./node_modules/k-meleon/dist/css/k-meleon.css" />
    <script type="module" src="./node_modules/k-meleon/dist/k-meleon/k-meleon.esm.js"></script>
  </head>
  <body>
    <km-editor id="mentions"></km-editor>
    <km-block-builder id="blocks" value="<!-- km:paragraph -->&#10;&#10;<!-- /km:paragraph -->"></km-block-builder>
    <script type="module">
      import { createAutocomplete } from './node_modules/k-meleon/dist/autocomplete/index.js';
      await customElements.whenDefined('km-editor');
      ${AUTOCOMPLETE_SETUP}
    </script>
  </body>
</html>
`;

const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

/** Serves a folder of static files over HTTP on 127.0.0.1 (a free port); resolves with its address and a function that stops the server. */
const serveFolder = folder =>
  new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const name = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      const file = path.join(folder, name.endsWith('/') ? `${name}index.html` : name);
      if (!file.startsWith(folder + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': MIME_TYPES[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(response);
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(done => server.close(done)) });
    });
  });

/** Builds a Vite project of one page in the installed project (the production build); the folder of the build. */
const buildApp = async (project, name, main) => {
  const { build } = await import('vite');
  const app = path.join(project, name);
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'index.html'), VITE_PAGE);
  fs.writeFileSync(path.join(app, 'main.js'), main);
  const warnings = [];
  const logger = {
    hasWarned: false,
    info() {},
    warn: message => warnings.push(message),
    warnOnce: message => warnings.push(message),
    error: message => warnings.push(message),
    clearScreen() {},
    hasErrorLogged: () => false,
  };
  try {
    await build({
      root: app,
      configFile: false,
      logLevel: 'warn',
      customLogger: logger,
      build: {
        outDir: 'build',
        emptyOutDir: true,
        // The editor bundles ProseMirror, a chunk above 500 kB: its size is not what this check is for.
        chunkSizeWarningLimit: 4096,
      },
    });
  } catch (error) {
    throw new Error(`the Vite build of the custom elements of the installed package:\n${error.message}`, { cause: error });
  }
  if (warnings.length) {
    throw new Error(`the Vite build of the custom elements of the installed package:\n${warnings.join('\n')}`);
  }

  return path.join(app, 'build');
};

/**
 * The first list of a page of the custom elements, before the code of ds-suggestions is there (here it comes 1.5 s late):
 * "@l" then Enter at once must insert the first person, as once it is loaded, and the list must then be there for the next
 * one. What failed, if anything.
 */
const checkFirstList = async (browser, url) => {
  const page = await browser.newPage();
  const failures = [];
  let served = false;
  await page.route('**/*.js', async route => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(LIST_CODE)) {
      await new Promise(done => setTimeout(done, 1500));
      served = true;
    }
    await route.fulfill({ response, body });
  });
  page.on('pageerror', error => failures.push(`error: ${error.message}`));
  page.on('console', message => message.type() === 'error' && failures.push(`console: ${message.text()}`));
  await page.goto(url);
  await page.waitForFunction(() => !!document.querySelector('#mentions [contenteditable="true"]') && document.querySelector('#mentions')?.dataset.ready === 'true', null, {
    timeout: 15000,
  });
  await page.click('#mentions [contenteditable="true"]');
  await page.keyboard.type('@l');
  await page.keyboard.press('Enter');
  const early = !served;
  const value = await page.evaluate(() => document.querySelector('#mentions')?.value);
  if (!early) failures.push('the code of ds-suggestions came before Enter: the first autocompletion was not checked');
  if (value !== '@L\u00e9a ') failures.push(`"@l" and Enter in the first autocompletion give the value ${JSON.stringify(value)}`);
  await page.keyboard.type('@l');
  try {
    await page.waitForFunction(() => document.querySelectorAll('#mentions ds-suggestions.--placed .ds-suggestions__option').length === 2, null, { timeout: 15000 });
  } catch {
    failures.push('the list opened again, once its code came, does not show the two people');
  }
  await page.close();
  return failures;
};

/**
 * Builds a small Vite project that imports the components of the installed package one by one (the production build), then
 * opens it in Chromium: the editor must render its editable element, the toolbar its buttons, the Markdown type must load and
 * render the heading, every request must succeed and the page must log no error.
 */
const checkViteBuild = async project => {
  const { chromium } = await import('playwright');
  const built = await buildApp(project, 'vite-app', VITE_MAIN);

  const server = await serveFolder(built);
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
    const page = await browser.newPage();
    const problems = [];
    page.on('response', response => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));
    page.on('requestfailed', request => problems.push(`failed ${request.url()}`));
    page.on('pageerror', error => problems.push(`error: ${error.message}`));
    page.on('console', message => message.type() === 'error' && problems.push(`console: ${message.text()}`));
    const listCode = watchListCode(page);
    await page.goto(server.url, { waitUntil: 'networkidle' });
    try {
      await page.waitForFunction(() => document.querySelector('km-editor')?.dataset.typeChanged === 'markdown' && !!document.querySelector('km-editor h1'), null, {
        timeout: 15000,
      });
    } catch {
      // The report below says which part failed.
    }
    const state = await page.evaluate(() => ({
      editable: !!document.querySelector('km-editor [contenteditable="true"]'),
      toolbarButtons: document.querySelectorAll('km-toolbar button').length,
      typeChanged: document.querySelector('km-editor')?.dataset.typeChanged ?? null,
      heading: document.querySelector('km-editor h1')?.textContent ?? null,
      themed: getComputedStyle(document.querySelector('km-editor')).getPropertyValue('--km-editor-background').trim() !== '',
    }));
    const before = { code: [...listCode], defined: await page.evaluate(() => !!customElements.get('ds-suggestions')) };
    const autocompletion = await checkAutocompletion(page);
    const failures = [
      ...(before.code.length || before.defined ? [`the code of ds-suggestions is loaded before any list: ${JSON.stringify(before)}`] : []),
      ...(listCode.length === 1 ? [] : [`the first list loads the code of ds-suggestions ${listCode.length} times`]),
      ...(state.editable ? [] : ['km-editor renders no editable element']),
      ...autocompletion,
      ...(state.toolbarButtons > 0 ? [] : ['km-toolbar renders no button']),
      ...(state.typeChanged === 'markdown' ? [] : [`km-editor did not switch to the markdown type (kmTypeChange: ${state.typeChanged})`]),
      ...(state.heading === 'Heading' ? [] : [`km-editor: the heading is ${JSON.stringify(state.heading)}, not "Heading"`]),
      ...(state.themed ? [] : ['the theme of the package sets no --km-editor-background on km-editor']),
      ...problems,
      ...(await checkFirstList(browser, server.url)),
    ];
    if (failures.length) {
      throw new Error(`the production build of a Vite project that imports the custom elements of the installed package:\n${failures.join('\n')}`);
    }
  } finally {
    await browser?.close();
    await server.close();
  }
};

/**
 * A project that defined `<ds-suggestions>` itself before the editor: the autocompletion uses its list, the editor loads
 * none of its own, and the page logs no error (a second definition would throw).
 */
const checkHostList = async project => {
  const { chromium } = await import('playwright');
  const server = await serveFolder(await buildApp(project, 'host-list-app', HOST_LIST_MAIN));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
    const page = await browser.newPage();
    const problems = [];
    page.on('response', response => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));
    page.on('pageerror', error => problems.push(`error: ${error.message}`));
    page.on('console', message => message.type() === 'error' && problems.push(`console: ${message.text()}`));
    const listCode = watchListCode(page);
    await page.goto(server.url, { waitUntil: 'networkidle' });
    const failures = [...(await checkAutocompletion(page)), ...problems];
    if (listCode.length !== 1) failures.push(`the code of ds-suggestions is loaded ${listCode.length} times, not once (that of the project)`);
    if (!(await page.evaluate(() => customElements.get('ds-suggestions') === window.hostList))) failures.push('ds-suggestions is not the one of the project');
    if (failures.length) {
      throw new Error(`a project that defines ds-suggestions itself:\n${failures.join('\n')}`);
    }
  } finally {
    await browser?.close();
    await server.close();
  }
};

/**
 * Opens the lazy build of the installed package, served as it is, in Chromium: the autocompletion must work there too (the
 * loader defines ds-suggestions), and every request must succeed and the page log no error (a second definition would).
 */
const checkLazyBuild = async project => {
  const { chromium } = await import('playwright');
  fs.writeFileSync(path.join(project, 'lazy.html'), LAZY_PAGE);
  const server = await serveFolder(project);
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
    const page = await browser.newPage();
    const problems = [];
    page.on('response', response => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));
    page.on('requestfailed', request => problems.push(`failed ${request.url()}`));
    page.on('pageerror', error => problems.push(`error: ${error.message}`));
    page.on('console', message => message.type() === 'error' && problems.push(`console: ${message.text()}`));
    await page.goto(`${server.url}lazy.html`, { waitUntil: 'networkidle' });
    const failures = [...(await checkAutocompletion(page)), ...problems, ...(await checkFirstLists(browser, server.url))];
    if (failures.length) {
      throw new Error(`the autocompletion with the lazy build of the installed package:\n${failures.join('\n')}`);
    }
  } finally {
    await browser?.close();
    await server.close();
  }
};

/**
 * The first list of a page, before the code of ds-suggestions is there (the lazy build loads it with the first list; here it
 * comes 1.5 s late): "/sep" then Tab at once in the block builder must add a separator, and "@l" then Enter at once in the
 * editor must insert the first person, as once it is loaded. Each in a page of its own. What failed, if anything.
 */
const checkFirstLists = async (browser, url) => {
  const failures = [];
  const slowPage = async () => {
    const page = await browser.newPage();
    const state = { served: false };
    await page.route('**/*.js', async route => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes('ds-suggestions__status')) {
        await new Promise(done => setTimeout(done, 1500));
        state.served = true;
      }
      await route.fulfill({ response, body });
    });
    page.on('pageerror', error => failures.push(`error: ${error.message}`));
    await page.goto(`${url}lazy.html`);
    return { page, state };
  };
  const ready = (page, selector) =>
    page.waitForFunction(selector => !!document.querySelector(`${selector} [contenteditable="true"]`) && document.querySelector('#mentions')?.dataset.ready === 'true', selector, {
      timeout: 15000,
    });
  {
    const { page, state } = await slowPage();
    await ready(page, '#blocks');
    await page.click('#blocks [contenteditable="true"]');
    await page.keyboard.type('/sep');
    await page.keyboard.press('Tab');
    const early = !state.served;
    await page.waitForTimeout(2000);
    const value = await page.evaluate(() => document.querySelector('#blocks')?.value);
    if (!early) failures.push('the code of ds-suggestions came before Tab: the first "/" menu was not checked');
    if (!/km:separator/.test(value ?? '') || /\/sep/.test(value ?? '')) failures.push(`"/sep" and Tab in the first "/" menu give the value ${JSON.stringify(value)}`);
    await page.close();
  }
  {
    const { page, state } = await slowPage();
    await ready(page, '#mentions');
    await page.click('#mentions [contenteditable="true"]');
    await page.keyboard.type('@l');
    await page.keyboard.press('Enter');
    const early = !state.served;
    await page.waitForTimeout(2000);
    const value = await page.evaluate(() => document.querySelector('#mentions')?.value);
    if (!early) failures.push('the code of ds-suggestions came before Enter: the first autocompletion was not checked');
    if (value !== '@L\u00e9a ') failures.push(`"@l" and Enter in the first autocompletion give the value ${JSON.stringify(value)}`);
    await page.close();
  }
  return failures;
};

/** Packs the package into a folder; the path of the archive. */
const pack = async destination => {
  const [{ filename }] = JSON.parse(await runNpm(['pack', '--json', '--pack-destination', destination], root));
  return path.join(destination, filename);
};

/** Checks an archive of npm pack, installed by its address in a new project; throws with what failed. */
export const checkPackage = async archive => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'k-meleon-package-'));
  let server;
  try {
    const file = archive ? path.resolve(archive) : await pack(temp);
    if (!fs.existsSync(file)) {
      throw new Error(`${file}: no such archive`);
    }
    const project = path.join(temp, 'project');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'package.json'), `${JSON.stringify({ name: 'k-meleon-package-check', private: true, type: 'module' }, null, 2)}\n`);

    server = await serve(file);
    console.log(`npm install ${server.url}`);
    await runNpm(['install', '--no-audit', '--no-fund', '--ignore-scripts', server.url], project);
    const dependency = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).dependencies?.['k-meleon'];
    if (dependency !== server.url) {
      throw new Error(`the project does not depend on k-meleon by the address of the archive (dependencies: ${dependency})`);
    }

    // The optional peer dependency of the components: a project that uses them has @stencil/core, from the repository here.
    const modules = path.join(project, 'node_modules');
    fs.mkdirSync(path.join(modules, '@stencil'), { recursive: true });
    fs.symlinkSync(path.join(root, 'node_modules', '@stencil', 'core'), path.join(modules, '@stencil', 'core'), 'junction');

    fs.writeFileSync(path.join(project, 'check.mjs'), ENTRY_POINTS_CHECK);
    try {
      await run(process.execPath, ['check.mjs'], { cwd: project });
    } catch (error) {
      throw new Error(`the entry points of the installed package (${ENTRY_POINTS.join(', ')}):\n${error.stderr || error.message}`, { cause: error });
    }
    console.log('Entry points (import, require), components and stylesheet: ok');

    fs.writeFileSync(path.join(project, 'index.ts'), TYPES_CHECK);
    fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify(TSCONFIG));
    try {
      await run(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', project], { cwd: project });
    } catch (error) {
      throw new Error(`the types of the installed package:\n${error.stdout || error.stderr || error.message}`, { cause: error });
    }
    console.log('Types (moduleResolution bundler): ok');

    checkScss(project);
    console.log('Theme (SCSS engine of the installed dot-stash, Node importer): ok');

    await checkViteBuild(project);
    console.log('Custom elements, lazy text type and autocompletion, ds-suggestions loaded with its first list (Vite production build, Chromium): ok');

    await checkHostList(project);
    console.log('Autocompletion with the ds-suggestions the project defined (Vite production build, Chromium): ok');

    await checkLazyBuild(project);
    console.log('Autocompletion and the first lists before ds-suggestions loads, with the lazy build (k-meleon.esm.js, Chromium): ok');
    return file;
  } finally {
    await server?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => arg.startsWith('-'))) {
    console.error('Usage: node scripts/check-package.mjs [<archive>]');
    process.exit(2);
  }
  try {
    const file = await checkPackage(args[0]);
    console.log(`${path.basename(file)} (${version}) installs by its address.`);
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

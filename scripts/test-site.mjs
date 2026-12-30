// Smoke test of the website (npm run test:site, after npm run build:site): serves site/dist as a static host would, under a
// sub-path (/k-meleon/, like GitHub Pages), and opens it in Chromium. It checks that the playground upgrades <km-editor>, that
// typing changes the value panel and the log, that the states and the form work, that the block builder page works, that the
// autocompletion page inserts mentions, pages and character names without asking another server, that the landing page and the published examples load, and that no console error, page error or failed request appears.
//
//   node scripts/test-site.mjs [--dir site/dist]
//
// PLAYWRIGHT_CHROMIUM_EXECUTABLE: a Chromium of the machine, instead of the one `npx playwright install chromium` downloads.

import assert from 'node:assert/strict';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const directory = resolve(root, args.includes('--dir') ? args[args.indexOf('--dir') + 1] : 'site/dist');
const PREFIX = '/k-meleon';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

let server;
let base;
let browser;
before(async () => {
  assert.ok(existsSync(join(directory, 'index.html')), `${directory} has no index.html: run npm run build:site`);
  server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    // No icon: the site has none, and a 404 would show in the console.
    if (pathname.endsWith('/favicon.ico')) {
      response.writeHead(204).end();
      return;
    }
    if (!pathname.startsWith(`${PREFIX}/`)) {
      response.writeHead(404).end('Not found');
      return;
    }
    let file = normalize(join(directory, pathname.slice(PREFIX.length)));
    if (!file.startsWith(directory + sep) && file !== directory) file = '';
    if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file || !existsSync(file)) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(response);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}${PREFIX}/`;
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** Opens a page of the site and collects what must stay empty. */
const open = async path => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = [];
  page.on('console', message => message.type() === 'error' && problems.push(`console: ${message.text()}`));
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', request => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', response => response.status() >= 400 && problems.push(`${response.status()}: ${response.url()}`));
  await page.goto(base + path);
  return { page, problems, close: () => context.close() };
};

const ready = page => page.waitForFunction(() => customElements.get('km-editor') && document.querySelector('km-editor .km-editor__content'));

describe('website', () => {
  it('the playground upgrades the editor, follows typing and the controls, and logs no error', async () => {
    const { page, problems, close } = await open('playground/');
    await ready(page);

    // The editor is upgraded: a textbox, with the sample text, as Markdown (its toolbar has buttons).
    const content = page.locator('#editor .km-editor__content');
    assert.equal(await content.getAttribute('role'), 'textbox');
    await page.waitForFunction(() => document.querySelector('#editor km-toolbar button'));
    assert.match(await page.locator('#value').textContent(), /^# k-meleon/);

    // The example types (examples/text-types/): registered, with their toolbar, and their sample while the text is one.
    for (const [type, selector, start] of [
      ['screenplay', '.km-screenplay__transition', 'Title: The Last Espresso'],
      ['bbcode', 'blockquote', '[b]k-meleon[/b]'],
      ['wiki', 'h2', '== k-meleon =='],
      ['html', '.km-task-checkbox:checked', '<h1>k-meleon</h1>'],
      ['rtf', 'a[href="https://github.com/jezoock/k-meleon"]', '{\\rtf1\\ansi'],
      ['markdown', 'h1', '# k-meleon'],
    ]) {
      await page.selectOption('#type', type);
      await page.locator(`#editor .km-editor__content ${selector}`).waitFor();
      await page.waitForFunction(() => document.querySelector('#editor km-toolbar button'));
      assert.ok((await page.locator('#value').textContent()).startsWith(start));
    }

    // A screenplay can be printed, on the chosen paper; the other types have no button.
    assert.equal(await page.locator('#print').isVisible(), false);
    await page.selectOption('#type', 'screenplay');
    await page.locator('#print').waitFor();
    await page.evaluate(() => {
      window.print = () => {
        window.printedPages = document.querySelectorAll('.km-print--a4 .km-print__page').length;
      };
    });
    await page.selectOption('#paper', 'a4');
    await page.click('#print');
    // The title page, and two pages of script.
    await page.waitForFunction(() => window.printedPages === 3);
    await page.selectOption('#type', 'markdown');
    await page.locator('#print').waitFor({ state: 'hidden' });

    // Typing changes the value panel and the log.
    await content.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('Typed by the test');
    assert.match(await page.locator('#value').textContent(), /Typed by the test$/m);
    assert.match(await page.locator('#log li').first().textContent(), /^kmInput/);
    assert.equal(await page.locator('#editor').evaluate(editor => editor.value.includes('Typed by the test')), true);

    // The type switch emits kmTypeChange.
    await page.selectOption('#type', 'plain');
    await page.waitForFunction(() => [...document.querySelectorAll('#log li')].some(item => item.textContent.startsWith('kmTypeChange')));

    // readonly and disabled.
    await page.check('#readonly');
    await page.waitForFunction(() => document.querySelector('#editor .km-editor__content')?.getAttribute('aria-readonly') === 'true');
    await page.uncheck('#readonly');
    await page.check('#disabled');
    await page.waitForFunction(() => document.querySelector('#editor .km-editor__content')?.getAttribute('aria-disabled') === 'true');
    await page.uncheck('#disabled');

    // Dark mode: the class of the site, and the same state as the toggle of the header.
    await page.check('#dark');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('km-theme-dark')), true);
    assert.equal(await page.getAttribute('#theme-toggle', 'aria-pressed'), 'true');

    // The form: required blocks an empty submit, then the form data shows the value.
    await page.click('#form button[type=submit]');
    assert.match(await page.locator('#submitted').textContent(), /Nothing submitted yet/);
    await page.locator('#message .km-editor__content').click();
    await page.keyboard.type('Hello form');
    await page.click('#form button[type=submit]');
    assert.match(await page.locator('#submitted').textContent(), /"message": "Hello form"/);

    assert.deepEqual(problems, []);
    await close();
  });

  it('the block builder page draws its blocks, follows a move of the toolbar and the controls, and logs no error', async () => {
    const { page, problems, close } = await open('blocks/');
    await page.waitForFunction(() => document.querySelectorAll('#builder km-editor .km-editor__content').length === 10);
    // Every base block, the static HTML of the value, and the unknown block shown as text.
    for (const type of ['heading', 'list', 'quote', 'code', 'image', 'separator', 'columns']) {
      assert.equal(await page.locator(`#builder > ds-sortable > .km-block-builder__block[data-type="${type}"]`).count(), 1, type);
    }
    await page.waitForFunction(() => document.querySelector('#rendered .km-columns > .km-column + .km-column'));
    assert.match(await page.locator('#html').textContent(), /^<h1>A page of blocks<\/h1>/);
    assert.equal(await page.locator('#builder .km-block-builder__block[data-type="column"]').count(), 2);
    assert.match(await page.locator('#builder .km-block-builder__opaque-title').textContent(), /acme\/gallery/);
    assert.match(await page.locator('#value').textContent(), /^<!-- km:heading \{"level":1\} -->/);
    // A move with the toolbar of the first block changes the value panel and the log.
    await page.locator('#builder > ds-sortable > .km-block-builder__block').first().focus();
    await page.locator('#builder [data-action="moveDown"]').click();
    assert.match(await page.locator('#value').textContent(), /^<!-- km:paragraph -->/);
    assert.match(await page.locator('#log li').first().textContent(), /^kmInput/);
    await page.waitForFunction(() => document.querySelector('#html').textContent.startsWith('<p'));
    // The callout, a block type of the page: its preview, its classes, its static HTML.
    assert.equal(await page.locator('#builder .km-block-builder__block.acme-callout--warning .acme-callout__title').textContent(), 'A block of this page');
    assert.equal(await page.locator('#rendered aside.acme-callout--warning > .acme-callout__title + p').count(), 1);
    // The French texts.
    await page.check('#french');
    await page.waitForFunction(() => document.querySelector('#builder [data-action="moveDown"]')?.getAttribute('aria-label') === 'Descendre');
    assert.deepEqual(problems, []);
    await close();
  });

  it('the autocompletion page inserts a mention, a page and a character name, asks no other server, and logs no error', async () => {
    const { page, problems, close } = await open('autocomplete/');
    const elsewhere = [];
    page.on('request', request => !request.url().startsWith(base) && !request.url().startsWith('data:') && elsewhere.push(request.url()));
    await page.waitForFunction(() => document.querySelectorAll('[data-ready="true"]').length === 3);

    /** The shown options of the list of an editor. */
    const options = editor => page.locator(`${editor} ds-suggestions.km-autocomplete.--placed .ds-suggestions__label`);
    const value = id => page.locator(id).textContent();

    // At load, before any typing: the panels list the mentions of the values shown.
    const notes = await value('#notes-entities');
    assert.match(notes, /user 42: @Léa Martin/);
    assert.match(notes, /tag design: #design/);
    const inBlocks = await value('#page-entities');
    assert.match(inBlocks, /user 7: @Léon Durand/);
    assert.match(inBlocks, /page roadmap: Roadmap/);
    const atEnd = async editor => {
      await page.locator(`${editor} .km-editor__content`).click();
      await page.keyboard.press('Control+End');
    };

    // A mention, from a list in the page.
    await atEnd('#notes');
    await page.keyboard.type('the @lé');
    await options('#notes').first().waitFor();
    assert.deepEqual(await options('#notes').allTextContents(), ['Léa Martin', 'Léon Durand']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#notes-value').textContent.includes('[@Léon Durand](km:user/7)'));
    await page.waitForFunction(() => document.querySelector('#notes-entities').textContent.includes('user 7: @Léon Durand'));
    // A page, from the JSON file of the site.
    await page.keyboard.type('[[road');
    await options('#notes').getByText('Roadmap').waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#notes-value').textContent.includes('[Roadmap](km:page/roadmap)'));

    // A character name of the screenplay, on a new cue.
    await atEnd('#script');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('m');
    await options('#script').getByText('MARC').waitFor();
    await page.keyboard.press('Enter');
    await options('#script').first().waitFor({ state: 'hidden' });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Fine.');
    assert.match(await value('#script-value'), /She looks up\.\n\nMARC\nFine\.$/);

    // The same plugin in a block of the builder.
    const block = page.locator('#page .km-block-builder__block[data-type="paragraph"]').last();
    await block.locator('.km-editor__content').click();
    await page.keyboard.type('Cc @no');
    await options('#page').getByText('Nora Quinn').waitFor();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('#page-value').textContent.includes('Cc [@Nora Quinn](km:user/9)'));
    await page.waitForFunction(() => document.querySelector('#page-entities').textContent.includes('user 9: @Nora Quinn'));
    assert.equal(await page.locator('#page-entities li').count(), 3);

    assert.deepEqual(elsewhere, []);
    assert.deepEqual(problems, []);
    await close();
  });

  it('the type picker of the landing page switches the hero editor, each type with its sample, and logs no error', async () => {
    const { page, problems, close } = await open('');
    await ready(page);
    const editor = page.locator('#hero-editor');
    assert.equal(await page.getByLabel('Text type', { exact: true }).getAttribute('id'), 'hero-type');

    // Each choice: the class of the type in use, something only that type draws, and its sample as the value.
    for (const [type, selector, text, start] of [
      ['plain', 'p', '**Stars**', 'Plain text, one paragraph per line.'],
      ['html', '.km-task-checkbox:checked', 'A task done', '<h2>Basic HTML</h2>'],
      ['rtf', 'h1', 'Rich Text Format', '{\\rtf1\\ansi'],
      ['screenplay', '.km-screenplay__transition', 'CUT TO:', 'INT. COFFEE SHOP - DAY'],
      ['markdown', 'h1', 'Hello k-meleon', '# Hello k-meleon'],
    ]) {
      await page.selectOption('#hero-type', type);
      await page.locator(`#hero-editor.km-editor--${type} .km-editor__content ${selector}`).first().waitFor();
      await page.waitForFunction(expected => document.querySelector('#hero-editor .km-editor__content').textContent.includes(expected), text);
      assert.ok((await editor.evaluate(element => element.value)).startsWith(start), type);
    }

    // An edited text is replaced by the sample of the chosen type.
    await editor.locator('.km-editor__content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('Typed by the test');
    await page.selectOption('#hero-type', 'plain');
    await page.waitForFunction(() => document.querySelector('#hero-editor').value.startsWith('Plain text'));
    await page.selectOption('#hero-type', 'markdown');
    await page.waitForFunction(() => document.querySelector('#hero-editor.km-editor--markdown .km-editor__content h1'));
    assert.equal(await editor.evaluate(element => element.value.includes('Typed by the test')), false);

    assert.deepEqual(problems, []);
    await close();
  });

  it('every in-page anchor of the landing page has its target, and every relative link a file', async () => {
    const { page, close } = await open('');
    const links = await page.locator('a[href]').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
    for (const href of links.filter(link => !/^[a-z][a-z0-9+.-]*:/i.test(link))) {
      const url = new URL(href, base);
      assert.ok(url.pathname.startsWith(`${PREFIX}/`), `${href} leaves the site`);
      let file = join(directory, decodeURIComponent(url.pathname.slice(PREFIX.length)));
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      // An example that is not built is not published (build-site.mjs warns about it).
      if (!existsSync(file) && url.pathname.startsWith(`${PREFIX}/examples/`)) continue;
      assert.ok(existsSync(file), `${href} has no file in ${directory}`);
      if (url.hash) assert.ok(readFileSync(file, 'utf8').includes(`id="${url.hash.slice(1)}"`), `${href} has no target`);
    }
    await close();
  });

  for (const path of ['', 'examples/html/', 'examples/vite/', 'examples/react/', 'examples/vue/', 'examples/angular/']) {
    it(`/${path} loads an upgraded editor without errors`, async () => {
      if (path.startsWith('examples/') && !existsSync(join(directory, path, 'index.html'))) return;
      const { page, problems, close } = await open(path);
      await ready(page);
      assert.deepEqual(problems, []);
      await close();
    });
  }
});

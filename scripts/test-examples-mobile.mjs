// Opens the built examples under device emulation (npm run test:examples, after `npm run examples`): a phone and a desktop,
// from the device list of Playwright: the Android phone and the desktop in Chromium, the iPhone in WebKit, the engine of iOS. For each example and device it checks that the editor renders, that the
// toolbar is in mobile mode on the phone (and not on the desktop), that a tap focuses the editor, that typing updates the
// bound value, that the form submit shows the value, that the toolbar buttons are touch targets (at least 44 x 44 CSS pixels)
// on the phone, and that the dark mode toggle works.
//
//   node scripts/test-examples-mobile.mjs [--only html,react,...]
//
// PLAYWRIGHT_CHROMIUM_EXECUTABLE: a Chromium of the machine, instead of the one `npx playwright install chromium` downloads
// (the same variable as the browser tests of vitest.config.mts).
// KM_IPHONE_BROWSER=chromium: the iPhone in Chromium too, on a machine without the WebKit of `npx playwright install webkit`.
//
// The plain HTML example has a second page, blocks.html, with the block builder: on the phones, the tools docked at the bottom
// while the focus is in it, touch targets, no sideways scroll, "/" and "+" by touch, and undo.
//
// All the examples have the same page: km-editor#message in a form, #bound (the value of kmInput), #submitted (the form data
// after a submit) and #theme-toggle. The Angular one has a second editor, #reactive, in a FormControl (#reactive-value).

import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const examples = {
  html: 'examples/html',
  vite: 'examples/vite/dist',
  react: 'examples/react/dist',
  vue: 'examples/vue/dist',
  angular: 'examples/angular/dist/k-meleon-example/browser',
};
// The first phone is tried on every example; the iPhone only on the plain HTML one.
const phones = ['Pixel 7', 'iPhone 15'];
const desktop = 'Desktop Chrome';

// The engine of each device: the one Playwright names for it (WebKit for the iPhone), Chromium with KM_IPHONE_BROWSER=chromium.
const engines = { chromium, webkit };
const engineOf = deviceName => {
  const engine = devices[deviceName].defaultBrowserType;
  return engine === 'webkit' && process.env.KM_IPHONE_BROWSER === 'chromium' ? 'chromium' : engine;
};

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : Object.keys(examples);
const names = Object.keys(examples).filter(name => only.includes(name));

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

/** A static file server for one folder: any server would do, which is what the examples say. */
const serve = directory =>
  new Promise(resolvePromise => {
    const server = createServer((request, response) => {
      const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname));
      let file = join(directory, path);
      if (!file.startsWith(directory + sep) && file !== directory) file = '';
      if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      if (!file || !existsSync(file)) {
        // No icon: the examples have none, and a 404 would show in the console.
        if (path === '/favicon.ico') response.writeHead(204).end();
        else response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(response);
    });
    server.listen(0, '127.0.0.1', () => resolvePromise({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });

/** One browser per engine, launched by the first device that needs it. */
const browsers = new Map();
const browserOf = engine => {
  if (!browsers.has(engine)) {
    const executablePath = (engine === 'chromium' && process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) || undefined;
    browsers.set(engine, engines[engine].launch({ executablePath }));
  }
  return browsers.get(engine);
};
after(async () => {
  for (const launching of browsers.values()) await (await launching).close();
});

const EDITABLE = 'km-editor#message .km-editor__content';

for (const name of names) {
  const directory = join(root, examples[name]);
  const deviceNames = [...(name === 'html' ? phones : phones.slice(0, 1)), desktop];

  describe(`example ${name}`, () => {
    let served;
    before(async () => {
      assert.ok(existsSync(join(directory, 'index.html')), `${directory} has no index.html: run \`npm run examples\` first`);
      served = await serve(directory);
    });
    after(() => served?.server.close());

    for (const deviceName of deviceNames) {
      const isPhone = deviceName !== desktop;
      const device = devices[deviceName];
      assert.ok(device, `Playwright has no device named ${deviceName}`);

      describe(`${deviceName} (${engineOf(deviceName)})`, () => {
        let context;
        let page;
        const problems = [];
        before(async () => {
          const browser = await browserOf(engineOf(deviceName));
          context = await browser.newContext({ ...device });
          page = await context.newPage();
          page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
          page.on('console', message => message.type() === 'error' && problems.push(`console.error: ${message.text()}`));
          page.on('requestfailed', request => problems.push(`requestfailed: ${request.url()}`));
          await page.goto(served.url);
        });
        after(async () => {
          await context?.close();
        });

        const tap = selector => (isPhone ? page.locator(selector).tap() : page.locator(selector).click());
        const text = selector => page.locator(selector).textContent();

        it('renders the editor and its toolbar', async () => {
          await page.waitForSelector(EDITABLE, { state: 'visible' });
          await page.waitForSelector('km-toolbar button', { state: 'visible' });
          assert.equal(
            await page
              .locator('km-editor#message')
              .getAttribute('class')
              .then(value => /\bkm-editor\b/.test(value ?? '')),
            true,
          );
          assert.equal(await text('#bound'), await page.locator('km-editor#message').evaluate(editor => editor.value ?? ''), 'the bound value starts as the value of the editor');
        });

        it(isPhone ? 'has a mobile toolbar' : 'has a desktop toolbar', async () => {
          // `layout="auto"` follows (pointer: coarse) and the width of the toolbar, measured after the first layout.
          if (isPhone) await page.waitForSelector('km-toolbar.km-toolbar--mobile');
          else await page.waitForTimeout(300);
          assert.equal(await page.locator('km-toolbar.km-toolbar--mobile').count(), isPhone ? 1 : 0);
        });

        if (isPhone) {
          it('has toolbar buttons of at least 44 x 44 px', async () => {
            const sizes = await page.locator('km-toolbar button').evaluateAll(buttons =>
              buttons.map(button => {
                const { width, height } = button.getBoundingClientRect();
                return { label: button.getAttribute('aria-label') ?? button.textContent?.trim(), width, height };
              }),
            );
            assert.ok(sizes.length > 0, 'the toolbar has buttons');
            for (const { label, width, height } of sizes) {
              assert.ok(width >= 44 - 0.01 && height >= 44 - 0.01, `button "${label}" is ${width} x ${height}`);
            }
          });
        }

        it(`${isPhone ? 'a tap' : 'a click'} focuses the editor`, async () => {
          await tap(EDITABLE);
          assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('km-editor__content') ?? false), true);
        });

        it('typing updates the bound value', async () => {
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.type('Typed by the test');
          await page.keyboard.press('Enter');
          await page.keyboard.type('on two lines');
          await page.waitForFunction(() => document.querySelector('#bound')?.textContent === 'Typed by the test\non two lines');
          assert.equal(await text('#bound'), 'Typed by the test\non two lines');
        });

        it('shows the submitted value', async () => {
          assert.equal((await text('#submitted'))?.trim(), '');
          await tap('button[type=submit]');
          await page.waitForFunction(() => document.querySelector('#submitted')?.textContent === 'Typed by the test\non two lines');
          assert.equal(await text('#submitted'), 'Typed by the test\non two lines');
        });

        it('writes to a reactive form field (examples that have one)', async t => {
          if ((await page.locator('#reactive').count()) === 0) return t.skip('no #reactive editor in this example');
          assert.equal(await text('#reactive-value'), 'Hello from a FormControl');
          await tap('km-editor#reactive .km-editor__content');
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.type('Typed in a FormControl');
          await page.waitForFunction(() => document.querySelector('#reactive-value')?.textContent === 'Typed in a FormControl');
        });

        it('toggles the dark mode', async () => {
          const scheme = () => page.locator('km-editor#message').evaluate(editor => getComputedStyle(editor).colorScheme);
          await tap('#theme-toggle');
          assert.equal(await page.evaluate(() => document.documentElement.classList.contains('km-theme-dark')), true);
          assert.equal(await scheme(), 'dark');
          await tap('#theme-toggle');
          assert.equal(await page.evaluate(() => document.documentElement.classList.contains('km-theme-dark')), false);
        });

        it('has no error in the console', () => {
          assert.deepEqual(problems, []);
        });
      });
    }
  });
}

describe('example html: the block builder', () => {
  if (!names.includes('html')) return;
  const directory = join(root, examples.html);
  let served;
  before(async () => {
    assert.ok(existsSync(join(directory, 'blocks.html')), `${directory} has no blocks.html: run \`npm run examples\` first`);
    served = await serve(directory);
  });
  after(() => served?.server.close());

  for (const deviceName of phones) {
    describe(`${deviceName} (${engineOf(deviceName)})`, () => {
      let context;
      let page;
      const problems = [];
      before(async () => {
        const browser = await browserOf(engineOf(deviceName));
        context = await browser.newContext({ ...devices[deviceName] });
        page = await context.newPage();
        page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
        page.on('console', message => message.type() === 'error' && problems.push(`console.error: ${message.text()}`));
        page.on('requestfailed', request => problems.push(`requestfailed: ${request.url()}`));
        await page.goto(`${served.url}blocks.html`);
        await page.waitForFunction(() => document.querySelectorAll('#page .km-editor__content').length === 2);
      });
      after(async () => {
        await context?.close();
      });

      const editables = () => page.locator('#page .km-editor__content');
      const dock = () => page.locator('#page .km-block-builder__bar.--docked');
      const noSidewaysScroll = async () => {
        const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
        assert.ok(scroll <= client, `the page scrolls sideways: ${scroll} for ${client}`);
      };

      it('docks its tools at the bottom once a block has the focus, with targets of at least 44 x 44 px', async () => {
        assert.equal(await dock().count(), 0);
        await editables().first().tap();
        await dock().waitFor();
        await page.locator('#page km-toolbar [data-command="bold"]').waitFor();
        const sizes = await page.locator('#page .km-block-builder__bar button, #page .km-block-builder__inserter button, #page .km-block-builder__handle').evaluateAll(buttons =>
          buttons
            .map(button => {
              const { width, height } = button.getBoundingClientRect();
              return { label: button.getAttribute('aria-label') ?? button.textContent?.trim(), width, height };
            })
            .filter(({ width }) => width > 0),
        );
        assert.ok(sizes.length > 8, 'the tools have buttons');
        for (const { label, width, height } of sizes) assert.ok(width >= 44 - 0.01 && height >= 44 - 0.01, `button "${label}" is ${width} x ${height}`);
        const bottom = await dock().evaluate(element => window.visualViewport.offsetTop + window.visualViewport.height - element.getBoundingClientRect().bottom);
        assert.ok(Math.abs(bottom) < 2, `the tools are ${bottom} px from the bottom of the visual viewport`);
        await noSidewaysScroll();
      });

      it('adds a block with "+" and with "/", and undoes by touch', async () => {
        await page.locator('#page > .km-block-builder__inserter button').tap();
        await page.locator('#page [role="menuitem"]', { hasText: 'Paragraph' }).tap();
        await page.waitForFunction(() => document.querySelectorAll('#page .km-editor__content').length === 3);
        await page.keyboard.type('/sep');
        await page.locator('#page [role="option"]', { hasText: 'Separator' }).tap();
        await page.waitForFunction(() => document.querySelector('#bound')?.textContent?.includes('km:separator'));
        await noSidewaysScroll();
        await page.locator('#page [data-history="undo"]').tap();
        await page.waitForFunction(() => !document.querySelector('#bound')?.textContent?.includes('km:separator'));
      });

      it('has no error in the console', () => {
        assert.deepEqual(problems, []);
      });
    });
  }
});

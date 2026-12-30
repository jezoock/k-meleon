import { defineVitestConfig } from '@stencil/vitest/config';
import { stencilVitestPlugin } from '@stencil/vitest/plugin';
import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';
import type { BrowserCommand } from 'vitest/node';

// A command of the browser tests, run in Node: it reads the accessibility tree of Chromium through the Chrome DevTools Protocol,
// as assistive technologies get it (the same command as the browser tests of dot-stash).
/** A node of the accessibility tree of Chromium, as the browser tests read it (test/helpers/browser.ts: accessibleNode()). */
export interface AccessibleNode {
  role: string;
  name: string;
  description: string;
  /** The value of the node, for the roles that have one; `undefined` without one. */
  value?: unknown;
  /** The states and properties of the node (`invalid`, `required`, `readonly`, `disabled`, `multiline`, `focusable`…): name → value. */
  properties: Record<string, unknown>;
}

/** CDP nodes, as the command reads them. */
type CdpDomNode = { nodeId: number; frameId?: string; contentDocument?: CdpDomNode; children?: CdpDomNode[] };
type CdpFrameTree = { frame: { id: string; url: string }; childFrames?: CdpFrameTree[] };
type CdpAXValue = { value?: unknown };
type CdpAXNode = {
  ignored: boolean;
  role?: CdpAXValue;
  name?: CdpAXValue;
  description?: CdpAXValue;
  value?: CdpAXValue;
  properties?: { name: string; value: CdpAXValue }[];
};

/**
 * The node of the first element of the page of the tests that matches a selector in the accessibility tree of Chromium: its
 * role, name, description and states. `null` when the element is not in the tree (hidden, or ignored).
 */
const accessibleNode: BrowserCommand<[selector: string]> = async ({ page, frame }, selector): Promise<AccessibleNode | null> => {
  const session = await page.context().newCDPSession(page);
  try {
    const url = (await frame()).url();
    const findFrame = (tree: CdpFrameTree): string | undefined => (tree.frame.url === url ? tree.frame.id : tree.childFrames?.map(findFrame).find(Boolean));
    const frameId = findFrame(((await session.send('Page.getFrameTree')) as { frameTree: CdpFrameTree }).frameTree);
    const { root } = (await session.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: CdpDomNode };
    const findDocument = (node: CdpDomNode): CdpDomNode | undefined =>
      node.frameId === frameId && node.contentDocument ? node.contentDocument : [node.contentDocument, ...(node.children ?? [])].filter(Boolean).map(findDocument).find(Boolean);
    const document = findDocument(root);
    if (!frameId || !document) {
      throw new Error('accessibleNode: the document of the tests was not found');
    }
    const { nodeId } = (await session.send('DOM.querySelector', { nodeId: document.nodeId, selector })) as { nodeId: number };
    if (!nodeId) {
      throw new Error(`accessibleNode: no element matches ${selector}`);
    }
    const { nodes } = (await session.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })) as { nodes: CdpAXNode[] };
    const [node] = nodes;
    if (!node || node.ignored) {
      return null;
    }
    return {
      role: String(node.role?.value ?? ''),
      name: String(node.name?.value ?? ''),
      description: String(node.description?.value ?? ''),
      ...(node.value?.value !== undefined ? { value: node.value.value } : {}),
      properties: Object.fromEntries((node.properties ?? []).map(({ name, value }) => [name, value.value])),
    };
  } finally {
    await session.detach();
  }
};

/** A point of the page of the tests (its iframe) in the coordinates of the page of the browser. */
const toPagePoint = async ({ frame }: Parameters<BrowserCommand<[]>>[0], x: number, y: number) => {
  const iframe = await (await frame()).frameElement();
  const box = await iframe.boundingBox();
  if (!box) throw new Error('mouse: the frame of the tests has no box');
  const scale = box.width / (await iframe.evaluate(element => (element as HTMLElement).offsetWidth));
  return { x: box.x + x * scale, y: box.y + y * scale };
};

/**
 * The mouse of Playwright, step by step (test/helpers/browser.ts: mouse), for a drag that a single action does not tell (the same
 * command as the browser tests of dot-stash).
 */
const mouse: BrowserCommand<[action: 'move' | 'down' | 'up', x?: number, y?: number]> = async (context, action, x = 0, y = 0) => {
  if (action === 'move') {
    const point = await toPagePoint(context, x, y);
    await context.page.mouse.move(point.x, point.y, { steps: 4 });
  } else {
    await context.page.mouse[action]();
  }
};

/**
 * The media features of the page of the tests (Playwright's `emulateMedia()`): forced colors, the color scheme; `null` gives the
 * browser's back. Forced colors are emulated by Chromium only.
 */
const emulateMedia: BrowserCommand<[media: { forcedColors?: 'active' | 'none' | null; colorScheme?: 'light' | 'dark' | null }]> = async ({ page }, media) => {
  await page.emulateMedia(media);
};

/**
 * An input method in the focused element (CDP: Chromium only): each text of `steps` composed in turn, then `commit` inserted in
 * their place, as pinyin (`n`, `ni`, then `你`) or a dead key (`´`, then `é`).
 */
const compose: BrowserCommand<[steps: string[], commit: string]> = async ({ page }, steps, commit) => {
  const session = await page.context().newCDPSession(page);
  try {
    for (const text of steps) {
      await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await page.waitForTimeout(50);
    }
    await session.send('Input.insertText', { text: commit });
  } finally {
    await session.detach();
  }
};

/** The browsers of the browser tests, as Playwright names them. */
const BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

/**
 * The browsers this run uses: KM_BROWSERS, a comma-separated list, Chromium alone without it. A variable rather than all three
 * by default, so that `npm run test:browser` needs one browser on a developer's machine; CI runs one job for each.
 */
const browsers = (process.env.KM_BROWSERS || 'chromium').split(',').map(name => {
  const browser = BROWSERS.find(candidate => candidate === name.trim());
  if (!browser) throw new Error(`KM_BROWSERS: "${name}" is not one of ${BROWSERS.join(', ')}`);
  return browser;
});

/**
 * The Playwright provider of one browser. PLAYWRIGHT_CHROMIUM_EXECUTABLE (a Chromium of the machine, instead of the one
 * `npx playwright install chromium` downloads for the version of Playwright of the project) is for Chromium alone.
 */
const provider = (browser: (typeof BROWSERS)[number]) =>
  playwright({ launchOptions: { executablePath: (browser === 'chromium' && process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) || undefined }, actionTimeout: 5000 });

export default defineVitestConfig({
  stencilConfig: './stencil.config.ts',
  test: {
    // The tests import describe, it, expect… from vitest.
    globals: false,
    projects: [
      {
        // Unit tests: the components and the core in Stencil's simulated DOM (mock-doc), without a browser. The plugin
        // compiles the components from their sources, as the test files import them (no build needed).
        plugins: [stencilVitestPlugin()],
        // The example text types (examples/text-types/) import `k-meleon`, as an application's do: here, the sources.
        resolve: {
          alias: [
            { find: /^k-meleon$/, replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
            { find: /^k-meleon\/blocks$/, replacement: fileURLToPath(new URL('./src/core/blocks/index.ts', import.meta.url)) },
          ],
        },
        test: {
          name: 'unit',
          include: ['src/**/*.spec.{ts,tsx}', 'test/**/*.spec.ts', 'examples/text-types/**/*.spec.ts', 'examples/blocks/**/*.spec.ts'],
          environment: 'stencil',
          setupFiles: ['./test/setup/unit.ts'],
          // Before each test: the spies (vi.spyOn) get their original back, and the globals of vi.stubGlobal() too.
          restoreMocks: true,
          unstubGlobals: true,
        },
      },
      {
        // The theme (scss/): compiled with Sass in Node, the contrast of its colors checked.
        test: {
          name: 'styles',
          include: ['scss/**/*.spec.ts'],
          environment: 'node',
        },
      },
      {
        // The scripts of the repository that have their own logic (scripts/), in Node.
        test: {
          name: 'scripts',
          include: ['scripts/**/*.spec.mjs'],
          environment: 'node',
        },
      },
      {
        // Browser tests: the build of the components (npm run build) in Chromium, Firefox or WebKit (KM_BROWSERS above),
        // driven by Playwright, with a real keyboard, focus and layout.
        // The example block type (examples/blocks/) imports `k-meleon/blocks`: a copy of the model apart from the one of the
        // built components, as an application's bundle is, sharing the registry of the page.
        resolve: { alias: [{ find: /^k-meleon\/blocks$/, replacement: fileURLToPath(new URL('./src/core/blocks/index.ts', import.meta.url)) }] },
        test: {
          name: 'browser',
          include: ['src/**/*.browser.ts'],
          setupFiles: ['./test/setup/browser.ts'],
          // In Firefox, one test file at a time. Its pages share one process, and there the capture of the mouse (a drag) is
          // shared too: a click of another file's page lands on the one that drags, which ends the drag and loses the click.
          fileParallelism: !browsers.includes('firefox'),
          browser: {
            enabled: true,
            headless: true,
            // The provider of Vitest is one per project; each instance has its own, for the executable of Chromium.
            provider: provider(browsers[0]),
            instances: browsers.map(browser => ({ browser, provider: provider(browser) })),
            viewport: { width: 1280, height: 800 },
            // The accessibility tree of Chromium (test/helpers/browser.ts: accessibleNode()), which the tests call in Chromium only.
            commands: { accessibleNode, mouse, emulateMedia, compose },
            // No screenshot files in the repository: the error and the DOM say what failed.
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});

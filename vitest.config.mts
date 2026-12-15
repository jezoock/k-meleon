import { defineVitestConfig } from '@stencil/vitest/config';
import { stencilVitestPlugin } from '@stencil/vitest/plugin';
import { playwright } from '@vitest/browser-playwright';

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
        test: {
          name: 'unit',
          include: ['src/**/*.spec.{ts,tsx}'],
          environment: 'stencil',
          setupFiles: ['./test/setup/unit.ts'],
          // Before each test: the spies (vi.spyOn) get their original back, and the globals of vi.stubGlobal() too.
          restoreMocks: true,
          unstubGlobals: true,
        },
      },
      {
        // Browser tests: the build of the components (npm run build) in Chromium, driven by Playwright, with a real
        // keyboard, focus and layout. PLAYWRIGHT_CHROMIUM_EXECUTABLE: a Chromium of the machine, instead of the one
        // `npx playwright install chromium` downloads for the version of Playwright of the project.
        test: {
          name: 'browser',
          include: ['src/**/*.browser.ts'],
          setupFiles: ['./test/setup/browser.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined }, actionTimeout: 5000 }),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1280, height: 800 },
            // No screenshot files in the repository: the error and the DOM say what failed.
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});

import { afterEach } from 'vitest';

// The browser tests run the components as they are published: the browser build of the package (dist/k-meleon/) and the
// default theme of dot-stash, both loaded once per test file. `npm run build` makes the first.
const BUILD_MISSING = 'run `npm run build` first: the browser tests load the build of the components';

await new Promise((resolve, reject) => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/node_modules/dot-stash/dist/css/default.css';
  stylesheet.onload = resolve;
  stylesheet.onerror = () => reject(new Error('the theme of dot-stash did not load: run `npm ci` first'));
  document.head.appendChild(stylesheet);
});

// A variable, so that the type check does not look for the file (the import below tells when the build is missing).
const loader = '/dist/k-meleon/k-meleon.esm.js';
await import(/* @vite-ignore */ loader).catch(() => Promise.reject(new Error(`${loader} did not load: ${BUILD_MISSING}`)));

// Each test starts on an empty page.
afterEach(() => {
  document.body.replaceChildren();
});

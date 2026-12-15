// The helpers of the browser tests (Chromium, with the build of the components: test/setup/browser.ts).

/** A component element: the method the Stencil runtime adds to it. */
type ComponentElement = HTMLElement & { componentOnReady?: () => Promise<unknown> };

/** Waits for the next animation frame. */
export const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/**
 * Renders HTML in the body and waits for its components: defined (their bundle loaded), loaded and rendered, and one more
 * frame. Returns the first element.
 */
export const mount = async <T extends HTMLElement = HTMLElement>(html: string): Promise<T> => {
  document.body.innerHTML = html;
  const components = Array.from(document.body.querySelectorAll<ComponentElement>('*')).filter(element => element.localName.includes('-'));
  await Promise.all([...new Set(components.map(element => element.localName))].map(tag => customElements.whenDefined(tag)));
  await Promise.all(components.map(element => element.componentOnReady?.()));
  await nextFrame();
  return document.body.firstElementChild as T;
};

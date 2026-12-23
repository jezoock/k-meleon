import { commands, server } from 'vitest/browser';
import type { AccessibleNode } from '../../vitest.config.mts';

// The helpers of the browser tests (Chromium, Firefox or WebKit, with the build of the components: test/setup/browser.ts).

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** The node of an element in the accessibility tree of Chromium (CDP), `null` when it is not in the tree. */
    accessibleNode: (selector: string) => Promise<AccessibleNode | null>;
  }
}

export type { AccessibleNode };

/**
 * Whether the tests can read the accessibility tree: accessibleNode() reads it through the Chrome DevTools Protocol, which only
 * Chromium speaks (Playwright has no equivalent for Firefox or WebKit). An assertion on the tree runs behind this flag, next to
 * assertions on the DOM (roles, names and states of ARIA) that run in every browser.
 */
export const hasAccessibilityTree = server.browser === 'chromium';

/**
 * The node of the first element that matches a selector in the accessibility tree of Chromium, as assistive technologies
 * get it: `role`, `name`, `description` and `properties` (`invalid`, `required`, `readonly`, `disabled`, `multiline`…).
 * `null` when the element is not in the tree.
 */
export const accessibleNode = (selector: string) => commands.accessibleNode(selector);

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

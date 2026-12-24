import { commands, server } from 'vitest/browser';
import type { AccessibleNode } from '../../vitest.config.mts';

// The helpers of the browser tests (Chromium, Firefox or WebKit, with the build of the components: test/setup/browser.ts).

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** The node of an element in the accessibility tree of Chromium (CDP), `null` when it is not in the tree. */
    accessibleNode: (selector: string) => Promise<AccessibleNode | null>;
    /** The mouse of Playwright: moved to a point of the page of the tests (in its CSS pixels), pressed, released. */
    mouse: (action: 'move' | 'down' | 'up', x?: number, y?: number) => Promise<void>;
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

/**
 * A `copy`, `cut` or `paste` event with a `DataTransfer`, as the browser dispatches it on a copy or a paste of the user. A test
 * makes its own: it cannot read or write the clipboard of the machine in every browser.
 */
export const clipboardEvent = (type: 'copy' | 'cut' | 'paste', clipboardData: DataTransfer) => {
  const event = new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true });
  // Firefox does not read `clipboardData` from the dictionary of the constructor (it has `data` and `dataType` there): the
  // event gets an empty `DataTransfer` of its own. The one of the test replaces it, as a property of the event.
  if (event.clipboardData !== clipboardData) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  return event;
};

/** The mouse, step by step: moved to a point of the viewport (in 4 steps), pressed, released (a drag with a pointer). */
export const mouse = {
  move: (x: number, y: number) => commands.mouse('move', x, y),
  down: () => {
    // Added before the listeners that a press adds, so it hears the events before them.
    window.addEventListener('pointermove', dropStrayMove, true);
    return commands.mouse('down');
  },
  up: async () => {
    await commands.mouse('up');
    window.removeEventListener('pointermove', dropStrayMove, true);
  },
};

/**
 * With the button held, Firefox under Playwright may send, after the page has moved what is under the pointer, a move with no
 * button at a place the mouse never was. A drag would take it for a release it did not hear of, and be cancelled.
 */
const dropStrayMove = (event: PointerEvent) => {
  if (event.buttons === 0) event.stopImmediatePropagation();
};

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

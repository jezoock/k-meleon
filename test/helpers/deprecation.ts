import { expect, onTestFinished, vi } from 'vitest';
import { resetDeprecationWarnings } from '../../src/core/deprecated';

// The check of a deprecation (docs/adr/0013-public-api-for-1.0.md, item 18): what uses a deprecated API warns once for its
// name, and says nothing the second time.

/** The message `deprecated()` writes. */
export const deprecationMessage = (name: string, replacement: string) => `k-meleon: ${name} is deprecated and is removed in 1.0.0: ${replacement}.`;

/**
 * Runs `use` twice on a page that warned of nothing: the first run warns once, of `name`, the second not at all. The
 * warnings of other names are not counted. Each run uses the API anew (a new type: a compiled syntax is cached).
 */
export const expectDeprecatedOnce = async (name: string, replacement: string, use: () => unknown): Promise<void> => {
  resetDeprecationWarnings();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // A test that runs this twice gets the same spy, with the warnings of the first run.
  warn.mockClear();
  onTestFinished(() => {
    warn.mockRestore();
    resetDeprecationWarnings();
  });
  const warnings = () => warn.mock.calls.map(call => String(call[0])).filter(message => message.startsWith(`k-meleon: ${name} is deprecated`));
  await use();
  expect(warnings()).toEqual([deprecationMessage(name, replacement)]);
  await use();
  expect(warnings()).toHaveLength(1);
};

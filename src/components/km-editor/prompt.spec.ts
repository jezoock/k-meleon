import { describe, expect, it } from 'vitest';
import { PHONE_WIDTH, PROMPT_WIDTH, placePrompt, readPromptValues } from './prompt';
import type { Box, Viewport } from './prompt';

const desktop: Viewport = { left: 0, top: 0, width: 1280, height: 800 };
const phone: Viewport = { left: 0, top: 0, width: 360, height: 300 };
const box = (left: number, top: number, width = 40, height = 20): Box => ({ left, top, right: left + width, bottom: top + height });
/** Whether a placed dialog is entirely inside the viewport. */
const inside = (placement: { left: number; top: number; width: number }, height: number, viewport: Viewport) =>
  placement.left >= viewport.left &&
  placement.left + placement.width <= viewport.left + viewport.width &&
  placement.top >= viewport.top &&
  placement.top + height <= viewport.top + viewport.height;

describe('placePrompt', () => {
  it('opens below the selection, aligned with it, at its natural width', () => {
    expect(placePrompt(box(100, 200), desktop, { height: 150 })).toEqual({ left: 100, top: 226, width: PROMPT_WIDTH });
  });

  it('opens above when there is no room below', () => {
    const placement = placePrompt(box(100, 700), desktop, { height: 150 });
    expect(placement.top).toBe(700 - 6 - 150);
    expect(inside(placement, 150, desktop)).toBe(true);
  });

  it('stays inside the viewport at its right edge, and at its left edge', () => {
    expect(placePrompt(box(1250, 100), desktop, { height: 150 }).left).toBe(1280 - 8 - PROMPT_WIDTH);
    expect(placePrompt(box(-20, 100), desktop, { height: 150 }).left).toBe(8);
  });

  it('is as wide as a phone, less its margins, whatever the anchor', () => {
    const placement = placePrompt(box(200, 20), phone, { height: 150 });
    expect(PHONE_WIDTH).toBeGreaterThanOrEqual(phone.width);
    expect(placement.left).toBe(8);
    expect(placement.width).toBe(344);
  });

  it('fits in the visual viewport that a keyboard shrinks, and follows its offsets', () => {
    // A keyboard takes the lower half; the viewport is also scrolled by the browser.
    const small: Viewport = { left: 10, top: 40, width: 360, height: 200 };
    for (const anchor of [box(50, 50), box(50, 150), box(50, 230), box(300, 2000), undefined]) {
      const placement = placePrompt(anchor, small, { height: 160 });
      expect(inside(placement, 160, small)).toBe(true);
    }
  });

  it('is centred without an anchor', () => {
    expect(placePrompt(undefined, desktop, { height: 100 })).toEqual({ left: (1280 - PROMPT_WIDTH) / 2, top: 350, width: PROMPT_WIDTH });
  });

  it('opens where there is more room when it fits nowhere, still inside', () => {
    const tiny: Viewport = { left: 0, top: 0, width: 360, height: 120 };
    expect(inside(placePrompt(box(10, 50), tiny, { height: 110 }), 110, tiny)).toBe(true);
  });
});

describe('readPromptValues', () => {
  const fields = [
    { name: 'href', kind: 'url', required: true },
    { name: 'title', kind: 'text' },
  ] as const;

  it('trims, and leaves an empty optional value out', () => {
    expect(readPromptValues(fields, { href: '  https://example.com ', title: '   ' })).toEqual({ args: { href: 'https://example.com' }, errors: {} });
    expect(readPromptValues(fields, { href: '/a', title: ' T ' })).toEqual({ args: { href: '/a', title: 'T' }, errors: {} });
  });

  it('requires a required field, and a value for a field that is not given is empty', () => {
    expect(readPromptValues(fields, {})).toEqual({ args: {}, errors: { href: 'required' } });
    expect(readPromptValues(fields, { href: '  ' }).errors).toEqual({ href: 'required' });
  });

  it.each(['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,x', 'java\tscript:alert(1)', 'vbscript:x', 'file:///etc/passwd'])('refuses the URL %j', href => {
    expect(readPromptValues(fields, { href })).toEqual({ args: {}, errors: { href: 'urlInvalid' } });
  });

  it.each(['https://example.com', 'http://a.b/c?d=e#f', 'mailto:a@b.c', 'tel:+3312345', '/relative', '#fragment', 'a/b'])('accepts the URL %j', href => {
    expect(readPromptValues(fields, { href }).errors).toEqual({});
  });

  it('does not check a text field as a URL', () => {
    expect(readPromptValues([{ name: 'title', kind: 'text' }], { title: 'javascript:alert(1)' })).toEqual({ args: { title: 'javascript:alert(1)' }, errors: {} });
  });
});

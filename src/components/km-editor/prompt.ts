// The prompt of a command (the link dialog): where it opens, and what its values become. Pure, so that the rules are tested
// without a browser; the component draws it (km-editor.tsx).

import type { CommandArgs, PromptField } from '../../core';
import { isSafeUrl } from '../../core/url';

/** A box in CSS pixels of the viewport. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The part of the page the user sees: the visual viewport (what is left above the on-screen keyboard), in CSS pixels. */
export interface Viewport {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the dialog goes: the corner it is fixed at, and its width. */
export interface PromptPlacement {
  left: number;
  top: number;
  width: number;
}

/** Under this width of the viewport the dialog is as wide as the viewport (a phone), whatever its natural width. */
export const PHONE_WIDTH = 480;
/** The width of the dialog on a wider viewport, in CSS pixels. */
export const PROMPT_WIDTH = 352;

/**
 * Where the dialog opens: below the selection (or the button) when it fits, else above, always inside the viewport, with a margin;
 * as wide as the viewport (less its margins) on a phone, and horizontally aligned with the anchor elsewhere.
 * @param anchor The selection, or the button, in the viewport; `undefined`: the dialog is centred.
 * @param size The height the dialog has (its content), to know whether it fits below.
 */
export const placePrompt = (anchor: Box | undefined, viewport: Viewport, size: { height: number }, margin = 8, gap = 6): PromptPlacement => {
  const phone = viewport.width <= PHONE_WIDTH;
  const width = phone ? Math.max(0, viewport.width - 2 * margin) : Math.min(PROMPT_WIDTH, Math.max(0, viewport.width - 2 * margin));
  const minLeft = viewport.left + margin;
  const maxLeft = Math.max(minLeft, viewport.left + viewport.width - margin - width);
  const left = phone || !anchor ? (phone ? minLeft : viewport.left + (viewport.width - width) / 2) : Math.min(Math.max(anchor.left, minLeft), maxLeft);
  const top0 = viewport.top + margin;
  const maxTop = Math.max(top0, viewport.top + viewport.height - margin - size.height);
  if (!anchor) return { left, top: Math.min(Math.max(viewport.top + (viewport.height - size.height) / 2, top0), maxTop), width };
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - size.height;
  // Below when it fits, else above when that fits, else where there is more room, clamped inside the viewport.
  const fitsBelow = below <= maxTop;
  const fitsAbove = above >= top0;
  const roomBelow = viewport.top + viewport.height - anchor.bottom;
  const roomAbove = anchor.top - viewport.top;
  const top = fitsBelow || (!fitsAbove && roomBelow >= roomAbove) ? below : above;
  return { left, top: Math.min(Math.max(top, top0), maxTop), width };
};

/** What a prompt gives back: the arguments of the command, or an error (a label key) for each field that is not right. */
export interface PromptValues {
  args: CommandArgs;
  errors: Readonly<Record<string, 'required' | 'urlInvalid'>>;
}

/**
 * The arguments of a command from what the user typed, by field name: the text is trimmed, an empty optional value leaves its
 * argument out, an empty required one is an error (`required`), and so is a URL that `isSafeUrl()` refuses (`urlInvalid`).
 */
export const readPromptValues = (fields: readonly Pick<PromptField, 'name' | 'kind' | 'required'>[], values: Readonly<Record<string, string>>): PromptValues => {
  const args: Record<string, string> = {};
  const errors: Record<string, 'required' | 'urlInvalid'> = {};
  for (const field of fields) {
    const value = String(values[field.name] ?? '').trim();
    if (!value) {
      if (field.required) errors[field.name] = 'required';
      continue;
    }
    if (field.kind === 'url' && !isSafeUrl(value)) errors[field.name] = 'urlInvalid';
    else args[field.name] = value;
  }
  return { args, errors };
};

// Where a menu opens: below its button when it fits, else on the side of the viewport with more room, never taller than that room.

export interface Placement {
  side: 'below' | 'above';
  /** The most the menu can be tall without leaving the viewport, in CSS pixels. */
  maxHeight: number;
}

/**
 * @param anchor The button the menu belongs to: its top and bottom edges in the viewport.
 * @param viewportHeight The height of the viewport.
 * @param wanted The height the menu would like to have (its content), to know whether it fits below.
 * @param margin The room kept between the menu and the edge of the viewport.
 */
export const placeMenu = (anchor: { top: number; bottom: number }, viewportHeight: number, wanted: number, margin = 8): Placement => {
  const below = Math.max(0, viewportHeight - anchor.bottom - margin);
  const above = Math.max(0, anchor.top - margin);
  const side = wanted <= below || below >= above ? 'below' : 'above';
  return { side, maxHeight: Math.floor(side === 'below' ? below : above) };
};

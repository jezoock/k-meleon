import { describe, expect, it } from 'vitest';
import { placeMenu } from './placement';

describe('placeMenu', () => {
  it('opens below the button when the menu fits', () => {
    expect(placeMenu({ top: 20, bottom: 60 }, 800, 200)).toEqual({ side: 'below', maxHeight: 732 });
  });

  it('opens above when it does not fit below and there is more room above', () => {
    expect(placeMenu({ top: 700, bottom: 740 }, 800, 200)).toEqual({ side: 'above', maxHeight: 692 });
  });

  it('stays below when it does not fit anywhere but there is more room below, and is never taller than the room', () => {
    expect(placeMenu({ top: 100, bottom: 140 }, 600, 900)).toEqual({ side: 'below', maxHeight: 452 });
  });

  it('never has a negative height', () => {
    expect(placeMenu({ top: 400, bottom: 795 }, 800, 100, 8)).toEqual({ side: 'above', maxHeight: 392 });
    expect(placeMenu({ top: 2, bottom: 798 }, 800, 100, 8)).toEqual({ side: 'below', maxHeight: 0 });
  });
});

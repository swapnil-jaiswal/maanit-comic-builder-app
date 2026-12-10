/**
 * ➕ Bigger on a sticker left hanging over a panel edge (fix round, piece
 * "fui", Opus's finding).
 *
 * A sticker that sat wholly inside a panel is grown only as far as that
 * panel's edges. One left hanging over an edge on purpose is measured against
 * nothing at all - it just scales about its centre - so before this fix every
 * press grew it, and it walked off the page: the child could make a sticker
 * wider than the sheet and never get Bigger to close.
 */
import { describe, it, expect } from 'vitest';
import { PAGE_SIZES } from '../../src/format/comic.js';
import { sizePatch, STICKER_MIN_SIDE } from '../../src/packages/objects/ops.js';

/** A format v1 sticker object. */
function sticker(fields = {}) {
  return {
    id: 'ob_1', type: 'sticker', x: 600, y: 600, w: 300, h: 300, turnY: 0, tipX: 0, panelId: null, ...fields,
  };
}

/** Press Bigger until it closes, or a page of presses have gone by. */
function growUntilStuck(object, panels, page) {
  let now = object;
  let presses = 0;
  for (let i = 0; i < 40; i += 1) {
    const patch = sizePatch(now, 1, panels, page);
    if (!patch) break;
    now = { ...now, ...patch };
    presses += 1;
  }
  return { object: now, presses, stuck: sizePatch(now, 1, panels, page) };
}

describe('a sticker hanging over a panel edge', () => {
  /** pn_1 sits at 700..1100; the sticker is 600..900 wide, so it hangs out. */
  const PANELS = [{ id: 'pn_1', x: 700, y: 700, w: 400, h: 400 }];
  const page = PAGE_SIZES.tall;

  it('is still held to the page, not only to its own centre', () => {
    const over = sticker({ x: 600, y: 600, w: 300, h: 300 });
    const { object, presses, stuck } = growUntilStuck(over, PANELS, page);
    expect(presses).toBeGreaterThan(0);
    expect(object.w).toBeLessThanOrEqual(page.width);
    expect(object.h).toBeLessThanOrEqual(page.height);
    // Bigger closes at the page instead of growing the sticker off the sheet.
    expect(stuck).toBeNull();
  });

  it('grows in whole steps while it has room, then stops at the page edge', () => {
    const over = sticker({ x: 600, y: 600, w: 300, h: 300 });
    const first = sizePatch(over, 1, PANELS, page);
    // Still free of the page: the full step, about the centre.
    expect(first).toEqual({ x: 563, y: 563, w: 375, h: 375 });
    // A step that would pass the right edge is cut back to land on the page.
    const wide = sticker({ x: 600, y: 600, w: 1100, h: 400 });
    const cut = sizePatch(wide, 1, PANELS, page);
    expect(cut).not.toBeNull();
    expect(cut.w).toBe(page.width);
    expect(cut.x).toBeGreaterThanOrEqual(0);
    expect(sizePatch({ ...wide, ...cut }, 1, PANELS, page)).toBeNull();
  });

  it('still shrinks about its centre, and still stops at the smallest size', () => {
    const over = sticker({ x: 600, y: 600, w: 300, h: 300 });
    const patch = sizePatch(over, -1, PANELS, page);
    expect(patch).toEqual({ x: 630, y: 630, w: 240, h: 240 });
    expect(sizePatch(sticker({ x: 600, y: 600, w: STICKER_MIN_SIDE, h: STICKER_MIN_SIDE }), -1, PANELS, page)).toBeNull();
  });

  it('leaves a sticker that sits inside its panel measured by that panel', () => {
    const inside = sticker({ x: 750, y: 750, w: 200, h: 200 });
    const { object } = growUntilStuck(inside, PANELS, page);
    // Its panel, 400 wide, is a much tighter limit than the page.
    expect(object.w).toBeLessThanOrEqual(400);
    expect(object.x).toBeGreaterThanOrEqual(700);
    expect(object.y).toBeGreaterThanOrEqual(700);
  });
});

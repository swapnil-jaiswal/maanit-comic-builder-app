/**
 * ➕ Bigger and ➖ Smaller, the numbers (round 2, piece "size").
 *
 * A press scales a sticker about its centre by SIZE_STEP (or 1/SIZE_STEP),
 * keeps its shape, shrinks the step to stay inside its panel and stops at
 * STICKER_MIN_SIDE; a press with nowhere to go is null, which the bar shows
 * as a disabled button. The panel is the one the sticker covers most right
 * now — never the panelId it was saved with, because a drag does not update
 * it — and it only holds a sticker that already sat wholly inside it: one
 * left hanging over an edge on purpose just scales about its centre.
 * Everything here is plain data, no DOM.
 */
import { describe, expect, it } from 'vitest';
import { PAGE_SIZES } from '../../src/format/comic.js';
import { panelAround, sizePatch, SIZE_STEP, STICKER_MIN_SIDE } from '../../src/packages/objects/ops.js';

/** A page's one panel, as effectivePanels would hand it over. */
const PANEL = [{ id: 'pn_1', x: 0, y: 0, w: 1000, h: 1000 }];

/** A sticker at x, y with w and h, inside the panel above. */
function sticker(props = {}) {
  return { id: 'obj_1', type: 'sticker', x: 300, y: 300, w: 200, h: 200, ...props };
}

/** Press Bigger until it cannot, or a page of presses have gone by. */
function growUntilStuck(object, panels = PANEL, page = PAGE_SIZES.tall) {
  let now = { ...object };
  let presses = 0;
  for (;;) {
    const patch = sizePatch(now, 1, panels, page);
    if (!patch) return { object: now, presses };
    now = { ...now, ...patch };
    presses += 1;
    if (presses > 60) throw new Error('Bigger never stopped');
  }
}

/** Press Smaller until it cannot, or a page of presses have gone by. */
function shrinkUntilStuck(object, panels = PANEL, page = PAGE_SIZES.tall) {
  let now = { ...object };
  let presses = 0;
  for (;;) {
    const patch = sizePatch(now, -1, panels, page);
    if (!patch) return { object: now, presses };
    now = { ...now, ...patch };
    presses += 1;
    if (presses > 60) throw new Error('Smaller never stopped');
  }
}

describe('scale maths', () => {
  it('grows a sticker by 1.25 about its centre', () => {
    const patch = sizePatch(sticker(), 1, PANEL);
    expect(patch).toEqual({ x: 275, y: 275, w: 250, h: 250 });
    // The centre has not moved: 300 + 100 = 275 + 125.
    expect(patch.x + patch.w / 2).toBe(400);
    expect(patch.y + patch.h / 2).toBe(400);
  });

  it('shrinks a sticker by 1/1.25 about its centre', () => {
    const patch = sizePatch(sticker(), -1, PANEL);
    expect(patch).toEqual({ x: 320, y: 320, w: 160, h: 160 });
    expect(patch.x + patch.w / 2).toBe(400);
  });

  it('keeps the shape of a sticker that is not square', () => {
    const wide = sticker({ x: 300, y: 400, w: 300, h: 120 });
    const grown = sizePatch(wide, 1, PANEL);
    expect(grown.w).toBe(375);
    expect(grown.h).toBe(150);
    expect(grown.w / grown.h).toBeCloseTo(300 / 120, 2);
    const shrunk = sizePatch(wide, -1, PANEL);
    expect(shrunk.w).toBe(240);
    expect(shrunk.h).toBe(96);
    expect(shrunk.w / shrunk.h).toBeCloseTo(300 / 120, 2);
  });

  it('is the one step the piece names, and a press is whole page units', () => {
    expect(SIZE_STEP).toBe(1.25);
    const patch = sizePatch(sticker({ x: 100, y: 100, w: 130, h: 130 }), 1, PANEL);
    // 130 * 1.25 = 162.5, rounded, and the centre stays on 165.
    expect(patch.w).toBe(163);
    expect(patch.x).toBe(84);
  });

  it('goes back to the same box when a grow is undone by a shrink', () => {
    const first = { ...sticker({ w: 200, h: 200 }), ...sizePatch(sticker(), 1, PANEL) };
    const back = sizePatch(first, -1, PANEL);
    expect(back).toEqual({ x: 300, y: 300, w: 200, h: 200 });
  });

  it('does nothing to anything that is not a sticker', () => {
    for (const type of ['bubble', 'caption', 'sfx', 'image', 'character', 'drawing', 'flipbook']) {
      expect(sizePatch({ ...sticker(), type }, 1, PANEL)).toBeNull();
      expect(sizePatch({ ...sticker(), type }, -1, PANEL)).toBeNull();
    }
    expect(sizePatch(null, 1, PANEL)).toBeNull();
  });

  it('leaves a turned sticker turned', () => {
    const turned = sticker({ turnY: 30, tipX: -15 });
    const patch = sizePatch(turned, 1, PANEL);
    expect(Object.keys(patch).sort()).toEqual(['h', 'w', 'x', 'y']);
  });
});

describe('the panel it stays in', () => {
  it('grows no further than the panel edge, shrinking the step to just fit', () => {
    // A 200x100 sticker near its panel's left edge: a whole 1.25 step would
    // put it 10 units out, so the step gives way and lands exactly on the edge.
    const panels = [{ id: 'pn_1', x: 0, y: 0, w: 240, h: 400 }];
    const patch = sizePatch(sticker({ x: 10, y: 20, w: 200, h: 100 }), 1, panels);
    expect(patch).toEqual({ x: 0, y: 15, w: 220, h: 110 });
    expect(patch.x).toBeGreaterThanOrEqual(0);
    expect(patch.x + patch.w).toBeLessThanOrEqual(240);
  });

  it('Close Bigger at the edge: a sticker that fills its panel cannot grow', () => {
    const panels = [{ id: 'pn_1', x: 40, y: 40, w: 1160, h: 822 }];
    expect(sizePatch(sticker({ x: 40, y: 40, w: 1160, h: 822 }), 1, panels)).toBeNull();
  });

  it('keeps growing until it touches the panel, then stops for good', () => {
    const panels = [{ id: 'pn_1', x: 0, y: 0, w: 1000, h: 1000 }];
    const { object, presses } = growUntilStuck(sticker({ x: 400, y: 400 }), panels);
    expect(presses).toBeGreaterThan(3);
    // Every edge inside the panel, and one more press would leave it.
    expect(object.x).toBeGreaterThanOrEqual(0);
    expect(object.y).toBeGreaterThanOrEqual(0);
    expect(object.x + object.w).toBeLessThanOrEqual(1000);
    expect(object.y + object.h).toBeLessThanOrEqual(1000);
    expect(sizePatch(object, 1, panels)).toBeNull();
  });

  it('on a page with no panel at all, keeps the sticker on the page', () => {
    const page = PAGE_SIZES.tall;
    const { object, presses } = growUntilStuck(sticker({ x: 100, y: 100, w: 600, h: 600 }), [], page);
    expect(presses).toBeGreaterThan(0);
    expect(object.x).toBeGreaterThanOrEqual(0);
    expect(object.y).toBeGreaterThanOrEqual(0);
    expect(object.x + object.w).toBeLessThanOrEqual(page.width);
    expect(object.y + object.h).toBeLessThanOrEqual(page.height);
  });

  it('stays in the panel it sits over most, not the first one of the page', () => {
    const panels = [
      { id: null, x: 40, y: 40, w: 1160, h: 822 },
      { id: null, x: 40, y: 892, w: 1160, h: 822 },
    ];
    const low = sticker({ x: 500, y: 1200, w: 200, h: 200 });
    const { object } = growUntilStuck(low, panels);
    expect(object.y + object.h).toBeLessThanOrEqual(892 + 822);
    expect(object.y).toBeGreaterThanOrEqual(892);
  });

  it('follows the sticker: a dragged sticker is measured by the panel it is over now', () => {
    const panels = [
      { id: 'pn_a', x: 0, y: 0, w: 400, h: 400 },
      { id: 'pn_b', x: 500, y: 0, w: 400, h: 400 },
    ];
    // A sticker placed into pn_a and then dragged onto pn_b: a drag never
    // rewrites panelId, so the saved id still says pn_a.
    const away = sticker({ x: 550, y: 100, w: 200, h: 200, panelId: 'pn_a' });
    expect(panelAround(away, panels).id).toBe('pn_b');
  });

  it('uses the panel it covers most when it names none', () => {
    const panels = [
      { id: 'pn_a', x: 0, y: 0, w: 400, h: 400 },
      { id: 'pn_b', x: 500, y: 0, w: 400, h: 400 },
    ];
    // A layout panel has no id, and a sticker placed into one saves null.
    expect(panelAround({ ...sticker({ x: 600, y: 100, w: 100, h: 100 }), panelId: null }, panels).id).toBe('pn_b');
  });

  it('has no panel to name on an empty list', () => {
    expect(panelAround(sticker(), [])).toBeNull();
    expect(panelAround(sticker(), undefined)).toBeNull();
  });
});

describe('a sticker dragged to another panel', () => {
  const PANELS = [
    { id: 'pn_a', x: 0, y: 0, w: 400, h: 400 },
    { id: 'pn_b', x: 500, y: 0, w: 400, h: 400 },
  ];

  /** Placed into pn_a, then dragged onto pn_b. A drag keeps the old panelId. */
  const moved = sticker({ x: 550, y: 100, w: 200, h: 200, panelId: 'pn_a' });

  it('grows where it is now, in one whole step, instead of Bigger closing', () => {
    const patch = sizePatch(moved, 1, PANELS, PAGE_SIZES.tall);
    // Measured against pn_a this press had no room at all and came back null.
    expect(patch).toEqual({ x: 525, y: 75, w: 250, h: 250 });
    expect(patch.x + patch.w / 2).toBe(650); // the centre has not moved
    expect(patch.y + patch.h / 2).toBe(200);
  });

  it('shrinks where it is now, instead of jumping back to the old panel', () => {
    const patch = sizePatch(moved, -1, PANELS, PAGE_SIZES.tall);
    expect(patch).toEqual({ x: 570, y: 120, w: 160, h: 160 });
    expect(patch.x).toBeGreaterThanOrEqual(500); // still over pn_b
    expect(patch.x + patch.w / 2).toBe(650);
  });

  it('still keeps a sticker that sat inside its panel inside it', () => {
    const home = sticker({ x: 50, y: 50, w: 300, h: 300, panelId: 'pn_a' });
    const patch = sizePatch(home, 1, PANELS, PAGE_SIZES.tall);
    expect(patch).toEqual({ x: 13, y: 13, w: 375, h: 375 });
    expect(patch.x + patch.w).toBeLessThanOrEqual(400); // pn_a's right edge
    expect(patch.y + patch.h).toBeLessThanOrEqual(400);
  });
});

describe('a sticker left hanging over an edge', () => {
  const PANELS = [{ id: 'pn_1', x: 100, y: 100, w: 600, h: 600 }];

  /**
   * Deliberately half over the panel's left edge, at x 40: its centre is at
   * 140, so scaling about the centre may leave it outside the panel.
   */
  const over = sticker({ x: 40, y: 300, w: 200, h: 200 });

  it('shrinks about its centre, and is not tucked into the panel', () => {
    const patch = sizePatch(over, -1, PANELS, PAGE_SIZES.tall);
    expect(patch).toEqual({ x: 60, y: 320, w: 160, h: 160 });
    expect(patch.x + patch.w / 2).toBe(140); // centre kept, still over the edge
    expect(patch.x).toBeLessThan(100);
  });

  it('grows about its centre too, past the frame it was already over', () => {
    const patch = sizePatch(over, 1, PANELS, PAGE_SIZES.tall);
    expect(patch).toEqual({ x: 15, y: 275, w: 250, h: 250 });
    expect(patch.x + patch.w / 2).toBe(140);
  });

  it('is still held to the smallest size while it hangs over', () => {
    const tiny = sticker({ x: 40, y: 300, w: 40, h: 40 });
    expect(sizePatch(tiny, -1, PANELS, PAGE_SIZES.tall)).toBeNull();
  });
});

describe('the smallest size', () => {
  it('never goes below 40 page units, and the last press lands exactly on it', () => {
    const { object } = shrinkUntilStuck(sticker({ w: 200, h: 200 }));
    expect(Math.min(object.w, object.h)).toBe(STICKER_MIN_SIDE);
    expect(STICKER_MIN_SIDE).toBe(40);
    expect(sizePatch(object, -1, PANEL)).toBeNull();
  });

  it('closes Smaller on a sticker already at, or under, the smallest size', () => {
    expect(sizePatch(sticker({ w: 40, h: 40 }), -1, PANEL)).toBeNull();
    expect(sizePatch(sticker({ w: 30, h: 30 }), -1, PANEL)).toBeNull();
    expect(sizePatch(sticker({ w: 200, h: 40 }), -1, PANEL)).toBeNull();
    // ...but a little one can still grow.
    // The centre of a 40x40 at (300, 300) is (320, 320), so it is still 320.
    expect(sizePatch(sticker({ w: 40, h: 40 }), 1, PANEL)).toEqual({ x: 295, y: 295, w: 50, h: 50 });
  });

  it('keeps a long thin sticker above 40 on its short side, not just one side', () => {
    const thin = sticker({ x: 400, y: 450, w: 400, h: 50 });
    const one = { ...thin, ...sizePatch(thin, -1, PANEL) };
    expect(one.h).toBe(STICKER_MIN_SIDE);
    expect(one.w).toBe(320); // 400 * 0.8, the whole step: 50 * 0.8 = 40 exactly
    expect(sizePatch(one, -1, PANEL)).toBeNull();
  });
});

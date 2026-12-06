import { describe, it, expect } from 'vitest';
import { LIMITS } from '../../src/format/comic.js';
import { fromBox } from '../../src/packages/drawing/geometry.js';
import {
  ERASER_SIZES, eraserRadius, pageStrokes, planErase, planStroke, pointCount, topmostDrawing, unturn,
} from '../../src/packages/drawing/session.js';

const INK = { color: '#000000', width: 4, points: [100, 100, 200, 100] };

/**
 * A closed stroke with a fill on it, in the drawing's own 0..1000 frame:
 * page 210..250 by 102..106, so a rub at the left of the drawing misses it.
 */
const SQUARE = {
  color: '#000000',
  width: 4,
  points: [600, 600, 800, 600, 800, 800, 600, 800, 600, 600],
  fill: '#00c853',
};

/** A drawing object as the comic stores it. */
function drawing(props = {}) {
  return {
    id: 'obj_1',
    type: 'drawing',
    x: 90,
    y: 90,
    w: 200,
    h: 20,
    rotation: 0,
    flipX: false,
    flipY: false,
    locked: false,
    panelId: null,
    strokes: [{ color: '#000000', width: 4, points: [50, 250, 550, 250] }],
    ...props,
  };
}

describe('pageStrokes', () => {
  it('unpacks a saved drawing into page units', () => {
    const out = pageStrokes(drawing());
    expect(out[0].points).toEqual([100, 95, 200, 95]);
  });

  it('has nothing for an object without strokes', () => {
    expect(pageStrokes(null)).toEqual([]);
    expect(pageStrokes({ strokes: null })).toEqual([]);
  });
});

describe('pointCount', () => {
  it('counts points, not numbers', () => {
    expect(pointCount([INK, { color: '#000000', width: 4, points: [1, 1, 2, 2, 3, 3] }])).toBe(5);
  });
});

describe('planStroke', () => {
  it('makes a box and box points for the first stroke of a drawing', () => {
    const plan = planStroke(null, INK);
    expect(plan.ok).toBe(true);
    // width 4: pad is 2 + 4 = 6 around 100..200 by 100..100.
    expect(plan.box).toEqual({ x: 94, y: 94, w: 112, h: 20 });
    expect(plan.strokes[0].points).toEqual([53.6, 300, 946.4, 300]);
    expect(plan.strokes[0].color).toBe('#000000');
    expect(plan.strokes[0].width).toBe(4);
  });

  it('adds to an existing drawing without moving its ink', () => {
    const before = pageStrokes(drawing());
    const plan = planStroke(drawing(), INK);
    expect(plan.ok).toBe(true);
    const after = fromBox(plan.strokes, plan.box);
    expect(after).toHaveLength(2);
    // The old stroke is where it was, to a fraction of a unit.
    after[0].points.forEach((value, i) => expect(value).toBeCloseTo(before[0].points[i], 0));
    after[1].points.forEach((value, i) => expect(value).toBeCloseTo(INK.points[i], 0));
  });

  it('grows the box to hold the new stroke', () => {
    const plan = planStroke(drawing(), { color: '#000000', width: 4, points: [300, 300, 400, 400] });
    expect(plan.box.x).toBe(94);
    expect(plan.box.y).toBe(89);
    expect(plan.box.x + plan.box.w).toBeGreaterThan(400);
    expect(plan.box.y + plan.box.h).toBeGreaterThan(400);
  });

  it('refuses more than the format allows of strokes', () => {
    const full = drawing({ strokes: Array.from({ length: LIMITS.maxStrokesPerDrawing }, () => ({ color: '#000000', width: 4, points: [1, 1, 2, 2] })) });
    const plan = planStroke(full, INK);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toContain('Done');
  });

  it('refuses more than the format allows of points', () => {
    const many = [];
    const perStroke = new Array((LIMITS.maxPointsPerDrawing + 20) * 2).fill(1);
    many.push({ color: '#000000', width: 4, points: perStroke.map((_, i) => i) });
    const plan = planStroke(drawing({ strokes: many }), INK);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toContain('full');
  });

  it('mirrors the very first stroke about the drawing area, not itself', () => {
    // 100..200 on a page whose middle is 500 comes back at 900..800. Mirrored
    // about its own box instead, the copy would land back on the stroke.
    const plan = planStroke(null, INK, { mirror: true, centre: 500 });
    expect(plan.ok).toBe(true);
    expect(plan.strokes).toHaveLength(2);
    const page = fromBox(plan.strokes, plan.box);
    expect(page[0].points[0]).toBeCloseTo(100, 0);
    expect(page[1].points[0]).toBeCloseTo(900, 0);
    expect(page[1].points[2]).toBeCloseTo(800, 0);
    expect(page[1].points[1]).toBeCloseTo(100, 0);
  });

  it('falls back to the middle of the page when no centre is given', () => {
    const plan = planStroke(null, INK, { mirror: true });
    const page = fromBox(plan.strokes, plan.box);
    expect(page[1].points[0]).toBeCloseTo(900, 0);
  });

  it('keeps mirroring about the drawing box once there is one', () => {
    // The drawing sits at x 90, 200 wide, so its axis is 190 whatever the
    // page centre says: the axis never jumps between strokes.
    const plan = planStroke(drawing(), INK, { mirror: true, centre: 5000 });
    const page = fromBox(plan.strokes, plan.box);
    const copy = page[page.length - 1].points;
    expect(copy[0]).toBeCloseTo(280, 0);
    expect(copy[2]).toBeCloseTo(180, 0);
  });

  it('keeps the fill of a stroke it is given', () => {
    const plan = planStroke(drawing(), { ...SQUARE, fill: '#00c853' });
    expect(plan.ok).toBe(true);
    expect(plan.strokes[plan.strokes.length - 1].fill).toBe('#00c853');
  });

  it('keeps the fill of the strokes already on the drawing', () => {
    // Ink on the page keeps its fill when another line joins it.
    const plan = planStroke(drawing({ strokes: [SQUARE] }), INK);
    expect(plan.ok).toBe(true);
    expect(plan.strokes[0].fill).toBe('#00c853');
  });
});

describe('planErase', () => {
  it('reports no change when the eraser misses', () => {
    expect(planErase(drawing(), [1000, 1000], 10)).toEqual({ changed: false });
  });

  it('removes the strokes it touches and keeps the rest', () => {
    const object = drawing({
      strokes: [
        { color: '#000000', width: 4, points: [50, 250, 550, 250] },
        { color: '#e53935', width: 4, points: [900, 900, 950, 950] },
      ],
    });
    const plan = planErase(object, [100, 95], 6);
    expect(plan.changed).toBe(true);
    expect(plan.empty).toBe(false);
    expect(plan.removed).toBe(1);
    expect(plan.strokes).toHaveLength(1);
    expect(plan.strokes[0].color).toBe('#e53935');
    // The one that is left has not moved.
    const back = fromBox(plan.strokes, plan.box);
    expect(back[0].points[0]).toBeCloseTo(270, 0);
    expect(back[0].points[1]).toBeCloseTo(108, 0);
  });

  it('says the drawing is empty when nothing is left', () => {
    const plan = planErase(drawing(), [100, 95], 6);
    expect(plan).toEqual({ changed: true, empty: true, removed: 1 });
  });

  it('keeps the fill of the strokes it does not touch', () => {
    // Rubbing out one line leaves the filled square exactly as it was.
    const object = drawing({
      strokes: [SQUARE, { color: '#e53935', width: 4, points: [50, 250, 550, 250] }],
    });
    const plan = planErase(object, [100, 95], 6);
    expect(plan.changed).toBe(true);
    expect(plan.removed).toBe(1);
    expect(plan.strokes).toHaveLength(1);
    expect(plan.strokes[0].fill).toBe('#00c853');
    expect(plan.strokes[0].points).toHaveLength(SQUARE.points.length);
  });
});

describe('eraser sizes', () => {
  it('offers small, medium and large in page units', () => {
    expect(ERASER_SIZES).toEqual({ S: 12, M: 24, L: 48 });
    expect(eraserRadius('S')).toBe(12);
    expect(eraserRadius('M')).toBe(24);
    expect(eraserRadius('L')).toBe(48);
    expect(eraserRadius('nonsense')).toBe(ERASER_SIZES.M);
    expect(eraserRadius(30)).toBe(30);
  });

  it('a large rub takes out a stroke 40 units away, a small one does not', () => {
    const object = drawing();
    // The stroke's page line is y 95, x 100 to 200; the rub is 40 below it.
    const rub = [150, 135];
    const big = planErase(object, rub, ERASER_SIZES.L);
    expect(big.changed).toBe(true);
    expect(big.removed).toBe(1);
    const small = planErase(object, rub, ERASER_SIZES.S);
    expect(small).toEqual({ changed: false });
    // The size name is accepted where a radius is.
    expect(planErase(object, rub, 'L').removed).toBe(1);
    expect(planErase(object, rub, 'S')).toEqual({ changed: false });
  });
});

describe('topmostDrawing', () => {
  const lower = drawing({ id: 'obj_low' });
  const upper = drawing({ id: 'obj_high' });
  const page = { objects: [lower, { id: 'obj_bubble', type: 'bubble' }, upper] };

  it('picks the drawing nearest the top of the page', () => {
    expect(topmostDrawing(page, [100, 95], 6).id).toBe('obj_high');
  });

  it('picks nothing when the rub misses every drawing', () => {
    expect(topmostDrawing(page, [600, 600], 6)).toBeNull();
    expect(topmostDrawing(null, [0, 0], 6)).toBeNull();
  });
});

describe('erasing turned and flipped drawings', () => {
  /** Where a 0 to 1000 point of an object lands on the page (Fabric origin left/top). */
  function toPage(object, px, py) {
    let lx = (px * object.w) / 1000;
    let ly = (py * object.h) / 1000;
    if (object.flipX) lx = object.w - lx;
    if (object.flipY) ly = object.h - ly;
    const a = ((object.rotation || 0) * Math.PI) / 180;
    return { x: object.x + lx * Math.cos(a) - ly * Math.sin(a), y: object.y + lx * Math.sin(a) + ly * Math.cos(a) };
  }
  const base = {
    type: 'drawing',
    x: 100,
    y: 100,
    w: 200,
    h: 100,
    strokes: [
      { color: '#000000', width: 4, points: [100, 500, 300, 500] },
      { color: '#000000', width: 4, points: [700, 200, 900, 800] },
    ],
  };

  for (const extra of [{ rotation: 90 }, { flipX: true }, { flipY: true, rotation: 30 }, { flipX: true, flipY: true, rotation: -45 }]) {
    it(`rubs the line the child sees, and keeps the rest still (${JSON.stringify(extra)})`, () => {
      const object = { ...base, ...extra };
      const a = toPage(object, 200, 400);
      const b = toPage(object, 200, 600);
      const plan = planErase(object, [a.x, a.y, b.x, b.y], 3);
      expect(plan.changed).toBe(true);
      expect(plan.removed).toBe(1);
      const after = { ...object, ...plan.box, strokes: plan.strokes };
      const keptStart = toPage(object, 700, 200);
      const nowStart = toPage(after, plan.strokes[0].points[0], plan.strokes[0].points[1]);
      expect(nowStart.x).toBeCloseTo(keptStart.x, 0);
      expect(nowStart.y).toBeCloseTo(keptStart.y, 0);
    });
  }

  it('unturn leaves an unturned drawing alone', () => {
    const pts = [1, 2, 3, 4];
    expect(unturn(base, pts)).toBe(pts);
  });

  it('skips locked drawings when looking for the topmost one', () => {
    const a = { ...base, id: 'a' };
    const b = { ...base, id: 'b', locked: true };
    expect(topmostDrawing({ objects: [a, b] }, [120, 150, 140, 150], 5)).toBe(a);
  });
});

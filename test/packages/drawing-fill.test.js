/**
 * Fill and mirror for the drawing tool (wave 18, piece 18).
 *
 * Fill only works inside a stroke whose ends meet, the way the format decides
 * it (src/format/look.js, closeDistance 20). Mirror stores a second stroke in
 * the same one-undo plan, so both strokes arrive together and the point limit
 * is counted for both.
 */
import { describe, it, expect } from 'vitest';
import { LIMITS, createComic, createObject, validateComic } from '../../src/format/comic.js';
import { closeStroke, isClosed, planFill, strokeUnder } from '../../src/packages/drawing/fill.js';
import { fromBox } from '../../src/packages/drawing/geometry.js';
import { mirrorStroke } from '../../src/packages/drawing/symmetry.js';
import { planErase, planStroke, pointCount } from '../../src/packages/drawing/session.js';

/** A square whose last point stops 200 units short of its first: open. */
const OPEN = [100, 100, 300, 100, 300, 300, 100, 300];
/** The same square, closed by hand. */
const SQUARE = [100, 100, 300, 100, 300, 300, 100, 300, 100, 100];

/** A five point star as a stroke list, centre (500, 500), ends on its start. */
function starPoints() {
  const out = [];
  for (let i = 0; i <= 10; i += 1) {
    const r = i % 2 === 0 ? 400 : 160;
    const a = (-90 + i * 36) * (Math.PI / 180);
    out.push(Math.round((500 + Math.cos(a) * r) * 10) / 10, Math.round((500 + Math.sin(a) * r) * 10) / 10);
  }
  return out;
}
const STAR = starPoints();

/** A drawing object whose page units are its own 0 to 1000 units. */
function unitDrawing(strokes = []) {
  return {
    id: 'obj_1',
    type: 'drawing',
    x: 0,
    y: 0,
    w: 1000,
    h: 1000,
    rotation: 0,
    flipX: false,
    flipY: false,
    locked: false,
    panelId: null,
    strokes,
  };
}
const ink = (points) => ({ color: '#000000', width: 4, points });

describe('isClosed', () => {
  it('says no to a stroke whose ends do not meet', () => {
    expect(isClosed(OPEN)).toBe(false);
  });

  it('says yes to a closed list and to a gap under 20 units', () => {
    expect(isClosed(SQUARE)).toBe(true);
    expect(isClosed([100, 100, 300, 100, 300, 300, 110, 100])).toBe(true);
    expect(isClosed([100, 100, 300, 100, 300, 300, 140, 100])).toBe(false);
    expect(isClosed([1, 2, 3])).toBe(false);
  });

  it('takes its own tolerance', () => {
    expect(isClosed([100, 100, 300, 100, 300, 300, 140, 100], 60)).toBe(true);
  });

  it('leaves a closed stroke alone and closes an open one at its first point', () => {
    expect(closeStroke(SQUARE)).toEqual(SQUARE);
    const closed = closeStroke(OPEN);
    expect(isClosed(closed)).toBe(true);
    expect(closed.slice(-2)).toEqual([100, 100]);
    expect(closed).toHaveLength(OPEN.length + 2);
  });

  it('closes a stroke that is only within the tolerance exactly, gap and all', () => {
    // 15 units short still counts as closed, but the gap is real: once the
    // drawing's box shrinks, renormalising the points can stretch it past 20.
    const nearly = [100, 100, 300, 100, 300, 300, 100, 115];
    expect(isClosed(nearly)).toBe(true);
    const closed = closeStroke(nearly);
    expect(closed).toHaveLength(nearly.length + 2);
    expect(closed.slice(-2)).toEqual([nearly[0], nearly[1]]);
  });
});

/** A square whose ends never meet: 3 points, 200 units short. */
const OPEN_LINE = [100, 100, 300, 100, 300, 300];

describe('strokeUnder', () => {
  it('finds a closed stroke under the point', () => {
    expect(strokeUnder(unitDrawing([ink(STAR)]), { x: 500, y: 500 })).toBe(0);
  });

  it('has nothing for a point outside the star', () => {
    expect(strokeUnder(unitDrawing([ink(STAR)]), { x: 980, y: 980 })).toBe(-1);
  });

  it('skips an open stroke and picks the stroke on top', () => {
    const open = unitDrawing([ink(OPEN_LINE)]);
    expect(strokeUnder(open, { x: 200, y: 200 })).toBe(-1);
    const two = unitDrawing([ink(STAR), ink(SQUARE)]);
    expect(strokeUnder(two, { x: 200, y: 200 })).toBe(1);
  });

  it('decides "closed" the way planFill does on a big drawing', () => {
    // A 15 unit gap in the stroke's own box is inside the format's tolerance,
    // but 4 times that on this 4000 unit page. The tap must still fill.
    const object = { ...unitDrawing([ink([100, 100, 900, 100, 900, 900, 100, 900, 115, 100])]), w: 4000, h: 4000 };
    expect(planFill(object, 0, '#e53935').ok).toBe(true);
    expect(strokeUnder(object, { x: 2000, y: 2000 })).toBe(0);
  });

  it('refuses a stroke planFill refuses on a small drawing', () => {
    // A 40 unit gap in the box is outside the tolerance, but only 4 units on
    // this 100 unit page: the two must agree that the shape is not closed.
    const object = { ...unitDrawing([ink([100, 100, 900, 100, 900, 900, 100, 900, 140, 100])]), w: 100, h: 100 };
    expect(planFill(object, 0, '#e53935').ok).toBe(false);
    expect(strokeUnder(object, { x: 50, y: 50 })).toBe(-1);
  });
});

describe('planFill', () => {
  it('refuses an open stroke', () => {
    const plan = planFill(unitDrawing([ink(OPEN)]), 0, '#e53935');
    expect(plan.ok).toBe(false);
    expect(plan.reason).toBeTruthy();
  });

  it('fills a closed star in one patch and keeps the box alone', () => {
    const object = unitDrawing([ink(STAR)]);
    const plan = planFill(object, 0, '#e53935');
    expect(plan.ok).toBe(true);
    expect(plan.patch.strokes).toHaveLength(1);
    expect(plan.patch.strokes[0].fill).toBe('#e53935');
    expect(plan.patch.strokes[0].points).toEqual(STAR);
    expect(plan.patch).not.toHaveProperty('x');
    // A fill never touches the ink, so the bytes it adds are the colour only.
    expect(object.strokes[0].fill).toBeUndefined();
  });

  it('refuses a stroke that is not there', () => {
    expect(planFill(unitDrawing([ink(STAR)]), 3, '#e53935').ok).toBe(false);
    expect(planFill(null, 0, '#e53935').ok).toBe(false);
  });

  it('makes a comic the format 4 validator accepts', () => {
    const comic = createComic('Fill');
    const object = createObject('drawing', { x: 10, y: 10, w: 200, h: 100, strokes: [ink(STAR)] });
    comic.pages[0].objects.push(object);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
    const plan = planFill(object, 0, '#e53935');
    expect(plan.ok).toBe(true);
    Object.assign(object, plan.patch);
    expect(object.strokes[0].fill).toBe('#e53935');
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('fills a nearly closed stroke exactly closed, so a smaller box cannot reopen it', () => {
    const comic = createComic('Fill');
    // A scribble whose ends stop 15 units short, and a stroke far away, in
    // the same drawing: rubbing the far stroke out shrinks the box.
    const object = createObject('drawing', {
      x: 0,
      y: 0,
      w: 1000,
      h: 1000,
      strokes: [ink([100, 100, 300, 100, 300, 300, 100, 115]), ink([850, 850, 950, 950])],
    });
    comic.pages[0].objects.push(object);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });

    const filled = planFill(object, 0, '#e53935');
    expect(filled.ok).toBe(true);
    expect(filled.patch.strokes[0].points.slice(-2)).toEqual([100, 100]);
    Object.assign(object, filled.patch);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });

    // One more stroke, then rub it out: the box is remade twice and every
    // point, the filled shape's included, is renormalised with it.
    const added = planStroke(object, ink([700, 700, 780, 780]));
    expect(added.ok).toBe(true);
    Object.assign(object, { x: added.box.x, y: added.box.y, w: added.box.w, h: added.box.h, strokes: added.strokes });
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
    for (const stroke of object.strokes) if (stroke.fill) expect(isClosed(stroke.points)).toBe(true);

    const page = fromBox(object.strokes, object);
    const spots = page[2].points;
    const erased = planErase(object, [(spots[0] + spots[2]) / 2, (spots[1] + spots[3]) / 2], 24);
    expect(erased.changed).toBe(true);
    expect(erased.empty).toBe(false);
    Object.assign(object, { x: erased.box.x, y: erased.box.y, w: erased.box.w, h: erased.box.h, strokes: erased.strokes });
    expect(object.strokes).toHaveLength(2);
    expect(object.strokes[0].fill).toBe('#e53935');
    expect(isClosed(object.strokes[0].points)).toBe(true);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });

  it('refuses a fill whose closing point would pass the point budget', () => {
    const budget = LIMITS.maxPointsPerDrawing;
    // The nearly closed square holds 4 points; the long line fills the rest.
    const object = unitDrawing([
      ink([100, 100, 300, 100, 300, 300, 100, 115]),
      ink(new Array((budget - 4) * 2).fill(9)),
    ]);
    expect(pointCount(object.strokes)).toBe(budget);
    const plan = planFill(object, 0, '#e53935');
    expect(plan.ok).toBe(false);
    expect(plan.reason).toContain('full');
  });
});

describe('mirrorStroke', () => {
  it('turns x into 1000 minus x and keeps y', () => {
    const out = mirrorStroke({ color: '#111111', width: 6, points: [100, 200, 300, 400] });
    expect(out.points).toEqual([900, 200, 700, 400]);
    expect(out.color).toBe('#111111');
    expect(out.width).toBe(6);
  });

  it('keeps a fill on the mirrored copy', () => {
    const out = mirrorStroke({ color: '#111111', width: 4, points: [100, 0, 0, 100], fill: '#00b0ff' });
    expect(out.points).toEqual([900, 0, 1000, 100]);
    expect(out.fill).toBe('#00b0ff');
  });
});

describe('planStroke with mirror', () => {
  it('adds the stroke and its mirror in one plan', () => {
    const object = unitDrawing();
    const stroke = ink([100, 100, 200, 100]);
    const plan = planStroke(object, stroke, { mirror: true });
    expect(plan.ok).toBe(true);
    expect(plan.strokes).toHaveLength(2);
    const page = fromBox(plan.strokes, plan.box);
    // The object's box centre is x 500, so 100 lands on 900.
    expect(page[0].points[0]).toBeCloseTo(100, 0);
    expect(page[1].points[0]).toBeCloseTo(900, 0);
    expect(page[1].points[2]).toBeCloseTo(800, 0);
    expect(page[1].points[1]).toBeCloseTo(100, 0);
  });

  it('adds no mirror when the tool does not ask for one', () => {
    const plan = planStroke(unitDrawing(), ink([100, 100, 200, 100]));
    expect(plan.strokes).toHaveLength(1);
  });

  it('counts both strokes against the point limit and refuses at it', () => {
    const budget = LIMITS.maxPointsPerDrawing - 20;
    const fat = new Array(budget * 2).fill(1);
    const object = unitDrawing([ink(fat)]);
    // 6 points: (100,100) (200,100) (200,200) (300,200) (300,300) (100,100).
    const ink6 = ink([100, 100, 200, 100, 200, 200, 300, 200, 300, 300, 100, 100]);
    expect(pointCount([ink6])).toBe(6);
    const fits = planStroke(object, ink6, { mirror: true });
    expect(fits.ok).toBe(true);
    expect(fits.strokes).toHaveLength(3); // the old stroke plus the pair
    expect(pointCount(fits.strokes)).toBe(budget + 12);

    const tight = planStroke(unitDrawing([ink(new Array((budget + 10) * 2).fill(1))]), ink6, { mirror: true });
    expect(tight.ok).toBe(false);
    expect(tight.reason).toContain('full');
    expect(budget + 10 + 12).toBeGreaterThan(LIMITS.maxPointsPerDrawing);
  });
});

/**
 * roundBox on its own: the plain-page rule is main's, and the cell rule only
 * comes out when a cell asks for it (review fix 5).
 *
 * The "floor the shorter side" rule that keeps a box inside its new cell leaked
 * into roundBox itself, so an ordinary full-comic Change moved thin objects:
 * 1000 x 1.16 came back 948.3 x 1.1 where main gave 1000 x 1.2, and 200 x 1.05
 * came back 190.5 x 1.0 where main gave 200 x 1.1. The rule now lives behind
 * `roundBox(box, { inward: true })`, which only a box that must stay inside a
 * cell asks for (fit.js's cap, reflow.js's cells, and convert.js's last-resort
 * shrink). A whole Change of a plain page is compared against main's rule in
 * shapes-round-box-plain-page.test.js.
 */
import { describe, expect, it } from 'vitest';
import { roundBox } from '../../src/packages/shapes/bounds.js';

/**
 * main's roundBox, copied from origin/main (src/packages/shapes/bounds.js):
 * one decimal, never below 0.1, and a rounding that would distort the shape by
 * more than 1% takes the height from the rounded width.
 * @param {{ x?: number, y?: number, w: number, h: number }} box
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function mainRoundBox(box) {
  const MIN = 0.1;
  const round1 = (v) => Math.round(v * 10) / 10;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const x = round1(num(box.x));
  const y = round1(num(box.y));
  const w = Math.max(MIN, round1(num(box.w)));
  let h = Math.max(MIN, round1(num(box.h)));
  const rawW = Math.abs(num(box.w));
  const rawH = Math.abs(num(box.h));
  if (rawW > 0 && rawH > 0 && h > 0) {
    const before = rawW / rawH;
    if (Math.abs(w / h / before - 1) > 0.01) {
      h = round1((w * rawH) / rawW);
      if (!(h >= MIN)) h = MIN;
    }
  }
  return { x, y, w, h };
}

describe('roundBox without a cell', () => {
  it("gives the review's thin boxes main's sizes", () => {
    // The four examples of the finding: the new rule changed these on a plain
    // page, where nothing needs them to stay inside a cell.
    const examples = [
      [{ w: 1000, h: 1.16 }, { w: 1000, h: 1.2 }],
      [{ w: 200, h: 1.05 }, { w: 200, h: 1.1 }],
      [{ w: 1000, h: 0.54 }, { w: 1000, h: 0.5 }],
      [{ w: 0.54, h: 1000 }, { w: 0.5, h: 925.9 }],
    ];
    for (const [box, expected] of examples) {
      expect(roundBox({ x: 0, y: 0, ...box }), `${box.w} x ${box.h}`)
        .toEqual({ x: 0, y: 0, ...expected });
    }
  });

  it("matches main for a sweep of thin, flat and ordinary boxes", () => {
    const widths = [0.04, 0.54, 1, 1.16, 3, 40.04, 200, 777.7, 1000];
    const heights = [0.04, 0.54, 1.05, 1.16, 1.5, 2, 45.45, 300, 1000];
    for (const w of widths) {
      for (const h of heights) {
        for (const [x, y] of [[0, 0], [-0.06, 12.34], [37.77, -2.24]]) {
          const box = { x, y, w, h };
          expect(roundBox(box), `${w} x ${h} at ${x},${y}`).toEqual(mainRoundBox(box));
        }
      }
    }
  });

  it('rounds inward only when a cell asks for it', () => {
    // The same four boxes in a cell: the shorter side is floored and the longer
    // side is taken from the floored one, so the shape is kept as closely as
    // the tenth grid can hold it -- but the box is NOT always smaller: the
    // longer side rounds to the nearest tenth (it can gain half a tenth), and a
    // side under the 0.1 minimum is raised to it, which grows the box a lot.
    expect(roundBox({ x: 0, y: 0, w: 1000, h: 1.16 }, { inward: true }))
      .toEqual({ x: 0, y: 0, w: 948.3, h: 1.1 });
    expect(roundBox({ x: 0, y: 0, w: 200, h: 1.05 }, { inward: true }))
      .toEqual({ x: 0, y: 0, w: 190.5, h: 1 });
    // A side under a page unit gets the same treatment, so a flat box and the
    // tower of the same two sides are transposes (the Opus nit).
    const flat = roundBox({ x: 0, y: 0, w: 1000, h: 0.54 }, { inward: true });
    const tower = roundBox({ x: 0, y: 0, w: 0.54, h: 1000 }, { inward: true });
    expect([flat.w, flat.h]).toEqual([tower.h, tower.w]);
    expect([flat.w, flat.h]).toEqual([925.9, 0.5]);
  });

  it('can grow a box, which the comment on roundBox used to say it could not', () => {
    // That comment promised inward rounding "can only make the box smaller".
    // It cannot promise that: the long side is rounded to the nearest tenth, so
    // it can land half a tenth above the exact proportional size, and a side
    // under the 0.1 minimum is raised to it, which grows the box a lot.
    // (convert.js's nudgeInside is what keeps such a box inside its cell after.)
    expect(roundBox({ x: 0, y: 0, w: 2.06, h: 1.4 }, { inward: true }))
      .toEqual({ x: 0, y: 0, w: 2.1, h: 1.4 });
    const grown = roundBox({ x: 0, y: 0, w: 1000, h: 0.04 }, { inward: true });
    expect([grown.w, grown.h]).toEqual([2500, 0.1]);
    // What it does keep: the shape, as closely as the tenth grid can hold it --
    // the short side is the one that is floored, never the long one.
    expect(roundBox({ x: 0, y: 0, w: 1000, h: 1.44 }, { inward: true }))
      .toEqual({ x: 0, y: 0, w: 972.2, h: 1.4 });
  });
});

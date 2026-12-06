import { describe, it, expect } from 'vitest';
import {
  segmentsDistance,
  bounds,
  ellipsePoints,
  fromBox,
  linePoints,
  rectPoints,
  segmentDistance,
  simplify,
  strokesHit,
  toBox,
} from '../../src/packages/drawing/geometry.js';

/** @param {number[]} flat */
function pairs(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

describe('simplify', () => {
  it('keeps the first and last point', () => {
    const line = [0, 0, 10, 0, 20, 0, 30, 0, 40, 0];
    expect(simplify(line, 1.5)).toEqual([0, 0, 40, 0]);
  });

  it('keeps a corner that is further than the tolerance from the line', () => {
    const corner = simplify([0, 0, 50, 50, 100, 0], 1.5);
    expect(corner).toEqual([0, 0, 50, 50, 100, 0]);
  });

  it('drops points closer than 1 unit to the previous one', () => {
    const out = simplify([0, 0, 0.2, 0.2, 0.3, 0, 10, 5, 20, 0], 0);
    expect(pairs(out)).toEqual([
      [0, 0],
      [10, 5],
      [20, 0],
    ]);
  });

  it('is happy with a dot and with two points', () => {
    expect(simplify([5, 5], 1.5)).toEqual([5, 5]);
    expect(simplify([5, 5, 9, 9], 1.5)).toEqual([5, 5, 9, 9]);
    expect(simplify([], 1.5)).toEqual([]);
  });

  it('always ends at the point the child released the mouse', () => {
    const out = simplify([0, 0, 10, 0, 20, 0, 30, 0.2], 1.5);
    expect(out.slice(-2)).toEqual([30, 0.2]);
  });

  it('shrinks a long noisy scribble', () => {
    const noisy = [];
    for (let i = 0; i < 200; i += 1) noisy.push(i, Math.sin(i) * 0.2);
    const short = simplify(noisy, 1.5);
    expect(short.length).toBeLessThan(noisy.length);
    expect(short.slice(0, 2)).toEqual([0, 0]);
  });
});

describe('segmentDistance', () => {
  it('measures from a point to the nearest place on the segment', () => {
    expect(segmentDistance(5, 3, 0, 0, 10, 0)).toBeCloseTo(3);
    expect(segmentDistance(-4, 0, 0, 0, 10, 0)).toBeCloseTo(4);
    expect(segmentDistance(7, 4, 7, 4, 7, 4)).toBeCloseTo(0);
  });
});

describe('bounds', () => {
  it('grows the box by half the widest stroke plus 4', () => {
    const box = bounds([{ width: 10, points: [100, 200, 300, 400] }]);
    expect(box).toEqual({ x: 91, y: 191, w: 218, h: 218 });
  });

  it('is at least 20 by 20, so a dot is still easy to grab', () => {
    const box = bounds([{ width: 4, points: [500, 500] }]);
    expect(box.w).toBe(20);
    expect(box.h).toBe(20);
  });

  it('has no box when there are no points', () => {
    expect(bounds([])).toBeNull();
    expect(bounds([{ width: 4, points: [] }])).toBeNull();
  });
});

describe('toBox and fromBox', () => {
  const box = { x: 100, y: 50, w: 200, h: 400 };

  it('maps page units to 0..1000 across the box', () => {
    const out = toBox([{ color: '#000000', width: 4, points: [100, 50, 300, 450] }], box);
    expect(out[0].points).toEqual([0, 0, 1000, 1000]);
    expect(out[0].color).toBe('#000000');
    expect(out[0].width).toBe(4);
  });

  it('rounds to one decimal place', () => {
    const out = toBox([{ color: '#000000', width: 4, points: [100, 50, 100.1, 50.4] }], box);
    expect(out[0].points).toEqual([0, 0, 0.5, 1]);
  });

  it('comes back to the same page points', () => {
    const strokes = [{ color: '#e53935', width: 14, points: [120, 80, 260, 430, 190, 300] }];
    const back = fromBox(toBox(strokes, box), box);
    pairs(back[0].points).forEach(([x, y], i) => {
      expect(x).toBeCloseTo(pairs(strokes[0].points)[i][0], 0);
      expect(y).toBeCloseTo(pairs(strokes[0].points)[i][1], 0);
    });
  });

  it('survives a box with no width', () => {
    const out = toBox([{ color: '#000000', width: 4, points: [5, 5, 6, 6] }], { x: 5, y: 5, w: 0, h: 0 });
    expect(out[0].points).toEqual([0, 0, 1000, 1000]);
  });

  it('keeps the fill on a stroke, both ways', () => {
    const stroke = { color: '#000000', width: 4, points: [100, 50, 300, 450, 100, 50], fill: '#00c853' };
    const inBox = toBox([stroke], box);
    expect(inBox[0].fill).toBe('#00c853');
    expect(fromBox(inBox, box)[0].fill).toBe('#00c853');
  });

  it('keeps any other field the tool puts on a stroke', () => {
    const stroke = { color: '#000000', width: 4, points: [100, 50, 300, 450], dash: 'rough' };
    expect(toBox([stroke], box)[0].dash).toBe('rough');
    expect(fromBox([stroke], box)[0].dash).toBe('rough');
  });

  it('never invents a fill on a stroke that has none', () => {
    const out = toBox([{ color: '#000000', width: 4, points: [100, 50, 300, 450] }], box);
    expect('fill' in out[0]).toBe(false);
    expect('fill' in fromBox(out, box)[0]).toBe(false);
  });
});

describe('shape points', () => {
  const a = { x: 10, y: 20 };
  const b = { x: 110, y: 70 };

  it('draws a line as two points', () => {
    expect(linePoints(a, b)).toEqual([10, 20, 110, 70]);
  });

  it('closes a rectangle with 5 points', () => {
    const points = rectPoints(a, b);
    expect(points).toEqual([10, 20, 110, 20, 110, 70, 10, 70, 10, 20]);
    expect(pairs(points)[0]).toEqual(pairs(points)[4]);
  });

  it('closes an ellipse and fits it in the drag box', () => {
    const points = ellipsePoints(a, b);
    const list = pairs(points);
    expect(list).toHaveLength(33);
    expect(list[0]).toEqual(list[32]);
    const xs = list.map(([x]) => x);
    const ys = list.map(([, y]) => y);
    expect(Math.min(...xs)).toBeCloseTo(10, 1);
    expect(Math.max(...xs)).toBeCloseTo(110, 1);
    expect(Math.min(...ys)).toBeCloseTo(20, 1);
    expect(Math.max(...ys)).toBeCloseTo(70, 1);
  });

  it('takes a segment count for a rounder circle', () => {
    expect(pairs(ellipsePoints(a, b, 8))).toHaveLength(9);
  });
});

describe('strokesHit', () => {
  const strokes = [
    { color: '#000000', width: 4, points: [0, 0, 100, 0] },
    { color: '#000000', width: 20, points: [0, 200, 100, 200] },
    { color: '#000000', width: 4, points: [400, 400] },
  ];

  it('finds a stroke the eraser path crosses', () => {
    expect(strokesHit(strokes, [50, 0], 0)).toEqual([0]);
    expect(strokesHit(strokes, [10, 0, 90, 0], 0)).toEqual([0]);
  });

  it('counts half the stroke width as part of the stroke', () => {
    // 12 away from a 20 wide line, whose half width is 10, and no room to spare.
    expect(strokesHit(strokes, [50, 188], 0)).toEqual([]);
    expect(strokesHit(strokes, [50, 191], 0)).toEqual([1]);
    expect(strokesHit(strokes, [50, 182], 10)).toEqual([1]);
  });

  it('finds a dot', () => {
    expect(strokesHit(strokes, [404, 400], 2)).toEqual([2]);
    expect(strokesHit(strokes, [404, 400], 1)).toEqual([]);
  });

  it('finds nothing far away', () => {
    expect(strokesHit(strokes, [900, 900], 5)).toEqual([]);
  });
});

describe('segmentsDistance', () => {
  it('is 0 when two pieces cross', () => {
    expect(segmentsDistance(0, 0, 10, 10, 0, 10, 10, 0)).toBe(0);
  });
  it('measures the gap between pieces that do not cross', () => {
    expect(segmentsDistance(0, 0, 10, 0, 0, 5, 10, 5)).toBeCloseTo(5);
  });
  it('lets a quick rub catch a thin line it jumps across', () => {
    // The eraser's two points are far from the line; the piece between them crosses it.
    expect(strokesHit([{ width: 1, points: [50, 0, 50, 100] }], [0, 50, 100, 50], 2)).toEqual([0]);
  });
});

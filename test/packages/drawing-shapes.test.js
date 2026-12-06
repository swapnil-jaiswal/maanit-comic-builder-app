import { describe, it, expect } from 'vitest';
import {
  arrowPoints,
  heartPoints,
  polygonPoints,
  speedLines,
  starPoints,
  trianglePoints,
} from '../../src/packages/drawing/shapes.js';

/** @param {number[]} flat */
function pairs(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** @param {number[]} flat */
function pointCount(flat) {
  return flat.length / 2;
}

/** A closed shape repeats its first point as its last one. */
function isClosed(flat) {
  if (flat.length < 4) return false;
  return flat[0] === flat[flat.length - 2] && flat[1] === flat[flat.length - 1];
}

/**
 * Every point sits inside the drag box. round1 keeps one decimal, so a point
 * on an edge may come back up to 0.1 past it.
 */
function insideDrag(flat, a, b) {
  const minX = Math.min(a.x, b.x) - 0.1;
  const maxX = Math.max(a.x, b.x) + 0.1;
  const minY = Math.min(a.y, b.y) - 0.1;
  const maxY = Math.max(a.y, b.y) + 0.1;
  for (const [x, y] of pairs(flat)) {
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
  }
  return true;
}

/** @param {number[]} flat */
function insidePage(flat) {
  for (const [x, y] of pairs(flat)) {
    if (x < 0 || x > 1000 || y < 0 || y > 1000) return false;
  }
  return true;
}

const CORNERS = { x: 0, y: 0 };
const FAR = { x: 1000, y: 1000 };
const BACK = { x: 900, y: 100 };
const BACK_END = { x: 120, y: 860 };
const THIN = { x: 50, y: 400 };
const THIN_END = { x: 950, y: 520 };
const ODD = { x: 333, y: 177 };
const ODD_END = { x: 777, y: 999 };
const DRAGS = [
  [CORNERS, FAR],
  [BACK, BACK_END],
  [THIN, THIN_END],
  [ODD, ODD_END],
];

describe('starPoints', () => {
  it('is 10 points plus the closing one, and closed', () => {
    const star = starPoints({ x: 100, y: 100 }, { x: 500, y: 500 }, 5);
    expect(pointCount(star)).toBe(11);
    expect(isClosed(star)).toBe(true);
  });

  it('fills most of the drag box, tip up, without leaving it', () => {
    const star = starPoints({ x: 100, y: 100 }, { x: 500, y: 500 }, 5);
    const xs = pairs(star).map((p) => p[0]);
    const ys = pairs(star).map((p) => p[1]);
    // Its top tip is on the top edge; the other tips stop short of the sides.
    expect(Math.min(...ys)).toBeCloseTo(100, 0);
    expect(Math.min(...xs)).toBeGreaterThan(100);
    expect(Math.max(...xs)).toBeLessThan(500);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(400 * 0.85);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(400 * 0.85);
  });
});

describe('heartPoints', () => {
  it('is closed and no more than 70 points', () => {
    const heart = heartPoints({ x: 100, y: 100 }, { x: 500, y: 500 });
    expect(pointCount(heart)).toBeLessThanOrEqual(70);
    expect(isClosed(heart)).toBe(true);
  });

  it('has its tip at the bottom of the drag box', () => {
    const heart = heartPoints({ x: 100, y: 100 }, { x: 500, y: 500 });
    const ys = pairs(heart).map((p) => p[1]);
    expect(Math.max(...ys)).toBeCloseTo(500, 0);
  });
});

describe('polygonPoints', () => {
  it('6 sides gives 7 points, closed', () => {
    const hex = polygonPoints({ x: 100, y: 100 }, { x: 500, y: 500 }, 6);
    expect(pointCount(hex)).toBe(7);
    expect(isClosed(hex)).toBe(true);
  });

  it('5 sides gives 6 and 8 sides gives 9, both closed', () => {
    const five = polygonPoints({ x: 100, y: 100 }, { x: 500, y: 500 }, 5);
    const eight = polygonPoints({ x: 100, y: 100 }, { x: 500, y: 500 }, 8);
    expect(pointCount(five)).toBe(6);
    expect(pointCount(eight)).toBe(9);
    expect(isClosed(five)).toBe(true);
    expect(isClosed(eight)).toBe(true);
  });
});

describe('trianglePoints', () => {
  it('is 3 points plus the closing one', () => {
    const tri = trianglePoints({ x: 100, y: 100 }, { x: 500, y: 500 });
    expect(pointCount(tri)).toBe(4);
    expect(isClosed(tri)).toBe(true);
  });
});

/** The area inside a flat closed point list, by the shoelace rule. */
function area(flat) {
  const pts = pairs(flat);
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i += 1) sum += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  return Math.abs(sum) / 2;
}

describe('arrowPoints', () => {
  it('is one closed outline', () => {
    const arrow = arrowPoints({ x: 100, y: 300 }, { x: 700, y: 380 });
    expect(isClosed(arrow)).toBe(true);
    expect(pointCount(arrow)).toBeGreaterThanOrEqual(6);
  });

  it('keeps its thickness on a flat drag, so the arrow has area', () => {
    // Straight sideways: the drag box is 800 by 0, and a width taken from the
    // shorter side of that box would be zero. The drag's own length decides.
    const arrow = arrowPoints({ x: 100, y: 400 }, { x: 900, y: 400 });
    expect(isClosed(arrow)).toBe(true);
    expect(area(arrow)).toBeGreaterThan(1000);
    const ys = pairs(arrow).map(([, y]) => y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20);
  });

  it('keeps its thickness on a flat upward drag too', () => {
    const arrow = arrowPoints({ x: 400, y: 900 }, { x: 400, y: 100 });
    expect(area(arrow)).toBeGreaterThan(1000);
    const xs = pairs(arrow).map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(20);
  });
});

describe('every closed shape', () => {
  const shapes = {
    star: (a, b) => starPoints(a, b, 5),
    heart: heartPoints,
    arrow: arrowPoints,
    triangle: trianglePoints,
    polygon: (a, b) => polygonPoints(a, b, 6),
  };

  it('keeps every point inside the drag box', () => {
    for (const [name, make] of Object.entries(shapes)) {
      for (const [a, b] of DRAGS) {
        const points = make(a, b);
        expect(points.length, name).toBeGreaterThan(0);
        expect(insideDrag(points, a, b), `${name} ${JSON.stringify(a)}->${JSON.stringify(b)}`).toBe(true);
      }
    }
  });

  it('returns no points when the drag has no size', () => {
    for (const [name, make] of Object.entries(shapes)) {
      expect(make({ x: 300, y: 300 }, { x: 300, y: 300 }), name).toEqual([]);
    }
  });

  it('keeps one decimal place', () => {
    for (const [name, make] of Object.entries(shapes)) {
      for (const [a, b] of DRAGS) {
        for (const v of make(a, b)) expect(Number.isInteger(v * 10), name).toBe(true);
      }
    }
  });
});

describe('speedLines', () => {
  it('returns the number of lines asked for, each two points', () => {
    for (const count of [6, 7, 8, 10]) {
      const lines = speedLines({ x: 100, y: 100 }, { x: 900, y: 900 }, count);
      expect(lines).toHaveLength(count);
      for (const line of lines) expect(pointCount(line)).toBe(2);
    }
  });

  it('defaults to 8 lines and stays within 6 to 10', () => {
    expect(speedLines({ x: 100, y: 100 }, { x: 900, y: 900 })).toHaveLength(8);
    expect(speedLines({ x: 100, y: 100 }, { x: 900, y: 900 }, 2)).toHaveLength(6);
    expect(speedLines({ x: 100, y: 100 }, { x: 900, y: 900 }, 99)).toHaveLength(10);
  });

  it('stays inside the page and inside the drag box', () => {
    for (const [a, b] of DRAGS) {
      for (const line of speedLines(a, b, 8)) {
        expect(insidePage(line)).toBe(true);
        expect(insideDrag(line, a, b)).toBe(true);
      }
    }
  });

  it('fans out: every line starts and ends somewhere different', () => {
    const lines = speedLines({ x: 100, y: 100 }, { x: 900, y: 900 }, 8);
    const near = new Set(lines.map((line) => `${line[0]},${line[1]}`));
    const far = new Set(lines.map((line) => `${line[2]},${line[3]}`));
    expect(near.size).toBe(lines.length);
    expect(far.size).toBe(lines.length);
  });

  it('gives lines of different lengths, so the fan opens', () => {
    const lines = speedLines({ x: 100, y: 100 }, { x: 900, y: 900 }, 8);
    const lengths = lines.map((line) => Math.hypot(line[2] - line[0], line[3] - line[1]));
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(100);
  });

  it('returns no lines when the drag has no size', () => {
    expect(speedLines({ x: 300, y: 300 }, { x: 300, y: 300 }, 8)).toEqual([]);
  });
});

describe('speedLines on a straight drag', () => {
  const RIGHT = [{ x: 100, y: 100 }, { x: 900, y: 100 }];
  const DOWN = [{ x: 400, y: 100 }, { x: 400, y: 700 }];
  const LEN = 800;

  it('runs every line forward along a sideways drag', () => {
    const lines = speedLines(RIGHT[0], RIGHT[1], 8);
    expect(lines).toHaveLength(8);
    for (const line of lines) {
      // From its own start towards b: x grows, and the line has real length.
      expect(line[2]).toBeGreaterThan(line[0] + 50);
      expect(Math.hypot(line[2] - line[0], line[3] - line[1])).toBeGreaterThan(100);
    }
  });

  it('fans across a sideways drag instead of stacking on one line', () => {
    const lines = speedLines(RIGHT[0], RIGHT[1], 8);
    const near = new Set(lines.map((line) => `${line[0]},${line[1]}`));
    const far = new Set(lines.map((line) => `${line[2]},${line[3]}`));
    expect(near.size).toBe(8);
    expect(far.size).toBe(8);
    const ys = lines.flatMap((line) => [line[1], line[3]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(40);
  });

  it('keeps the fan near the drag, not across the page', () => {
    for (const line of speedLines(RIGHT[0], RIGHT[1], 8)) {
      for (const y of [line[1], line[3]]) expect(Math.abs(y - 100)).toBeLessThanOrEqual(LEN / 4 + 1);
      for (const x of [line[0], line[2]]) {
        expect(x).toBeGreaterThanOrEqual(100);
        expect(x).toBeLessThanOrEqual(900);
      }
    }
  });

  it('does the same for a straight top-to-bottom drag', () => {
    const lines = speedLines(DOWN[0], DOWN[1], 8);
    expect(lines).toHaveLength(8);
    const xs = lines.flatMap((line) => [line[0], line[2]]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(40);
    for (const line of lines) {
      expect(line[3]).toBeGreaterThan(line[1] + 50);
      expect(Math.hypot(line[2] - line[0], line[3] - line[1])).toBeGreaterThan(100);
      for (const y of [line[1], line[3]]) {
        expect(y).toBeGreaterThanOrEqual(100);
        expect(y).toBeLessThanOrEqual(700);
      }
    }
  });

  it('still runs the right way when the drag goes left', () => {
    for (const line of speedLines({ x: 900, y: 100 }, { x: 100, y: 100 }, 8)) {
      expect(line[2]).toBeLessThan(line[0] - 50);
    }
  });
});

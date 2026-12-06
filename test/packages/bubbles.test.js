import { describe, it, expect } from 'vitest';
import { bubblePath, textBox, normalizeTail } from '../../src/packages/bubbles/shape.js';

const STYLES = ['speech', 'thought', 'shout'];
const SIZES = [
  [420, 260],
  [120, 80],
  [900, 600],
];
const TAILS = [
  { x: 80, y: 330 },
  { x: 60, y: -90 },
  { x: 430, y: 150 },
  { x: 210, y: 130 },
];

/**
 * Every point a path draws, in order: line ends, curve ends and arc ends.
 * Control points are skipped, so the points are the outline itself.
 * @param {string} d path data
 * @returns {{ x: number, y: number }[]}
 */
function pathPoints(d) {
  const points = [];
  const commands = d.match(/[MLCAZ][^MLCAZ]*/g) || [];
  for (const command of commands) {
    const letter = command[0];
    const numbers = (command.slice(1).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    if (letter === 'M' || letter === 'L') {
      for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i], y: numbers[i + 1] });
    } else if (letter === 'C') {
      points.push({ x: numbers[4], y: numbers[5] });
    } else if (letter === 'A') {
      // rx ry rotation large-arc sweep x y
      points.push({ x: numbers[5], y: numbers[6] });
    }
  }
  return points;
}

/** @param {{ x: number, y: number }[]} points */
function bounds(points) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** Split path data into one point list per subpath ("M" starts a new one). */
function splitSubpaths(d) {
  return d.split('M ').filter(Boolean).map((part) => pathPoints(`M ${part}`));
}

describe('bubblePath', () => {
  for (const style of STYLES) {
    it(`draws a closed path with no gaps for ${style}`, () => {
      for (const [w, h] of SIZES) {
        for (const tail of TAILS) {
          const d = bubblePath(style, w, h, tail);
          expect(d.startsWith('M ')).toBe(true);
          expect(d.trim().endsWith('Z')).toBe(true);
          expect(d).not.toMatch(/NaN|undefined|Infinity/);
          expect(d.length).toBeGreaterThan(50);
        }
      }
    });

    it(`puts the tail point on the path's bounds for ${style}`, () => {
      for (const [w, h] of SIZES) {
        for (const tail of TAILS) {
          const b = bounds(pathPoints(bubblePath(style, w, h, tail)));
          expect(tail.x).toBeGreaterThanOrEqual(b.minX - 0.01);
          expect(tail.x).toBeLessThanOrEqual(b.maxX + 0.01);
          expect(tail.y).toBeGreaterThanOrEqual(b.minY - 0.01);
          expect(tail.y).toBeLessThanOrEqual(b.maxY + 0.01);
        }
      }
    });

    it(`keeps the outline inside the bubble box for ${style}`, () => {
      for (const [w, h] of SIZES) {
        const tail = { x: -90, y: h + 120 };
        // A thought bubble's tail circles live outside the box, so only the
        // cloud (the first subpath) counts as the outline there.
        const subpaths = splitSubpaths(bubblePath(style, w, h, tail));
        const points = subpaths[0];
        const outline = style === 'thought' ? points : points.filter((p) => Math.hypot(p.x - tail.x, p.y - tail.y) > 1);
        const b = bounds(outline);
        expect(b.minX).toBeGreaterThanOrEqual(-0.5);
        expect(b.minY).toBeGreaterThanOrEqual(-0.5);
        expect(b.maxX).toBeLessThanOrEqual(w + 0.5);
        expect(b.maxY).toBeLessThanOrEqual(h + 0.5);
      }
    });
  }

  it('joins a speech tail to the outline as one shape', () => {
    const d = bubblePath('speech', 420, 260, { x: 80, y: 330 });
    // One subpath only: the tail is part of the bubble, not a separate piece.
    expect(d.match(/M /g)).toHaveLength(1);
    expect(d).toContain(' L 80 330 ');
  });

  it('makes a shout of 16 spikes plus the sharp tail', () => {
    const d = bubblePath('shout', 420, 260, { x: 80, y: 330 });
    expect(pathPoints(d)).toHaveLength(16 * 2);
    expect(d.match(/ L /g)).toHaveLength(31);
  });

  it('gives a thought bubble three separate tail circles', () => {
    const d = bubblePath('thought', 420, 260, { x: 80, y: 330 });
    // The cloud, then three circles, each its own subpath.
    expect(d.match(/M /g)).toHaveLength(4);
    expect(d.match(/A /g)).toHaveLength(9 + 6);
  });

  it('falls back to a tail below the box when none is given', () => {
    const d = bubblePath('speech', 200, 100, undefined);
    expect(d).not.toMatch(/NaN/);
    const fallback = normalizeTail(null, 200, 100);
    expect(fallback.x).toBe(60);
    expect(fallback.y).toBe(125);
    expect(d).toContain(' L 60 125 ');
  });
});

describe('textBox', () => {
  for (const style of STYLES) {
    it(`fits inside the bubble for ${style}`, () => {
      for (const [w, h] of SIZES) {
        const box = textBox(style, w, h);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.width).toBeGreaterThan(0);
        expect(box.height).toBeGreaterThan(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w);
        expect(box.y + box.height).toBeLessThanOrEqual(h);
      }
    });
  }

  it('leaves more room in a speech bubble than in a shout', () => {
    const speech = textBox('speech', 400, 300);
    const shout = textBox('shout', 400, 300);
    expect(speech.width).toBeGreaterThan(shout.width);
    expect(speech.height).toBeGreaterThan(shout.height);
  });

  it('always gives a usable box, even for a tiny bubble', () => {
    const box = textBox('speech', 10, 10);
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(box.x + box.width).toBeLessThanOrEqual(10);
    expect(box.y + box.height).toBeLessThanOrEqual(10);
  });
});

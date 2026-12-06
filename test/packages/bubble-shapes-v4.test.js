import { describe, it, expect } from 'vitest';
import { bubblePath, textBox, bubbleStroke, joinPath } from '../../src/packages/bubbles/shape.js';

const TAIL = { x: 80, y: 330 };
const SIZES = [
  [420, 260],
  [120, 80],
  [900, 600],
];

/**
 * Paths of the three old styles, captured from shape.js at wave-base, BEFORE
 * any v4 change. They must stay byte-for-byte the same.
 * @type {Record<string, string>}
 */
const OLD_PATHS = {
  'speech|420x260':
    'M 104.37 238.17 L 80 330 L 165.36 253.01 C 159.94 251.98 143.31 249.42 132.82 246.82 C 122.32 244.23 112.03 241.06 102.38 237.44 C 92.72 233.82 83.44 229.66 74.89 225.11 C 66.34 220.57 58.3 215.53 51.1 210.19 C 43.89 204.84 37.32 199.06 31.66 193.06 C 25.99 187.07 21.07 180.7 17.1 174.21 C 13.13 167.73 9.99 160.95 7.82 154.15 C 5.65 147.36 4.38 140.35 4.08 133.43 C 3.77 126.51 4.41 119.47 5.97 112.62 C 7.53 105.76 10.06 98.88 13.45 92.28 C 16.84 85.67 21.18 79.15 26.31 72.97 C 31.43 66.79 37.48 60.8 44.2 55.22 C 50.92 49.65 58.49 44.35 66.62 39.53 C 74.75 34.71 83.66 30.24 92.98 26.3 C 102.29 22.37 112.28 18.86 122.53 15.92 C 132.78 12.98 143.58 10.53 154.48 8.66 C 165.39 6.8 176.7 5.46 187.95 4.72 C 199.21 3.98 210.72 3.81 222.03 4.21 C 233.33 4.62 244.73 5.61 255.77 7.15 C 266.81 8.69 277.79 10.82 288.26 13.45 C 298.74 16.08 308.99 19.28 318.61 22.94 C 328.23 26.59 337.48 30.78 345.99 35.35 C 354.49 39.93 362.48 45 369.64 50.36 C 376.8 55.73 383.31 61.54 388.92 67.56 C 394.53 73.57 399.39 79.96 403.31 86.45 C 407.22 92.95 410.29 99.74 412.4 106.55 C 414.51 113.35 415.71 120.36 415.95 127.28 C 416.2 134.2 415.49 141.23 413.87 148.09 C 412.24 154.94 409.65 161.81 406.2 168.4 C 402.75 175 398.34 181.51 393.16 187.66 C 387.98 193.82 381.88 199.8 375.11 205.35 C 368.34 210.9 360.71 216.18 352.54 220.97 C 344.36 225.76 335.42 230.2 326.06 234.1 C 316.71 238 306.69 241.47 296.41 244.38 C 286.14 247.28 275.32 249.7 264.4 251.53 C 253.48 253.36 236.48 254.71 230.89 255.35 Z',
  'speech|120x80':
    'M 53.54 75.76 L 80 330 L 71.36 75.25 C 69.83 75.37 65.24 75.9 62.16 75.97 C 59.09 76.05 55.96 75.96 52.91 75.71 C 49.85 75.46 46.79 75.04 43.85 74.47 C 40.9 73.9 37.99 73.16 35.23 72.29 C 32.47 71.41 29.78 70.37 27.28 69.22 C 24.79 68.06 22.4 66.75 20.24 65.35 C 18.07 63.94 16.06 62.4 14.28 60.79 C 12.5 59.17 10.91 57.44 9.57 55.66 C 8.24 53.88 7.11 52 6.25 50.1 C 5.38 48.2 4.76 46.23 4.39 44.26 C 4.03 42.3 3.92 40.29 4.06 38.31 C 4.21 36.33 4.61 34.34 5.26 32.4 C 5.91 30.47 6.82 28.54 7.96 26.7 C 9.1 24.87 10.49 23.06 12.08 21.37 C 13.67 19.68 15.51 18.05 17.52 16.55 C 19.52 15.04 21.75 13.63 24.11 12.36 C 26.48 11.1 29.04 9.94 31.69 8.94 C 34.35 7.94 37.17 7.07 40.05 6.36 C 42.92 5.66 45.93 5.1 48.95 4.71 C 51.97 4.32 55.08 4.08 58.15 4.02 C 61.23 3.95 64.35 4.05 67.41 4.32 C 70.46 4.58 73.51 5.01 76.46 5.59 C 79.4 6.17 82.3 6.92 85.06 7.8 C 87.81 8.69 90.48 9.74 92.97 10.9 C 95.46 12.07 97.83 13.38 99.98 14.79 C 102.14 16.21 104.14 17.76 105.9 19.38 C 107.66 21 109.24 22.74 110.56 24.53 C 111.89 26.31 112.99 28.2 113.84 30.1 C 114.69 32 115.3 33.97 115.64 35.94 C 115.99 37.91 116.08 39.92 115.92 41.89 C 115.76 43.87 115.34 45.86 114.67 47.8 C 114 49.73 113.08 51.65 111.92 53.48 C 110.77 55.32 109.36 57.12 107.75 58.8 C 106.15 60.49 104.3 62.11 102.28 63.61 C 100.26 65.1 98.02 66.51 95.64 67.77 C 93.27 69.03 89.3 70.6 88.03 71.16 Z',
  'speech|900x600':
    'M 4.33 288.63 L 80 330 L 21.56 382.25 C 19.13 374.25 9.83 350.4 6.99 334.24 C 4.16 318.08 3.33 301.54 4.55 285.29 C 5.77 269.04 9.06 252.64 14.3 236.74 C 19.54 220.85 26.87 205.03 35.98 189.93 C 45.1 174.83 56.25 160.03 69 146.13 C 81.74 132.23 96.42 118.86 112.44 106.54 C 128.46 94.23 146.26 82.64 165.12 72.25 C 183.98 61.86 204.42 52.38 225.61 44.19 C 246.79 36.01 269.3 28.89 292.23 23.14 C 315.16 17.38 339.13 12.83 363.18 9.66 C 387.22 6.5 412 4.63 436.5 4.14 C 461 3.64 485.9 4.51 510.19 6.71 C 534.48 8.9 558.82 12.49 582.23 17.31 C 605.64 22.13 628.76 28.33 650.66 35.65 C 672.55 42.97 693.81 51.61 713.59 61.23 C 733.36 70.84 752.19 81.69 769.3 93.34 C 786.42 104.99 802.29 117.75 816.27 131.11 C 830.26 144.47 842.75 158.79 853.22 173.5 C 863.7 188.21 872.45 203.71 879.13 219.36 C 885.81 235.01 890.59 251.25 893.29 267.42 C 895.99 283.59 896.67 300.14 895.32 316.38 C 893.96 332.62 890.53 349.01 885.15 364.89 C 879.78 380.76 872.32 396.55 863.07 411.62 C 853.83 426.69 842.55 441.44 829.69 455.29 C 816.83 469.14 802.04 482.47 785.91 494.72 C 769.78 506.97 751.88 518.49 732.94 528.81 C 713.99 539.13 693.47 548.54 672.21 556.64 C 650.96 564.75 628.39 571.78 605.41 577.45 C 582.43 583.12 558.42 587.58 534.35 590.66 C 510.28 593.73 485.49 595.51 460.99 595.91 C 436.48 596.31 411.59 595.35 387.32 593.06 C 363.05 590.78 338.74 587.1 315.37 582.19 C 292 577.28 268.93 571 247.1 563.6 C 225.27 556.19 204.08 547.47 184.39 537.78 C 164.7 528.09 145.96 517.17 128.95 505.46 C 111.93 493.75 90.07 473.84 82.3 467.52 Z',
  'thought|420x260':
    'M 210 6 A 77.22 77.22 0 0 1 341.13 35.01 A 58.25 58.25 0 0 1 410.9 108.47 A 50.01 50.01 0 0 1 386.67 192 A 69 69 0 0 1 279.77 246.52 A 80.24 80.24 0 0 1 140.23 246.52 A 69 69 0 0 1 33.33 192 A 50.01 50.01 0 0 1 9.1 108.47 A 58.25 58.25 0 0 1 78.87 35.01 A 77.22 77.22 0 0 1 210 6 Z M 103.95 273.55 A 12.74 12.74 0 1 0 129.43 273.55 A 12.74 12.74 0 1 0 103.95 273.55 Z M 88.47 301.78 A 9.88 9.88 0 1 0 108.23 301.78 A 9.88 9.88 0 1 0 88.47 301.78 Z M 72.98 330 A 7.02 7.02 0 1 0 87.02 330 A 7.02 7.02 0 1 0 72.98 330 Z',
  'thought|120x80':
    'M 60 6 A 20.48 20.48 0 0 1 94.71 13.95 A 15.71 15.71 0 0 1 113.18 34.1 A 13.68 13.68 0 0 1 106.77 57 A 18.4 18.4 0 0 1 78.47 71.95 A 21.24 21.24 0 0 1 41.53 71.95 A 18.4 18.4 0 0 1 13.23 57 A 13.68 13.68 0 0 1 6.82 34.1 A 15.71 15.71 0 0 1 25.29 13.95 A 20.48 20.48 0 0 1 60 6 Z M 60.06 159.31 A 8.17 8.17 0 1 0 76.4 159.31 A 8.17 8.17 0 1 0 60.06 159.31 Z M 67.78 244.66 A 6.33 6.33 0 1 0 80.44 244.66 A 6.33 6.33 0 1 0 67.78 244.66 Z M 75.5 330 A 4.5 4.5 0 1 0 84.5 330 A 4.5 4.5 0 1 0 75.5 330 Z',
  'thought|900x600':
    'M 450 6 A 168.8 168.8 0 0 1 735.4 74.78 A 132.87 132.87 0 0 1 887.25 248.95 A 117.85 117.85 0 0 1 834.52 447 A 153.04 153.04 0 0 1 601.86 576.27 A 174.64 174.64 0 0 1 298.14 576.27 A 153.04 153.04 0 0 1 65.48 447 A 117.85 117.85 0 0 1 12.75 248.95 A 132.87 132.87 0 0 1 164.6 74.78 A 168.8 168.8 0 0 1 450 6 Z M 3.46 333.82 A 29.4 29.4 0 1 0 62.26 333.82 A 29.4 29.4 0 1 0 3.46 333.82 Z M 33.63 331.91 A 22.8 22.8 0 1 0 79.23 331.91 A 22.8 22.8 0 1 0 33.63 331.91 Z M 63.8 330 A 16.2 16.2 0 1 0 96.2 330 A 16.2 16.2 0 1 0 63.8 330 Z',
  'shout|420x260':
    'M 80 330 L 136.09 199.8 L 66.43 220.36 L 98.04 177.18 L 20.83 179.88 L 77.04 147.39 L 4.02 131.8 L 76.29 114.94 L 18.57 83.45 L 95.89 84.79 L 62.27 42.19 L 132.86 61.52 L 128.46 14.29 L 181.57 48.68 L 207.06 4.01 L 234.62 48.21 L 286.11 12.91 L 283.91 60.2 L 353.57 39.64 L 321.96 82.82 L 399.17 80.12 L 342.96 112.61 L 415.98 128.2 L 343.71 145.06 L 401.43 176.55 L 324.11 175.21 L 357.73 217.81 L 287.14 198.48 L 291.54 245.71 L 238.43 211.32 L 212.94 255.99 L 185.38 211.79 Z',
  'shout|120x80':
    'M 80 330 L 54.4 63.49 L 40.88 73.84 L 40.85 60.32 L 22.19 66.56 L 30.21 54.06 L 9.26 55.24 L 24.11 45.66 L 4.05 41.59 L 23.47 36.4 L 7.36 27.71 L 28.39 27.69 L 18.69 15.7 L 38.13 20.85 L 36.3 7.38 L 51.19 16.92 L 57.52 4.04 L 65.6 16.51 L 79.12 6.16 L 79.15 19.68 L 97.81 13.44 L 89.79 25.94 L 110.74 24.76 L 95.89 34.34 L 115.95 38.41 L 96.53 43.6 L 112.64 52.29 L 91.61 52.31 L 101.31 64.3 L 81.87 59.15 L 83.7 72.62 L 68.81 63.08 Z',
  'shout|900x600':
    'M 80 330 L 156.46 285.4 L 20.29 220.72 L 187.22 211.96 L 98.71 117.62 L 257.99 151.92 L 230.61 42.29 L 357.99 114.43 L 395.91 6.18 L 471.99 105.19 L 569.45 14.81 L 582.65 125.6 L 724.8 66.86 L 673.11 172.57 L 838.31 154.4 L 729.61 238.93 L 892.71 264.1 L 743.54 314.6 L 879.71 379.28 L 712.78 388.04 L 801.29 482.38 L 642.01 448.08 L 669.39 557.71 L 542.01 485.57 L 504.09 593.82 L 428.01 494.81 L 330.55 585.19 L 317.35 474.4 L 175.2 533.14 L 226.89 427.43 L 61.69 445.6 L 170.39 361.07 Z',
};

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

/** @param {string} d path data @returns {number[]} every number in it */
function allNumbers(d) {
  return (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
}

/** @param {{ x: number, y: number }} p @param {{ x: number, y: number }} q */
function mid(p, q) {
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
}

describe('old styles are unchanged', () => {
  it('draws speech, thought and shout exactly as wave-base did', () => {
    for (const key of Object.keys(OLD_PATHS)) {
      const [style, size] = key.split('|');
      const [w, h] = size.split('x').map(Number);
      expect(bubblePath(style, w, h, TAIL), key).toBe(OLD_PATHS[key]);
    }
  });
});

describe('new bubble styles', () => {
  const NEW_STYLES = ['whisper', 'scream', 'robot', 'narrator'];

  it('draws a closed path with finite numbers for every new style', () => {
    for (const style of NEW_STYLES) {
      for (const [w, h] of SIZES) {
        const d = bubblePath(style, w, h, TAIL);
        expect(d.startsWith('M '), style).toBe(true);
        expect(d.trim().endsWith('Z'), style).toBe(true);
        expect(d, style).not.toMatch(/NaN|undefined|Infinity/);
        for (const value of allNumbers(d)) expect(Number.isFinite(value), style).toBe(true);
      }
    }
  });

  it('gives whisper the same outline and text box as speech', () => {
    for (const [w, h] of SIZES) {
      expect(bubblePath('whisper', w, h, TAIL)).toBe(bubblePath('speech', w, h, TAIL));
      expect(textBox('whisper', w, h)).toEqual(textBox('speech', w, h));
    }
  });

  it('keeps every narrator point inside the box, even with a tail far away', () => {
    for (const [w, h] of SIZES) {
      const d = bubblePath('narrator', w, h, { x: -500, y: h + 900 });
      expect(bounds(pathPoints(d))).toEqual({ minX: 0, minY: 0, maxX: w, maxY: h });
    }
  });

  it('makes a scream of 14..18 irregular spikes', () => {
    for (const [w, h] of SIZES) {
      const points = pathPoints(bubblePath('scream', w, h, TAIL, { seed: 3 }));
      // Alternating outer spike / inner notch, with the tail in one spike's place.
      expect(points.length % 2).toBe(0);
      const spikes = points.length / 2;
      expect(spikes).toBeGreaterThanOrEqual(14);
      expect(spikes).toBeLessThanOrEqual(18);
      const cx = w / 2;
      const cy = h / 2;
      // Index 0 is the tail; the even indexes are the other spike tips.
      const tips = points.filter((p, i) => i % 2 === 0).map((p) => Math.hypot(p.x - cx, p.y - cy));
      expect(new Set(tips.map((v) => v.toFixed(2))).size).toBeGreaterThan(tips.length / 2);
    }
  });

  it('gives the same scream for the same seed and a different path for another seed', () => {
    const same = bubblePath('scream', 420, 260, TAIL, { seed: 7 });
    expect(bubblePath('scream', 420, 260, TAIL, { seed: 7 })).toBe(same);
    expect(bubblePath('scream', 420, 260, TAIL, { seed: 8 })).not.toBe(same);
  });

  it('gives a scream a smaller text box than speech, and narrator a 12 unit inset', () => {
    for (const [w, h] of SIZES) {
      const scream = textBox('scream', w, h);
      const speech = textBox('speech', w, h);
      expect(scream.width).toBeLessThan(speech.width);
      expect(scream.height).toBeLessThan(speech.height);
    }
    expect(textBox('narrator', 420, 260)).toEqual({ x: 12, y: 12, width: 396, height: 236 });
  });

  it('asks for a dashed pen only on whisper', () => {
    expect(bubbleStroke('whisper')).toEqual({ dash: [10, 8] });
    for (const style of ['speech', 'thought', 'shout', 'scream', 'robot', 'narrator']) {
      expect(bubbleStroke(style)).toEqual({ dash: null });
    }
  });
});

describe('joinPath', () => {
  const a = { x: 100, y: 100, w: 200, h: 80 };
  const b = { x: 400, y: 300, w: 100, h: 60 };
  const centreA = mid({ x: a.x, y: a.y }, { x: a.x + a.w, y: a.y + a.h });
  const centreB = mid({ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h });

  it('draws one closed band between the two box centres', () => {
    const d = joinPath(a, b);
    expect(d.startsWith('M ')).toBe(true);
    expect(d.trim().endsWith('Z')).toBe(true);
    expect(d.match(/M /g)).toHaveLength(1);
    expect(d).not.toMatch(/NaN|undefined|Infinity/);
    const points = pathPoints(d);
    expect(points).toHaveLength(4);
    expect(mid(points[0], points[3]).x).toBeCloseTo(centreA.x, 6);
    expect(mid(points[0], points[3]).y).toBeCloseTo(centreA.y, 6);
    expect(mid(points[1], points[2]).x).toBeCloseTo(centreB.x, 6);
    expect(mid(points[1], points[2]).y).toBeCloseTo(centreB.y, 6);
  });

  it('is 30 units wide at the middle of the band', () => {
    const points = pathPoints(joinPath(a, b));
    const side1 = mid(points[0], points[1]);
    const side2 = mid(points[3], points[2]);
    // Path data is rounded to 2 decimals, so 0.005 is the tightest honest
    // tolerance: the band is exactly 30 units before that rounding.
    expect(Math.hypot(side1.x - side2.x, side1.y - side2.y)).toBeCloseTo(30, 2);
  });
});

/**
 * Every cubic Bézier a path draws, in order: where it starts, its two control
 * points and where it ends. Straight sides and arcs are skipped.
 * @param {string} d path data
 * @returns {{ from: { x: number, y: number }, c1: { x: number, y: number },
 *   c2: { x: number, y: number }, to: { x: number, y: number } }[]}
 */
function curves(d) {
  const found = [];
  let cursor = null;
  const commands = d.match(/[MLCAZ][^MLCAZ]*/g) || [];
  for (const command of commands) {
    const letter = command[0];
    const numbers = (command.slice(1).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    if (letter === 'M' || letter === 'L') {
      for (let i = 0; i + 1 < numbers.length; i += 2) cursor = { x: numbers[i], y: numbers[i + 1] };
    } else if (letter === 'A') {
      cursor = { x: numbers[5], y: numbers[6] };
    } else if (letter === 'C' && cursor) {
      const to = { x: numbers[4], y: numbers[5] };
      found.push({
        from: cursor,
        c1: { x: numbers[0], y: numbers[1] },
        c2: { x: numbers[2], y: numbers[3] },
        to,
      });
      cursor = to;
    }
  }
  return found;
}

/** A point on a cubic Bézier at t. */
function onCurve(segment, t) {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  const xs = [segment.from.x, segment.c1.x, segment.c2.x, segment.to.x];
  const ys = [segment.from.y, segment.c1.y, segment.c2.y, segment.to.y];
  return {
    x: xs.reduce((sum, v, i) => sum + v * w[i], 0),
    y: ys.reduce((sum, v, i) => sum + v * w[i], 0),
  };
}

/** How far p is from the straight line a-b (its distance to that line). */
function offLine(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

/** The signed distance of p from the line a-b: the sign says which side. */
function sideOfLine(p, a, b) {
  return (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
}

/** @param {{ x: number, y: number }} p @param {{ x: number, y: number }} q */
function same(p, q) {
  return Math.abs(p.x - q.x) < 0.02 && Math.abs(p.y - q.y) < 0.02;
}

describe('tail bend', () => {
  // A 200x100 bubble with its tail straight below the middle: the case the
  // review reported, where a bend of 1 used to slide the tip to x = 60.
  const TAIL_DOWN = { x: 100, y: 150 };

  it('draws exactly the plain path when bend is 0', () => {
    for (const style of ['speech', 'thought', 'shout', 'scream', 'robot', 'narrator']) {
      for (const [w, h] of SIZES) {
        expect(bubblePath(style, w, h, TAIL, { bend: 0 }), style).toBe(bubblePath(style, w, h, TAIL));
      }
    }
  });

  it('keeps the tail tip where the child put it and curves its two sides', () => {
    for (const style of ['speech', 'whisper', 'shout', 'scream', 'robot']) {
      for (const bend of [1, -1]) {
        const d = bubblePath(style, 200, 100, TAIL_DOWN, { bend, seed: 4 });
        const plain = bubblePath(style, 200, 100, TAIL_DOWN, { seed: 4 });
        expect(d, `${style} ${bend}`).not.toBe(plain);
        // The tip is still in the path, at the point the caller asked for.
        expect(pathPoints(d).some((p) => same(p, TAIL_DOWN)), `${style} ${bend}`).toBe(true);
        // ... and it was not carried 40 units sideways as it used to be.
        expect(pathPoints(d).some((p) => same(p, { x: 60, y: 150 })), `${style} ${bend}`).toBe(false);
        // The two sides that meet at the tip now bow away from their chord.
        const sides = curves(d).filter((s) => same(s.to, TAIL_DOWN) || same(s.from, TAIL_DOWN));
        expect(sides, `${style} ${bend}`).toHaveLength(2);
        for (const side of sides) {
          const bow = offLine(onCurve(side, 0.5), side.from, side.to);
          expect({ style, bend, curved: bow > 5 }).toEqual({ style, bend, curved: true });
        }
      }
    }
  });

  it('curves to opposite sides for a bend of 1 and a bend of -1', () => {
    const bending = (bend) => curves(bubblePath('speech', 200, 100, TAIL_DOWN, { bend }))
      .filter((s) => same(s.to, TAIL_DOWN) || same(s.from, TAIL_DOWN));
    const positive = bending(1).map((s) => sideOfLine(onCurve(s, 0.5), s.from, s.to));
    const negative = bending(-1).map((s) => sideOfLine(onCurve(s, 0.5), s.from, s.to));
    positive.forEach((value, i) => {
      expect(Math.abs(value)).toBeGreaterThan(1);
      expect(Math.sign(value)).toBe(-Math.sign(negative[i]));
    });
  });

  it('never folds a short tail over itself', () => {
    // The tail is 8 units below the middle, so a full bend may bow it by at
    // most 40% of 8 units - not the 40 units a long tail gets.
    const short = { x: 100, y: 58 };
    const sides = curves(bubblePath('speech', 200, 100, short, { bend: 1 }))
      .filter((s) => same(s.to, short) || same(s.from, short));
    for (const side of sides) expect(offLine(onCurve(side, 0.5), side.from, side.to)).toBeLessThan(4);
    // A tail far from the box gets the full bow, so the bend is still visible.
    const far = curves(bubblePath('speech', 200, 100, TAIL_DOWN, { bend: 1 }))
      .filter((s) => same(s.to, TAIL_DOWN) || same(s.from, TAIL_DOWN));
    for (const side of far) expect(offLine(onCurve(side, 0.5), side.from, side.to)).toBeGreaterThan(15);
  });

  it('leans a thought trail without moving its last bubble', () => {
    /**
     * The circles of a thought trail, each as { x, y }: the cloud ends at the
     * first Z and every circle after it starts at the left edge of its arc.
     * @param {string} d path data
     */
    const trail = (d) => (d.slice(d.indexOf('Z') + 1).match(/M (-?[\d.]+) (-?[\d.]+) A (-?[\d.]+) /g) || [])
      .map((circle) => {
        const numbers = (circle.match(/-?[\d.]+/g) || []).map(Number);
        return { x: numbers[0] + numbers[2], y: numbers[1] };
      });
    const plain = trail(bubblePath('thought', 200, 100, TAIL_DOWN));
    const bent = trail(bubblePath('thought', 200, 100, TAIL_DOWN, { bend: 1 }));
    expect(bent).toHaveLength(plain.length);
    // The smallest circle still sits on the tail point: the trail curves, the
    // tip does not slide.
    const last = bent.length - 1;
    expect(bent[last].x).toBeCloseTo(TAIL_DOWN.x, 1);
    expect(bent[last].y).toBeCloseTo(TAIL_DOWN.y, 1);
    // The circles in between moved sideways, so the trail is a curve.
    const moved = bent.slice(0, last).filter((c, i) => Math.abs(c.x - plain[i].x) > 1);
    expect(moved.length).toBeGreaterThan(0);
  });
});

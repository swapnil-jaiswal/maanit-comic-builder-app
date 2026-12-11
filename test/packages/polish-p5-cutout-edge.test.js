/**
 * Polish P5, item 10: the wand trims the cut-out's pale edge by a pixel or two,
 * so no white rim from ChatGPT's page is left round the character. No outline
 * is added: trimmed pixels become see-through, nothing is painted.
 * Fails on main: removeBackground keeps a pale ring that is just outside the
 * wand's tolerance.
 */
import { describe, it, expect } from 'vitest';
import { removeBackground, TRIM_ALPHA } from '../../src/packages/mychars/background.js';

const W = 24;
const H = 24;
/** White page, a 1-px pale grey ring (the fringe), a dark figure inside it. */
function fringed() {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const ring = x >= 5 && x <= 18 && y >= 5 && y <= 18;
      const core = x >= 6 && x <= 17 && y >= 6 && y <= 17;
      const v = core ? 30 : ring ? 200 : 255;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  return data;
}
const alpha = (data, x, y) => data[(y * W + x) * 4 + 3];
const rgb = (data, x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];

describe('removeBackground trims the pale edge', () => {
  it('takes the 1-px pale ring away', () => {
    const data = fringed();
    removeBackground(data, W, H);
    for (const [x, y] of [[5, 12], [18, 12], [12, 5], [12, 18], [5, 5], [18, 18]]) {
      expect(alpha(data, x, y), `ring pixel ${x},${y}`).toBeLessThanOrEqual(TRIM_ALPHA);
    }
  });

  it('keeps the figure: everything 2 px in from its edge is untouched', () => {
    const data = fringed();
    removeBackground(data, W, H);
    for (let y = 8; y <= 15; y += 1) {
      for (let x = 8; x <= 15; x += 1) {
        expect(alpha(data, x, y)).toBe(255);
        expect(rgb(data, x, y)).toEqual([30, 30, 30]);
      }
    }
  });

  it('trims at most 2 px: the figure still shows 3 px in', () => {
    const data = fringed();
    removeBackground(data, W, H);
    expect(alpha(data, 8, 12)).toBe(255);
    expect(alpha(data, 15, 12)).toBe(255);
  });

  it('adds no outline: no pixel gets a colour it did not have', () => {
    const before = fringed();
    const data = fringed();
    removeBackground(data, W, H);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      expect([data[i], data[i + 1], data[i + 2]]).toEqual([before[i], before[i + 1], before[i + 2]]);
    }
  });

  it('leaves a picture alone when no background came off', () => {
    // Hard colour bands right to the edge: the wand finds no page to take.
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const band = Math.floor(i / W) % 6;
      data.set([band * 40, 255 - band * 40, (band * 97) % 256, 255], i * 4);
    }
    const copy = data.slice();
    const result = removeBackground(data, W, H);
    if (result.filled === 0) expect(data).toEqual(copy);
  });
});

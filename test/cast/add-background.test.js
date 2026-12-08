/**
 * Adding a picture is made easier in three ways, and two of them live in the
 * plain byte helpers of background.js: the tap that takes away the bit of
 * background the wand left behind (with an undo of the tap), and the three
 * strengths of the wand itself. No DOM here, so this runs in a node
 * environment on plain RGBA arrays.
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TOLERANCE,
  WAND_STRENGTHS,
  WAND_LABELS,
  WAND_ORDER,
  MAX_TAPS,
  removeBackground,
  tapRemove,
  tapHistory,
} from '../../src/packages/mychars/background.js';

/** Write one RGBA pixel. */
function setPixel(data, i, r, g, b, a = 255) {
  data[i * 4] = r;
  data[i * 4 + 1] = g;
  data[i * 4 + 2] = b;
  data[i * 4 + 3] = a;
}

/** Read one pixel's bytes. */
function pixel(data, i) {
  return [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
}

/**
 * Two separate white patches on black, far enough apart that a fill from one
 * can never reach the other.
 * @returns {{ w: number, h: number, data: Uint8ClampedArray }}
 */
function twoPatches() {
  const w = 20;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) setPixel(data, i, 0, 0, 0, 255);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) setPixel(data, y * w + x, 255, 255, 255, 255);
  }
  for (let y = 12; y < h; y++) {
    for (let x = 12; x < w; x++) setPixel(data, y * w + x, 255, 255, 255, 255);
  }
  return { w, h, data };
}

/**
 * A plain grey background with a grey ramp inside it: the closer the ramp is
 * to the background, the more of it a stronger wand takes away.
 * @returns {{ w: number, h: number, data: Uint8ClampedArray }}
 */
function gradientPicture() {
  const w = 64;
  const h = 64;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= 8 && x < 56 && y >= 8 && y < 56;
      const value = inside ? 32 + Math.round(((x - 8) * (120 - 32)) / 47) : 32;
      setPixel(data, y * w + x, value, value, value, 255);
    }
  }
  return { w, h, data };
}

describe('tapRemove', () => {
  it('tapRemove clears the touched patch only', () => {
    const { w, h, data } = twoPatches();
    const { data: after, changed } = tapRemove(data, w, h, 2, 2);

    // The whole patch under the finger went, to the last pixel of it.
    expect(changed).toBe(64);
    expect(pixel(after, 2 * w + 2)[3]).toBe(0);
    expect(pixel(after, 7 * w + 7)[3]).toBe(0);

    // The other white patch and the black between them are untouched: the tap
    // is a tap, not a second guess at the whole background.
    expect(pixel(after, 15 * w + 15)).toEqual([255, 255, 255, 255]);
    expect(pixel(after, 10 * w + 10)).toEqual([0, 0, 0, 255]);
    expect(pixel(after, 0 * w + 19)[3]).toBe(255);
  });

  it('tapRemove does not change the input array', () => {
    const { w, h, data } = twoPatches();
    const before = Uint8ClampedArray.from(data);

    const { data: after } = tapRemove(data, w, h, 2, 2);

    // Undo is the old array itself, so it must still be the picture it was.
    expect(data).toEqual(before);
    expect(after).not.toBe(data);
    expect(after).toEqual(tapRemove(before, w, h, 2, 2).data);
  });

  it('tapRemove changes nothing on a see-through or off-picture tap', () => {
    const { w, h } = twoPatches();
    const data = new Uint8ClampedArray(w * h * 4); // every pixel is see-through

    expect(tapRemove(data, w, h, 3, 3).changed).toBe(0);
    expect(tapRemove(data, w, h, -1, 3).changed).toBe(0);
    expect(tapRemove(data, w, h, 3, h).changed).toBe(0);
  });

  it('tapRemove follows the wand strength it is given', () => {
    const { w, h, data } = gradientPicture();
    const little = tapRemove(data, w, h, 8 + 12, 30, { tolerance: WAND_STRENGTHS.little }).changed;
    const lot = tapRemove(data, w, h, 8 + 12, 30, { tolerance: WAND_STRENGTHS.lot }).changed;
    expect(little).toBeGreaterThan(0);
    expect(lot).toBeGreaterThan(little);
  });
});

describe('tapHistory', () => {
  it('tap history undoes the last tap and stops at empty', () => {
    const history = tapHistory();
    const first = new Uint8ClampedArray(8);
    const second = new Uint8ClampedArray(8);

    // Nothing tapped yet: nothing to take back.
    expect(history.undo()).toBeNull();
    expect(history.size).toBe(0);

    history.push(first);
    history.push(second);
    expect(history.size).toBe(2);

    // Last tap first, exactly the arrays that were pushed.
    expect(history.undo()).toBe(second);
    expect(history.size).toBe(1);
    expect(history.undo()).toBe(first);
    expect(history.size).toBe(0);
    expect(history.undo()).toBeNull();
  });

  it('tap history keeps the last MAX_TAPS taps and drops the oldest', () => {
    const history = tapHistory();
    const pictures = [];
    for (let n = 0; n < MAX_TAPS + 5; n++) {
      pictures.push(new Uint8ClampedArray(4));
      history.push(pictures[n]);
    }
    expect(MAX_TAPS).toBe(20);
    expect(history.size).toBe(MAX_TAPS);
    expect(history.undo()).toBe(pictures[pictures.length - 1]);
    // The very first taps have fallen off, so the oldest kept one is the last
    // to come back.
    for (let n = 0; n < MAX_TAPS - 1; n++) history.undo();
    expect(history.size).toBe(0);
  });
});

describe('wand strengths', () => {
  it('WAND_STRENGTHS normal equals the old default', () => {
    expect(DEFAULT_TOLERANCE).toBe(40);
    expect(WAND_STRENGTHS.normal).toBe(DEFAULT_TOLERANCE);
    expect(WAND_STRENGTHS.little).toBeLessThan(WAND_STRENGTHS.normal);
    expect(WAND_STRENGTHS.lot).toBeGreaterThan(WAND_STRENGTHS.normal);

    // The picture cleaned with no choice made is the picture cleaned at normal.
    const { w, h, data } = gradientPicture();
    const plain = removeBackground(Uint8ClampedArray.from(data), w, h);
    const normal = removeBackground(Uint8ClampedArray.from(data), w, h, { tolerance: WAND_STRENGTHS.normal });
    expect(normal.filled).toBe(plain.filled);
  });

  it('a lot removes more than a little', () => {
    const { w, h, data } = gradientPicture();
    const little = removeBackground(Uint8ClampedArray.from(data), w, h, { tolerance: WAND_STRENGTHS.little });
    const lot = removeBackground(Uint8ClampedArray.from(data), w, h, { tolerance: WAND_STRENGTHS.lot });

    expect(little.filled).toBeGreaterThan(0);
    expect(lot.filled).toBeGreaterThan(little.filled);
  });

  it('names the three strengths in plain words', () => {
    expect(WAND_ORDER.map((key) => WAND_LABELS[key])).toEqual(['a little', 'normal', 'a lot']);
  });
});

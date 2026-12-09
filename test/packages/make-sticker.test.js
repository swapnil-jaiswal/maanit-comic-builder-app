/**
 * The sticker pipeline's pixels (piece "make", point 2).
 *
 * A picture from ChatGPT is one thing on a plain white square. After the
 * pipeline it must be: see-through where the white was, cropped to the thing,
 * STICKER_SIDE on its longest side, with a white edge round the shape and a
 * see-through margin outside that, so the edge is never cut off.
 *
 * Pure pixels, so this runs in a node environment with no canvas at all.
 */
import { describe, it, expect } from 'vitest';
import {
  CONTENT_SIDE, MARGIN, NOTHING_LEFT, OUTLINE, STICKER_SIDE, makeStickerFromPicture, resizePixels, stickerPixels,
} from '../../src/packages/stickers/makeSticker.js';

/** A white picture with one filled rectangle on it, as a picture from an AI. */
function whiteWithBlock(w, h, block, colour) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  for (let y = block.y; y < block.y + block.h; y += 1) {
    for (let x = block.x; x < block.x + block.w; x += 1) {
      const at = (y * w + x) * 4;
      data[at] = colour[0];
      data[at + 1] = colour[1];
      data[at + 2] = colour[2];
      data[at + 3] = 255;
    }
  }
  return data;
}

/** One pixel of a made sticker. */
function pixel(image, x, y) {
  const at = (y * image.width + x) * 4;
  return [image.data[at], image.data[at + 1], image.data[at + 2], image.data[at + 3]];
}

const RED = [220, 30, 30];

describe('stickerPixels', () => {
  it('makes the white background see-through, at sticker size, with a white edge', () => {
    const w = 60;
    const h = 60;
    const data = whiteWithBlock(w, h, { x: 20, y: 20, w: 20, h: 20 }, RED);
    const made = stickerPixels(data, w, h);

    // The longest side is sticker size, and a square thing stays a square.
    expect(Math.max(made.width, made.height)).toBe(STICKER_SIDE);
    expect(made.width).toBe(STICKER_SIDE);
    expect(made.height).toBe(STICKER_SIDE);

    // The margin outside the edge is see-through, so the edge is never cut.
    expect(pixel(made, 0, 0)[3]).toBe(0);
    expect(pixel(made, MARGIN - 1, made.height / 2)[3]).toBe(0);
    // The edge is opaque white, OUTLINE pixels wide, just inside that margin.
    for (let step = 0; step < OUTLINE; step += 1) {
      expect(pixel(made, MARGIN + step, made.height / 2), `edge pixel ${step}`).toEqual([255, 255, 255, 255]);
    }
    // The thing itself is still its own colour, opaque.
    const middle = pixel(made, Math.floor(made.width / 2), Math.floor(made.height / 2));
    expect(middle[3]).toBe(255);
    expect(middle[0]).toBeGreaterThan(180);
    expect(middle[1]).toBeLessThan(80);
  });

  it('keeps a wide thing wide and still stops at sticker size', () => {
    const w = 80;
    const h = 60;
    const data = whiteWithBlock(w, h, { x: 10, y: 20, w: 60, h: 20 }, RED);
    const made = stickerPixels(data, w, h);
    expect(Math.max(made.width, made.height)).toBe(STICKER_SIDE);
    expect(made.width / made.height).toBeGreaterThan(2);
    expect(pixel(made, 0, 0)[3]).toBe(0);
  });

  it('leaves the caller\'s pixels as they were', () => {
    const data = whiteWithBlock(40, 40, { x: 10, y: 10, w: 20, h: 20 }, RED);
    const before = new Uint8ClampedArray(data);
    stickerPixels(data, 40, 40);
    expect(data).toEqual(before);
  });

  it('refuses a picture that is all background', () => {
    const data = whiteWithBlock(40, 40, { x: -1, y: -1, w: 0, h: 0 }, RED);
    expect(() => stickerPixels(data, 40, 40)).toThrow(NOTHING_LEFT);
  });
});

describe('resizePixels', () => {
  it('averages the pixels each new pixel covers, weighted by alpha', () => {
    // Two pixels side by side, one red and one see-through, become one pixel
    // that is red and half see-through, not black.
    const data = new Uint8ClampedArray([220, 30, 30, 255, 0, 0, 0, 0]);
    const out = resizePixels(data, 2, 1, { x: 0, y: 0, w: 2, h: 1 }, 1, 1);
    expect(out[0]).toBe(220);
    expect(out[3]).toBeGreaterThan(120);
    expect(out[3]).toBeLessThan(140);
  });
});

describe('makeStickerFromPicture', () => {
  it('refuses a picture over the app\'s size cap, in words a child can read', async () => {
    const big = { size: 26 * 1024 * 1024, type: 'image/png' };
    await expect(makeStickerFromPicture(big)).rejects.toThrow(/26\.0 MB/);
    await expect(makeStickerFromPicture(big)).rejects.toThrow(/under 25 MB/);
  });

  it('refuses an empty file and a file that is not a picture', async () => {
    await expect(makeStickerFromPicture({ size: 0, type: 'image/png' })).rejects.toThrow(/empty/);
    await expect(makeStickerFromPicture({ size: 1000, type: 'text/plain', name: 'notes.txt' })).rejects.toThrow(/PNG or JPEG/);
  });
});

describe('the stickers the app makes', () => {
  it('leaves the shape a real size to trim', () => {
    expect(CONTENT_SIDE).toBe(STICKER_SIDE - 2 * (OUTLINE + MARGIN));
  });
});

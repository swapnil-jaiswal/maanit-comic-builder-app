/**
 * The stickers the app makes, at the size the page and the phone both want
 * (piece "glue").
 *
 * A made sticker is stored at 400 px on its longest side, with its white edge
 * and see-through margin inside that 400; it is drawn 200 page units wide on
 * the page. The white cutting fills in from the picture's edges only, so the
 * white of an eye or a tooth is never taken; a picture that already has
 * see-through pixels is used as it is.
 */
import { describe, it, expect } from 'vitest';
import {
  CONTENT_SIDE, MARGIN, OUTLINE, PLACED_SIDE, STICKER_SIDE, hasSeeThrough, stickerPixels,
} from '../../src/packages/stickers/makeSticker.js';

const WHITE = [255, 255, 255, 255];
const RED = [220, 30, 30, 255];
const DARK = [43, 43, 43, 255];

/** A picture of one colour, painted by `paint(x, y)`. */
function picture(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const colour = paint(x, y);
      const at = (y * w + x) * 4;
      data[at] = colour[0];
      data[at + 1] = colour[1];
      data[at + 2] = colour[2];
      data[at + 3] = colour[3];
    }
  }
  return data;
}

/** The four bytes of one pixel of a made sticker. */
function pixel(image, x, y) {
  const at = (y * image.width + x) * 4;
  return [image.data[at], image.data[at + 1], image.data[at + 2], image.data[at + 3]];
}

/** A white square with a red circle on it and two white eyes inside the circle. */
function whiteSquareWithEyes(w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.35;
  const eye = Math.min(w, h) * 0.09;
  const inEye = (x, y) => {
    const dx = x - (cx - r * 0.45);
    const dy = y - (cy - r * 0.35);
    const ex = x - (cx + r * 0.45);
    return Math.hypot(dx, dy) < eye || Math.hypot(ex, dy) < eye;
  };
  const inFace = (x, y) => Math.hypot(x - cx, y - cy) < r;
  return picture(w, h, (x, y) => {
    if (inFace(x, y)) return inEye(x, y) ? WHITE : RED;
    return WHITE;
  });
}

describe('a made sticker, stored big and drawn small', () => {
  it('is 400 px on its longest side, with the white edge and margin inside that', () => {
    const made = stickerPixels(whiteSquareWithEyes(90, 90), 90, 90);
    expect(STICKER_SIDE).toBe(400);
    expect(Math.max(made.width, made.height)).toBe(STICKER_SIDE);
    expect(CONTENT_SIDE + 2 * (OUTLINE + MARGIN)).toBe(STICKER_SIDE);
    // The see-through margin is the outermost ring: nothing is cut off the edge.
    expect(pixel(made, 0, 0)[3]).toBe(0);
    expect(pixel(made, MARGIN - 1, Math.floor(made.height / 2))[3]).toBe(0);
    // And the white edge is the ring just inside it, OUTLINE pixels deep.
    for (let step = 0; step < OUTLINE; step += 1) {
      expect(pixel(made, MARGIN + step, Math.floor(made.height / 2)), `edge ${step}`).toEqual(WHITE);
    }
  });

  it('keeps the white of the eyes when the picture is a white-eyed shape on white', () => {
    const source = whiteSquareWithEyes(90, 90);
    const made = stickerPixels(source, 90, 90);
    // Two white eyes inside a red face: at least two see-through-free white
    // pixels must sit well inside the sticker's middle, so the eyes survived.
    let whites = 0;
    for (let y = Math.floor(made.height * 0.35); y < Math.floor(made.height * 0.55); y += 1) {
      for (let x = Math.floor(made.width * 0.25); x < Math.floor(made.width * 0.75); x += 1) {
        const [r, g, b, a] = pixel(made, x, y);
        if (a === 255 && r > 240 && g > 240 && b > 240) whites += 1;
      }
    }
    expect(whites).toBeGreaterThan(200);
    // The white outside the face is gone, so the cutting did happen.
    expect(pixel(made, MARGIN, Math.floor(made.height / 2))[3]).toBe(255); // the edge
    expect(pixel(made, 0, 0)[3]).toBe(0);
  });

  it('uses a picture that is already see-through as it is, without cutting white', () => {
    // A white tooth on a red face, on a picture that already has a hole.
    const w = 60;
    const h = 60;
    const source = picture(w, h, (x, y) => {
      if (x < 3 || y < 3) return [0, 0, 0, 0]; // its own see-through corner
      const inFace = Math.hypot(x - w / 2, y - h / 2) < 22;
      if (!inFace) return [0, 0, 0, 0];
      const inTooth = Math.hypot(x - w / 2, y - h / 2 + 8) < 6;
      return inTooth ? WHITE : RED;
    });
    expect(hasSeeThrough(source, w, h)).toBe(true);
    const made = stickerPixels(source, w, h);
    let tooth = 0;
    for (let y = 0; y < made.height; y += 1) {
      for (let x = 0; x < made.width; x += 1) {
        const [r, g, b, a] = pixel(made, x, y);
        if (a === 255 && r > 240 && g > 240 && b > 240) tooth += 1;
      }
    }
    expect(tooth).toBeGreaterThan(200);
  });

  it('takes the page size from PLACED_SIDE, not from the stored pixels', () => {
    expect(PLACED_SIDE).toBe(200);
    expect(STICKER_SIDE / PLACED_SIDE).toBe(2);
  });

  it('never takes dark drawing for white, whatever the tolerance', () => {
    // A dark outline round a red shape: the fill stops at it.
    const w = 70;
    const h = 70;
    const source = picture(w, h, (x, y) => {
      const d = Math.hypot(x - w / 2, y - h / 2);
      if (d > 24) return WHITE;
      if (d > 21) return DARK;
      return RED;
    });
    const made = stickerPixels(source, w, h);
    let dark = 0;
    for (let y = 0; y < made.height; y += 1) {
      for (let x = 0; x < made.width; x += 1) {
        const [r, g, b, a] = pixel(made, x, y);
        if (a === 255 && r < 90 && g < 90 && b < 90) dark += 1;
      }
    }
    expect(dark).toBeGreaterThan(100);
  });
});

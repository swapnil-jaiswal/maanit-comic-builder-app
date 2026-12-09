// @vitest-environment jsdom
/* global HTMLCanvasElement */
/**
 * ⭐ Bring in my sticker, end to end (piece "make", point 2).
 *
 * jsdom has no picture decoder or encoder, so both are stubbed: the picture
 * "decodes" to the pixels an AI would send (one thing on plain white), and the
 * encoder hands back a PNG that carries a GPS text chunk — the worst case the
 * pipeline has to survive. What comes back must be a PNG with no place data in
 * it, at sticker size.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { STICKER_SIDE, makeStickerFromPicture } from '../../src/packages/stickers/makeSticker.js';

const WIDTH = 64;
const HEIGHT = 64;

/** A PNG chunk: length, type, body, then a CRC jsdom's walker never reads. */
function chunk(type, body) {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}

/** A small, well-formed PNG that carries a GPS text chunk. */
function pngWithGps() {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, WIDTH);
  view.setUint32(4, HEIGHT);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // RGBA
  const text = new TextEncoder().encode('Raw profile type gps\0lat 28.6 lon 77.2');
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', text),
    chunk('IDAT', new Uint8Array([8, 29, 1, 2, 3])),
    chunk('IEND', new Uint8Array(0)),
  ];
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** The pixels the stubbed decoder gives back: a red block on plain white. */
function aiPixels() {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
  for (let y = 16; y < 48; y += 1) {
    for (let x = 16; x < 48; x += 1) {
      const at = (y * WIDTH + x) * 4;
      data[at] = 220;
      data[at + 1] = 30;
      data[at + 2] = 30;
    }
  }
  return data;
}

let realBitmap;
let realContext;
let realToBlob;

beforeAll(() => {
  if (typeof globalThis.ImageData !== 'function') {
    globalThis.ImageData = class ImageData {
      constructor(data, width, height) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };
  }
  realBitmap = globalThis.createImageBitmap;
  realContext = HTMLCanvasElement.prototype.getContext;
  realToBlob = HTMLCanvasElement.prototype.toBlob;
  globalThis.createImageBitmap = async () => ({ width: WIDTH, height: HEIGHT, close() {} });
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return {
      drawImage() {},
      putImageData() {},
      getImageData: () => ({ data: aiPixels(), width: WIDTH, height: HEIGHT }),
    };
  };
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    callback(new Blob([pngWithGps()], { type: 'image/png' }));
  };
});

afterAll(() => {
  globalThis.createImageBitmap = realBitmap;
  HTMLCanvasElement.prototype.getContext = realContext;
  HTMLCanvasElement.prototype.toBlob = realToBlob;
});

describe('makeStickerFromPicture', () => {
  it('gives a transparent-background PNG at sticker size with no place data', async () => {
    const source = new Blob([pngWithGps()], { type: 'image/png' });
    const made = await makeStickerFromPicture(source);

    expect(made.blob.type).toBe('image/png');
    expect(Math.max(made.width, made.height)).toBe(STICKER_SIDE);

    const bytes = new Uint8Array(await made.blob.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const asText = new TextDecoder('latin1').decode(bytes);
    expect(asText).not.toContain('gps');
    expect(asText).not.toContain('tEXt');
    expect(asText).toContain('IHDR');
    expect(asText).toContain('IDAT');
    expect(asText).toContain('IEND');
  });
});

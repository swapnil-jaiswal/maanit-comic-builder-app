// @vitest-environment jsdom
/* global HTMLCanvasElement */
/**
 * ⭐ A picture's head is read once (fix round, piece "fui", DeepSeek's
 * finding).
 *
 * makeStickerFromPicture checks a picked file in two steps: the file's own
 * limits from its size and name, then the picture itself from the first
 * megabyte of its bytes. The head read is the expensive one (a slice, an
 * arrayBuffer, a header walk), so it must happen exactly once per picture and
 * its answer - the real type and the picture's own size - is what the rest of
 * the check uses. A second read would be work done twice for one yes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeStickerFromPicture } from '../../src/packages/stickers/makeSticker.js';
import { MAX_SIZE_SCAN } from '../../src/packages/images/files.js';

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

/** A small, well-formed PNG a child's picture could be. */
function png(width = WIDTH, height = HEIGHT) {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // RGBA
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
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
let realSlice;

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
  realSlice = Blob.prototype.slice;
  globalThis.createImageBitmap = async () => ({ width: WIDTH, height: HEIGHT, close() {} });
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return {
      drawImage() {},
      putImageData() {},
      getImageData: () => ({ data: aiPixels(), width: WIDTH, height: HEIGHT }),
    };
  };
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    callback(new Blob([png()], { type: 'image/png' }));
  };
});

afterAll(() => {
  globalThis.createImageBitmap = realBitmap;
  HTMLCanvasElement.prototype.getContext = realContext;
  HTMLCanvasElement.prototype.toBlob = realToBlob;
  Blob.prototype.slice = realSlice;
});

/** Every head read of `blob` while `work` runs: a slice of the size scan's length. */
async function headReads(blob, work) {
  const reads = [];
  Blob.prototype.slice = function slice(start, end, type) {
    if (start === 0 && end === MAX_SIZE_SCAN) reads.push(this);
    return realSlice.call(this, start, end, type);
  };
  try {
    await work();
  } finally {
    Blob.prototype.slice = realSlice;
  }
  return reads;
}

describe('makeStickerFromPicture', () => {
  it('reads the picture head once, and one yes is the only answer', async () => {
    const source = new File([png()], 'dragon.png', { type: 'image/png' });
    const reads = await headReads(source, async () => {
      const made = await makeStickerFromPicture(source);
      expect(made.blob.type).toBe('image/png');
    });
    expect(reads.length).toBe(1);
  });

  it('refuses an empty file with the same words as every other picked picture', async () => {
    await expect(makeStickerFromPicture(new File([], 'empty.png', { type: 'image/png' })))
      .rejects.toThrow('That file is empty. Please choose another picture.');
  });

  it('refuses a file over the size cap before reading a byte of it', async () => {
    const huge = { size: 30 * 1024 * 1024, type: 'image/png', name: 'huge.png', slice: Blob.prototype.slice };
    const reads = await headReads(huge, async () => {
      await expect(makeStickerFromPicture(/** @type {Blob} */ (huge)))
        .rejects.toThrow('That picture is 30.0 MB. Please choose one under 25 MB.');
    });
    // Nothing was read for a file that is refused on its size alone.
    expect(reads.length).toBe(0);
  });

  it('refuses bytes that are not a picture, and a picture that is far too big', async () => {
    await expect(makeStickerFromPicture(new File([new Uint8Array(64)], 'notes.png', { type: 'image/png' })))
      .rejects.toThrow('That picture is not a PNG or JPEG.');
    // A head walk: 9000 px on its longest side is refused before any decoding,
    // and the size comes from that same one read.
    const wide = png(9000, 10);
    const reads = await headReads(new File([wide], 'wide.png', { type: 'image/png' }), async () => {
      await expect(makeStickerFromPicture(new File([wide], 'wide.png', { type: 'image/png' })))
        .rejects.toThrow('That picture has too many pixels for this laptop. Try a smaller photo.');
    });
    expect(reads.length).toBe(1);
  });
});

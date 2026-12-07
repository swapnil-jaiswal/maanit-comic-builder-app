import { describe, it, expect } from 'vitest';
import { fitInside, placeOnPage, PAGE_SHARE } from '../../src/packages/images/resize.js';
import { makePaperTransparent, paperLevel, paperToWhite } from '../../src/packages/images/cleanup.js';
import { addAssetCommand, assetInUse } from '../../src/core/assetEdits.js';
import { checkPictureFile, pictureMime, pictureSignature, pictureSize, sizeAllowed, MAX_PICTURE_BYTES } from '../../src/packages/images/files.js';
import { LIMITS, PAGE_SIZE } from '../../src/format/comic.js';

/**
 * A whole, well-formed PNG that declares the given size: the 8-byte signature,
 * an IHDR chunk, one (empty) IDAT chunk and the IEND chunk that ends it. The
 * checks read chunk lengths and types only, never a CRC, so the CRCs here are
 * zeros; the app's own canvas output carries real ones.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
function completePng(width, height) {
  const u32 = (value) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  const chunk = (type, data) => [
    ...u32(data.length),
    ...[...type].map((c) => c.charCodeAt(0)),
    ...data,
    0, 0, 0, 0, // CRC: not checked by the size reader
  ];
  const bytes = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...u32(width), ...u32(height), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', []),
    ...chunk('IEND', []),
  ];
  return new Uint8Array(bytes);
}

/** A PNG stub with only the signature and a bare IHDR: no picture, no end. */
function pngStub(width, height) {
  const full = completePng(width, height);
  return full.slice(0, 24);
}

describe('fitInside', () => {
  it('shrinks the long side to the limit and keeps the shape', () => {
    expect(fitInside(3200, 2400, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitInside(2400, 3200, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it('never makes a small picture bigger', () => {
    expect(fitInside(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitInside(40, 30, 1600)).toEqual({ width: 40, height: 30 });
  });

  it('uses the comic format limit by default', () => {
    expect(LIMITS.maxImageSide).toBe(1600);
    expect(fitInside(2000, 1000)).toEqual({ width: 1600, height: 800 });
  });

  it('keeps a very thin picture at least one pixel tall', () => {
    const size = fitInside(4000, 3, 1600);
    expect(size.width).toBe(1600);
    expect(size.height).toBe(1);
  });

  it('rounds to whole pixels and stays inside the limit', () => {
    const size = fitInside(1001, 777, 500);
    expect(Number.isInteger(size.width)).toBe(true);
    expect(Number.isInteger(size.height)).toBe(true);
    expect(Math.max(size.width, size.height)).toBe(500);
  });

  it('refuses a picture with no size', () => {
    expect(() => fitInside(0, 100)).toThrow();
    expect(() => fitInside(100, Number.NaN)).toThrow();
  });
});

describe('placeOnPage', () => {
  it('centres a wide picture and takes at most 60% of the page', () => {
    const place = placeOnPage(4000, 3000);
    expect(place.w).toBe(Math.round(PAGE_SIZE.width * PAGE_SHARE));
    expect(place.h).toBe(558);
    expect(place.x).toBe(Math.round((PAGE_SIZE.width - place.w) / 2));
    expect(place.y).toBe(Math.round((PAGE_SIZE.height - place.h) / 2));
    expect(place.w).toBeLessThanOrEqual(PAGE_SIZE.width * PAGE_SHARE);
    expect(place.h).toBeLessThanOrEqual(PAGE_SIZE.height * PAGE_SHARE);
  });

  it('fits a tall picture by its height', () => {
    const place = placeOnPage(1000, 4000);
    expect(place.h).toBe(Math.round(PAGE_SIZE.height * PAGE_SHARE));
    expect(place.h).toBeLessThanOrEqual(PAGE_SIZE.height * PAGE_SHARE);
    expect(place.w).toBe(263);
    expect(place.x + place.w).toBeLessThanOrEqual(PAGE_SIZE.width);
  });

  it('scales a small picture up to 60% of the page, centred', () => {
    // Page units are bigger than pixels, so a small picture grows to fit.
    const place = placeOnPage(200, 100);
    expect(place.w).toBe(Math.round(PAGE_SIZE.width * PAGE_SHARE));
    expect(place.h).toBe(372);
    expect(place.x).toBe(Math.round((PAGE_SIZE.width - place.w) / 2));
    expect(place.y).toBe(Math.round((PAGE_SIZE.height - place.h) / 2));
  });

  it('works on a different page size', () => {
    const place = placeOnPage(2000, 2000, 600, 800);
    expect(place.w).toBe(360);
    expect(place.h).toBe(360);
    expect(place.x).toBe(120);
    expect(place.y).toBe(220);
  });

  it('refuses nonsense numbers', () => {
    expect(() => placeOnPage(0, 10)).toThrow();
    expect(() => placeOnPage(10, 10, 0, 100)).toThrow();
  });
});

/** Build a tiny RGBA picture from a list of [r, g, b, a?] pixels. */
function pixels(list) {
  const data = new Uint8ClampedArray(list.length * 4);
  list.forEach((p, i) => {
    data[i * 4] = p[0];
    data[i * 4 + 1] = p[1];
    data[i * 4 + 2] = p[2];
    data[i * 4 + 3] = p.length > 3 ? p[3] : 255;
  });
  return data;
}

/** The pixels of a byte array back as a list, for reading in a test. */
function readBack(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 4) out.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
  return out;
}

/** A synthetic sketch: lots of pale paper and one dark pencil line. */
function sketch() {
  const paper = [];
  for (let i = 0; i < 18; i += 1) paper.push([214, 204, 186, 255]);
  return pixels([...paper, [40, 34, 28, 255]]);
}

describe('paperToWhite', () => {
  it('finds the paper colour as the 90th percentile of brightness', () => {
    expect(paperLevel(sketch())).toBeGreaterThan(180);
    expect(paperLevel(sketch())).toBeLessThan(230);
  });

  it('turns the paper pure white at strength 1 and keeps the line dark', () => {
    const data = paperToWhite(sketch(), { strength: 1 });
    const list = readBack(data);
    for (const [r, g, b] of list.slice(0, 18)) expect([r, g, b]).toEqual([255, 255, 255]);
    const [lineR, lineG, lineB] = list[18];
    expect(Math.max(lineR, lineG, lineB)).toBeLessThan(60);
  });

  it('cleans the paper at the default strength of 0.8 too', () => {
    const list = readBack(paperToWhite(sketch(), { strength: 0.8 }));
    expect(list[0].slice(0, 3)).toEqual([255, 255, 255]);
    expect(list[18][0]).toBeLessThan(60);
  });

  it('leaves the picture alone at strength 0', () => {
    const data = sketch();
    const before = [...data];
    paperToWhite(data, { strength: 0 });
    expect([...data]).toEqual(before);
  });

  it('comes in gradually between 0 and 0.8', () => {
    const half = readBack(paperToWhite(sketch(), { strength: 0.4 }))[0];
    expect(half[0]).toBeGreaterThan(214);
    expect(half[0]).toBeLessThan(255);
  });

  it('takes the yellow cast out of old paper', () => {
    const data = pixels([
      [232, 224, 176, 255],
      [230, 222, 175, 255],
      [225, 218, 170, 255],
      [30, 28, 26, 255],
    ]);
    const [r, , b] = readBack(paperToWhite(data, { strength: 1 }))[0];
    expect(Math.abs(r - b)).toBeLessThan(6);
    expect(r).toBe(255);
  });

  it('keeps see-through pixels see-through', () => {
    const data = pixels([
      [214, 204, 186, 0],
      [214, 204, 186, 255],
      [40, 34, 28, 255],
    ]);
    expect(readBack(paperToWhite(data, { strength: 1 }))[0][3]).toBe(0);
  });

  it('does not wreck a picture that has no paper in it', () => {
    const data = pixels([
      [20, 20, 20, 255],
      [25, 24, 23, 255],
      [18, 19, 20, 255],
    ]);
    const before = [...data];
    paperToWhite(data, { strength: 1 });
    expect([...data]).toEqual(before);
  });

  it('is safe on an empty array', () => {
    const data = new Uint8ClampedArray(0);
    expect(paperToWhite(data, { strength: 1 })).toBe(data);
  });
});

describe('makePaperTransparent', () => {
  it('makes white paper see-through and keeps dark lines', () => {
    const data = pixels([
      [250, 250, 250, 255],
      [20, 20, 20, 255],
    ]);
    const list = readBack(makePaperTransparent(data, 236));
    expect(list[0][3]).toBe(0);
    expect(list[1][3]).toBe(255);
  });

  it('gives near-white pixels a soft edge', () => {
    const list = readBack(makePaperTransparent(pixels([[218, 218, 218, 255]]), 236));
    expect(list[0][3]).toBeGreaterThan(60);
    expect(list[0][3]).toBeLessThan(190);
  });

  it('keeps a partly see-through pixel that is already faded', () => {
    const list = readBack(makePaperTransparent(pixels([[120, 120, 120, 100]]), 236));
    expect(list[0][3]).toBe(100);
  });

  it('never touches the colour, only the alpha', () => {
    const list = readBack(makePaperTransparent(pixels([[240, 231, 200, 255]]), 220));
    expect(list[0][0]).toBe(240);
    expect(list[0][1]).toBe(231);
    expect(list[0][2]).toBe(200);
  });
});

/** A comic with one empty page, enough to test the asset command. */
function miniComic() {
  return {
    format: 'comic-studio',
    version: 1,
    updatedAt: '2026-12-06T00:00:00.000Z',
    assets: {},
    pages: [{ id: 'page_1', objects: [] }],
  };
}

const ENTRY = { hash: 'a'.repeat(64), mime: 'image/jpeg', width: 800, height: 600 };

describe('addAssetCommand', () => {
  it('adds the entry and takes it away again', () => {
    const comic = miniComic();
    const command = addAssetCommand(comic, ENTRY);
    command.do();
    expect(comic.assets[ENTRY.hash]).toEqual(ENTRY);
    command.undo();
    expect(comic.assets[ENTRY.hash]).toBeUndefined();
  });

  it('keeps the entry when a picture on a page still uses it', () => {
    const comic = miniComic();
    const command = addAssetCommand(comic, ENTRY);
    command.do();
    comic.pages[0].objects.push({ id: 'obj_1', type: 'image', assetHash: ENTRY.hash });
    expect(assetInUse(comic, ENTRY.hash)).toBe(true);
    command.undo();
    expect(comic.assets[ENTRY.hash]).toEqual(ENTRY);
  });

  it('does not remove a picture the comic already had', () => {
    const comic = miniComic();
    comic.assets[ENTRY.hash] = { ...ENTRY, width: 400, height: 300 };
    const command = addAssetCommand(comic, ENTRY);
    command.do();
    command.undo();
    expect(comic.assets[ENTRY.hash]).toEqual({ ...ENTRY, width: 400, height: 300 });
  });

  it('refuses to go past the picture limit', () => {
    const comic = miniComic();
    for (let i = 0; i < LIMITS.maxAssets; i += 1) comic.assets[String(i).padStart(64, 'b')] = { hash: String(i).padStart(64, 'b') };
    const command = addAssetCommand(comic, ENTRY);
    expect(() => command.do()).toThrow(/300/);
  });

  it('cycles: do, undo, do', () => {
    const comic = miniComic();
    const command = addAssetCommand(comic, ENTRY);
    command.do();
    command.undo();
    command.do();
    expect(comic.assets[ENTRY.hash]).toEqual(ENTRY);
  });

  it('needs a hash', () => {
    expect(() => addAssetCommand(miniComic(), { mime: 'image/png' })).toThrow();
  });
});

describe('checkPictureFile', () => {
  it('accepts a PNG or JPEG', () => {
    expect(checkPictureFile({ name: 'a.png', type: 'image/png', size: 1000 })).toEqual({ ok: true, mime: 'image/png', size: 1000 });
    expect(checkPictureFile({ name: 'a.jpg', type: 'image/jpeg', size: 10 }).ok).toBe(true);
  });

  it('refuses a file that is too big, with a friendly message', () => {
    const result = checkPictureFile({ name: 'big.jpg', type: 'image/jpeg', size: MAX_PICTURE_BYTES + 1 });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/25 MB/);
  });

  it('refuses other kinds of file', () => {
    const result = checkPictureFile({ name: 'notes.txt', type: 'text/plain', size: 20 });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/PNG or JPEG/);
  });

  it('guesses the type from the name when the browser does not know it', () => {
    expect(pictureMime({ name: 'PHOTO.JPG', type: '' })).toBe('image/jpeg');
    expect(pictureMime({ name: 'art.PNG' })).toBe('image/png');
    expect(pictureMime({ name: 'art.gif', type: 'image/gif' })).toBeNull();
  });

  it('refuses an empty file and nothing at all', () => {
    expect(checkPictureFile({ name: 'a.png', type: 'image/png', size: 0 }).ok).toBe(false);
    expect(checkPictureFile(null).ok).toBe(false);
  });
});

describe('pictureSize', () => {
  it('reads PNG and JPEG sizes without decoding', async () => {
    const { pictureSize, sizeAllowed } = await import('../../src/packages/images/files.js');
    // A complete PNG whose header says 20000 x 20000: signature, IHDR, one
    // empty IDAT and the IEND that ends it.
    const png = completePng(20000, 20000);
    expect(pictureSize(png)).toEqual({ width: 20000, height: 20000 });
    expect(sizeAllowed(pictureSize(png))).toBe(false);
    // JPEG: SOI, an APP0 segment, then SOF0 with height 1000 and width 2000.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xe8, 0x07, 0xd0, 0x03, 0, 0, 0,
    ]);
    expect(pictureSize(jpeg)).toEqual({ width: 2000, height: 1000 });
    expect(sizeAllowed(pictureSize(jpeg))).toBe(true);
    expect(pictureSize(new Uint8Array([1, 2, 3]))).toBe(null);
    // An unreadable size is refused, not waved through.
    expect(sizeAllowed(null)).toBe(false);
  });

  it('reads only a real PNG or JPEG signature, not just the first byte', () => {
    const text = new TextEncoder().encode('this is not a picture');
    expect(pictureSignature(text)).toBe(null);
    // A PNG missing the last two signature bytes is not a PNG.
    expect(pictureSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]))).toBe(null);
    expect(pictureSize(text)).toBe(null);
    expect(sizeAllowed(pictureSize(text))).toBe(false);
  });

  it('refuses a PNG stub that stops after the header', async () => {
    const { pictureSize, sizeAllowed } = await import('../../src/packages/images/files.js');
    // 24 bytes: the signature and a bare IHDR, so no IDAT (no pixels) and no
    // IEND. Its size is still readable, but there is no picture behind it.
    const stub = pngStub(64, 64);
    expect(stub.length).toBe(24);
    expect(pictureSignature(stub)).toBe('image/png');
    expect(pictureSize(stub)).toBe(null);
    expect(sizeAllowed(pictureSize(stub))).toBe(false);
  });

  it('refuses a PNG whose chunks run off the end of the bytes', async () => {
    const { pictureSize } = await import('../../src/packages/images/files.js');
    const whole = completePng(32, 32);
    // The IHDR length field now claims more data than the file holds.
    const lying = whole.slice();
    lying.set([0x7f, 0xff, 0xff, 0xff], 8);
    expect(pictureSize(lying)).toBe(null);
  });

  it('finds a JPEG size after a 100 KB camera EXIF block', async () => {
    const { pictureSize, sizeAllowed } = await import('../../src/packages/images/files.js');
    // Two full-size APP1 segments (the most one segment can hold is 64 KB),
    // then SOF0: the same shape as a camera photo with a big EXIF block.
    const sofAt = 2 + 2 * (2 + 65533);
    const bytes = new Uint8Array(sofAt + 13);
    bytes.set([0xff, 0xd8]);
    for (let n = 0; n < 2; n += 1) {
      bytes.set([0xff, 0xe1, 0xff, 0xfd], 2 + n * (2 + 65533));
    }
    // SOF0 with height 900 and width 1200.
    bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x84, 0x04, 0xb0, 0x03, 0, 0, 0], sofAt);
    expect(sofAt).toBeGreaterThan(100 * 1024);
    const size = pictureSize(bytes);
    expect(size).toEqual({ width: 1200, height: 900 });
    expect(sizeAllowed(size)).toBe(true);
  });
});

describe('checkPictureBytes', () => {
  it('refuses text that is called a PNG', async () => {
    const { checkPictureBytes } = await import('../../src/packages/images/files.js');
    const text = new Blob(['not a picture'], { type: 'image/png' });
    expect(await checkPictureBytes(text)).toEqual({ ok: false, message: 'That picture is not a PNG or JPEG.' });
  });

  it('refuses a PNG stub that is only a header and a signature', async () => {
    const { checkPictureBytes } = await import('../../src/packages/images/files.js');
    const checked = await checkPictureBytes(new Blob([pngStub(64, 64)], { type: 'image/png' }));
    expect(checked.ok).toBe(false);
    expect(checked.message).toBe('That picture could not be read. Please try another one.');
  });

  it('accepts a real PNG from its bytes and reports its size', async () => {
    const { checkPictureBytes } = await import('../../src/packages/images/files.js');
    const bytes = Uint8Array.from(
      globalThis.atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
      (c) => c.charCodeAt(0),
    );
    const checked = await checkPictureBytes(new Blob([bytes], { type: 'text/plain' }));
    expect(checked.ok).toBe(true);
    expect(checked.mime).toBe('image/png');
    expect(checked.size).toEqual({ width: 1, height: 1 });
  });
});

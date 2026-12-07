// @vitest-environment jsdom
/**
 * 🧑‍🎨 My stuff reads a picked picture's own bytes before it decodes it, so a
 * huge photo is refused before it fills the memory of the old laptop.
 *
 * The size lives after the EXIF block in a camera photo, and a phone writes a
 * big one: this drives the real dialog with a 1200 x 800 JPEG that carries two
 * full APP1 segments (about 128 KB, well past the 64 KB head the panel used to
 * read), and the picture must be accepted, not refused as "too many pixels".
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';

const WIDTH = 1200;
const HEIGHT = 800;

/**
 * A camera JPEG: SOI, two full APP1 (EXIF) segments, then the SOF0 that holds
 * the size (1200 x 800) and the end marker. The decoder is stubbed below, so
 * only the shape the size reader walks has to be right.
 * @returns {Uint8Array}
 */
function bigExifJpeg() {
  const appLength = 65533; // the most one APP1 segment can hold
  const sofAt = 2 + 2 * (2 + appLength);
  const bytes = new Uint8Array(sofAt + 13 + 2);
  bytes.set([0xff, 0xd8], 0);
  for (let n = 0; n < 2; n += 1) {
    const at = 2 + n * (2 + appLength);
    // FFE1, then the length (which counts its own two bytes).
    bytes.set([0xff, 0xe1, (appLength >> 8) & 0xff, appLength & 0xff], at);
  }
  // SOF0: length 17, 8-bit samples, height 800, width 1200, one component.
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x04, 0xb0, 0x03, 0, 0, 0], sofAt);
  bytes.set([0xff, 0xd9], sofAt + 13);
  return bytes;
}

/** jsdom has no canvas: the picture "decodes" to plain pixels and "encodes" back. */
function stubCanvas(blob) {
  if (typeof globalThis.ImageData !== 'function') {
    globalThis.ImageData = class ImageData {
      constructor(data, width, height) {
        this.data = data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data);
        this.width = width;
        this.height = height;
      }
    };
  }
  globalThis.createImageBitmap = async () => ({ width: WIDTH, height: HEIGHT, close() {} });
  HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    putImageData() {},
    getImageData: () => ({ data: new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255), width: WIDTH, height: HEIGHT }),
  });
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    this.width = 0;
    this.height = 0;
    callback(blob);
  };
}

/**
 * The picture step's file box is never put on the page (it is opened by
 * clicking its button), so the test answers that click with a chosen file.
 */
function answerFileChooser(blob, name) {
  const real = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return real.call(this);
    Object.defineProperty(this, 'files', { value: [new File([blob], name, { type: 'image/jpeg' })], configurable: true });
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
  return () => { HTMLInputElement.prototype.click = real; };
}

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((dialog) => dialog.remove());
});

describe('🧑‍🎨 My stuff and a phone photo with a big EXIF block', () => {
  it('accepts a 1200 x 800 JPEG whose EXIF block is past 64 KB', async () => {
    const photo = bigExifJpeg();
    expect(photo.length).toBeGreaterThan(100 * 1024);
    const assets = await AssetStore.open();
    const blob = new Blob([photo], { type: 'image/jpeg' });
    stubCanvas(blob);

    const editor = new Editor({ comic: createComic('Photo'), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '➕ New object from a picture').click();
    const restore = answerFileChooser(photo, 'phone.jpg');
    try {
      [...document.querySelectorAll('dialog.mychars-dialog button')]
        .find((b) => b.textContent === '📁 Choose a picture').click();
      const keep = () => [...document.querySelectorAll('dialog.mychars-dialog button')]
        .find((b) => b.textContent === '✔️ Keep it');
      await vi.waitFor(() => expect(keep().disabled).toBe(false));
      const message = () => document.querySelector('dialog.mychars-dialog .mychars-message').textContent;
      expect(message()).not.toContain('too many pixels');
      keep().click();
    } finally {
      restore();
    }

    // The picture was read and kept: the comic holds its bytes.
    await vi.waitFor(() => expect(Object.keys(editor.comic.assets).length).toBe(1));
    expect(Object.values(editor.comic.assets)[0]).toMatchObject({ mime: 'image/jpeg' });
    registry.get('mychars').deactivate?.();
  });
});

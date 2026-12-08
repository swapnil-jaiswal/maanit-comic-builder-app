// @vitest-environment jsdom
/**
 * A save in 🧺 My stuff that goes wrong takes its picture bytes back out of the
 * store — but only the ones it just wrote, and only while nothing wants them.
 *
 * The guard answers a question about "now", and the answer has to still be true
 * when the bytes go. A cast save (🧺 My cast) can take the same picture in the
 * moment between the guard's answer and the delete, and the delete would then
 * take away a picture the new item points at. So the delete path asks the guard
 * once more, in the same tick as the delete; a save registers its claim
 * synchronously, before it opens any transaction, which is what makes that
 * second look enough.
 *
 * This drives the real dialog, like test/packages/mychars-failed-save.test.js:
 * a comic too full to keep the picture makes the save fail after the bytes were
 * written, which is the moment the delete path runs.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore, hashBlob } from '../../src/core/assets.js';
import { setCastSource, claimHashes } from '../../src/core/castGuard.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { recount } from '../../src/core/sizeBudget.js';

/** A real 20×20 PNG: the picture step checks the bytes before it shows them. */
const BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
  'base64',
);
const WIDTH = 20;
const HEIGHT = 20;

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

/** A comic so nearly full that keeping one more picture has to fail. */
function fullComic() {
  const comic = createComic('Too full');
  comic.title = 'x'.repeat(7_999_500);
  recount(comic);
  return comic;
}

/** Answer the picture step's file box with a chosen file. */
function answerFileChooser(blob) {
  const real = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return real.call(this);
    Object.defineProperty(this, 'files', { value: [new File([blob], 'car.png', { type: 'image/png' })], configurable: true });
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
  return () => { HTMLInputElement.prototype.click = real; };
}

/** Pick `blob` in the open picture step and press its keep button. */
async function keepPicture(blob) {
  const buttons = () => [...document.querySelectorAll('dialog.mychars-dialog button')];
  buttons().find((b) => b.textContent === '➕ New object from a picture').click();
  const restore = answerFileChooser(blob);
  try {
    buttons().find((b) => b.textContent === '📁 Choose a picture').click();
    const keep = () => buttons().find((b) => b.textContent === '✔️ Keep it');
    await vi.waitFor(() => expect(keep().disabled).toBe(false));
    keep().click();
  } finally {
    restore();
  }
}

const message = () => document.querySelector('dialog.mychars-dialog .mychars-message').textContent;

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  setCastSource(null);
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((dialog) => dialog.remove());
});

describe('a failed 🧺 My stuff save and the guard', () => {
  it('leaves the picture alone when a cast save takes it just as the guard answers', async () => {
    const assets = await AssetStore.open();
    const blob = new Blob([BYTES], { type: 'image/png' });
    const hash = await hashBlob(blob);
    stubCanvas(blob);
    const editor = new Editor({ comic: fullComic(), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    // My cast answers "nothing"... and a save of these very pictures begins
    // while that answer is being read: after the answer, before the bytes go.
    // That is exactly the window the guard's last, synchronous look closes.
    /** @type {(() => void) | null} */
    let release = null;
    setCastSource({
      // Read by the guard, which copies the answer into a Set: the claim lands
      // during that copy, so the answer it is about to use is already stale.
      usedHashes: async () => ({
        [Symbol.iterator]() {
          release = claimHashes([hash]);
          return [][Symbol.iterator]();
        },
      }),
    });
    try {
      await keepPicture(blob);
      await vi.waitFor(() => expect(message()).toContain('This comic is full'));
      // The delete path asks the guard once more, in the same tick as the
      // delete, so the pictures the save is holding stay on the laptop.
      expect(release).toBeTruthy();
      expect(await assets.has(hash)).toBe(true);
    } finally {
      if (release) release();
    }
    registry.get('mychars').deactivate?.();
  });

  it('leaves the picture alone when 🧺 My cast cannot be read at all', async () => {
    const assets = await AssetStore.open();
    const blob = new Blob([BYTES], { type: 'image/png' });
    const hash = await hashBlob(blob);
    stubCanvas(blob);
    const editor = new Editor({ comic: fullComic(), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    setCastSource({ usedHashes: async () => { throw new Error('locked'); } });
    await keepPicture(blob);
    await vi.waitFor(() => expect(message()).toContain('This comic is full'));
    // An unreadable cast might hold this picture, so its bytes stay.
    expect(await assets.has(hash)).toBe(true);
    registry.get('mychars').deactivate?.();
  });
});

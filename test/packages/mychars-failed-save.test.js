// @vitest-environment jsdom
/**
 * A failed save in 🧺 My stuff may take its picture bytes out of the store
 * again — but pictures are kept once per content hash, and every comic that
 * shows the same picture points at that one copy. Deleting bytes that were
 * already there therefore breaks another (saved) comic.
 *
 * This drives the real dialog: the same picture another comic already holds is
 * picked in a comic that is too full to keep it, so the save fails after the
 * bytes were written.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore, hashBlob } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { recount } from '../../src/core/sizeBudget.js';

/**
 * The app checks a picture's own bytes before it decodes it, so these fixtures
 * are real 20×20 PNGs (a flat colour, 81 bytes each), not made-up bytes: a
 * picture that is not a PNG or has no readable size is refused, and then the
 * save this test is about never happens.
 */
const BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
  'base64',
);
/** A second, different picture: the same size, different pixels, other bytes. */
const OTHER_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGMQpAAwjGoe1TyqeVTzwGoGAPE3T7GzldP1AAAAAElFTkSuQmCC',
  'base64',
);
const WIDTH = 20;
const HEIGHT = 20;

/** jsdom has no canvas: the picture "decodes" to plain pixels and "encodes" back. */
function stubCanvas(blob) {
  // jsdom knows no ImageData either; the app only reads data/width/height.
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
function fullComic(title) {
  const comic = createComic(title);
  comic.title = 'x'.repeat(7_999_500);
  recount(comic);
  return comic;
}

/**
 * The picture step's file box is never put on the page (it is opened by
 * clicking its button), so the test answers that click with a chosen file.
 */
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

/** Pick `blob` in the open picture step of `tab` and press its keep button. */
async function keepPicture(tab, blob) {
  const buttons = [...document.querySelectorAll('dialog.mychars-dialog button')];
  const text = (node) => node.textContent;
  buttons.find((b) => text(b) === `➕ New ${tab} from a picture`).click();
  const restore = answerFileChooser(blob);
  try {
    [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '📁 Choose a picture').click();
    const keep = () => [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '✔️ Keep it');
    await vi.waitFor(() => expect(keep().disabled).toBe(false));
    keep().click();
  } finally {
    restore();
  }
}

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((dialog) => dialog.remove());
});

describe('a failed 🧺 My stuff save and the picture bytes', () => {
  it('leaves alone bytes another comic already had', async () => {
    const assets = await AssetStore.open();
    // Another comic saved this very picture earlier: the bytes are its only copy.
    const entry = await assets.put(new Blob([BYTES], { type: 'image/png' }), { width: WIDTH, height: HEIGHT });
    expect(await assets.has(entry.hash)).toBe(true);
    stubCanvas(new Blob([BYTES], { type: 'image/png' }));

    const editor = new Editor({ comic: fullComic('Too full'), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    await keepPicture('object', new Blob([BYTES], { type: 'image/png' }));

    const message = () => document.querySelector('dialog.mychars-dialog .mychars-message').textContent;
    await vi.waitFor(() => expect(message()).toContain('This comic is full'));
    // The save failed — the comic is unchanged …
    expect(editor.comic.assets).toEqual({});
    // … and the picture the other comic shows is still on the laptop.
    expect(await assets.has(entry.hash)).toBe(true);
    registry.get('mychars').deactivate?.();
  });

  it('takes back the bytes its own failed save had just written', async () => {
    const assets = await AssetStore.open();
    // A picture nothing else has ever held.
    const own = OTHER_BYTES;
    stubCanvas(new Blob([own], { type: 'image/png' }));
    const editor = new Editor({ comic: fullComic('Too full'), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    await keepPicture('object', new Blob([own], { type: 'image/png' }));

    // Nothing else ever had these bytes, so they must not linger in the store.
    const message = () => document.querySelector('dialog.mychars-dialog .mychars-message').textContent;
    await vi.waitFor(() => expect(message()).toContain('This comic is full'));
    expect(await assets.has(await hashBlob(new Blob([own], { type: 'image/png' })))).toBe(false);
    registry.get('mychars').deactivate?.();
  });
});

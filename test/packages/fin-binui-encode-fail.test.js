// @vitest-environment jsdom
/**
 * A picture that cannot be made must not leave ✔️ Keep it disabled for ever
 * (finding 5).
 *
 * A tap on the picture re-encodes it, and ✔️ Save waits for that encode. When
 * the encode rejects — an empty canvas, a browser that cannot make pictures —
 * the wait was cleared but the button was re-enabled only on the successful way
 * out, so the child was left with a Save/Keep button that never came back and
 * nothing said about why.
 *
 * This drives the real dialog, as mychars-failed-save.test.js does.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';

/** A real 20 × 20 PNG (a flat colour): the app reads the size from its bytes. */
const BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
  'base64',
);
const WIDTH = 20;
const HEIGHT = 20;

/** What the canvas' toBlob hands back: a picture, or nothing at all. */
const canvasState = { blob: null };

/**
 * jsdom has no canvas: the picture "decodes" to plain opaque pixels and
 * "encodes" back to whatever `canvasState.blob` is (null = it came out empty).
 */
function stubCanvas() {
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
    callback(canvasState.blob);
  };
}

/** The picture step's file box is answered with this file when it is clicked. */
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

/** Open the picture step of the object tab on `blob` and wait for the taps. */
async function openPictureStep(blob) {
  document.querySelector('#mychars-tab-object').click();
  const buttons = [...document.querySelectorAll('dialog.mychars-dialog button')];
  buttons.find((b) => b.textContent === '➕ New object from a picture').click();
  const restore = answerFileChooser(blob);
  try {
    [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '📁 Choose a picture').click();
    // The picture is ready to be tapped once the keep button can be pressed.
    await vi.waitFor(() => expect(keepButton().disabled).toBe(false));
  } finally {
    restore();
  }
}

/** The picture step's own save button. */
function keepButton() {
  return [...document.querySelectorAll('dialog.mychars-dialog button')]
    .find((b) => b.textContent === '✔️ Keep it');
}

/** What the dialog's message line says. */
function message() {
  return document.querySelector('dialog.mychars-dialog .mychars-message').textContent;
}

beforeEach(() => {
  document.body.textContent = '';
  canvasState.blob = new Blob([BYTES], { type: 'image/png' });
  stubCanvas();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((dialog) => dialog.remove());
});

describe('a picture that could not be made (finding 5)', () => {
  it('says so, and puts ✔️ Keep it back so the child can carry on', async () => {
    const assets = await AssetStore.open();
    const editor = new Editor({ comic: createComic('Taps'), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);

    await openPictureStep(new Blob([BYTES], { type: 'image/png' }));
    expect(keepButton().disabled).toBe(false);

    // From here every picture the stage makes comes out empty, so the tap's
    // re-encode rejects — the way a browser that cannot make pictures does.
    canvasState.blob = null;
    const preview = /** @type {HTMLCanvasElement} */ (document.querySelector('dialog.mychars-dialog canvas.mychars-preview'));
    preview.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 5, bubbles: true }));

    await vi.waitFor(() => expect(message()).toContain('That picture could not be prepared.'));
    // The wait is over: the button is not left disabled with nothing to press.
    expect(keepButton().disabled).toBe(false);
    // And the tap was taken, so its Undo is there as it was.
    const undo = [...document.querySelectorAll('dialog.mychars-dialog button')]
      .find((b) => b.textContent === '↩️ Undo the last tap');
    expect(undo.disabled).toBe(false);

    registry.get('mychars').deactivate?.();
  });
});

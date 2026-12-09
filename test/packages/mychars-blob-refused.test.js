// @vitest-environment jsdom
/**
 * A phone whose storage refuses a write (WebKit refuses Blobs outright, and
 * such a failure arrives with no error on the transaction) must not leave
 * ✔️ Keep it dead: the child gets a message and can press it again.
 *
 * This drives the real 🧺 My stuff picture step with a store that fails the way
 * WebKit does — a request error, `transaction.error` null — so reading
 * `e.message` off the rejection used to throw before the button came back.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';

/** A real 20×20 PNG (81 bytes, a flat colour). */
const BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
  'base64',
);
const WEBKIT_FAILURE = 'Error preparing Blob/File data to be stored in object store';

const realPut = IDBObjectStore.prototype.put;
const realGetAllKeys = IDBObjectStore.prototype.getAllKeys;

/** Fail every write the way WebKit fails one: a request error, not a throw. */
function refuseWrite(store) {
  const listeners = [];
  const failure = Object.assign(new Error(WEBKIT_FAILURE), { name: 'UnknownError' });
  const request = {
    result: undefined,
    error: failure,
    addEventListener(type, fn) {
      if (type === 'error') listeners.push(fn);
    },
  };
  realGetAllKeys.call(store); // keep the transaction open until the abort lands
  queueMicrotask(() => {
    for (const fn of listeners) fn();
    try {
      store.transaction.abort();
    } catch {
      // Already gone: nothing left to abort.
    }
  });
  return request;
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
  globalThis.createImageBitmap = async () => ({ width: 20, height: 20, close() {} });
  HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    putImageData() {},
    getImageData: () => ({ data: new Uint8ClampedArray(20 * 20 * 4).fill(255), width: 20, height: 20 }),
  });
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    this.width = 0;
    this.height = 0;
    callback(blob);
  };
}

/** The picture step's file box is opened by a click; answer it with `blob`. */
function answerFileChooser(blob) {
  const real = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return real.call(this);
    Object.defineProperty(this, 'files', { value: [new File([blob], 'car.png', { type: 'image/png' })], configurable: true });
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
  return () => {
    HTMLInputElement.prototype.click = real;
  };
}

const buttons = () => [...document.querySelectorAll('dialog.mychars-dialog button')];
const keepButton = () => buttons().find((b) => b.textContent === '✔️ Keep it');
const message = () => document.querySelector('dialog.mychars-dialog .mychars-message').textContent;

beforeEach(() => {
  document.body.textContent = '';
  IDBObjectStore.prototype.put = function put(value, key) {
    return refuseWrite(this);
  };
});

afterEach(() => {
  IDBObjectStore.prototype.put = realPut;
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((dialog) => dialog.remove());
});

describe('🧺 My stuff when the store refuses the picture', () => {
  it('says what happened and lets the child press ✔️ Keep it again', async () => {
    const assets = await AssetStore.open();
    stubCanvas(new Blob([BYTES], { type: 'image/png' }));
    const editor = new Editor({ comic: createComic('Photograph'), assets });
    const { registry } = await import('../../src/core/registry.js');
    await import('../../src/packages/mychars/index.js');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    registry.get('mychars').activate(editor);
    document.querySelector('#mychars-tab-object').click();

    buttons().find((b) => b.textContent === '➕ New object from a picture').click();
    const restore = answerFileChooser(new Blob([BYTES], { type: 'image/png' }));
    try {
      buttons().find((b) => b.textContent === '📁 Choose a picture').click();
      await vi.waitFor(() => expect(keepButton().disabled).toBe(false));
      keepButton().click();
      // The save failed: the child is told so, in words, and the button is back.
      await vi.waitFor(() => expect(message()).toContain(WEBKIT_FAILURE));
      expect(keepButton().disabled).toBe(false);
    } finally {
      restore();
    }
    registry.get('mychars').deactivate?.();
  });
});

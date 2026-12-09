// @vitest-environment jsdom
/**
 * PR 41 review round 2, item 3: Save while a tap is still being turned into a
 * picture.
 *
 * A tap (or Undo) changes the picture on the stage, but toPng() takes a while.
 * ✔️ Keep it stayed enabled through that moment, so pressing it at once saved
 * the OLD picture. Save now waits for the newest encode. The fake toBlob here
 * is asynchronous on purpose: a synchronous one hides the race.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { registry } from '../../src/core/registry.js';
import '../../src/packages/mychars/index.js';

const W = 12;
const H = 12;
/** A patch only a tap takes away. */
const PATCH = [255, 255, 205];
const FIGURE = [0, 0, 0];

/** Every picture whose encode began, newest last: { image, fire }. */
let encodes = [];
/** While true, toBlob holds its answer until the test lets it go. */
let hold = false;
/** The pictures the store was handed, in order. */
let stored = [];

function pixels() {
  const data = new Uint8ClampedArray(W * H * 4);
  const put = (x, y, [r, g, b], alpha = 255) => {
    const at = (y * W + x) * 4;
    data[at] = r; data[at + 1] = g; data[at + 2] = b; data[at + 3] = alpha;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, [255, 255, 255]);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) put(x, y, PATCH);
  for (let y = 4; y <= 7; y++) for (let x = 4; x <= 7; x++) put(x, y, FIGURE);
  return data;
}

function jpegFile(name = 'drawing.jpg') {
  const bytes = new Uint8Array(21);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  bytes[7] = (H >> 8) & 0xff;
  bytes[8] = H & 0xff;
  bytes[9] = (W >> 8) & 0xff;
  bytes[10] = W & 0xff;
  bytes[11] = 0x03;
  bytes.set([0xff, 0xd9], 19);
  return new File([bytes], name, { type: 'image/jpeg' });
}

/** jsdom has no canvas: the picture decodes to these pixels. */
function stubCanvas() {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      if (typeof data === 'number') {
        this.width = data;
        this.height = width;
        this.data = new Uint8ClampedArray(data * width * 4);
        return;
      }
      this.data = data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data);
      this.width = width;
      this.height = height;
    }
  };
  globalThis.createImageBitmap = async () => ({ width: W, height: H, close() {} });
  HTMLCanvasElement.prototype.getContext = function getContext() {
    const element = this;
    return {
      drawImage() {},
      putImageData(image) { element.__image = image; },
      getImageData: () => ({ data: pixels(), width: W, height: H }),
    };
  };
  // Asynchronous on purpose: the answer comes a moment later, as a real
  // browser's encode does.
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    const element = this;
    const image = element.__image;
    const fire = () => {
      const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
      blob.__image = image;
      element.width = 0;
      element.height = 0;
      callback(blob);
    };
    encodes.push({ image, fire });
    if (!hold) fire();
    else encodes[encodes.length - 1].held = true;
  };
}

function answerFileChooser(file) {
  const real = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return real.call(this);
    Object.defineProperty(this, 'files', { value: [file], configurable: true });
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
  return () => { HTMLInputElement.prototype.click = real; };
}

const dialog = () => document.querySelector('dialog.mychars-dialog');
const buttonNamed = (name) => [...dialog().querySelectorAll('button')].find((b) => b.textContent === name);
const preview = () => dialog().querySelector('canvas.mychars-preview');
/** The newest picture whose encode finished. */
const lastImage = () => [...encodes].reverse().find((e) => !e.held)?.image;

function alphaAt(image, spot) {
  return image.data[(spot.y * image.width + spot.x) * 4 + 3];
}

/** Open My stuff on the "new object from a picture" step. */
async function openStep(editor) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
  registry.get('mychars').activate(editor);
  dialog().querySelector('#mychars-tab-object').click();
  [...dialog().querySelectorAll('button')].find((b) => b.textContent === '➕ New object from a picture').click();
}

async function choosePicture() {
  const restore = answerFileChooser(jpegFile());
  const before = encodes.length;
  try {
    buttonNamed('📁 Choose a picture').click();
  } finally {
    restore();
  }
  await vi.waitFor(() => expect(encodes.length).toBeGreaterThan(before));
  await vi.waitFor(() => expect(preview().width).toBeGreaterThan(0));
}

let editor = null;

beforeEach(async () => {
  document.body.textContent = '';
  encodes = [];
  stored = [];
  hold = false;
  stubCanvas();
  const assets = await AssetStore.open();
  const realPut = assets.put.bind(assets);
  assets.put = async (blob, size) => {
    stored.push(blob.__image);
    return realPut(blob, size);
  };
  editor = new Editor({ comic: createComic('Save'), assets });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((node) => node.remove());
});

describe('✔️ Keep it waits for the newest picture', () => {
  it('is disabled while a tap encodes, and keeps the tapped picture', async () => {
    await openStep(editor);
    await choosePicture();
    const before = lastImage();
    expect(alphaAt(before, { x: 2, y: 2 })).toBe(255);

    // A tap, with its encode held: the picture on the stage is new, the
    // picture ready to be saved is not yet.
    hold = true;
    preview().dispatchEvent(new MouseEvent('click', { clientX: 2, clientY: 2, bubbles: true }));
    await vi.waitFor(() => expect(encodes.some((e) => e.held)).toBe(true));

    const keep = buttonNamed('✔️ Keep it');
    expect(keep.disabled).toBe(true);

    // The encode lands: the tapped picture is the one ready to keep.
    hold = false;
    for (const e of encodes.filter((entry) => entry.held)) e.fire();
    await vi.waitFor(() => expect(keep.disabled).toBe(false));

    keep.click();
    await vi.waitFor(() => expect(stored.length).toBe(1));
    // The patch the tap took away is gone from what was saved.
    expect(alphaAt(stored[0], { x: 2, y: 2 })).toBe(0);
    expect(alphaAt(stored[0], { x: 5, y: 5 })).toBe(255);
  });
});

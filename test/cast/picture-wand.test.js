// @vitest-environment jsdom
/**
 * The picture step's wand, driven for real (My cast, wave 2 "picture" piece).
 *
 * Three things the step was missing are checked against the real dialog, not
 * against the helpers alone:
 *  - the strength of the wand is a choice a child can see and change ("a
 *    little", "normal", "a lot"), and a stronger wand takes away more;
 *  - a tap on the picture takes away the patch the wand left behind, and one
 *    press of Undo puts it back;
 *  - the buttons that were built for this step are on it: 📷 Photo of my
 *    drawing, and the pose buttons in the "add a pose" step.
 *
 * jsdom has no canvas, so a picture "decodes" to the pixels written here and
 * "encodes" by handing the finished pixels back: `saved` holds every picture
 * that was made ready to be stored, which is exactly what Save would keep.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { WAND_LABELS, WAND_ORDER } from '../../src/packages/mychars/background.js';

const W = 12;
const H = 12;
/** A leftover patch 50 away from the white: kept by "normal" (40), gone at "a lot" (70). */
const PATCH = [255, 255, 205];
const FIGURE = [0, 0, 0];

/** Every picture made ready to be stored, newest last. */
let saved = [];
/** The editor the picture step is working on. */
let editor = null;

/**
 * The picture: a class-white background, a black figure in the middle, and a
 * pale patch in one corner that only a strong wand takes away.
 * @returns {Uint8ClampedArray}
 */
function pixels() {
  const data = new Uint8ClampedArray(W * H * 4);
  const put = (x, y, [r, g, b], alpha = 255) => {
    const at = (y * W + x) * 4;
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = alpha;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, [255, 255, 255]);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) put(x, y, PATCH);
  for (let y = 4; y <= 7; y++) for (let x = 4; x <= 7; x++) put(x, y, FIGURE);
  return data;
}

/** A tiny JPEG: SOI, an SOF0 that says 12 x 12, and EOI. */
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

/** jsdom has no canvas: the picture decodes to these pixels and encodes back. */
function stubCanvas() {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      if (typeof data === 'number') {
        // ImageData(width, height): an empty picture, as a crop makes one.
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
      putImageData(image) {
        // Only the encode canvas counts: the stage's own canvas just shows it.
        if (!element.classList.contains('mychars-preview')) saved.push(image);
      },
      getImageData: () => ({ data: pixels(), width: W, height: H }),
    };
  };
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    this.width = 0;
    this.height = 0;
    callback(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
  };
}

/** The file box is never on the page (its button opens it), so answer that click. */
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
const buttons = () => [...document.querySelectorAll('dialog.mychars-dialog button')];
const buttonNamed = (name) => buttons().find((b) => b.textContent === name);
const preview = () => document.querySelector('dialog.mychars-dialog canvas.mychars-preview');
const lastSaved = () => saved[saved.length - 1];

/** Every pixel of one colour still showing in the picture that will be saved. */
function pixelsOf(image, [r, g, b]) {
  const found = [];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const at = (y * image.width + x) * 4;
      if (image.data[at + 3] > 200 && image.data[at] === r && image.data[at + 1] === g && image.data[at + 2] === b) {
        found.push({ x, y });
      }
    }
  }
  return found;
}

/** Open My stuff on the "new object from a picture" step. */
async function openStep(editor) {
  const { registry } = await import('../../src/core/registry.js');
  await import('../../src/packages/mychars/index.js');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
  registry.get('mychars').activate(editor);
  document.querySelector('#mychars-tab-object').click();
  buttons().find((b) => b.textContent === '➕ New object from a picture').click();
}

/** Choose the test picture and wait for the first picture to be ready. */
async function choosePicture() {
  const restore = answerFileChooser(jpegFile());
  const before = saved.length;
  try {
    buttonNamed('📁 Choose a picture').click();
  } finally {
    restore();
  }
  await vi.waitFor(() => expect(saved.length).toBeGreaterThan(before));
  return before;
}

beforeEach(async () => {
  document.body.textContent = '';
  saved = [];
  stubCanvas();
  const assets = await AssetStore.open();
  editor = new Editor({ comic: createComic('Wand'), assets });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('dialog.mychars-dialog').forEach((node) => node.remove());
});

describe('the picture step and its wand', () => {
  it('offers three strengths of wand, and a stronger one takes away more', async () => {
    await openStep(editor);
    await choosePicture();

    // The three strengths are there, as words a child can read, and "normal"
    // is the one it starts on.
    const radios = WAND_ORDER.map((key) => dialog().querySelector(`input[type="radio"][value="${key}"]`));
    for (const radio of radios) expect(radio).not.toBeNull();
    expect(radios.map((radio) => radio.parentElement.textContent.trim())).toEqual(
      WAND_ORDER.map((key) => WAND_LABELS[key]),
    );
    expect(radios[1].checked).toBe(true);

    // At "normal" the pale patch is still there.
    expect(pixelsOf(lastSaved(), PATCH).length).toBeGreaterThan(0);

    // "a lot" takes it away; the figure stays.
    const strong = saved.length;
    radios[2].click();
    await vi.waitFor(() => expect(saved.length).toBeGreaterThan(strong));
    expect(pixelsOf(lastSaved(), PATCH)).toEqual([]);
    expect(pixelsOf(lastSaved(), FIGURE).length).toBeGreaterThan(0);

    // And back to "a little", which keeps even more than "normal" does.
    const gentle = saved.length;
    radios[0].click();
    await vi.waitFor(() => expect(saved.length).toBeGreaterThan(gentle));
    expect(pixelsOf(lastSaved(), PATCH).length).toBeGreaterThan(0);
    expect(document.querySelector('dialog.mychars-dialog').querySelector('input[value="little"]').checked).toBe(true);
  });

  it('a tap takes away the patch the wand left, and Undo puts it back', async () => {
    await openStep(editor);
    await choosePicture();
    expect(pixelsOf(lastSaved(), PATCH).length).toBeGreaterThan(0);

    const undo = buttonNamed('↩️ Undo the last tap');
    expect(undo).not.toBeNull();
    expect(undo.disabled).toBe(true);

    // Tap the middle of the pale patch, in the picture's own pixels.
    const spot = pixelsOf(lastSaved(), PATCH)[4];
    const before = saved.length;
    preview().dispatchEvent(new MouseEvent('click', { clientX: spot.x, clientY: spot.y, bubbles: true }));
    await vi.waitFor(() => expect(saved.length).toBeGreaterThan(before));
    expect(pixelsOf(lastSaved(), PATCH)).toEqual([]);
    expect(pixelsOf(lastSaved(), FIGURE).length).toBeGreaterThan(0);
    expect(undo.disabled).toBe(false);

    // Undo puts the patch back, and there is nothing left to undo.
    const tapped = saved.length;
    undo.click();
    await vi.waitFor(() => expect(saved.length).toBeGreaterThan(tapped));
    expect(pixelsOf(lastSaved(), PATCH).length).toBeGreaterThan(0);
    expect(undo.disabled).toBe(true);
  });

  it('mounts the photo button and the pose buttons that were built for it', async () => {
    await openStep(editor);
    // 📷 Photo of my drawing: the phone's camera, or a picture picked here.
    const photo = buttonNamed('📷 Photo of my drawing');
    expect(photo).not.toBeNull();
    expect(photo.hidden).toBe(false);
    expect(photo.closest('[hidden]')).toBeNull();

    // The pose buttons belong to "add a pose", not to a new object.
    expect(document.querySelector('dialog.mychars-dialog [role="radiogroup"]')).not.toBeNull();

    // Now a character, so the pose step can be opened: one picture, one pose.
    const poseButtons = () => [...document.querySelectorAll('dialog.mychars-dialog button[data-pose]')];
    const character = {
      id: 'char-wand', name: 'Mia', style: 'picture', parts: {}, colors: {},
      poses: [{ name: 'standing', hash: 'w'.repeat(64) }],
    };
    editor.comic.assets[character.poses[0].hash] = {
      hash: character.poses[0].hash, mime: 'image/png', width: 200, height: 400,
    };
    editor.comic.characters.push(character);
    document.querySelector('#mychars-tab-characters').click();
    await vi.waitFor(() => expect(buttons().some((b) => b.textContent === '➕ Add a pose')).toBe(true));
    buttons().find((b) => b.textContent === '➕ Add a pose').click();

    await vi.waitFor(() => expect(poseButtons().length).toBeGreaterThan(0));
    // A pose the character already has cannot be asked for again.
    const standing = poseButtons().find((b) => b.dataset.pose === 'standing');
    expect(standing.disabled).toBe(true);
    const waving = poseButtons().find((b) => b.dataset.pose === 'waving');
    expect(waving).not.toBeNull();
    waving.click();
    const poseName = [...document.querySelectorAll('dialog.mychars-dialog input.mychars-text')]
      .find((input) => input.closest('label') && input.closest('label').textContent.trim() === 'Pose name');
    expect(poseName.value).toBe('waving');
  });
});
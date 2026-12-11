import { describe, it, expect, afterEach } from 'vitest';
import {
  ONE_PASTE_ENABLED, COPY_PICTURE_FAILED, canCopyBoth, clipboardMode, copyPicture, copyPictureAndWords,
} from '../../src/packages/aipicture/continuity/clipboard.js';
import { REFERENCE_SIDE, referenceSize } from '../../src/packages/aipicture/continuity/reference.js';

class FakeItem { constructor(parts) { this.parts = parts; } static supports() { return true; } }
const fakeWin = (over = {}) => ({ ClipboardItem: FakeItem, navigator: { clipboard: { write: () => Promise.resolve() } }, ...over });
const realItem = globalThis.ClipboardItem;
afterEach(() => { globalThis.ClipboardItem = realItem; });

describe('which flow', () => {
  it('two pastes (C) is the default until the manual check', () => {
    expect(ONE_PASTE_ENABLED).toBe(false);
    expect(clipboardMode(fakeWin())).toBe('two');
  });
  it('one paste (B) only when switched on and the browser can', () => {
    expect(clipboardMode(fakeWin(), { enabled: true })).toBe('one');
    expect(clipboardMode(fakeWin({ ClipboardItem: undefined }), { enabled: true })).toBe('two');
  });
  it('canCopyBoth asks ClipboardItem.supports when it exists', () => {
    class No extends FakeItem { static supports(t) { return t !== 'image/png'; } }
    expect(canCopyBoth(fakeWin())).toBe(true);
    expect(canCopyBoth(fakeWin({ ClipboardItem: No }))).toBe(false);
    expect(canCopyBoth(fakeWin({ navigator: {} }))).toBe(false);
  });
});

describe('copying', () => {
  const png = new Blob(['x'], { type: 'image/png' });
  it('B writes one item with a picture and words', async () => {
    globalThis.ClipboardItem = FakeItem;
    let written;
    const r = await copyPictureAndWords(png, 'hello', { write: (items) => { written = items; return Promise.resolve(); } });
    expect(r).toEqual({ ok: true });
    expect(written).toHaveLength(1);
    expect(Object.keys(written[0].parts).sort()).toEqual(['image/png', 'text/plain']);
  });
  it('C step 1 writes the picture alone', async () => {
    globalThis.ClipboardItem = FakeItem;
    let written;
    await copyPicture(Promise.resolve(png), { write: (items) => { written = items; return Promise.resolve(); } });
    expect(Object.keys(written[0].parts)).toEqual(['image/png']);
  });
  it('a refusal is a message, never a throw', async () => {
    globalThis.ClipboardItem = FakeItem;
    const r = await copyPicture(png, { write: () => Promise.reject(new Error('NotAllowed')) });
    expect(r).toEqual({ ok: false, reason: COPY_PICTURE_FAILED });
    const r2 = await copyPicture(png, {});
    expect(r2.ok).toBe(false);
  });
});

describe('referenceSize', () => {
  it('shrinks the longest side to 1024, keeps the shape, never enlarges', () => {
    expect(REFERENCE_SIDE).toBe(1024);
    expect(referenceSize(1600, 1000)).toEqual({ width: 1024, height: 640 });
    expect(referenceSize(1000, 1600)).toEqual({ width: 640, height: 1024 });
    expect(referenceSize(500, 300)).toEqual({ width: 500, height: 300 });
    expect(referenceSize(5000, 1, 1024)).toEqual({ width: 1024, height: 1 });
  });
  it('refuses nonsense', () => {
    expect(() => referenceSize(0, 10)).toThrow(RangeError);
    expect(() => referenceSize(10, NaN)).toThrow(RangeError);
  });
});

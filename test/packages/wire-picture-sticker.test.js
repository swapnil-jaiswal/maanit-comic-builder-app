// @vitest-environment jsdom
/* global Blob -- jsdom and node both have it */
/**
 * 🌟 My stickers: a picture put on the page as a sticker of the child's own
 * (piece "wire", point 1).
 *
 * The picture bytes, the comic's asset entry and a `{ type: 'sticker',
 * assetHash }` object are one undo step; the sticker takes 200 page units on
 * its longest side, lands in the middle of the panel the child is working in,
 * and steps 16 px aside when the last one landed on the same spot — the same
 * rules the sticker library places pack stickers by.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AssetStore, hashBlob } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { LONG_SIDE, STEP, placePictureSticker } from '../../src/packages/stickers/pictureSticker.js';

/** Any PNG bytes: the store hashes them and never decodes them here. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
const blob = () => new Blob([PNG], { type: 'image/png' });

let editor;

beforeEach(async () => {
  editor = new Editor({ comic: createComic('Picture sticker test'), assets: await AssetStore.open() });
});

describe('placing a picture sticker', () => {
  it('adds one sticker holding the picture, at longest side 200, as one undo step', async () => {
    const object = await placePictureSticker(editor, { blob: blob(), width: 400, height: 400, name: 'Rocket' });

    expect(object.type).toBe('sticker');
    expect(object.assetHash).toBe(await hashBlob(blob()));
    expect(object.assetRef).toBe('');
    expect(object.tint).toBe(null);
    expect(object.w).toBe(LONG_SIDE);
    expect(object.h).toBe(LONG_SIDE);
    expect(editor.currentPage.objects).toHaveLength(1);
    expect(editor.comic.assets[object.assetHash]).toMatchObject({ width: 400, height: 400, mime: 'image/png' });
    expect(editor.selection).toEqual([object.id]);

    // One Ctrl+Z takes the object and its bytes away together.
    expect(editor.stack.done).toHaveLength(1);
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(Object.keys(editor.comic.assets)).toHaveLength(0);
  });

  it('keeps a wide picture wide and lands it in the middle of the page', async () => {
    const object = await placePictureSticker(editor, { blob: blob(), width: 800, height: 400 });
    expect(object.w).toBe(LONG_SIDE);
    expect(object.h).toBe(LONG_SIDE / 2);
    const page = editor.comic.page;
    expect(object.x).toBe(Math.round((page.width - object.w) / 2));
    expect(object.y).toBe(Math.round((page.height - object.h) / 2));
  });

  it('steps the second sticker 16 px aside instead of stacking it', async () => {
    const first = await placePictureSticker(editor, { blob: blob(), width: 400, height: 400 });
    const second = await placePictureSticker(editor, { blob: blob(), width: 400, height: 400 });
    expect(second.x).toBe(first.x + STEP);
    expect(second.y).toBe(first.y + STEP);
    expect(editor.currentPage.objects).toHaveLength(2);
    // Two taps are two undo steps, never one merged step.
    expect(editor.stack.done).toHaveLength(2);
  });

  it('copies a picture kept in My cast by its hash, with no shelf tag', async () => {
    // The bytes are already on the device (My cast keeps the hashes), and the
    // cast item records the size; the comic gets its own entry for them.
    const store = editor.assets;
    const stored = await store.put(blob(), { width: 300, height: 150 });
    editor = new Editor({ comic: createComic('Cast sticker test'), assets: store });

    const object = await placePictureSticker(editor, {
      hash: stored.hash, mime: stored.mime, width: stored.width, height: stored.height, name: 'Rocket',
    });

    expect(object.type).toBe('sticker');
    expect(object.assetHash).toBe(stored.hash);
    expect(object.w).toBe(LONG_SIDE);
    expect(object.h).toBe(LONG_SIDE / 2);
    expect(editor.comic.assets[stored.hash]).toMatchObject({ width: 300, height: 150, mime: 'image/png' });
    // A sticker is not a 🧺 My stuff item: using one never writes a shelf tag.
    expect(editor.comic.assets[stored.hash].shelf).toBeUndefined();
  });

  it('says so, in plain words, when there is no picture to place', async () => {
    await expect(placePictureSticker(editor, { width: 400, height: 400 }))
      .rejects.toThrow('There is no picture to put on the page.');
    // A hash nobody stored, with no size to go by, is a picture that is gone.
    await expect(placePictureSticker(editor, { hash: 'a'.repeat(64) }))
      .rejects.toThrow('That picture is missing, so it cannot be put on the page.');
  });
});

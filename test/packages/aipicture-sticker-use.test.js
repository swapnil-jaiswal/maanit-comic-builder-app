// @vitest-environment jsdom
/**
 * ✔️ Use this sticker, in one undo step (piece "make", point 3).
 *
 * The picture bytes, the comic's asset entry and the object on the page are
 * three edits. They go in together, so one Ctrl+Z takes the sticker away whole
 * — and takes its bytes with it, because nothing else shows them.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { placeSticker } from '../../src/packages/aipicture/index.js';
import { PLACED_SIDE, STICKER_SIDE } from '../../src/packages/stickers/makeSticker.js';

/** Any PNG bytes: the store hashes them and never decodes them here. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

let editor;

beforeEach(async () => {
  editor = new Editor({ comic: createComic('Sticker test'), assets: await AssetStore.open() });
});

describe('placing a made sticker', () => {
  it('adds one picture sticker at sticker size, in one undo step', async () => {
    const object = await placeSticker(editor, { blob: new Blob([PNG], { type: 'image/png' }), width: STICKER_SIDE, height: STICKER_SIDE });

    expect(object).not.toBeNull();
    // The child's own sticker is a sticker holding a picture (format v6), not
    // an image object: it can be turned and tipped like any other sticker.
    expect(object.type).toBe('sticker');
    expect(typeof object.assetHash).toBe('string');
    expect(Object.prototype.hasOwnProperty.call(editor.comic.assets, object.assetHash)).toBe(true);
    expect(object.assetRef).toBe('');
    // Stored at STICKER_SIDE pixels, drawn at PLACED_SIDE page units.
    expect(object.w).toBe(PLACED_SIDE);
    expect(object.h).toBe(PLACED_SIDE);
    expect(editor.currentPage.objects).toHaveLength(1);
    expect(Object.keys(editor.comic.assets)).toHaveLength(1);
    expect(editor.selection).toEqual([object.id]);

    // One Ctrl+Z: the object and the bytes go together.
    expect(editor.stack.done).toHaveLength(1);
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(Object.keys(editor.comic.assets)).toHaveLength(0);
  });

  it('puts the second sticker beside the first, not on top of it', async () => {
    const blob = () => new Blob([PNG], { type: 'image/png' });
    const first = await placeSticker(editor, { blob: blob(), width: STICKER_SIDE, height: STICKER_SIDE });
    const second = await placeSticker(editor, { blob: blob(), width: STICKER_SIDE, height: STICKER_SIDE });
    expect(second.x).toBeGreaterThan(first.x);
    expect(second.y).toBeGreaterThan(first.y);
    expect(editor.currentPage.objects).toHaveLength(2);
  });
});

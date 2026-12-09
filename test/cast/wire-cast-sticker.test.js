/**
 * 🎭 My cast keeps the child's own stickers (piece "wire", points 2 and 4).
 *
 * A picture sticker on a page is `{ type: 'sticker', assetHash }`. Keeping it
 * ("🌟 Keep as my sticker", or Save to My cast) writes a cast item of kind
 * 'sticker' — the fourth kind — named by the child's words; using it writes the
 * picture into the comic and puts a sticker back on the page, as ONE undo step,
 * with no 🧺 My stuff shelf tag anywhere.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { CAST_FULL_MESSAGE, CAST_LIMITS, CastFullError, CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { placePictureSticker, LONG_SIDE } from '../../src/packages/stickers/pictureSticker.js';
import { saveToCast, useFromCast } from '../../src/packages/mychars/cast.js';
import { png } from './helpers.js';

/** A hash that is always 64 hex letters, for the filler items. */
const H = (n) => String(n).padStart(2, '0').repeat(32);

/** One database, its two stores, and an editor on a fresh comic. */
async function world(comic = createComic('sticker cast')) {
  const idb = new IDBFactory();
  const assets = await AssetStore.open(idb);
  const castStore = await CastStore.open(idb);
  const editor = new Editor({ comic, assets });
  return { assets, castStore, editor };
}

/** A picture sticker on the page, the way ✨ Make with ChatGPT places one. */
async function stickerOn(editor, note = 'rocket') {
  const blob = new Blob([png({ note })], { type: 'image/png' });
  return placePictureSticker(editor, { blob, width: 400, height: 400, name: 'Rocket' });
}

describe('keeping a picture sticker in My cast', () => {
  it('saves kind sticker with the child\'s words as its name and its picture size', async () => {
    const { castStore, editor } = await world();
    const object = await stickerOn(editor);

    const saved = await saveToCast(editor, castStore, { kind: 'sticker', id: object.assetHash, name: '  a   happy   rocket  ' });
    expect(saved.created).toBe(true);

    const item = await castStore.get(saved.castId);
    expect(item.kind).toBe('sticker');
    // The words are cleaned, and kept to the name limit.
    expect(item.name).toBe('a happy rocket');
    expect(item.hash).toBe(object.assetHash);
    // A sticker records its picture's size, so a card lays out without the store.
    expect(item.width).toBe(400);
    expect(item.height).toBe(400);
    expect(item.assets[object.assetHash]).toMatchObject({ mime: 'image/png', width: 400, height: 400 });
  });

  it('cuts a long name to 40 letters and falls back to My sticker', async () => {
    const { castStore, editor } = await world();
    const object = await stickerOn(editor);

    const long = await saveToCast(editor, castStore, { kind: 'sticker', id: object.assetHash, name: 'r'.repeat(60) });
    expect((await castStore.get(long.castId)).name).toHaveLength(40);

    const bare = await saveToCast(editor, castStore, { kind: 'sticker', id: object.assetHash, name: '   ' });
    expect((await castStore.get(bare.castId)).name).toBe('My sticker');
  });

  it('says a picture that is not in the comic cannot be kept', async () => {
    const { castStore, editor } = await world();
    await expect(saveToCast(editor, castStore, { kind: 'sticker', id: H(9), name: 'Rocket' }))
      .rejects.toThrow('That picture is not in this comic.');
  });

  it('says My cast is full when 50 stickers are already kept', async () => {
    const { castStore, editor } = await world();
    const object = await stickerOn(editor);
    for (let i = 0; i < CAST_LIMITS.perKind; i += 1) {
      await castStore.put(createCastItem({ kind: 'sticker', name: `Kept ${i}`, hash: H(i), width: 4, height: 4 }));
    }
    const error = await saveToCast(editor, castStore, { kind: 'sticker', id: object.assetHash, name: 'Rocket' })
      .then(() => null, (e) => e);
    expect(error).toBeInstanceOf(CastFullError);
    // The child reads My cast's own words, never a number of our own.
    expect(error.message).toBe(CAST_FULL_MESSAGE);
  });
});

describe('using a kept sticker', () => {
  it('puts a picture sticker on the page in one undo step, with no shelf tag', async () => {
    const { assets, castStore, editor } = await world();
    const object = await stickerOn(editor);
    const saved = await saveToCast(editor, castStore, { kind: 'sticker', id: object.assetHash, name: 'Rocket' });
    const item = await castStore.get(saved.castId);

    // Another comic, which has never held that picture: using the item copies
    // it in.
    const other = new Editor({ comic: createComic('other comic'), assets });
    const objectId = await useFromCast(other, castStore, saved.castId);

    const sticker = other.currentPage.objects.find((o) => o.id === objectId);
    expect(sticker.type).toBe('sticker');
    expect(sticker.assetHash).toBe(item.hash);
    expect(sticker.tint).toBe(null);
    expect(Math.max(sticker.w, sticker.h)).toBe(LONG_SIDE);
    expect(other.comic.assets[item.hash]).toBeTruthy();
    // A sticker is not a 🧺 My stuff item: no shelf tag is written.
    expect(other.comic.assets[item.hash].shelf).toBeUndefined();
    expect(other.selection).toEqual([objectId]);
    expect(validateComic(other.comic)).toEqual({ ok: true, errors: [] });

    // One Ctrl+Z: the object and the copied picture go together.
    expect(other.stack.done).toHaveLength(1);
    other.stack.undo();
    expect(other.currentPage.objects).toHaveLength(0);
    expect(Object.keys(other.comic.assets)).toHaveLength(0);
  });

  it('says a sticker that is no longer in My cast cannot be used', async () => {
    const { assets, castStore } = await world();
    const other = new Editor({ comic: createComic('other comic'), assets });
    await expect(useFromCast(other, castStore, 'cast_gone')).rejects.toThrow('That is not in My cast any more.');
  });
});

describe('a picture sticker on the page', () => {
  it('is the shape the format accepts', async () => {
    const { editor } = await world();
    const object = await stickerOn(editor);
    expect(object.type).toBe('sticker');
    expect(createObject('sticker', { assetHash: object.assetHash }).assetHash).toBe(object.assetHash);
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });
  });
});

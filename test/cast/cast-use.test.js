/**
 * Saving a comic's own item in 🎭 My cast, using a saved item in a comic, and
 * updating the saved one. The real Editor, the real shared picture store and
 * the real cast store (fake-indexeddb) are used, so undo and the bytes are the
 * ones the app really has.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { CAST_LIMITS, CastFullError, CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic, validateComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { hasLocation } from '../../src/core/stripLocation.js';
import { saveToCast, useFromCast, updateSaved, castDiffers } from '../../src/packages/mychars/cast.js';
import { DQT, EXIF, JFIF, SCAN, jpeg, png } from './helpers.js';

/** A hash that is always 64 hex letters, for the filler items. */
const H = (n) => String(n).padStart(2, '0').repeat(32);

/** A world: one database, its two stores, and an editor on a fresh comic. */
async function world(comic = createComic('test')) {
  const idb = new IDBFactory();
  const assets = await AssetStore.open(idb);
  const castStore = await CastStore.open(idb);
  const editor = new Editor({ comic, assets });
  return { assets, castStore, editor };
}

/** Store a picture in the shared store and note it in the comic, as a tool does. */
async function addPicture(assets, comic, bytes, { mime = 'image/png', width = 2, height = 3 } = {}) {
  const blob = new Blob([bytes], { type: mime });
  const entry = await assets.put(blob, { width, height });
  comic.assets[entry.hash] = entry;
  return entry.hash;
}

/** A picture character holding the given poses. */
function character(id, name, poses) {
  return { id, name, style: 'picture', parts: {}, colors: {}, poses };
}

describe('saveToCast', () => {
  it('saveToCast stores a picture character with its poses', async () => {
    const { assets, castStore, editor } = await world();
    const standing = await addPicture(assets, editor.comic, png({ note: 'one' }));
    const waving = await addPicture(assets, editor.comic, png({ note: 'two' }));
    editor.comic.characters.push(character('char_1', 'Zap', [
      { name: 'standing', hash: standing },
      { name: 'waving', hash: waving },
    ]));

    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    expect(saved.created).toBe(true);

    const item = await castStore.get(saved.castId);
    expect(item.kind).toBe('character');
    expect(item.name).toBe('Zap');
    expect(item.poses.map((pose) => pose.name)).toEqual(['standing', 'waving']);
    expect(item.poses.map((pose) => pose.hash)).toEqual([standing, waving]);
    expect(item.assets[standing]).toEqual({ mime: 'image/png', width: 2, height: 3 });
    expect(item.assets[waving]).toEqual({ mime: 'image/png', width: 2, height: 3 });
    expect(validateComic(editor.comic).ok).toBe(true);
  });

  it('saveToCast strips location data from a JPEG pose', async () => {
    const { assets, castStore, editor } = await world();
    const bytes = jpeg(JFIF(), EXIF(), DQT(), SCAN());
    expect(hasLocation(bytes, 'image/jpeg')).toBe(true);
    const withSpot = await addPicture(assets, editor.comic, bytes, { mime: 'image/jpeg' });
    editor.comic.characters.push(character('char_1', 'Zap', [{ name: 'standing', hash: withSpot }]));

    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    const item = await castStore.get(saved.castId);
    const keptHash = item.poses[0].hash;

    expect(keptHash).not.toBe(withSpot);
    expect(item.assets[keptHash]).toEqual({ mime: 'image/jpeg', width: 2, height: 3 });
    const kept = await assets.get(keptHash);
    expect(kept).toBeInstanceOf(Blob);
    expect(hasLocation(new Uint8Array(await kept.arrayBuffer()), 'image/jpeg')).toBe(false);
    // The budget counts the bytes that are really kept, not the old picture.
    expect(item.bytes).toBe(kept.size);
  });

  it('saveToCast saves an object shelf item and a background', async () => {
    const { assets, castStore, editor } = await world();
    const car = await addPicture(assets, editor.comic, png({ note: 'car' }));
    editor.comic.assets[car] = {
      ...editor.comic.assets[car], shelf: 'object', label: 'red car', shelvedAt: '2026-12-08T10:00:00.000Z',
    };
    const yard = await addPicture(assets, editor.comic, png({ note: 'yard' }));
    editor.comic.assets[yard] = {
      ...editor.comic.assets[yard], shelf: 'background', label: '', shelvedAt: '2026-12-08T11:00:00.000Z',
    };

    const object = await saveToCast(editor, castStore, { kind: 'object', id: car });
    const savedCar = await castStore.get(object.castId);
    expect(savedCar.kind).toBe('object');
    expect(savedCar.name).toBe('red car');
    expect(savedCar.hash).toBe(car);
    expect(savedCar.assets[car]).toEqual({ mime: 'image/png', width: 2, height: 3 });

    const background = await saveToCast(editor, castStore, { kind: 'background', id: yard });
    const savedYard = await castStore.get(background.castId);
    expect(savedYard.kind).toBe('background');
    // A background with no name of its own still needs a name a child can read.
    expect(savedYard.name).toBe('My background');
    expect(savedYard.hash).toBe(yard);
  });

  it('saveToCast shows My cast is full', async () => {
    const { assets, castStore, editor } = await world();
    const hash = await addPicture(assets, editor.comic, png({ note: 'one' }));
    editor.comic.characters.push(character('char_1', 'Zap', [{ name: 'standing', hash }]));
    for (let i = 0; i < CAST_LIMITS.perKind; i += 1) {
      await castStore.put(createCastItem({
        kind: 'character',
        name: `Filler ${i}`,
        poses: [{ name: 'standing', hash: H(i) }],
        assets: { [H(i)]: { mime: 'image/png', width: 1, height: 1 } },
      }));
    }
    await expect(saveToCast(editor, castStore, { kind: 'character', id: 'char_1' }))
      .rejects.toBeInstanceOf(CastFullError);
    expect(await castStore.list()).toHaveLength(CAST_LIMITS.perKind);
  });
});

describe('useFromCast', () => {
  /** Save one character from a first comic, and hand back a second, empty comic. */
  async function savedZap() {
    const first = await world();
    const standing = await addPicture(first.assets, first.editor.comic, png({ note: 'one' }));
    first.editor.comic.characters.push(character('char_1', 'Zap', [{ name: 'standing', hash: standing }]));
    const saved = await saveToCast(first.editor, first.castStore, { kind: 'character', id: 'char_1' });
    // The same device: a second comic opens on the same shared picture store.
    const second = new Editor({ comic: createComic('second'), assets: first.assets });
    return { ...first, second, saved, standing };
  }

  it('useFromCast copies the character into a new comic and places it', async () => {
    const { second, castStore, saved } = await savedZap();
    const objectId = await useFromCast(second, castStore, saved.castId);

    const copy = second.comic.characters.find((c) => c.castId === saved.castId);
    expect(copy).toBeDefined();
    expect(copy.name).toBe('Zap');
    expect(copy.style).toBe('picture');
    expect(copy.poses.map((pose) => pose.name)).toEqual(['standing']);
    expect(second.currentPage.objects.map((o) => o.id)).toEqual([objectId]);
    expect(second.currentPage.objects[0]).toMatchObject({ type: 'character', characterId: copy.id, expression: 'standing' });
    expect(validateComic(second.comic).ok).toBe(true);
  });

  it('useFromCast is one undo step', async () => {
    const { second, castStore, saved } = await savedZap();
    await useFromCast(second, castStore, saved.castId);
    expect(Object.keys(second.comic.assets)).toHaveLength(1);

    expect(second.stack.undo()).toBe(true);
    expect(second.comic.characters).toHaveLength(0);
    expect(second.currentPage.objects).toHaveLength(0);
    expect(Object.keys(second.comic.assets)).toHaveLength(0);
    expect(second.stack.undoLabel).toBeNull();
  });

  it('using the same item twice places the existing copy', async () => {
    const { second, castStore, saved } = await savedZap();
    await useFromCast(second, castStore, saved.castId);
    await useFromCast(second, castStore, saved.castId);

    expect(second.comic.characters).toHaveLength(1);
    expect(second.currentPage.objects).toHaveLength(2);
    expect(second.currentPage.objects.every((o) => o.characterId === second.comic.characters[0].id)).toBe(true);
  });

  it('useFromCast avoids a name clash with a different Zap', async () => {
    const { second, castStore, saved, standing } = await savedZap();
    // A different Zap, made in this comic: not a copy of the saved one.
    second.comic.characters.push(character('char_other', 'Zap', [{ name: 'standing', hash: standing }]));

    await useFromCast(second, castStore, saved.castId);
    const copy = second.comic.characters.find((c) => c.castId === saved.castId);
    expect(copy).toBeDefined();
    expect(copy.name).toBe('Zap (2)');
    expect(second.comic.characters.find((c) => c.id === 'char_other').name).toBe('Zap');
  });
});

describe('updateSaved', () => {
  it('updateSaved only adds poses', async () => {
    const { assets, castStore, editor } = await world();
    const standing = await addPicture(assets, editor.comic, png({ note: 'one' }));
    const waving = await addPicture(assets, editor.comic, png({ note: 'two' }));
    const jumping = await addPicture(assets, editor.comic, png({ note: 'three' }));
    const zap = character('char_1', 'Zap', [
      { name: 'standing', hash: standing },
      { name: 'waving', hash: waving },
    ]);
    editor.comic.characters.push(zap);
    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });

    // The copy in the comic was made from the saved one: a pose was taken away
    // from it and another one was added.
    zap.castId = saved.castId;
    zap.poses = [{ name: 'standing', hash: standing }, { name: 'jumping', hash: jumping }];

    const result = await updateSaved(editor, castStore, saved.castId);
    expect(result.added).toBe(1);

    const item = await castStore.get(saved.castId);
    expect(item.poses.map((pose) => pose.name)).toEqual(['standing', 'waving', 'jumping']);
    expect(item.poses.map((pose) => pose.hash)).toEqual([standing, waving, jumping]);
    expect(item.assets[jumping]).toEqual({ mime: 'image/png', width: 2, height: 3 });
  });
});

describe('castDiffers', () => {
  it('castDiffers is true only when the comic has extra poses', () => {
    const item = { poses: [{ hash: H(1) }, { hash: H(2) }] };
    expect(castDiffers(item, { poses: [{ hash: H(1) }] })).toBe(false);
    expect(castDiffers(item, { poses: [{ hash: H(1) }, { hash: H(2) }] })).toBe(false);
    expect(castDiffers(item, { poses: [{ hash: H(1) }, { hash: H(2) }, { hash: H(3) }] })).toBe(true);
    // Nothing saved, or nothing in the comic: nothing to add.
    expect(castDiffers(null, { poses: [{ hash: H(3) }] })).toBe(false);
    expect(castDiffers(item, null)).toBe(false);
  });
});

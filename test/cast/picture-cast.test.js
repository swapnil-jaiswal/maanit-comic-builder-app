/**
 * My cast keeps a pose the size it was, and knows a pose it already has even
 * after its location data was taken out (My cast, wave 2 "picture" piece).
 *
 * Two things went wrong on the way into My cast and on the way out of it:
 *  - `pose.scale` was dropped, so a pose that was drawn bigger than the plain
 *    fit came back small;
 *  - My cast stores the picture with its location data taken out, while the
 *    comic keeps the original, so the two hashes differ and the comic always
 *    looked newer than the saved item: every Update added the same pose again
 *    ("waving 2", "waving 3").
 *
 * The real editor, the real shared picture store and the real cast store
 * (fake-indexeddb) are used, so the hashes are the ones the app really makes.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { castDiffers, saveToCast, updateSaved } from '../../src/packages/mychars/cast.js';
import { DQT, EXIF, JFIF, SCAN, exifChunk, jpeg, png } from './helpers.js';

/** A world: one database, its two stores, and an editor on a fresh comic. */
async function world() {
  const idb = new IDBFactory();
  const assets = await AssetStore.open(idb);
  const castStore = await CastStore.open(idb);
  const editor = new Editor({ comic: createComic('test'), assets });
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

describe('My cast keeps a pose the size it was', () => {
  it('saveToCast writes the scale a pose carries', async () => {
    const { assets, castStore, editor } = await world();
    const standing = await addPicture(assets, editor.comic, png({ note: 'one' }));
    const wide = await addPicture(assets, editor.comic, png({ note: 'two' }));
    editor.comic.characters.push(character('char_1', 'Mia', [
      { name: 'standing', hash: standing },
      { name: 'arms out', hash: wide, scale: 3 },
    ]));

    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    const item = await castStore.get(saved.castId);
    expect(item.poses.map((pose) => pose.name)).toEqual(['standing', 'arms out']);
    // The first pose is the plain fit, so it needs no number of its own.
    expect(item.poses[0].scale).toBeUndefined();
    expect(item.poses[1].scale).toBe(3);
  });

  it('Update writes the scale of the pose it adds', async () => {
    const { assets, castStore, editor } = await world();
    const standing = await addPicture(assets, editor.comic, png({ note: 'one' }));
    editor.comic.characters.push(character('char_1', 'Mia', [{ name: 'standing', hash: standing }]));
    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    // The copy in the comic is the one that was saved: Update works on it.
    editor.comic.characters[0].castId = saved.castId;

    const wide = await addPicture(assets, editor.comic, png({ note: 'two' }));
    editor.comic.characters[0].poses.push({ name: 'arms out', hash: wide, scale: 2.5 });
    const result = await updateSaved(editor, castStore, saved.castId);
    expect(result.added).toBe(1);

    const item = await castStore.get(saved.castId);
    const added = item.poses.find((pose) => pose.name === 'arms out');
    expect(added.scale).toBe(2.5);
  });
});

describe('My cast and a pose whose location data came out', () => {
  it('does not look newer than the saved item, so Update adds nothing', async () => {
    const { assets, castStore, editor } = await world();
    const bytes = jpeg(JFIF(), EXIF(), DQT(), SCAN());
    const original = await addPicture(assets, editor.comic, bytes, { mime: 'image/jpeg' });
    editor.comic.characters.push(character('char_1', 'Zap', [{ name: 'standing', hash: original }]));

    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    const item = await castStore.get(saved.castId);

    // The item keeps the cleaned bytes, under a hash of their own.
    expect(item.poses[0].hash).not.toBe(original);
    expect(item.poses[0].source).toBe(original);
    // The comic keeps the original, and that is the same pose: no badge.
    expect(castDiffers(item, editor.comic.characters[0])).toBe(false);
    // Pressing Update finds nothing to add, and changes nothing.
    const again = await updateSaved(editor, castStore, saved.castId);
    expect(again.added).toBe(0);
    const after = await castStore.get(saved.castId);
    expect(after.poses.map((pose) => pose.name)).toEqual(['standing']);
  });

  it('adds a real second pose once, and never again as "waving 2"', async () => {
    const { assets, castStore, editor } = await world();
    const first = jpeg(JFIF(), EXIF(), DQT(), SCAN());
    const standing = await addPicture(assets, editor.comic, first, { mime: 'image/jpeg' });
    editor.comic.characters.push(character('char_1', 'Zap', [{ name: 'standing', hash: standing }]));
    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    editor.comic.characters[0].castId = saved.castId;

    // A second pose that also carries a spot on the map.
    const waving = await addPicture(
      assets,
      editor.comic,
      png({ before: [exifChunk()], note: 'waving' }),
      { mime: 'image/png' },
    );
    expect(castDiffers(await castStore.get(saved.castId), editor.comic.characters[0])).toBe(false);
    editor.comic.characters[0].poses.push({ name: 'waving', hash: waving });
    expect(castDiffers(await castStore.get(saved.castId), editor.comic.characters[0])).toBe(true);

    const result = await updateSaved(editor, castStore, saved.castId);
    expect(result.added).toBe(1);
    let item = await castStore.get(saved.castId);
    expect(item.poses.map((pose) => pose.name)).toEqual(['standing', 'waving']);
    expect(item.poses[1].source).toBe(waving);
    // Its picture really is in My cast, with the location data taken out.
    expect(item.assets[item.poses[1].hash]).toMatchObject({ mime: 'image/png' });

    // The comic has not changed, so a second Update has nothing to do and the
    // saved pose keeps its own name.
    expect(castDiffers(item, editor.comic.characters[0])).toBe(false);
    const third = await updateSaved(editor, castStore, saved.castId);
    expect(third.added).toBe(0);
    item = await castStore.get(saved.castId);
    expect(item.poses.map((pose) => pose.name)).toEqual(['standing', 'waving']);
  });
});
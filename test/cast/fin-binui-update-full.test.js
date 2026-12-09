/**
 * A FULL cast item still settles its source mappings (finding 6).
 *
 * My cast keeps the picture with its location data taken out, while the comic
 * keeps the original, so one pose is known by two hashes; the item records the
 * comic's hash as `source`. An item saved by an earlier version has only the
 * cleaned hash, so the comic always looks newer and "🔄 Update the saved one"
 * shows. Update repaired those mappings only on the way to adding a pose, and
 * returned at once when the item had no room for one — so an item with all 12
 * poses never settled, however often the child pressed Update.
 *
 * Reproduced with 12 poses, as the review found it.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic, MAX_POSES } from '../../src/format/comic.js';
import { castDiffers, saveToCast, updateSaved } from '../../src/packages/mychars/cast.js';
import { exifChunk, png } from './helpers.js';

/** A world: one database, its two stores, and an editor on a fresh comic. */
async function world() {
  const idb = new IDBFactory();
  const assets = await AssetStore.open(idb);
  const castStore = await CastStore.open(idb);
  const editor = new Editor({ comic: createComic('test'), assets });
  return { assets, castStore, editor };
}

async function addPicture(assets, comic, bytes, { mime = 'image/png', width = 2, height = 3 } = {}) {
  const entry = await assets.put(new Blob([bytes], { type: mime }), { width, height });
  comic.assets[entry.hash] = entry;
  return entry.hash;
}

describe('an item with every pose slot filled, saved before poses recorded their source', () => {
  it('settles when Update finds nothing to add', async () => {
    const { assets, castStore, editor } = await world();
    // The first picture carries location data, so My cast stores it under a
    // hash of its own: the pose is known by two hashes, as the review found it.
    const original = await addPicture(assets, editor.comic, png({ note: 'one', before: [exifChunk()] }));
    const poses = [{ name: 'standing', hash: original }];
    for (let n = 2; n <= MAX_POSES; n++) {
      const hash = await addPicture(assets, editor.comic, png({ note: `pose ${n}` }));
      poses.push({ name: `pose ${n}`, hash });
    }
    expect(poses.length).toBe(MAX_POSES);
    editor.comic.characters.push({
      id: 'char_1', name: 'Zap', style: 'picture', parts: {}, colors: {}, poses,
    });
    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    // The copy in the comic is the one that was saved: Update works on it.
    const character = editor.comic.characters[0];
    character.castId = saved.castId;

    // The item as the earlier version left it: the cleaned hash, no source, and
    // no room for one more pose.
    const item = await castStore.get(saved.castId);
    expect(item.poses.length).toBe(MAX_POSES);
    expect(item.poses[0].hash).not.toBe(original);
    delete item.poses[0].source;
    await castStore.put(item, { bytes: Number(item.bytes) || 0 });

    // The comic looks newer, so the "🔄 Update the saved one" badge shows.
    expect(castDiffers(await castStore.get(saved.castId), character)).toBe(true);

    const result = await updateSaved(editor, castStore, saved.castId);
    expect(result.added).toBe(0);

    // The pose now knows the comic's own hash, so the badge settles — even
    // though no pose could be added.
    const settled = await castStore.get(saved.castId);
    expect(settled.poses.length).toBe(MAX_POSES);
    expect(settled.poses[0].source).toBe(original);
    expect(castDiffers(settled, character)).toBe(false);
  });
});

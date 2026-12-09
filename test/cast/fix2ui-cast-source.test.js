/**
 * PR 41 review round 2, item 5: an item saved by the earlier version never
 * settles "🔄 Update the saved one".
 *
 * My cast stores the picture with its location data taken out, while the comic
 * keeps the original, so one pose is known by two hashes. The item records the
 * comic's hash as `source`; an item saved before that field existed has only
 * the cleaned hash, so the comic always looks newer. Pressing Update added
 * nothing — and recorded nothing either, so the badge stayed for ever. Update
 * now writes the comic's hash onto the pose it already has.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { castDiffers, saveToCast, updateSaved } from '../../src/packages/mychars/cast.js';
import { DQT, EXIF, JFIF, SCAN, jpeg } from './helpers.js';

/** A world: one database, its two stores, and an editor on a fresh comic. */
async function world() {
  const idb = new IDBFactory();
  const assets = await AssetStore.open(idb);
  const castStore = await CastStore.open(idb);
  const editor = new Editor({ comic: createComic('test'), assets });
  return { assets, castStore, editor };
}

async function addPicture(assets, comic, bytes, { mime = 'image/jpeg', width = 2, height = 3 } = {}) {
  const entry = await assets.put(new Blob([bytes], { type: mime }), { width, height });
  comic.assets[entry.hash] = entry;
  return entry.hash;
}

describe('an item saved before poses recorded their source', () => {
  it('settles when Update finds nothing to add', async () => {
    const { assets, castStore, editor } = await world();
    const original = await addPicture(assets, editor.comic, jpeg(JFIF(), EXIF(), DQT(), SCAN()));
    editor.comic.characters.push({
      id: 'char_1', name: 'Zap', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: original }],
    });
    const saved = await saveToCast(editor, castStore, { kind: 'character', id: 'char_1' });
    // The copy in the comic is the one that was saved: Update works on it.
    editor.comic.characters[0].castId = saved.castId;

    // The item as the earlier version left it: the cleaned hash, no source.
    const item = await castStore.get(saved.castId);
    delete item.poses[0].source;
    await castStore.put(item, { bytes: Number(item.bytes) || 0 });

    // The comic looks newer, so the "🔄 Update the saved one" badge shows.
    expect(castDiffers(await castStore.get(saved.castId), editor.comic.characters[0])).toBe(true);

    const result = await updateSaved(editor, castStore, saved.castId);
    expect(result.added).toBe(0);

    // The pose now knows the comic's own hash, so the badge settles.
    const settled = await castStore.get(saved.castId);
    expect(settled.poses[0].source).toBe(original);
    expect(castDiffers(settled, editor.comic.characters[0])).toBe(false);
  });
});

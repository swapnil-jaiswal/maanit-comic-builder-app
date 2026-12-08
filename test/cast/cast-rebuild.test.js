import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { ComicStore } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';
import { rebuildCastFromComics } from '../../src/core/castRebuild.js';
import { exifChunk, includes, memoryAssets, png } from './helpers.js';

/** The stores one test needs, on an empty database and an empty picture store. */
async function stores() {
  const db = await openDatabase(new IDBFactory());
  return {
    db,
    castStore: new CastStore(db),
    comicStore: new ComicStore(db, { requests: null }),
    assets: memoryAssets(),
  };
}

/** One PNG picture in the store, named by its hash. */
async function picture(assets, note, { exif = false } = {}) {
  const bytes = png({ note, before: exif ? [exifChunk()] : [] });
  const blob = new Blob([bytes], { type: 'image/png' });
  const entry = await assets.put(blob, { width: 10, height: 10 });
  return entry.hash;
}

/** A comic that holds one picture character with the given poses. */
function comicWithCharacter(hashes, name = 'Zap') {
  const comic = createComic(`${name}'s comic`);
  const poses = hashes.map((hash, i) => ({ name: `pose ${i + 1}`, hash }));
  for (const hash of hashes) comic.assets[hash] = { mime: 'image/png', width: 10, height: 10 };
  comic.characters.push({ id: `char_${hashes[0].slice(0, 8)}`, name, style: 'picture', parts: {}, colors: {}, poses });
  return comic;
}

/** Put one picture on a shelf of the comic, the way 🧺 My stuff does. */
function shelve(comic, hash, shelf, label) {
  comic.assets[hash] = { mime: 'image/png', width: 10, height: 10, shelf, label, shelvedAt: '2026-12-08T10:00:00.000Z' };
}

describe('rebuildCastFromComics', () => {
  it('rebuild adds every picture character and shelf item from saved comics', async () => {
    const { castStore, comicStore, assets } = await stores();
    const poseA = await picture(assets, 'zap standing');
    const poseB = await picture(assets, 'zap sitting');
    const car = await picture(assets, 'a red car');
    const yard = await picture(assets, 'the school yard');
    const bo = await picture(assets, 'bo');

    const first = comicWithCharacter([poseA, poseB], 'Zap');
    shelve(first, car, 'object', 'Red car');
    shelve(first, yard, 'background', 'School yard');
    await comicStore.save(first);
    const second = comicWithCharacter([bo], 'Bo');
    await comicStore.save(second);
    // Every picture the comics show is already in the shared store, so filling
    // My cast writes no picture bytes at all.
    const put = vi.spyOn(assets, 'put');

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 4, skipped: 0, full: false });
    expect(put).not.toHaveBeenCalled();
    const items = await castStore.list();
    expect(items).toHaveLength(4);
    const byKind = (kind) => items.filter((item) => item.kind === kind);
    expect(byKind('character').map((item) => item.name).sort()).toEqual(['Bo', 'Zap']);
    expect(byKind('object').map((item) => item.name)).toEqual(['Red car']);
    expect(byKind('background').map((item) => item.name)).toEqual(['School yard']);
    const zap = byKind('character').find((item) => item.name === 'Zap');
    expect(zap.poses.map((pose) => pose.name)).toEqual(['pose 1', 'pose 2']);
    expect(zap.poses.map((pose) => pose.hash)).toEqual([poseA, poseB]);
    expect(Object.keys(zap.assets).sort()).toEqual([poseA, poseB].sort());
    expect(zap.assets[poseA]).toEqual({ mime: 'image/png', width: 10, height: 10 });
    expect(byKind('object')[0].hash).toBe(car);
    // The bytes are the ones the comic already holds: nothing was copied.
    expect(assets.rows.size).toBe(5);
  });

  it('rebuild twice adds nothing the second time', async () => {
    const { castStore, comicStore, assets } = await stores();
    const pose = await picture(assets, 'zap');
    const car = await picture(assets, 'car');
    const comic = comicWithCharacter([pose], 'Zap');
    shelve(comic, car, 'object', 'Red car');
    await comicStore.save(comic);

    const once = await rebuildCastFromComics({ comicStore, castStore, assets });
    expect(once).toEqual({ added: 2, skipped: 0, full: false });
    const before = await castStore.list();

    const twice = await rebuildCastFromComics({ comicStore, castStore, assets });
    expect(twice.added).toBe(0);
    expect(twice.skipped).toBe(2);
    expect(await castStore.list()).toHaveLength(before.length);
    expect((await castStore.list()).map((item) => item.castId).sort())
      .toEqual(before.map((item) => item.castId).sort());
  });

  it('rebuild skips binned comics', async () => {
    const { castStore, comicStore, assets } = await stores();
    const pose = await picture(assets, 'zap');
    const comic = comicWithCharacter([pose], 'Zap');
    await comicStore.save(comic);
    await comicStore.bin(comic.id);

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 0, skipped: 0, full: false });
    expect(await castStore.list()).toEqual([]);
  });

  it('rebuild stops at My cast is full and says so', async () => {
    const { castStore, comicStore, assets } = await stores();
    const pose = await picture(assets, 'zap');
    const comic = comicWithCharacter([pose], 'Zap');
    await comicStore.save(comic);
    // 50 characters is all My cast holds of one kind.
    for (let i = 0; i < 50; i += 1) {
      const hash = String(i).repeat(64).slice(0, 64);
      await castStore.put({
        version: 1,
        castId: `full${i}`,
        kind: 'character',
        name: `Filler ${i}`,
        poses: [{ name: 'standing', hash }],
        assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
        createdAt: '2026-12-08T10:00:00.000Z',
        updatedAt: '2026-12-08T10:00:00.000Z',
      }, { bytes: 1 });
    }

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 0, skipped: 0, full: true });
    expect(await castStore.list({ kind: 'character' })).toHaveLength(50);
    expect((await castStore.list()).some((item) => item.name === 'Zap')).toBe(false);
  });

  it('rebuild keeps the place a picture was taken out of it, once', async () => {
    const { castStore, comicStore, assets } = await stores();
    const marked = await picture(assets, 'zap with a place in it', { exif: true });
    const comic = comicWithCharacter([marked], 'Zap');
    await comicStore.save(comic);

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result.added).toBe(1);
    const [zap] = await castStore.list();
    const kept = zap.poses[0].hash;
    // Stripping changes the bytes, so My cast points at a new hash — one that
    // holds no location data at all.
    expect(kept).not.toBe(marked);
    const stored = await assets.get(kept);
    expect(stored).not.toBe(null);
    expect(includes(new Uint8Array(await stored.arrayBuffer()), 'GPS')).toBe(false);
    expect(zap.assets[kept]).toEqual({ mime: 'image/png', width: 10, height: 10 });
    // Stripping is byte-exact and repeatable, so a second rebuild still knows
    // this is the same character and adds nothing.
    expect((await rebuildCastFromComics({ comicStore, castStore, assets })).added).toBe(0);
    expect(await castStore.list()).toHaveLength(1);
  });
});

/**
 * "🔁 Rebuild my cast from my comics" writes a picture before its item exists,
 * and the lists it read can be stale by the time it writes. Two things must
 * hold: the write never goes over an item another window added, and the pictures
 * stored for an item that is not kept are taken back out of the store.
 */
import { describe, it, expect, vi } from 'vitest';
import { CastFullError } from '../../src/core/castStore.js';
import { rebuildCastFromComics } from '../../src/core/castRebuild.js';
import { exifChunk, memoryAssets, png } from './helpers.js';

/**
 * A comic holding one picture with its location data in it, on a shelf: the
 * picture My cast keeps is the stripped one, a hash the store does not have yet,
 * so the rebuild really writes new bytes.
 */
async function comicWithAPhoto() {
  const assets = memoryAssets();
  const bytes = png({ note: 'phone photo', before: [exifChunk()] });
  const entry = await assets.put(new Blob([bytes], { type: 'image/png' }), { width: 1, height: 1 });
  const comic = {
    id: 'c1',
    characters: [],
    assets: { [entry.hash]: { mime: 'image/png', width: 1, height: 1, label: 'Red car', shelf: 'object' } },
  };
  const comicStore = {
    list: async () => [{ id: 'c1' }],
    binList: async () => [],
    load: async () => comic,
  };
  return { assets, comicStore, hash: entry.hash };
}

/** A cast store that has nothing, and answers a write the way the test says. */
function fakeCast(put) {
  return {
    list: async () => [],
    binList: async () => [],
    usedHashes: async () => new Set(),
    put: vi.fn(put),
  };
}

describe('rebuilding My cast', () => {
  it('counts a write the store refuses as skipped, and takes its picture back', async () => {
    const { assets, comicStore, hash } = await comicWithAPhoto();
    const castStore = fakeCast(async () => null);

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 0, skipped: 1, full: false });
    // The write asked for an absent row, so an item another window added is safe.
    expect(castStore.put.mock.calls[0][1].onlyIfAbsent).toBe(true);
    // The stripped picture is written for nothing: it goes, and the comic's own
    // picture stays, because the comic still names it.
    expect([...assets.rows.keys()]).toEqual([hash]);
  });

  it('takes the picture back when the cast is full', async () => {
    const { assets, comicStore, hash } = await comicWithAPhoto();
    const castStore = fakeCast(async () => { throw new CastFullError(); });

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 0, skipped: 0, full: true });
    expect([...assets.rows.keys()]).toEqual([hash]);
  });

  it('keeps the pictures of an item it did save', async () => {
    const { assets, comicStore, hash } = await comicWithAPhoto();
    const saved = [];
    const castStore = fakeCast(async (row) => { saved.push(row); return row; });

    const result = await rebuildCastFromComics({ comicStore, castStore, assets });

    expect(result).toEqual({ added: 1, skipped: 0, full: false });
    expect(saved).toHaveLength(1);
    // The item names the stripped picture, and that picture is still stored.
    const kept = Object.keys(saved[0].assets);
    expect(kept).toHaveLength(1);
    expect(kept[0]).not.toBe(hash);
    expect(assets.rows.has(kept[0])).toBe(true);
  });
});

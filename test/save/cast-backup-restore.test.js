/**
 * Putting a backup back into My cast (src/save/castBackup.js): what the store
 * says, and what the bin means.
 *
 * Two rules are checked here:
 * - a store that cannot say whether an item is here is NOT a store that says
 *   "not here": adding a copy over a newer one would throw the newer one away,
 *   so that item counts as failed and nothing is written;
 * - the store hands back binned items as well, so "already there" must not
 *   leave the child's item in the bin: it is taken back out, and counted as
 *   put back.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { memoryAssets, png } from '../cast/helpers.js';
import { readCastBackup, writeCastBackup } from '../../src/save/castBackup.js';
import { restoreWords } from '../../src/save/castBackupUi.js';

/** A fresh My cast and a fresh picture store: nothing is shared between them. */
async function device() {
  return { castStore: await CastStore.open(new IDBFactory()), assets: memoryAssets() };
}

/** A character with two poses, saved in a My cast of its own. */
async function deviceWithZap() {
  const { castStore, assets } = await device();
  const poses = [];
  const entries = {};
  for (const name of ['standing', 'waving']) {
    const pic = await assets.put(new Blob([png({ note: `Zap-${name}` })], { type: 'image/png' }), { width: 1, height: 1 });
    poses.push({ name, hash: pic.hash });
    entries[pic.hash] = { mime: 'image/png', width: 1, height: 1 };
  }
  const zap = createCastItem({ kind: 'character', name: 'Zap', poses, assets: entries });
  await castStore.put(zap, { bytes: 240 });
  return { castStore, assets, zap };
}

describe('readCastBackup: an item the store cannot answer about', () => {
  it('counts the item as failed and never writes over the copy that is here', async () => {
    const from = await deviceWithZap();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });

    const to = await device();
    await readCastBackup(blob, to);
    const before = (await to.castStore.list())[0];
    await to.castStore.put({ ...before, name: 'Zap the Second' }, { bytes: before.bytes });

    // The store refuses to answer (a closed database, a write in flight, a
    // browser that said no): that is not the same as "there is nothing here".
    const put = vi.fn(to.castStore.put.bind(to.castStore));
    const unsure = {
      get: async () => { throw new Error('The store could not be read.'); },
      put,
      list: () => to.castStore.list(),
    };
    const report = await readCastBackup(blob, { castStore: unsure, assets: to.assets });

    expect(put).not.toHaveBeenCalled();
    expect(report).toEqual({ added: 0, same: 0, keptBoth: 0, failed: 1 });
    expect(restoreWords(report)).toBe('My cast: 1 could not be read.');
    const rows = await to.castStore.list();
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe('Zap the Second');
  });
});

describe('readCastBackup: an item that is in the bin', () => {
  it('takes it back out of the bin and counts it as put back', async () => {
    const from = await deviceWithZap();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const to = await device();
    await readCastBackup(blob, to);

    const [zap] = await to.castStore.list();
    await to.castStore.bin(zap.castId);
    expect(await to.castStore.list()).toEqual([]);
    expect((await to.castStore.binList()).length).toBe(1);

    const report = await readCastBackup(blob, to);

    expect(report).toEqual({ added: 1, same: 0, keptBoth: 0, failed: 0 });
    expect(restoreWords(report)).toBe('My cast: put back 1.');
    const rows = await to.castStore.list();
    expect(rows.map((item) => item.name)).toEqual(['Zap']);
    expect(rows[0].castId).toBe(zap.castId);
    expect(rows[0].poses.length).toBe(2);
    expect(await to.castStore.binList()).toEqual([]);
  });

  it('brings back an item the sync marked removed, stamps and all', async () => {
    const from = await deviceWithZap();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const to = await device();
    await readCastBackup(blob, to);

    const [zap] = await to.castStore.list();
    await to.castStore.markRemoved(zap.castId);
    expect(await to.castStore.list()).toEqual([]);

    const report = await readCastBackup(blob, to);

    expect(report).toEqual({ added: 1, same: 0, keptBoth: 0, failed: 0 });
    const rows = await to.castStore.list();
    expect(rows.length).toBe(1);
    expect(rows[0].binnedAt).toBeUndefined();
    expect(rows[0].removedAt).toBeUndefined();
  });
});

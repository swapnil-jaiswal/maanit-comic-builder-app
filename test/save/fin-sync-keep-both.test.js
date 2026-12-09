// @vitest-environment jsdom
/**
 * Final review, piece "sync": the three ways a sync still lost or duplicated a
 * child's work around a keep-both, and the one record it forgot too eagerly.
 *
 * - The renaming of this laptop's version ran after an asynchronous count of
 *   its pictures, and wrote unconditionally: an edit saved in that gap was
 *   written over.
 * - A rename the store refused left the copy from Drive with no file of its
 *   own, so the NEXT sync made another "(from Drive)" copy of the same
 *   version. The pair is recorded now, and the next sync finishes it.
 * - The Drive copy was saved as a new row with no expectation when the row had
 *   gone, so a row another tab created in that gap was written over.
 * - The record of a delete was forgotten even when the Drive listing had
 *   answered a file it could not name.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps } from '../../src/save/drive/castPlan.js';
import { readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import { writeCastFile } from '../../src/save/castFile.js';
import { memoryAssets, png } from '../cast/helpers.js';

/** One laptop: its own store, its own pictures, its own localStorage. */
async function laptop() {
  const store = await CastStore.open(new IDBFactory());
  const cells = new Map();
  const storage = {
    getItem: (name) => (cells.has(name) ? cells.get(name) : null),
    setItem: (name, value) => { cells.set(name, String(value)); },
    removeItem: (name) => { cells.delete(name); },
  };
  return { store, assets: memoryAssets(), storage };
}

/** Save one item here, with a picture made of `bytes`. */
async function addItem(where, { name = 'Zap', kind = 'character', updatedAt = '2026-12-08T10:00:00.000Z' } = {}) {
  const pic = await where.assets.put(new Blob([png({ note: `${name} ${kind} ${updatedAt}`, })], { type: 'image/png' }), { width: 1, height: 1 });
  const item = createCastItem({
    kind,
    name,
    poses: kind === 'character' ? [{ name: 'standing', hash: pic.hash }] : undefined,
    hash: kind === 'character' ? undefined : pic.hash,
    assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
    now: updatedAt,
  });
  await where.store.put(item, { bytes: 64 });
  return item;
}

const namesOf = async (where) => (await where.store.list()).map((row) => row.name).sort();

/** The Drive file a cast id has, as the sync lists it. */
async function fileOf(drive, castId) {
  return (await drive.listByApp(CAST_APP)).find((f) => f.appProperties.castId === castId) || null;
}

/** Two laptops that both have one item, and the same file on Drive. */
async function shared({ kind = 'character' } = {}) {
  const one = await laptop();
  const two = await laptop();
  const drive = createFakeDrive();
  const item = await addItem(one, { name: 'Zap', kind, updatedAt: '2026-12-08T10:00:00.000Z' });
  await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
  await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
  return { one, two, drive, item };
}

/** Put the other laptop's newer version of the item in Drive, by hand. */
async function theirsInDrive(drive, where, item, { name = 'Zap', updatedAt }) {
  const file = await fileOf(drive, item.castId);
  const other = { ...item, name, updatedAt, assets: item.assets };
  await drive.upload({
    fileId: file.id,
    folderId: file.folderId,
    name: 'zap.cast',
    blob: await writeCastFile(other, where.assets),
    appProperties: castFileProps(other, 'other-laptop'),
  });
}

describe('an edit saved while the two copies are named', () => {
  it('is kept, not written over by the renaming', async () => {
    const { one, two, drive, item } = await shared();
    // The other laptop changes it and sends that up.
    await two.store.put({ ...(await two.store.get(item.castId)), name: 'Zap by Ben', updatedAt: '2026-12-08T12:30:00.000Z' }, { bytes: 64 });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    // And this laptop changed it too, so the plan is "keep both".
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap by Ana', updatedAt: '2026-12-08T12:00:00.000Z' }, { bytes: 64 });

    // The child saves again between the renaming's own read of the row and the
    // write that names it: the second read of this id is the one the sync makes
    // for the renaming.
    const realGet = one.store.get.bind(one.store);
    const realPut = one.store.put.bind(one.store);
    let reads = 0;
    one.store.get = async (castId) => {
      const row = await realGet(castId);
      if (castId === item.castId) {
        reads += 1;
        if (reads === 2) await realPut({ ...row, name: 'Zap by Ana again', updatedAt: '2026-12-09T09:15:00.000Z' }, { bytes: 64 });
      }
      return row;
    };

    const counts = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    one.store.get = realGet;

    expect(counts.failed).toBe(0);
    expect(counts.keptBoth).toBe(1);
    const kept = await namesOf(one);
    // The edit that landed in the gap is still here, and the Drive copy is
    // beside it rather than over it.
    expect(kept).toContain('Zap by Ana again (copy 2)');
    expect(kept).toContain('Zap by Ben (from Drive)');
  });
});

describe('a keep-both whose renaming the store refuses', () => {
  it('is finished by the next sync, not copied a second time', async () => {
    const { one, drive, item } = await shared();
    await theirsInDrive(drive, one, item, { updatedAt: '2026-12-09T10:00:00.000Z' });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });

    // The renaming is the write the store refuses.
    const realPut = one.store.put.bind(one.store);
    one.store.put = async (row, options) => {
      if (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)')) throw new Error('the store said no');
      return realPut(row, options);
    };
    const first = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    one.store.put = realPut;
    expect(first.failed).toBe(1);
    const copy = (await one.store.list()).find((row) => row.name.includes('(from Drive)'));
    expect(copy).toBeTruthy();
    // The pair is remembered at once: the copy has no file of its own yet.
    expect(readCastSyncState(one.storage).pending[item.castId]).toMatchObject({ copyId: copy.castId });

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(second.failed).toBe(0);
    const kept = await namesOf(one);
    // One copy from Drive, one copy 2: the next sync finished the pair instead
    // of reading the same file again as a new item.
    expect(kept.filter((name) => name.includes('(from Drive)'))).toHaveLength(1);
    expect(kept.filter((name) => name.includes('(copy 2)'))).toHaveLength(1);
    // And both versions are up.
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('a row another tab creates while a download is saved', () => {
  it('is not written over: both versions are kept', async () => {
    const { one, two, drive, item } = await shared({ kind: 'object' });
    // The other laptop changes it and sends that up; this one has not heard.
    await theirsInDrive(drive, one, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });

    // While the file is on its way down, the child deletes the item here for
    // good: the row is gone when the sync looks for it again.
    const realDownload = drive.download;
    drive.download = async (fileId, options) => {
      await two.store.delete(item.castId);
      return realDownload(fileId, options);
    };
    // And another tab saves its own version of the same item between the sync's
    // read of the empty row and its write (a create race).
    const realPut = two.store.put.bind(two.store);
    let writes = 0;
    two.store.put = async (row, options) => {
      if (row && row.castId === item.castId) {
        writes += 1;
        if (writes === 2) await realPut({ ...row, name: 'Zap by Ana', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });
      }
      return realPut(row, options);
    };
    const counts = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    two.store.put = realPut;
    drive.download = realDownload;

    expect(counts.failed).toBe(0);
    const kept = await namesOf(two);
    // The row another tab made is still here, as its own copy, and the Drive
    // version arrived beside it.
    expect(kept).toContain('Zap by Ana (copy 2)');
    expect(kept).toContain('Zap by Ben (from Drive)');
  });
});

describe('the record of a delete', () => {
  it('is not forgotten while Drive holds a file the listing could not name', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    // Deleted for good here, and never uploaded: nothing on Drive to mark.
    await here.store.delete(item.castId);
    expect((await here.store.gone()).map((record) => record.castId)).toEqual([item.castId]);
    // A file Drive answers with no castId: this listing is not the whole of
    // Drive, so nothing may be forgotten on the strength of it.
    const puzzle = await drive.upload({
      folderId: 'somewhere',
      name: 'puzzle.cast',
      blob: new Blob([new Uint8Array(4)]),
      appProperties: { app: CAST_APP },
    });

    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    expect((await here.store.gone()).map((record) => record.castId)).toEqual([item.castId]);

    // With a listing it can read whole, the settled record is let go as before.
    drive.trash(puzzle.id);
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    expect(await here.store.gone()).toEqual([]);
  });
});

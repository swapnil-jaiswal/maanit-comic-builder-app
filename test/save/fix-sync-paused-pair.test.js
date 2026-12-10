// @vitest-environment jsdom
/**
 * Tidy-up, piece "fsync": the three ways a keep-both could still lose work.
 *
 * - (BLOCKER) A keep-both paused after the copy from Drive was saved, then
 *   resumed: the run that finished it wrote this laptop's version over the
 *   Drive file — even when another device had written that file in between, so
 *   a newer edit was gone for good. The record now keeps the file's version,
 *   and a file that moved is given its newest version as its own copy instead
 *   of being written over.
 * - The record was written only at the end of the run: a tab closed in between
 *   came back with no record at all and made a second "(from Drive)" copy. It
 *   is written the moment it is made.
 * - A renaming that left a newer edit in place was still counted and announced
 *   as "Both copies ... are kept" while the pair was unfinished.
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

/** Save one character here, with a picture made of `bytes`. */
async function addItem(where, { name = 'Zap', updatedAt = '2026-12-08T10:00:00.000Z' } = {}) {
  const pic = await where.assets.put(new Blob([png({ note: `${name} ${updatedAt}` })], { type: 'image/png' }), { width: 1, height: 1 });
  const item = createCastItem({
    kind: 'character',
    name,
    poses: [{ name: 'standing', hash: pic.hash }],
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
async function shared() {
  const one = await laptop();
  const two = await laptop();
  const drive = createFakeDrive();
  const item = await addItem(one, { updatedAt: '2026-12-08T10:00:00.000Z' });
  await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
  await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
  return { one, two, drive, item };
}

/** Put another laptop's version of the item into its Drive file. */
async function otherDeviceWrites(drive, where, item, { name, updatedAt }) {
  const file = await fileOf(drive, item.castId);
  const other = { ...item, name, updatedAt, assets: item.assets };
  const blob = await writeCastFile(other, where.assets);
  await drive.upload({ fileId: file.id, name: 'zap.cast', blob, appProperties: castFileProps(other, 'other-laptop') });
  return blob;
}

/** Leave a keep-both paused after its "(from Drive)" copy is saved: the
 *  renaming of this laptop's version is the write the store refuses. */
async function pauseAfterCopy(one) {
  const realPut = one.store.put.bind(one.store);
  one.store.put = async (row, options) => {
    if (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)')) throw new Error('the store said no');
    return realPut(row, options);
  };
  return realPut;
}

describe('a paused keep-both resumed after another device wrote the file', () => {
  it('keeps the newest Drive version instead of writing over it', async () => {
    const { one, two, drive, item } = await shared();
    // The other laptop changes the item and sends it up; this one changes it
    // too, so the sync must keep both.
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });

    // First sync: the copy from Drive is saved, then the renaming is refused.
    const realPut = await pauseAfterCopy(one);
    const first = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    one.store.put = realPut;
    expect(first.failed).toBe(1);
    const paused = readCastSyncState(one.storage).pending[item.castId];
    expect(paused).toBeTruthy();
    const atPause = await fileOf(drive, item.castId);

    // While this laptop was away, another device writes the file again.
    const caiBlob = await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });

    // Second sync: the pair is resumed, and the newest version must survive.
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);

    // The file the pair was paused on was NOT written over: its bytes are the
    // newest version another device put there.
    const file = await drive.getMeta(paused.fileId);
    expect(await (await drive.download(file.id)).text()).toBe(await caiBlob.text());
    expect(file.appProperties.castId).toBe(paused.copyId);
    // The record carried the version the file had when the pair was paused.
    expect(paused.remoteVersion).toBe(atPause.version);

    // Both versions are here, and both are up.
    const kept = await namesOf(one);
    expect(kept).toContain('Zap by Cai (from Drive)');
    expect(kept).toContain('Zap mine (copy 2)');
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('the record of a paused keep-both', () => {
  it('is on disk before the renaming is asked for', async () => {
    const { one, two, drive, item } = await shared();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });

    // What the store was told it had to keep, read at the moment the renaming
    // is asked for: a tab closed right there must not lose it.
    const realPut = one.store.put.bind(one.store);
    let atRename = null;
    one.store.put = async (row, options) => {
      if (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)')) {
        atRename = readCastSyncState(one.storage).pending[item.castId] || null;
        throw new Error('the store said no');
      }
      return realPut(row, options);
    };
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    one.store.put = realPut;

    expect(atRename).toBeTruthy();
    const copy = (await one.store.list()).find((row) => row.name.includes('(from Drive)'));
    expect(copy).toBeTruthy();
    expect(atRename.copyId).toBe(copy.castId);
  });
});

describe('a pair the store will not finish', () => {
  it('is not counted or announced as kept while the record stands', async () => {
    const { one, two, drive, item } = await shared();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });

    // The renaming is refused by the store saying "not now" (null), not by an
    // error: the newer edit here stays and the row is still moving.
    const realPut = one.store.put.bind(one.store);
    one.store.put = async (row, options) => (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)') ? null : realPut(row, options));
    const away = [];
    const first = await runCastSync({
      api: drive,
      castStore: one.store,
      assets: one.assets,
      storage: one.storage,
      onProgress: ({ label }) => away.push(label),
    });
    one.store.put = realPut;

    expect(first.keptBoth).toBe(0);
    expect(away.join(' | ')).not.toMatch(/Both copies of .* are kept/);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();
    // The copy from Drive did arrive, so it is counted as one got.
    expect(first.received).toBe(1);

    // And the same on the run that tries to finish it: no "kept" until it is.
    one.store.put = async (row, options) => (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)') ? null : realPut(row, options));
    const again = [];
    const second = await runCastSync({
      api: drive,
      castStore: one.store,
      assets: one.assets,
      storage: one.storage,
      onProgress: ({ label }) => again.push(label),
    });
    one.store.put = realPut;
    expect(second.keptBoth).toBe(0);
    expect(again.join(' | ')).not.toMatch(/Both copies of .* are kept/);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();
  });
});

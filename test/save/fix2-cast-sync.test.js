// @vitest-environment jsdom
/**
 * PR 41, review round 2, the part of the wave that touches My cast's store and
 * its Drive sync: a conditional write (a save that lands after the sync's
 * re-read is never written over), the first-upload question asked without the
 * sync lock, the record of a delete that produced nothing, the copy whose
 * rename was refused, and the bin's clock baseline.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps } from '../../src/save/drive/castPlan.js';
import { readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import { writeCastFile } from '../../src/save/castFile.js';
import { nextBinCheck } from '../../src/save/ui.js';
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
  return { store, assets: memoryAssets(), storage, cells };
}

/** Save one character in `where`'s store, with its picture. */
async function addItem(where, { name = 'Zap', updatedAt = '2026-12-08T10:00:00.000Z' } = {}) {
  const pic = await where.assets.put(new Blob([png({ note: name })], { type: 'image/png' }), { width: 1, height: 1 });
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

/** The Drive file a cast id has, as the sync lists it. */
async function fileOf(drive, castId) {
  return (await drive.listByApp(CAST_APP)).find((f) => f.appProperties.castId === castId) || null;
}

const names = async (where) => (await where.store.list()).map((row) => row.name).sort();

describe('a conditional write in My cast', () => {
  it('refuses to write over a row that changed since it was read', async () => {
    const store = await CastStore.open(new IDBFactory());
    const item = createCastItem({ kind: 'object', name: 'Zap', hash: 'a'.repeat(64), assets: { ['a'.repeat(64)]: { mime: 'image/png', width: 1, height: 1 } }, now: '2026-12-08T10:00:00.000Z' });
    await store.put(item, { bytes: 1 });
    // The row read a moment ago had this stamp; a save has landed since.
    const waited = await store.put(
      { ...item, name: 'From Drive' },
      { bytes: 1, expectUpdatedAt: '2026-12-08T09:00:00.000Z' },
    );
    expect(waited).toBeNull();
    expect((await store.get(item.castId)).name).toBe('Zap');
    // The stamp it did read is accepted, so a caller that is current still writes.
    const wrote = await store.put({ ...item, name: 'From Drive' }, { bytes: 1, expectUpdatedAt: item.updatedAt });
    expect(wrote).not.toBeNull();
    expect((await store.get(item.castId)).name).toBe('From Drive');
  });
});

describe('a download that races a save', () => {
  it('keeps both when a save lands after the re-read', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    const file = await fileOf(drive, item.castId);
    expect(file).not.toBeNull();

    // The other laptop's newer version, put in Drive by hand.
    const other = { ...item, name: 'Zap from Drive', updatedAt: '2026-12-09T10:00:00.000Z' };
    await drive.upload({
      fileId: file.id,
      folderId: file.folderId,
      name: 'zap.cast',
      blob: await writeCastFile(other, here.assets),
      appProperties: castFileProps(other, 'other-laptop'),
    });

    // A save from this laptop lands between the sync's re-read of the row and
    // its write of the Drive copy.
    const realGet = here.store.get.bind(here.store);
    let armed = true;
    here.store.get = async (castId) => {
      const row = await realGet(castId);
      if (armed && castId === item.castId) {
        armed = false;
        await here.store.put({ ...row, name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' });
      }
      return row;
    };

    const counts = await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    here.store.get = realGet;
    expect(counts.failed).toBe(0);
    const kept = await names(here);
    // The edit made here is still here, under its own name, and the Drive copy
    // arrived beside it instead of being written over.
    expect(kept.some((name) => name.startsWith('Zap mine'))).toBe(true);
    expect(kept.filter((name) => name.includes('(from Drive)')).length).toBe(1);
  });
});

describe('the first-upload question', () => {
  let saved;
  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  });
  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  });

  it('is asked without holding the sync lock', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    await addItem(here, { name: 'Zap' });
    let held = 0;
    let heldWhenAsked = null;
    const locks = {
      async request(name, fn) {
        held += 1;
        try {
          return await fn();
        } finally {
          held -= 1;
        }
      },
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: Object.assign(Object.create(globalThis.navigator || {}), { locks }),
    });
    await runCastSync({
      api: drive,
      castStore: here.store,
      assets: here.assets,
      storage: here.storage,
      rebuild: async () => {},
      ask: async () => {
        heldWhenAsked = held;
        return false;
      },
    });
    expect(heldWhenAsked).toBe(0);
  });
});

describe('a delete record that produced no action', () => {
  it('is forgotten once the sync has looked at it', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    // Deleted for good here, with no file on Drive to mark.
    await here.store.delete(item.castId);
    expect((await here.store.gone()).map((record) => record.castId)).toEqual([item.castId]);
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    expect(await here.store.gone()).toEqual([]);
  });
});

describe('a keep-both whose rename is refused', () => {
  it('records the copy at once so the next sync does not copy it again', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    const file = await fileOf(drive, item.castId);

    const other = { ...item, updatedAt: '2026-12-09T10:00:00.000Z' };
    await drive.upload({
      fileId: file.id,
      folderId: file.folderId,
      name: 'zap.cast',
      blob: await writeCastFile(other, here.assets),
      appProperties: castFileProps(other, 'other-laptop'),
    });
    // The item here changed too, so the plan is "keep both".
    await here.store.put({ ...item, name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });

    // The rename is the write the store refuses.
    const realPut = here.store.put.bind(here.store);
    here.store.put = async (row, options) => {
      if (row && typeof row.name === 'string' && row.name.endsWith('(copy 2)')) throw new Error('the store said no');
      return realPut(row, options);
    };
    const counts = await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    here.store.put = realPut;
    expect(counts.failed).toBe(1);
    // The copy from Drive was saved, and the record of it was written before
    // the failure: the next sync must not read it as a new item.
    const state = readCastSyncState(here.storage);
    const copy = (await names(here)).find((name) => name.includes('(from Drive)'));
    expect(copy).toBeTruthy();
    const copyRow = (await here.store.list()).find((row) => row.name === copy);
    expect(state.last[copyRow.castId]).toBeTruthy();
  });
});

describe('the bin clock baseline', () => {
  it('is a record of this open\'s own time, and nothing is compared with the last', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const last = 1_000_000;
    const now = last + 400 * DAY;
    expect(nextBinCheck(now)).toBe(now);
    // An ordinary open still records the open's own time.
    expect(nextBinCheck(last + DAY)).toBe(last + DAY);
  });
});

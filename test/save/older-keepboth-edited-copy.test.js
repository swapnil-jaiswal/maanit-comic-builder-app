// @vitest-environment jsdom
/**
 * Follow-up to PR 50, piece "keepboth", item 6: the "(from Drive)" copy is
 * edited while the pair is paused.
 *
 * The run that finishes a paused pair put the newest Drive version over the
 * copy row, guarded by that row's stamp. An edit made here during the pause
 * makes that write refuse — and the run threw, on every sync, so the pair never
 * finished. The edit is the child's own work: it stays exactly as it is and
 * goes up as a file of its own, the newest Drive version comes down beside it
 * in a copy with an id of its own, and the record is closed. Nothing is written
 * over and nothing is lost.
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

/** One laptop: its own store, its own pictures, its own localStorage cells. */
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

/** Save one character here, with a picture made of these bytes. */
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

/** Both laptops changed the item while this one was away, and the first sync
 *  stops after saving the copy from Drive: the pair is left recorded. */
async function pausedPair() {
  const { one, two, drive, item } = await shared();
  await otherDeviceWrites(drive, two, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });
  await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });
  const realPut = await pauseAfterCopy(one);
  const first = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
  one.store.put = realPut;
  expect(first.failed).toBe(1);
  const record = readCastSyncState(one.storage).pending[item.castId];
  expect(record).toBeTruthy();
  return { one, two, drive, item, record, realPut };
}

const EDITED_NAME = 'Zap by Ben (from Drive) mine';
const EDITED_AT = '2026-12-09T13:00:00.000Z';

describe('an edited "(from Drive)" copy while the pair is paused', () => {
  it('keeps the edit, brings the newest version down beside it and closes the pair', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // The other laptop writes the file again: the record is out of date, so the
    // resume keeps the newest version rather than relabelling the file.
    const newest = await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    // The child edits the copy from Drive while the pair is still paused.
    const copy = await one.store.get(record.copyId);
    await one.store.put({ ...copy, name: EDITED_NAME, updatedAt: EDITED_AT }, { bytes: 64 });

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    // Every version is here, and the edit was not written over.
    const kept = await namesOf(one);
    expect(kept).toContain(EDITED_NAME);
    expect(kept).toContain('Zap mine (copy 2)');
    expect(kept).toContain('Zap by Cai (from Drive)');
    const edited = await one.store.get(record.copyId);
    expect(edited.name).toBe(EDITED_NAME);
    expect(edited.updatedAt).toBe(EDITED_AT);
    // The newest version came down under an id of its own, beside the edit.
    const rowForNewest = (await one.store.list()).find((row) => row.name === 'Zap by Cai (from Drive)');
    expect(rowForNewest).toBeTruthy();
    expect(rowForNewest.castId).not.toBe(record.copyId);
    // The file keeps the newest bytes and says which row it now holds.
    expect(await (await drive.download(record.fileId)).text()).toBe(await newest.text());
    const file = await drive.getMeta(record.fileId);
    expect(file.appProperties.castId).toBe(rowForNewest.castId);
    // Three rows here, three files on Drive: the edit went up as its own.
    const files = await drive.listByApp(CAST_APP);
    expect(files).toHaveLength(3);
    expect(files.map((f) => f.appProperties.castId).sort())
      .toEqual((await one.store.list()).map((row) => row.castId).sort());
    expect(files.map((f) => f.appProperties.castId)).toContain(record.copyId);
    // The pair is closed: the next sync has nothing left to finish.
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });

  it('does not fail the next sync either', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    const copy = await one.store.get(record.copyId);
    await one.store.put({ ...copy, name: EDITED_NAME, updatedAt: EDITED_AT }, { bytes: 64 });
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(second.failed).toBe(0);

    const third = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(third.failed).toBe(0);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(3);
    expect(await namesOf(one)).toEqual([EDITED_NAME, 'Zap by Cai (from Drive)', 'Zap mine (copy 2)'].sort());
    expect((await one.store.get(record.copyId)).name).toBe(EDITED_NAME);
  });
});

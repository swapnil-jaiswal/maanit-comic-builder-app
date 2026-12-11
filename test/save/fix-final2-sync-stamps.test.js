// @vitest-environment jsdom
/**
 * Final-review round 2, piece T3: a My cast sync that stops half way must not
 * leave its own work looking like the child's.
 *
 * Three things went wrong in a paused keep-both pair, and each one cost the
 * child a duplicate:
 *
 * - keepEditedCopy saved the kept "(from Drive)" row and recorded it, but never
 *   stamped it in `last`. A run that ended before the pair was finished (the
 *   upload of the edit failing, a tab closed) left that row looking edited, so
 *   every later sync laid down another "(from Drive)" copy of the same version
 *   and uploaded it again.
 * - keepNewestRemote wrote over the copy row with a new time but only stamped
 *   the row after patchMeta succeeded, so a run that stopped before it (the row
 *   here still moving, the late version check throwing) left the row newer than
 *   its stamp — the same duplicate through the movedSince path.
 * - a metadata read that failed AFTER a `.cast` had been downloaded threw past
 *   the sweep, so the downloaded pictures stayed in the store, claimed, for ever.
 *
 * And one about the upgrade itself: a pair paused by a build that kept no stamp
 * was read as edited on the first sync after the upgrade, so every old pair
 * gained one extra "(from Drive)" row. Such a record is now compared with its
 * own start (`startedAt`), and only a row written after that counts as edited.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { isClaimed } from '../../src/core/castGuard.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps } from '../../src/save/drive/castPlan.js';
import { CAST_SYNC_KEY, readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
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
  return { one, two, drive, item, record };
}

const EDITED_NAME = 'Zap by Ben (from Drive) mine';
const EDITED_AT = '2026-12-09T13:00:00.000Z';

/** The child edits the "(from Drive)" copy while the pair is still paused. */
async function editTheCopy(one, record) {
  const copy = await one.store.get(record.copyId);
  await one.store.put({ ...copy, name: EDITED_NAME, updatedAt: EDITED_AT }, { bytes: 64 });
}

/** Make one Drive call fail, once, and restore it. */
function failOnce(target, method, when) {
  const real = target[method];
  target[method] = async (...args) => {
    if (when(...args)) {
      target[method] = real;
      throw new Error('Drive stopped answering');
    }
    return real.apply(target, args);
  };
  return () => { target[method] = real; };
}

describe('a paused pair the run could not finish', () => {
  it('stamps the "(from Drive)" row keepEditedCopy saved, so no second copy is made', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    await editTheCopy(one, record);
    // This laptop's own version going up as a file of its own is the step that
    // stops the run, after the newest version has come down and been saved
    // beside the edit and the pair's record names that copy.
    const heal = failOnce(drive, 'upload', (options) => options.fileId === undefined
      && options.appProperties && options.appProperties.castId === item.castId);

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    heal();

    expect(second.failed).toBe(1);
    const keptId = readCastSyncState(one.storage).pending[item.castId].copyId;
    expect(keptId).not.toBe(record.copyId);
    // The row this run saved is stamped with its own time as it is saved: the
    // run's write must never read back as the child's edit.
    const kept = await one.store.get(keptId);
    expect(readCastSyncState(one.storage).last[keptId]).toEqual({ updatedAt: kept.updatedAt, fileId: '' });

    // The next sync finishes the pair instead of laying down the same version
    // a second time: one edit, one copy from Drive, one copy 2.
    const third = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(third.failed).toBe(0);
    expect(await namesOf(one)).toEqual([EDITED_NAME, 'Zap by Cai (from Drive)', 'Zap mine (copy 2)'].sort());
    expect((await namesOf(one)).filter((name) => name === 'Zap by Cai (from Drive)')).toHaveLength(1);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(3);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });

  it('stamps the copy row keepNewestRemote wrote before it relabels the file', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    // The relabelling is the step that stops the run, after the newest version
    // has been written over the copy row and both copies are up.
    const heal = failOnce(drive, 'patchMeta', (fileId) => fileId === record.fileId);

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    heal();

    expect(second.failed).toBe(1);
    // The copy row is newer than the record's stamp by design, so its new time
    // is stamped with it: the run's own write is not left looking like an edit.
    const copy = await one.store.get(record.copyId);
    expect(readCastSyncState(one.storage).last[record.copyId]).toEqual({ updatedAt: copy.updatedAt, fileId: '' });
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();

    const third = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(third.failed).toBe(0);
    expect(await namesOf(one)).toEqual(['Zap by Cai (from Drive)', 'Zap mine (copy 2)'].sort());
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });

  it('lets go of a downloaded picture when the metadata read after it fails', async () => {
    // A file on Drive that this laptop has never had: made here, put up by
    // another laptop, and nothing on this one has ever claimed its pictures.
    const other = await laptop();
    const pic = await other.assets.put(new Blob([png({ note: 'zap on drive' })], { type: 'image/png' }), { width: 1, height: 1 });
    const item = createCastItem({
      kind: 'character',
      name: 'Zap',
      poses: [{ name: 'standing', hash: pic.hash }],
      assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
      now: '2026-12-08T10:00:00.000Z',
    });
    // Not saved in a store here: a save claims its pictures for a moment after
    // it lands, and this test needs the read's own claim to be the only one.
    const held = Object.keys(item.assets);
    expect(held.length).toBe(1);
    expect(isClaimed(held[0])).toBe(false);
    const drive = createFakeDrive();
    await drive.upload({
      fileId: undefined,
      name: 'zap.cast',
      blob: await writeCastFile(item, other.assets),
      appProperties: castFileProps(item, 'other-laptop'),
    });
    const file = await fileOf(drive, item.castId);
    const fresh = await laptop();
    // The download works; the metadata read that brackets it does not.
    let metas = 0;
    const realMeta = drive.getMeta;
    drive.getMeta = async (fileId) => {
      if (fileId === file.id) {
        metas += 1;
        if (metas === 2) throw new Error('Drive stopped answering');
      }
      return realMeta(fileId);
    };

    const result = await runCastSync({ api: drive, castStore: fresh.store, assets: fresh.assets, storage: fresh.storage });
    drive.getMeta = realMeta;

    expect(result.failed).toBe(1);
    expect(await fresh.store.list()).toHaveLength(0);
    // Nothing was kept, so nothing is left behind: no bytes, no claim.
    expect([...fresh.assets.rows.keys()]).toEqual([]);
    for (const hash of held) expect(isClaimed(hash)).toBe(false);
  });

  it('does not add a copy for an old paused pair that was not edited', async () => {
    const { one, drive, item, record } = await pausedPair();
    // The record as a build that kept no stamp wrote it: no stamp for the copy,
    // and no start either.
    const state = JSON.parse(one.cells.get(CAST_SYNC_KEY));
    delete state.last[record.copyId].updatedAt;
    delete state.pending[item.castId].startedAt;
    one.cells.set(CAST_SYNC_KEY, JSON.stringify(state));

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(second.failed).toBe(0);
    // The pair is finished as it stands: the copy is already here.
    expect(await namesOf(one)).toEqual(['Zap by Ben (from Drive)', 'Zap mine (copy 2)'].sort());
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

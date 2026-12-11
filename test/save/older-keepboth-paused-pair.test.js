// @vitest-environment jsdom
/**
 * Follow-up to PR 50, piece "keepboth": the Drive edge cases a paused
 * keep-both can meet when it is resumed.
 *
 * - The run that finishes a pair wrote this laptop's bytes into the file it had
 *   read, on the strength of a version check taken before the write. It now
 *   always sends this laptop's copy as a file of its own, and only relabels the
 *   file it read — so the gap between the check and the write can no longer
 *   lose the other laptop's version.
 * - A record kept before versions were recorded cannot tell whether the file
 *   moved, so it counts as changed and the newest version is kept.
 * - A file that `getMeta` says is gone or trashed is never written into: both
 *   copies go up as files of their own.
 * - The version a paused pair records is the one of the file actually read, not
 *   the one the listing showed.
 * - A device that holds the item keeps it after the pair is relabelled: nothing
 *   treats it as deleted on Drive.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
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
  return { one, two, drive, item, record, realPut, first };
}

/** Every upload the drive was asked for, by the file id it was asked to write. */
function recordUploads(drive) {
  const asked = [];
  const realUpload = drive.upload;
  drive.upload = async (options = {}) => {
    asked.push(options.fileId === undefined ? null : options.fileId);
    return realUpload(options);
  };
  return { asked, restore: () => { drive.upload = realUpload; } };
}

describe('a keep-both paused and then resumed', () => {
  it('uploads this laptop\'s copy as a new file and only relabels the one it read', async () => {
    const { one, drive, item, record } = await pausedPair();
    const benBytes = await (await drive.download(record.fileId)).text();
    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    // Nothing was written into the file the pair was paused on.
    expect(seen.asked).not.toContain(record.fileId);
    expect(await (await drive.download(record.fileId)).text()).toBe(benBytes);
    // It only says which copy it now holds.
    const file = await drive.getMeta(record.fileId);
    expect(file.appProperties.castId).toBe(record.copyId);
    expect(file.name).toMatch(/from-drive/);
    expect(file.name).not.toMatch(/copy-2/);
    // Both versions are here and both are up, as two files.
    const kept = await namesOf(one);
    expect(kept).toContain('Zap by Ben (from Drive)');
    expect(kept).toContain('Zap mine (copy 2)');
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('a record kept before versions were recorded', () => {
  it('counts as changed, so the newest version in the file is kept', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // The record as an older run wrote it: nothing to compare with.
    const state = JSON.parse(one.cells.get(CAST_SYNC_KEY));
    delete state.pending[item.castId].remoteVersion;
    delete state.pending[item.castId].remoteModifiedAt;
    one.cells.set(CAST_SYNC_KEY, JSON.stringify(state));

    // Another laptop writes the file while this one is away.
    const newest = await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    // The newest bytes are still in the file, and it stands for the copy.
    expect(seen.asked).not.toContain(record.fileId);
    expect(await (await drive.download(record.fileId)).text()).toBe(await newest.text());
    const kept = await namesOf(one);
    expect(kept).toContain('Zap by Cai (from Drive)');
    expect(kept).toContain('Zap mine (copy 2)');
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('a file that is gone from Drive', () => {
  /**
   * The grown-up trashes the file while the pair is being resumed: from the
   * moment the resume asks for its meta, the file is in Drive's bin and the
   * answer is null (or a meta saying trashed) — but the listing the plan was
   * made from still holds it.
   */
  function trashedAtMeta(drive, fileId, answerNull) {
    const real = drive.getMeta;
    let once = true;
    drive.getMeta = async (id) => {
      if (id === fileId && once) {
        once = false;
        const meta = await real(id);
        drive.trash(fileId);
        return answerNull ? null : { ...meta, trashed: true };
      }
      return real(id);
    };
    return () => { drive.getMeta = real; };
  }

  it('is never written into when its meta is null: both copies go up as their own files', async () => {
    const { one, drive, item, record } = await pausedPair();
    const benBytes = await (await drive.download(record.fileId)).text();
    const version = drive.files.get(record.fileId).version;
    const restore = trashedAtMeta(drive, record.fileId, true);

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();
    restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    expect(seen.asked).not.toContain(record.fileId);
    // The trashed file is left exactly as it was: no bytes, no label.
    expect(drive.files.get(record.fileId).version).toBe(version);
    expect(await drive.files.get(record.fileId).bytes.text()).toBe(benBytes);
    const files = await drive.listByApp(CAST_APP);
    expect(files).toHaveLength(2);
    expect(files.map((file) => file.appProperties.castId).sort()).toEqual([item.castId, record.copyId].sort());
    expect(await namesOf(one)).toContain('Zap by Ben (from Drive)');
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });

  it('is never written into when its meta says trashed', async () => {
    const { one, drive, item, record } = await pausedPair();
    const version = drive.files.get(record.fileId).version;
    const restore = trashedAtMeta(drive, record.fileId, false);

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();
    restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    expect(seen.asked).not.toContain(record.fileId);
    expect(drive.files.get(record.fileId).version).toBe(version);
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });

  it('is let go of when it was trashed before the sync looked at Drive', async () => {
    const { one, drive, item, record } = await pausedPair();
    drive.trash(record.fileId);
    const version = drive.files.get(record.fileId).version;

    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(second.failed).toBe(0);
    expect(drive.files.get(record.fileId).version).toBe(version);
    const files = await drive.listByApp(CAST_APP);
    expect(files).toHaveLength(2);
    expect(files.map((file) => file.appProperties.castId).sort()).toEqual([item.castId, record.copyId].sort());
    // Nothing left for the record to finish: the file it named is gone.
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('the version a paused pair records', () => {
  it('is the one of the file read, not the one the listing showed', async () => {
    const { one, two, drive, item } = await shared();
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Ben', updatedAt: '2026-12-09T10:00:00.000Z' });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap mine', updatedAt: '2026-12-09T11:00:00.000Z' }, { bytes: 64 });
    // A listing that is one version behind the file, as a slow list can be.
    const stale = {
      ...drive,
      listByApp: async (tag) => (await drive.listByApp(tag)).map((file) => ({ ...file, version: file.version - 1 })),
    };
    const realPut = await pauseAfterCopy(one);
    await runCastSync({ api: stale, castStore: one.store, assets: one.assets, storage: one.storage });
    one.store.put = realPut;

    const record = readCastSyncState(one.storage).pending[item.castId];
    expect(record).toBeTruthy();
    const file = await fileOf(drive, item.castId);
    expect(record.remoteVersion).toBe(file.version);
  });
});

describe('a device that holds the item, after the pair is relabelled', () => {
  it('keeps its item and still has a file of its own on Drive', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // A third write to the file while this laptop is away: the pair is finished
    // by relabelling the file to the copy, and the item goes up on its own.
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    expect((await drive.getMeta(record.fileId)).appProperties.castId).toBe(record.copyId);

    // The other device now syncs: its item is not deleted, not binned and not
    // marked removed on Drive.
    const away = [];
    const third = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage, onProgress: ({ label }) => away.push(label) });
    expect(third.failed, away.join(' | ')).toBe(0);
    expect((await two.store.list()).map((row) => row.castId)).toContain(item.castId);
    expect(await two.store.binList()).toEqual([]);
    const fileForItem = (await drive.listByApp(CAST_APP)).filter((file) => file.appProperties.castId === item.castId);
    expect(fileForItem).toHaveLength(1);
    expect(fileForItem[0].appProperties.removedAt).toBeUndefined();
    expect((readCastSyncState(two.storage).last[item.castId] || {}).removed).toBeUndefined();
  });
});

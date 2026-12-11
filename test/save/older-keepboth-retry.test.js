// @vitest-environment jsdom
/**
 * Follow-up to PR 60, piece "H1" (review 5960: Sol's blocker and two of its
 * should-fixes, plus DeepSeek's NaN-version note).
 *
 * - The file a paused pair already made for this laptop's copy is only written
 *   into again while it still holds what this laptop last sent. A file another
 *   device has written since is left exactly as that device left it, and this
 *   laptop's copy goes up as a new file of its own.
 * - The bytes of a download are bound to a version: the file's meta is read on
 *   both sides of the read, and a file another device wrote in between is read
 *   again rather than recorded as a version it is not.
 * - A resumed pair never relabels a file that is gone from Drive by the time it
 *   is finished: nothing is written, and the pair stays recorded.
 * - A Drive that answers without a `version` (only `modifiedTime`) is compared
 *   by time, not by two `NaN`s that make every run refuse for ever.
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

describe('a paused pair that has already made a file for this laptop\'s copy', () => {
  it('never writes into it again once another device has written there', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // A try that uploads this laptop's copy and then stops before the relabel:
    // the file it made for the copy is on Drive and in this laptop's state.
    const realPatch = drive.patchMeta;
    let stopped = false;
    drive.patchMeta = async (fileId, changes) => {
      if (fileId === record.fileId && !stopped) {
        stopped = true;
        throw new Error('the internet went away at the relabel');
      }
      return realPatch(fileId, changes);
    };
    const half = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    drive.patchMeta = realPatch;
    expect(half.failed).toBe(1);
    const ownFile = readCastSyncState(one.storage).last[item.castId].fileId;
    expect(ownFile).toBeTruthy();

    // Another device writes ITS version of that copy into the same file.
    const theirs = { ...item, name: 'Zap by Ben (copy 2) by Cai', updatedAt: '2026-12-09T14:00:00.000Z', assets: item.assets };
    const theirBytes = await writeCastFile(theirs, two.assets);
    await drive.upload({ fileId: ownFile, name: 'zap-copy-2.cast', blob: theirBytes, appProperties: castFileProps(theirs, 'other-laptop') });

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    // Their version is exactly where they left it: not one byte of it is ours.
    expect(seen.asked).not.toContain(ownFile);
    expect(await (await drive.download(ownFile)).text()).toBe(await theirBytes.text());
    // This laptop's copy went up as a file of its own instead.
    const files = await drive.listByApp(CAST_APP);
    const forItem = files.filter((file) => file.appProperties.castId === item.castId);
    expect(forItem.length).toBe(2);
    expect(forItem.map((file) => file.id)).toContain(ownFile);
    const mine = await namesOf(one);
    expect(mine).toContain('Zap mine (copy 2)');
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();

    // The next sync settles it without a second copy on Drive for ever.
    const third = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(third.failed).toBe(0);
    expect(await (await drive.download(ownFile)).text()).toBe(await theirBytes.text());
  });
});

describe('a file that is written again while its bytes are being read', () => {
  it('is read again, so the row kept is the version the file really holds', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // A newer version on the file, so the resume keeps the newest instead of
    // relabelling: that is the way through the bracket-checked read.
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    const later = { ...item, name: 'Zap by Dex', updatedAt: '2026-12-09T13:30:00.000Z', assets: item.assets };

    // The first download hands back the older bytes and then another device
    // writes the file, so a meta asked for afterwards would describe a version
    // those bytes are not.
    const realDownload = drive.download;
    const realUpload = drive.upload;
    let handedOver = false;
    drive.download = async (fileId, options) => {
      const blob = await realDownload(fileId, options);
      if (fileId === record.fileId && !handedOver) {
        handedOver = true;
        const bytes = await writeCastFile(later, two.assets);
        await realUpload({ fileId, name: 'zap.cast', blob: bytes, appProperties: castFileProps(later, 'other-laptop') });
      }
      return blob;
    };
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    drive.download = realDownload;

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    // The copy here is the version the file holds now, not the one that was
    // handed over just before it moved.
    const kept = await namesOf(one);
    expect(kept).toContain('Zap by Dex (from Drive)');
    expect(kept).not.toContain('Zap by Cai (from Drive)');
    const file = await drive.getMeta(record.fileId);
    expect(file.appProperties.castId).toBe(record.copyId);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('a file that goes from Drive before the pair is finished', () => {
  it('is never relabelled, and the pair stays recorded until it can be', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // A write by another device after the record was made, so the pair takes
    // the newest-version way through (keepNewestRemote), not the relabel.
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    const version = drive.files.get(record.fileId).version;
    const patches = [];
    const realPatch = drive.patchMeta;
    drive.patchMeta = async (fileId, changes) => {
      patches.push(fileId);
      return realPatch(fileId, changes);
    };
    // This laptop's copy goes up, and the file is trashed in that moment: from
    // then on Drive answers nothing for it.
    const realUpload = drive.upload;
    let trashed = false;
    drive.upload = async (options = {}) => {
      const meta = await realUpload(options);
      if (!trashed && /copy-2/.test(String(options.name))) {
        trashed = true;
        drive.trash(record.fileId);
      }
      return meta;
    };
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    drive.upload = realUpload;
    drive.patchMeta = realPatch;

    expect(trashed).toBe(true);
    expect(second.failed).toBe(1);
    // Nothing is written into a file that is not there any more.
    expect(patches).not.toContain(record.fileId);
    expect(drive.files.get(record.fileId).version).toBe(version);
    // Both versions are still here and the record still has its work to do.
    const kept = await namesOf(one);
    expect(kept).toContain('Zap mine (copy 2)');
    expect(kept).toContain('Zap by Cai (from Drive)');
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();

    // The next sync has nothing to relabel and finishes the pair with two files
    // of its own, then lets the record go.
    const third = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(third.failed).toBe(0);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
    expect(await drive.listByApp(CAST_APP)).toHaveLength(2);
  });
});

describe('a Drive client that answers without a version', () => {
  it('finishes the pair by comparing the times instead of refusing for ever', async () => {
    const { one, drive, item } = await pausedPair();
    // Every meta as the client above the real one gives it: id, name, time and
    // appProperties, and no `version` at all.
    const bare = {
      ...drive,
      getMeta: async (id) => {
        const meta = await drive.getMeta(id);
        return meta
          ? { id: meta.id, name: meta.name, modifiedTime: meta.modifiedTime, appProperties: { ...meta.appProperties } }
          : null;
      },
    };

    const second = await runCastSync({ api: bare, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
    const kept = await namesOf(one);
    expect(kept).toContain('Zap mine (copy 2)');
    expect(kept).toContain('Zap by Ben (from Drive)');
  });
});

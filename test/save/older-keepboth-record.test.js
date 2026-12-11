// @vitest-environment jsdom
/**
 * Follow-up to PR 60, piece "H1" (review 5960: DeepSeek's two record items and
 * Opus's older-record case).
 *
 * - A record `last` says nothing about (written before the copy's stamp was
 *   kept) counts as an edit, so the child's change is sent up instead of being
 *   quietly folded into the file it never reached.
 * - A record whose copy row already named the pair's own file still writes
 *   nothing into that file: the copy goes up as a file of its own.
 * - The edited-copy way through counts every file it sends, so the "…sent" line
 *   is not short by one.
 * - A pending record is only let go when Drive itself says its file is gone and
 *   both of its rows were handled: a listing that leaves the file out, or a run
 *   where one row never got a file, keeps it.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps } from '../../src/save/drive/castPlan.js';
import { CAST_SYNC_KEY, readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import { readCastFile, writeCastFile } from '../../src/save/castFile.js';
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

/** The name inside every `.cast` file Drive holds, newest first. */
async function namesOnDrive(drive) {
  const out = [];
  for (const file of await drive.listByApp(CAST_APP)) {
    out.push((await readCastFile(await drive.download(file.id), memoryAssets())).name);
  }
  return out;
}

const EDITED_NAME = 'Zap by Ben (from Drive) mine';
const EDITED_AT = '2026-12-09T13:00:00.000Z';

/** The child edits the "from Drive" copy while the pair is still paused. */
async function editTheCopy(one, record) {
  const copy = await one.store.get(record.copyId);
  await one.store.put({ ...copy, name: EDITED_NAME, updatedAt: EDITED_AT }, { bytes: 64 });
}

describe('a paused pair whose record has no stamp for the copy', () => {
  it('counts the copy as edited, so what the child changed is sent up', async () => {
    const { one, drive, item, record } = await pausedPair();
    // The record as a run before the stamp was kept wrote it: no stamp for the
    // copy, and its own start is the only time left to compare the row with.
    const state = JSON.parse(one.cells.get(CAST_SYNC_KEY));
    delete state.last[record.copyId].updatedAt;
    state.pending[item.castId].startedAt = '2026-12-09T10:05:00.000Z';
    one.cells.set(CAST_SYNC_KEY, JSON.stringify(state));
    await editTheCopy(one, record);

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    // The edit is a file of its own on Drive, so the change is not lost.
    expect(await namesOnDrive(drive)).toContain(EDITED_NAME);
    expect((await one.store.get(record.copyId)).name).toBe(EDITED_NAME);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('a record whose copy row already named the pair\'s file', () => {
  it('still writes nothing into that file and keeps the edit beside it', async () => {
    const { one, drive, item, record } = await pausedPair();
    // A record written by an older build: the copy's row names the file the
    // pair was paused on as if it were the copy's own.
    const state = JSON.parse(one.cells.get(CAST_SYNC_KEY));
    state.last[record.copyId] = { updatedAt: '2026-12-09T10:00:00.000Z', fileId: record.fileId };
    one.cells.set(CAST_SYNC_KEY, JSON.stringify(state));
    await editTheCopy(one, record);
    const theirs = await (await drive.download(record.fileId)).text();

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    expect(seen.asked).not.toContain(record.fileId);
    expect(await (await drive.download(record.fileId)).text()).toBe(theirs);
    expect((await one.store.get(record.copyId)).name).toBe(EDITED_NAME);
    expect(await namesOnDrive(drive)).toContain(EDITED_NAME);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeUndefined();
  });
});

describe('the count the edited-copy way through reports', () => {
  it('says two files were sent, one for each upload', async () => {
    const { one, two, drive, item, record } = await pausedPair();
    // The file moved, so the newest version comes down beside the edit and both
    // halves of the pair go up.
    await otherDeviceWrites(drive, two, item, { name: 'Zap by Cai', updatedAt: '2026-12-09T12:00:00.000Z' });
    await editTheCopy(one, record);

    const seen = recordUploads(drive);
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    seen.restore();

    expect(second.failed).toBe(0);
    expect(second.keptBoth).toBe(1);
    expect(seen.asked.length).toBe(2);
    expect(second.sent).toBe(2);
    expect(second.received).toBe(1);
  });
});

describe('a pending record whose file the listing leaves out', () => {
  it('is kept, because the file is still on Drive', async () => {
    const { one, drive, item, record } = await pausedPair();
    const theirs = await (await drive.download(record.fileId)).text();
    // A listing that names every other file but leaves this one out: that is
    // not Drive saying the file is gone.
    const short = {
      ...drive,
      listByApp: async (tag) => (await drive.listByApp(tag)).filter((file) => file.id !== record.fileId),
    };

    const second = await runCastSync({ api: short, castStore: one.store, assets: one.assets, storage: one.storage });

    expect(second.failed).toBe(0);
    expect(await drive.getMeta(record.fileId)).toBeTruthy();
    expect(await (await drive.download(record.fileId)).text()).toBe(theirs);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();
  });

  it('is kept when one of its rows never got a file of its own', async () => {
    const { one, drive, item, record } = await pausedPair();
    // The pair's file is gone from Drive, and the copy's own upload fails: only
    // this laptop's row gets a file, so the pair still has work to finish.
    drive.trash(record.fileId);
    const realUpload = drive.upload;
    drive.upload = async (options = {}) => {
      if (options.fileId === undefined && /from-drive/.test(String(options.name))) throw new Error('the internet went away');
      return realUpload(options);
    };
    const second = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    drive.upload = realUpload;

    expect(second.failed).toBe(1);
    expect(readCastSyncState(one.storage).pending[item.castId]).toBeTruthy();
  });
});

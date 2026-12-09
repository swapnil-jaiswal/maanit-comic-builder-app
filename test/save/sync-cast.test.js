// @vitest-environment jsdom
/**
 * The hard edges of a My cast sync (src/save/drive/castSync.js and
 * castPlan.js): a keep-both whose second save is refused, a save that lands
 * while a download is on its way, two syncs started at the same moment, and a
 * delete the bin has already let go of. Each test names the loss it watches
 * for, because a lost edit is the one thing a sync must never do.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { CAST_LIMITS, CastFullError, CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps, planCastSync } from '../../src/save/drive/castPlan.js';
import { ensureCastFolders } from '../../src/save/drive/castFolders.js';
import { readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import { castFileName, writeCastFile } from '../../src/save/castFile.js';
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

/** Save one item here, with a picture made of `bytes`. */
async function addItem(where, { name = 'Zap', kind = 'character', updatedAt = '2026-12-08T10:00:00.000Z', bytes = null } = {}) {
  const data = bytes || png({ note: `${name} ${kind} ${updatedAt}` });
  const pic = await where.assets.put(new Blob([data], { type: 'image/png' }), { width: 1, height: 1 });
  const assets = { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } };
  const item = createCastItem({
    kind,
    name,
    poses: kind === 'character' ? [{ name: 'standing', hash: pic.hash }] : undefined,
    hash: kind === 'character' ? undefined : pic.hash,
    assets,
    now: updatedAt,
  });
  await where.store.put(item, { bytes: pic.hash.length });
  return item;
}

const namesOf = async (where) => (await where.store.list()).map((row) => row.name).sort();

/** The `.cast` item Drive holds for one cast id. */
async function itemOnDrive(drive, castId) {
  const file = (await drive.listByApp(CAST_APP)).find((f) => f.appProperties.castId === castId);
  if (!file) return null;
  const blob = await drive.download(file.id, {});
  const { unzipSync, strFromU8 } = await import('fflate');
  return JSON.parse(strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['cast.json']));
}

/** A fake `navigator.locks` that runs its callbacks one at a time, in order. */
function fakeLocks() {
  const tails = new Map();
  return {
    request(name, fn) {
      const prev = tails.get(name) || Promise.resolve();
      const run = prev.then(() => fn());
      tails.set(name, run.then(() => {}, () => {}));
      return run;
    },
  };
}

let restoreNavigator = null;
afterEach(() => {
  if (restoreNavigator) restoreNavigator();
  restoreNavigator = null;
});

/** Put `locks` on `navigator` for one test; the returned function puts it back. */
function withLocks(locks) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const base = globalThis.navigator || {};
  Object.defineProperty(globalThis, 'navigator', {
    value: Object.assign(Object.create(base), { locks }),
    configurable: true,
    writable: true,
  });
  const restore = () => {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  };
  restoreNavigator = restore;
  return restore;
}

describe('keeping both copies', () => {
  it('a full store leaves the edit made here alone', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap', updatedAt: '2026-12-08T10:00:00.000Z' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    // The other laptop changes it and sends that up.
    await two.store.put({ ...(await two.store.get(item.castId)), name: 'Zap by Ben', updatedAt: '2026-12-08T12:30:00.000Z' });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    // This laptop changes it too, and its My cast fills up to the last place.
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap by Ana', updatedAt: '2026-12-08T12:00:00.000Z' });
    const inStore = (await one.store.list()).length;
    for (let n = inStore; n < CAST_LIMITS.perKind; n += 1) await addItem(one, { name: `Extra ${n}`, updatedAt: '2026-12-08T09:00:00.000Z' });
    expect((await one.store.list())).toHaveLength(CAST_LIMITS.perKind);

    const counts = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    // The copy from Drive could not be kept: the store said no. What must not
    // happen is the edit made here going with it.
    expect(counts.failed).toBe(1);
    const here = await one.store.get(item.castId);
    expect(here.name).toBe('Zap by Ana');
    expect(here.updatedAt).toBe('2026-12-08T12:00:00.000Z');
    // And Drive still holds the version the other laptop sent, not a half copy.
    expect((await itemOnDrive(drive, item.castId)).name).toBe('Zap by Ben');
  });

  it('names the two copies the same on both laptops and remembers both', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap', updatedAt: '2026-12-08T10:00:00.000Z' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    await two.store.put({ ...(await two.store.get(item.castId)), name: 'Zap by Ben', updatedAt: '2026-12-08T12:30:00.000Z' });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap by Ana', updatedAt: '2026-12-08T12:00:00.000Z' });
    expect(await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage })).toMatchObject({ keptBoth: 1 });

    // Neither name points at a laptop: the same two names are read on both.
    expect(await namesOf(one)).toEqual(['Zap by Ana (copy 2)', 'Zap by Ben (from Drive)']);
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    expect(await namesOf(two)).toEqual(['Zap by Ana (copy 2)', 'Zap by Ben (from Drive)']);

    // The copy it made is remembered, so the next sync has nothing to send.
    const rows = await one.store.list();
    const last = readCastSyncState(one.storage).last;
    expect(Object.keys(last).sort()).toEqual(rows.map((row) => row.castId).sort());
    expect(await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage })).toMatchObject({ sent: 0, received: 0, keptBoth: 0 });
  });
});

describe('a save that lands while a download is on its way', () => {
  it('keeps both instead of writing over the new edit', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap', updatedAt: '2026-12-08T10:00:00.000Z' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    // The other laptop changes it and sends; this laptop has not heard yet.
    await one.store.put({ ...(await one.store.get(item.castId)), name: 'Zap by Ben', updatedAt: '2026-12-08T13:00:00.000Z' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    // While the file is on its way down, the child changes it here.
    const realDownload = drive.download;
    let saved = false;
    drive.download = async (fileId, options) => {
      if (!saved) {
        saved = true;
        await two.store.put({ ...(await two.store.get(item.castId)), name: 'Zap by Ana', updatedAt: '2026-12-08T13:30:00.000Z' });
      }
      return realDownload(fileId, options);
    };
    const counts = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    drive.download = realDownload;

    expect(saved).toBe(true);
    expect(counts.keptBoth).toBe(1);
    expect(await namesOf(two)).toEqual(['Zap by Ana (copy 2)', 'Zap by Ben (from Drive)']);
    // The edit that landed during the download is still here, named as its own.
    expect((await two.store.get(item.castId)).name).toBe('Zap by Ana (copy 2)');
  });
});

describe('two syncs at once', () => {
  it('sends an unsent item once', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    expect(item.castId).toBeTruthy();

    const [a, b] = await Promise.all([
      runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage }),
      runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage }),
    ]);
    expect(a.sent + b.sent).toBe(1);
    expect((await drive.listByApp(CAST_APP))).toHaveLength(1);
  });

  it('takes the browser-wide lock when there is one', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    await addItem(here, { name: 'Zap' });
    const locks = fakeLocks();
    const asked = [];
    const request = locks.request.bind(locks);
    locks.request = (name, fn) => { asked.push(name); return request(name, fn); };
    withLocks(locks);

    const [a, b] = await Promise.all([
      runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage }),
      runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage }),
    ]);
    expect(asked).toEqual(['cast-sync', 'cast-sync']);
    expect(a.sent + b.sent).toBe(1);
    expect((await drive.listByApp(CAST_APP))).toHaveLength(1);
  });
});

describe('a delete the bin has already let go of', () => {
  it('plans the removal mark instead of fetching the file back', () => {
    const remote = {
      fileId: 'f-c1',
      appProperties: { app: CAST_APP, castId: 'c1', kind: 'character', updatedAt: '2026-12-08T10:00:00.000Z', deviceId: 'laptop-b' },
    };
    const plan = planCastSync({ local: [], remote: [remote], last: {}, gone: [{ castId: 'c1', at: '2026-12-08T12:00:00.000Z' }] });
    expect(plan.map((action) => action.type)).toEqual(['markRemoved']);
    expect(plan[0]).toMatchObject({ type: 'markRemoved', castId: 'c1', fileId: 'f-c1' });
    // A file that already carries the mark is settled: nothing to send, and
    // nothing to bring back.
    const settled = planCastSync({
      local: [],
      remote: [{ fileId: 'f-c1', appProperties: { ...remote.appProperties, removedAt: '2026-12-08T12:00:00.000Z' } }],
      last: {},
      gone: [{ castId: 'c1', at: '2026-12-08T12:00:00.000Z' }],
    });
    expect(settled).toEqual([]);
  });

  it('sends the mark, tells the store it is sent, and brings nothing back', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });

    // The child empties the bin: the row is gone for good and the store keeps
    // the one record of the delete until Drive has heard of it.
    const goneRows = [{ castId: item.castId, at: '2026-12-08T12:00:00.000Z' }];
    here.store.gone = async () => goneRows.slice();
    here.store.forgetGone = async (castId) => {
      const at = goneRows.findIndex((row) => row.castId === castId);
      if (at >= 0) goneRows.splice(at, 1);
    };
    await here.store.delete(item.castId);

    const counts = await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    expect(counts).toMatchObject({ removed: 1, received: 0, sent: 0, failed: 0 });
    // The file keeps its bytes and gains the mark; it is never fetched back.
    const [file] = await drive.listByApp(CAST_APP);
    expect(file.appProperties.removedAt).toBeTruthy();
    expect(await namesOf(here)).toEqual([]);
    // And the record of the delete is let go only now, after Drive said yes.
    expect(goneRows).toEqual([]);
  });

  it('keeps the record of the delete when Drive says no', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(here, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    const goneRows = [{ castId: item.castId, at: '2026-12-08T12:00:00.000Z' }];
    here.store.gone = async () => goneRows.slice();
    here.store.forgetGone = async (castId) => {
      const at = goneRows.findIndex((row) => row.castId === castId);
      if (at >= 0) goneRows.splice(at, 1);
    };
    await here.store.delete(item.castId);
    drive.patchMeta = async () => { throw new Error('no'); };

    expect((await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage })).failed).toBe(1);
    expect(goneRows.map((row) => row.castId)).toEqual([item.castId]);
  });
});

describe('what a failure line says', () => {
  it('names the item and says whether it was sent or fetched', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    // A file this laptop has never had, put there from a store of its own.
    const origin = memoryAssets();
    const pic = await origin.put(new Blob([png({ note: 'never kept' })], { type: 'image/png' }), { width: 1, height: 1 });
    const their = createCastItem({
      kind: 'object',
      name: 'Hill',
      hash: pic.hash,
      assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
      now: '2026-12-08T10:00:00.000Z',
    });
    const folders = await ensureCastFolders(drive);
    await drive.upload({
      folderId: folders.object,
      name: castFileName(their),
      blob: await writeCastFile(their, origin),
      appProperties: castFileProps(their, 'laptop_other'),
    });
    // The store says no to the row: the file was read, so its name is known.
    const full = {
      list: () => here.store.list(),
      binList: () => here.store.binList(),
      get: (castId) => here.store.get(castId),
      put: async () => { throw new CastFullError(); },
    };

    const said = [];
    const counts = await runCastSync({
      api: drive,
      castStore: full,
      assets: here.assets,
      storage: here.storage,
      onProgress: (step) => said.push(step.label),
    });
    expect(counts.failed).toBe(1);
    expect(said.some((line) => line.startsWith('Could not fetch') && line.includes('Hill'))).toBe(true);
    expect(said.some((line) => line.includes('Could not send'))).toBe(false);
  });
});

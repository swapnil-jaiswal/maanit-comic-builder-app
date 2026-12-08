// @vitest-environment jsdom
/**
 * Running a My cast sync (src/save/drive/castSync.js) and its button
 * (src/save/drive/castSyncUi.js). A fake Drive stands in for Drive, a
 * fake-indexeddb store for the app's database, and each device keeps its own
 * localStorage stub, so "two laptops" are two of everything but the Drive.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { CastFullError, CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_APP, castFileProps } from '../../src/save/drive/castPlan.js';
import { ensureCastFolders } from '../../src/save/drive/castFolders.js';
import { CAST_SYNC_KEY, castToSend, readCastSyncState, runCastSync } from '../../src/save/drive/castSync.js';
import {
  BY_HAND,
  CONNECT_FIRST,
  SAME_ACCOUNT,
  WORKING,
  renderCastSyncButton,
} from '../../src/save/drive/castSyncUi.js';
import { castFileName, writeCastFile } from '../../src/save/castFile.js';
import { exifChunk, includes, memoryAssets, png } from './helpers.js';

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

/**
 * Save one item here, with a picture made of `bytes`.
 * @returns {Promise<object>} the item
 */
async function addItem(where, { name = 'Zap', kind = 'character', updatedAt = '2026-12-08T10:00:00.000Z', bytes = null } = {}) {
  const data = bytes || png({ note: name });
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

/** The `.cast` file Drive holds for one cast id, unpacked. */
async function fileFor(drive, castId) {
  const file = (await drive.listByApp(CAST_APP)).find((f) => f.appProperties.castId === castId);
  if (!file) return null;
  const blob = await drive.download(file.id, {});
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return { file, entries, item: JSON.parse(strFromU8(entries['cast.json'])) };
}

const names = async (where) => (await where.store.list()).map((row) => row.name).sort();

describe('a first sync', () => {
  it('first sync runs rebuild before uploading', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    await addItem(here, { name: 'Zap' });
    const order = [];
    const realUpload = drive.upload;
    drive.upload = async (args) => {
      order.push('upload');
      return realUpload(args);
    };
    let rebuilt = 0;
    const asked = [];
    const counts = await runCastSync({
      api: drive,
      castStore: here.store,
      assets: here.assets,
      storage: here.storage,
      rebuild: async () => {
        rebuilt += 1;
        order.push('rebuild');
      },
      ask: async (question) => {
        asked.push(question);
        return true;
      },
    });
    expect(asked).toHaveLength(1);
    // Nothing was said about a count it could not know.
    expect(asked[0]).toEqual({ count: null });
    expect(rebuilt).toBe(1);
    expect(order).toEqual(['rebuild', 'upload']);
    expect(counts.sent).toBe(1);
    // The first upload happened, so the question is not asked again.
    expect(readCastSyncState(here.storage).firstUploadDone).toBe(true);
    const second = await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage, rebuild: async () => { rebuilt += 1; }, ask: async () => true });
    expect(second.sent).toBe(0);
    expect(rebuilt).toBe(1);
  });

  it('nothing is added from the comics without a yes', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    await addItem(here, { name: 'Zap' });
    let rebuilt = 0;
    const counts = await runCastSync({
      api: drive,
      castStore: here.store,
      assets: here.assets,
      storage: here.storage,
      rebuild: async () => { rebuilt += 1; await addItem(here, { name: 'From a comic' }); },
      ask: async () => false,
    });
    expect(rebuilt).toBe(0);
    expect(counts.sent).toBe(1);
    expect(await names(here)).toEqual(['Zap']);
    // And with no asker at all, the answer is the same: never silently.
    const quiet = await laptop();
    await addItem(quiet, { name: 'Zap' });
    expect(await runCastSync({ api: createFakeDrive(), castStore: quiet.store, assets: quiet.assets, storage: quiet.storage, rebuild: async () => { rebuilt += 1; } })).toMatchObject({ sent: 1 });
    expect(rebuilt).toBe(0);
  });

  it('uploads go to the right kind folder with the cast appProperties', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const folders = await ensureCastFolders(drive);
    const zap = await addItem(here, { name: 'Zap' });
    const tree = await addItem(here, { name: 'Tree', kind: 'object' });
    const hill = await addItem(here, { name: 'Hill', kind: 'background' });
    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });

    const files = await drive.listByApp(CAST_APP);
    expect(files).toHaveLength(3);
    const deviceId = readCastSyncState(here.storage).deviceId;
    expect(deviceId).toMatch(/^laptop_/);
    const wanted = { [zap.castId]: ['character', folders.character], [tree.castId]: ['object', folders.object], [hill.castId]: ['background', folders.background] };
    for (const file of files) {
      const [kind, folderId] = wanted[file.appProperties.castId];
      expect(file.appProperties).toEqual({
        app: CAST_APP,
        castId: file.appProperties.castId,
        kind,
        updatedAt: '2026-12-08T10:00:00.000Z',
        deviceId,
      });
      expect(drive.files.get(file.id).parents).toEqual([folderId]);
      expect(file.name).toMatch(/\.cast$/);
    }
  });

  it('a picture with location data is stripped before upload', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const dirty = png({ before: [exifChunk()], note: 'standing' });
    const item = await addItem(here, { name: 'Zap', bytes: dirty });
    expect(includes(dirty, 'GPS')).toBe(true);

    await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });

    const sent = await fileFor(drive, item.castId);
    expect(sent).not.toBe(null);
    const hash = sent.item.poses[0].hash;
    expect(hash).not.toBe(item.poses[0].hash);
    expect(Object.keys(sent.item.assets)).toEqual([hash]);
    const picture = sent.entries[`images/${hash}.png`];
    expect(picture).toBeTruthy();
    expect(includes(picture, 'GPS')).toBe(false);
    // The device holds the clean picture now, so the next sync has nothing to do.
    expect(await here.assets.has(hash)).toBe(true);
    expect((await here.store.get(item.castId)).poses[0].hash).toBe(hash);
    expect(await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage })).toMatchObject({ sent: 0, received: 0 });
  });

  it('a second device receives every item', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    await addItem(one, { name: 'Zap' });
    await addItem(one, { name: 'Hill', kind: 'background' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });

    const counts = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    expect(counts).toMatchObject({ sent: 0, received: 2, failed: 0 });
    expect(await names(two)).toEqual(['Hill', 'Zap']);
    for (const row of await two.store.list()) {
      for (const hash of Object.keys(row.assets)) expect(await two.assets.has(hash)).toBe(true);
    }
    // Nothing came back to the first laptop: both sides now agree.
    expect(await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage })).toMatchObject({ sent: 0, received: 0 });
  });
});

describe('one item changing on one side', () => {
  it('a delete on one device moves the item to the other device\'s bin and Drive keeps the file', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    await one.store.bin(item.castId);
    const onOne = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(onOne.removed).toBe(1);
    const [file] = await drive.listByApp(CAST_APP);
    expect(file.appProperties.removedAt).toBeTruthy();
    // Drive keeps the file: it is marked, never deleted or binned.
    expect(await drive.getMeta(file.id)).not.toBe(null);
    expect(drive.files.get(file.id).trashed).toBe(false);
    expect(file.appProperties.castId).toBe(item.castId);

    const onTwo = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    expect(onTwo.removed).toBe(1);
    const binned = await two.store.get(item.castId);
    expect(binned.binnedAt).toBeTruthy();
    expect(binned.removedAt).toBeTruthy();
    // Out of My cast here, still restorable from this laptop's bin.
    expect(await names(two)).toEqual([]);
    expect((await two.store.binList()).map((row) => row.castId)).toEqual([item.castId]);
    // Both sides agree from now on, and the file is still there.
    expect(await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage })).toMatchObject({ sent: 0, received: 0, removed: 0 });
    expect((await drive.listByApp(CAST_APP))).toHaveLength(1);
  });

  it('an item taken back out of the bin is sent again and the mark goes', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    await one.store.bin(item.castId);
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    // The child takes it back on the second laptop.
    await two.store.restore(item.castId);
    const counts = await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    expect(counts.sent).toBe(1);
    const [file] = await drive.listByApp(CAST_APP);
    expect(file.appProperties.removedAt).toBeUndefined();
    expect(await names(two)).toEqual(['Zap']);

    // And it comes back on the first laptop, out of its bin.
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    const back = await one.store.get(item.castId);
    expect(back.binnedAt).toBeFalsy();
    expect(await names(one)).toEqual(['Zap']);
  });

  it('both changed ends with two items on each device', async () => {
    const one = await laptop();
    const two = await laptop();
    const drive = createFakeDrive();
    const item = await addItem(one, { name: 'Zap', updatedAt: '2026-12-08T10:00:00.000Z' });
    await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });

    // The second laptop changes it and sends, before hearing from the first.
    const onTwo = await two.store.get(item.castId);
    await two.store.put({ ...onTwo, name: 'Zap by Ben', updatedAt: '2026-12-08T12:30:00.000Z' });
    expect(await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage })).toMatchObject({ sent: 1 });

    // The first laptop changed it too, while it was away.
    await one.store.put({ ...item, name: 'Zap by Ana', updatedAt: '2026-12-08T12:00:00.000Z' });
    const onOne = await runCastSync({ api: drive, castStore: one.store, assets: one.assets, storage: one.storage });
    expect(onOne.keptBoth).toBe(1);
    expect(await names(one)).toEqual(['Zap by Ana (this laptop)', 'Zap by Ben (from Drive)']);
    expect((await drive.listByApp(CAST_APP))).toHaveLength(2);

    // The second laptop gets both, named the same way: nothing was thrown away.
    await runCastSync({ api: drive, castStore: two.store, assets: two.assets, storage: two.storage });
    expect(await names(two)).toEqual(['Zap by Ana (this laptop)', 'Zap by Ben (from Drive)']);
    expect(await names(one)).toEqual(await names(two));
  });
});

describe('when something goes wrong', () => {
  it('one failed upload does not stop the rest', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const good = await addItem(here, { name: 'Zap' });
    const lost = await addItem(here, { name: 'Gone' });
    // The picture of one item is not on this device any more, so it cannot go.
    await here.assets.delete(lost.poses[0].hash);

    const counts = await runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage });
    expect(counts).toMatchObject({ sent: 1, failed: 1 });
    expect((await drive.listByApp(CAST_APP)).map((f) => f.appProperties.castId)).toEqual([good.castId]);
    // Nothing was lost here, and the one that failed is tried again next time.
    expect(await names(here)).toEqual(['Gone', 'Zap']);
    expect(Object.keys(readCastSyncState(here.storage).last)).toEqual([good.castId]);
  });

  it('a sync with no internet sends nothing and loses nothing', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    await addItem(here, { name: 'Zap' });
    drive.setOffline(true);
    await expect(runCastSync({ api: drive, castStore: here.store, assets: here.assets, storage: here.storage })).rejects.toMatchObject({ code: 'offline' });
    expect(await names(here)).toEqual(['Zap']);
  });
});

describe('the Sync My cast button', () => {
  // The button and the sync it runs both keep their state in the browser's own
  // localStorage (no storage is handed in), so each test starts with none.
  beforeEach(() => { localStorage.clear(); });

  /** Wait for the button to be usable again after a press. */
  async function untilDone(button) {
    for (let i = 0; i < 200 && button.disabled; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return button.disabled;
  }

  it('the badge counts what is new to send and is hidden at 0', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const box = document.createElement('div');
    document.body.append(box);
    let api = drive;
    const button = renderCastSyncButton(box, { getApi: () => api, castStore: here.store, assets: here.assets });
    await button.refresh();
    const badge = /** @type {HTMLElement} */ (box.querySelector('[data-cast-sync-badge]'));
    expect(badge.hidden).toBe(true);

    await addItem(here, { name: 'Zap' });
    await addItem(here, { name: 'Hill', kind: 'background' });
    await button.refresh();
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('2 new to send');
    expect(await castToSend({ castStore: here.store })).toBe(2);

    await runCastSync({ api: drive, castStore: here.store, assets: here.assets });
    await button.refresh();
    expect(badge.hidden).toBe(true);
    expect(badge.textContent).toBe('');

    // A delete is one more thing to send.
    const rows = await here.store.list();
    await here.store.bin(rows[0].castId);
    await button.refresh();
    expect(badge.textContent).toBe('1 new to send');
    api = null;
    await button.refresh();
    expect(badge.hidden).toBe(false);
  });

  it('the button is disabled while syncing and shows progress', async () => {
    const here = await laptop();
    const drive = createFakeDrive();
    const box = document.createElement('div');
    document.body.append(box);
    const said = [];
    const button = renderCastSyncButton(box, {
      getApi: () => drive,
      castStore: here.store,
      assets: here.assets,
      say: (message) => said.push(message),
    });
    const runBtn = /** @type {HTMLButtonElement} */ (box.querySelector('[data-cast-sync-run]'));
    const progress = /** @type {HTMLElement} */ (box.querySelector('[data-cast-sync-progress]'));
    expect(runBtn.disabled).toBe(false);
    // The two plain lines are here once each.
    expect(box.querySelector('[data-cast-sync-same]').textContent).toBe(SAME_ACCOUNT);
    expect(box.querySelector('[data-cast-sync-hand]').textContent).toBe(BY_HAND);
    expect(box.textContent.split(SAME_ACCOUNT)).toHaveLength(2);

    await addItem(here, { name: 'Zap' });
    runBtn.click();
    // Straight away: it is working, and it says so.
    expect(runBtn.disabled).toBe(true);
    expect(button.running()).toBe(true);
    expect(progress.textContent).toBe(WORKING);
    expect(await untilDone(runBtn)).toBe(false);
    // The last line says where it got to, and the top bar said it too.
    expect(progress.textContent).not.toBe(WORKING);
    expect(progress.textContent).toContain('sent 1');
    expect(said[said.length - 1]).toBe(progress.textContent);
    expect((await here.store.list())[0].castId).toBeTruthy();
  });

  it('without a grown-up connected it says to connect first', async () => {
    const here = await laptop();
    const box = document.createElement('div');
    document.body.append(box);
    const button = renderCastSyncButton(box, { getApi: () => null, castStore: here.store, assets: here.assets });
    await button.refresh();
    const runBtn = /** @type {HTMLButtonElement} */ (box.querySelector('[data-cast-sync-run]'));
    expect(runBtn.disabled).toBe(true);
    expect(runBtn.textContent).toBe('☁️ Sync My cast');
    expect(box.querySelector('[data-cast-sync-progress]').textContent).toBe(CONNECT_FIRST);
    // The state record is never written by merely showing the button.
    expect(here.cells.has(CAST_SYNC_KEY)).toBe(false);
  });
});

describe('a download the store refuses', () => {
  it('takes the pictures it wrote back out, and counts the item as failed', async () => {
    const two = await laptop();
    const drive = createFakeDrive();
    // The file is put on Drive from a picture store of its own, so no store in
    // this process holds a save's claim on its picture: the claim the reader
    // takes would then be the only one, exactly as in a second tab.
    const origin = memoryAssets();
    const pic = await origin.put(new Blob([png({ note: 'never kept' })], { type: 'image/png' }), { width: 1, height: 1 });
    const item = createCastItem({
      kind: 'object', name: 'Zap', hash: pic.hash, assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
      now: '2026-12-08T10:00:00.000Z',
    });
    const folders = await ensureCastFolders(drive);
    await drive.upload({
      folderId: folders.object,
      name: castFileName(item),
      blob: await writeCastFile(item, origin),
      appProperties: castFileProps(item, 'laptop_other'),
    });

    // This laptop has no room: every row it is asked for is refused.
    const full = {
      list: () => two.store.list(),
      binList: () => two.store.binList(),
      put: async () => { throw new CastFullError(); },
    };
    const counts = await runCastSync({ api: drive, castStore: full, assets: two.assets, storage: two.storage });
    expect(counts).toMatchObject({ sent: 0, received: 0, failed: 1 });
    // The read's claim is let go and its bytes are swept with the refused row:
    // a download that does not land leaves nothing of its own behind.
    expect(await two.assets.keys()).toEqual([]);
  });
});

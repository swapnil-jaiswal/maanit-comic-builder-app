/**
 * The record of what My cast deleted for good, and the two writes that make it
 * useful: a delete (bin, purge, or a plain delete) writes the record in the same
 * transaction, and a save of the same castId takes it away again. A Drive sync
 * reads the records to send the delete on; without them, the next sync would
 * bring the file back.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { openDatabase, CAST_GONE_STORE, CAST_STORE, COMICS_STORE } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { BIN_MS } from '../../src/save/projects.js';

const H = (n) => [...String(n)].map((ch) => ch.charCodeAt(0).toString(16)).join('').padEnd(64, '0').slice(0, 64);
const NOW = '2026-12-08T10:00:00.000Z';

function item(castId, { kind = 'object', name = `Zap ${castId}` } = {}) {
  const hash = H(castId);
  return { castId, kind, name, hash, assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } }, createdAt: NOW, updatedAt: NOW };
}

/** A database the version-3 app made, with a cast row and a picture in it. */
function openVersion3(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open('comic-studio', 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('assets', { keyPath: 'hash' });
      db.createObjectStore(COMICS_STORE, { keyPath: 'id' });
      db.createObjectStore(CAST_STORE, { keyPath: 'castId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function put(db, store, row) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(row);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

describe('the record of the items My cast deleted for good', () => {
  it('an upgrade from version 3 adds the store and keeps every item', async () => {
    const idb = new IDBFactory();
    const old = await openVersion3(idb);
    await put(old, CAST_STORE, item('zap'));
    await put(old, 'assets', { hash: H(1), mime: 'image/png', width: 1, height: 1, blob: new Blob(['x']) });
    old.close();

    const db = await openDatabase(idb);
    expect(db.version).toBe(5);
    expect([...db.objectStoreNames]).toContain(CAST_GONE_STORE);
    const cast = new CastStore(db);
    // Nothing was lost on the way up, and the new store can be used at once.
    expect((await cast.get('zap')).name).toBe('Zap zap');
    expect(await cast.gone()).toEqual([]);
    await cast.delete('zap');
    expect(await cast.gone()).toEqual([{ castId: 'zap', at: expect.any(String) }]);
    db.close();
  });

  it('a delete writes the record and forgetGone takes it away', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(item('zap'), { bytes: 10 });

    await cast.delete('zap');
    expect(await cast.get('zap')).toBe(null);
    const gone = await cast.gone();
    expect(gone).toHaveLength(1);
    expect(gone[0].castId).toBe('zap');
    // The stamp is the moment of the delete, in the app's own ISO form.
    expect(Number.isFinite(Date.parse(gone[0].at))).toBe(true);

    await cast.forgetGone('zap');
    expect(await cast.gone()).toEqual([]);
    // Forgetting one that is not there is nothing to do.
    await expect(cast.forgetGone('never')).resolves.toBeUndefined();
  });

  it('deleting an item this device never had records nothing', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.delete('never');
    expect(await cast.gone()).toEqual([]);
  });

  it('purging the bin and emptying it both leave a record', async () => {
    const cast = await CastStore.open(new IDBFactory());
    const now = Date.parse('2026-12-08T12:00:00Z');
    await cast.put(item('old'), { bytes: 10 });
    await cast.put(item('binned'), { bytes: 10 });
    await cast.bin('old', { now: now - 31 * 24 * 60 * 60 * 1000 });
    await cast.bin('binned', { now });
    // The checks the old item lived through counted its whole time in the bin.
    await cast.change('old', (row) => { row.binSeenMs = BIN_MS; });

    expect(await cast.purgeBin(now)).toEqual(['old']);
    const agreed = (await cast.binList({ now })).map(({ castId, binnedAt }) => ({ castId, binnedAt }));
    expect(await cast.emptyBin(agreed)).toEqual(['binned']);

    expect((await cast.gone()).map((entry) => entry.castId).sort()).toEqual(['binned', 'old']);
  });

  it('an item that is saved again is not gone any more', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(item('zap'), { bytes: 10 });
    await cast.delete('zap');
    expect((await cast.gone()).map((entry) => entry.castId)).toEqual(['zap']);

    // The same castId, rebuilt or fetched again: the record would tell a sync
    // to delete a file for an item this device has.
    await cast.put(item('zap'), { bytes: 10 });
    expect(await cast.gone()).toEqual([]);
  });
});

describe('emptying the bin in one transaction', () => {
  it('deletes only the rows the child agreed to, as they were counted', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(item('a'), { bytes: 10 });
    await cast.put(item('b'), { bytes: 10 });
    await cast.bin('a');
    await cast.bin('b');
    const agreed = (await cast.binList()).map(({ castId, binnedAt }) => ({ castId, binnedAt }));

    // Another window puts b back, and bins it again a moment later: the stamp
    // is not the one the child agreed to.
    await cast.restore('b');
    await cast.bin('b', { now: Date.now() + 5000 });

    expect(await cast.emptyBin(agreed)).toEqual(['a']);
    expect(await cast.get('a')).toBe(null);
    expect((await cast.get('b')).binnedAt).toBeTruthy();
    // With no list, every binned row goes.
    expect(await cast.emptyBin()).toEqual(['b']);
    expect(await cast.get('b')).toBe(null);
  });
});

describe('CastStore.put with onlyIfAbsent', () => {
  it('writes nothing over an item that is already here, and says so', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(item('zap'), { bytes: 10 });

    const refused = await cast.put({ ...item('zap'), name: 'Someone else' }, { bytes: 10, onlyIfAbsent: true });
    expect(refused).toBe(null);
    expect((await cast.get('zap')).name).toBe('Zap zap');
    expect((await cast.list()).length).toBe(1);

    // An item that is not here yet is written as usual.
    const written = await cast.put(item('new'), { bytes: 10, onlyIfAbsent: true });
    expect(written).not.toBe(null);
    expect(written.castId).toBe('new');
  });
});

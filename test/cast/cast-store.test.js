import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { openDatabase, COMICS_STORE } from '../../src/core/assets.js';
import { CAST_STORE, CAST_KINDS, CAST_LIMITS, CAST_FULL_MESSAGE, CastFullError, CastStore } from '../../src/core/castStore.js';
import { MAX_POSES } from '../../src/format/comic.js';
import { BIN_DAYS } from '../../src/save/projects.js';

const DAY = 24 * 60 * 60 * 1000;
const H = (n) => [...String(n)].map((ch) => ch.charCodeAt(0).toString(16)).join('').padEnd(64, '0').slice(0, 64);

function character(castId, { poses = 1, kind = 'character', name = `Zap ${castId}` } = {}) {
  const list = Array.from({ length: poses }, (_, i) => ({ name: `pose ${i + 1}`, hash: H(`${castId}-${i}`) }));
  const assets = Object.fromEntries(list.map((p) => [p.hash, { mime: 'image/png', width: 10, height: 10 }]));
  const now = '2026-12-08T10:00:00.000Z';
  if (kind !== 'character') {
    const hash = list[0].hash;
    return { castId, kind, name, hash, assets: { [hash]: assets[hash] }, createdAt: now, updatedAt: now };
  }
  return { castId, kind, name, poses: list, assets, createdAt: now, updatedAt: now };
}

/** Open the real app database the way version 2 of the app made it. */
function openOldDatabase(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open('comic-studio', 2);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('assets', { keyPath: 'hash' });
      req.result.createObjectStore('comics', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function put(db, store, row) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(row);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

function get(db, store, key) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).get(key);
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
  });
}

describe('My cast database upgrade', () => {
  it('opening an old database keeps its pictures and comics and adds the cast store', async () => {
    const idb = new IDBFactory();
    const old = await openOldDatabase(idb);
    await put(old, 'assets', { hash: H(1), mime: 'image/png', width: 1, height: 1, blob: new Blob(['x']) });
    await put(old, COMICS_STORE, { id: 'c1', title: 'Old comic' });
    old.close();

    const db = await openDatabase(idb);
    expect([...db.objectStoreNames].sort()).toEqual(['assets', CAST_STORE, COMICS_STORE].sort());
    expect(db.version).toBeGreaterThan(2);
    expect((await get(db, 'assets', H(1))).width).toBe(1);
    expect((await get(db, COMICS_STORE, 'c1')).title).toBe('Old comic');
    db.close();
  });

  it('a brand-new database gets all three stores', async () => {
    const db = await openDatabase(new IDBFactory());
    expect([...db.objectStoreNames]).toContain(CAST_STORE);
    expect([...db.objectStoreNames]).toContain('assets');
    db.close();
  });
});

describe('CastStore', () => {
  it('knows the three kinds and the agreed limits', () => {
    expect(CAST_KINDS).toEqual(['character', 'object', 'background']);
    expect(CAST_LIMITS.perKind).toBe(50);
    expect(CAST_LIMITS.maxPoses).toBe(MAX_POSES);
    expect(CAST_LIMITS.maxBytes).toBe(50 * 1024 * 1024);
    expect(CAST_FULL_MESSAGE).toMatch(/My cast is full/);
  });

  it('puts, gets and lists items by kind, newest first', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 100 });
    await cast.put({ ...character('b'), updatedAt: '2026-12-09T10:00:00.000Z' }, { bytes: 100 });
    await cast.put(character('o', { kind: 'object' }), { bytes: 100 });
    expect((await cast.get('a')).name).toBe('Zap a');
    expect(await cast.get('missing')).toBeNull();
    expect((await cast.list({ kind: 'character' })).map((r) => r.castId)).toEqual(['b', 'a']);
    expect((await cast.list({ kind: 'object' })).map((r) => r.castId)).toEqual(['o']);
    expect((await cast.list()).length).toBe(3);
  });

  it('refuses an unknown kind and a character with too many poses', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await expect(cast.put({ ...character('x'), kind: 'monster' }, { bytes: 1 })).rejects.toThrow();
    await expect(cast.put(character('p', { poses: MAX_POSES + 1 }), { bytes: 1 })).rejects.toThrow();
    expect(await cast.list()).toEqual([]);
  });

  it('says "My cast is full" at the item limit for one kind, and other kinds still fit', async () => {
    const cast = await CastStore.open(new IDBFactory());
    for (let i = 0; i < CAST_LIMITS.perKind; i++) await cast.put(character(`c${i}`), { bytes: 1 });
    const err = await cast.put(character('one-too-many'), { bytes: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(CastFullError);
    expect(err.message).toBe(CAST_FULL_MESSAGE);
    await expect(cast.put(character('o', { kind: 'object' }), { bytes: 1 })).resolves.toBeTruthy();
    // Saving an item that is already there again is an update, not one more.
    await expect(cast.put({ ...character('c0'), name: 'Renamed' }, { bytes: 1 })).resolves.toBeTruthy();
  });

  it('says "My cast is full" when the byte budget would be passed', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('big'), { bytes: CAST_LIMITS.maxBytes - 10 });
    expect(await cast.usage()).toBe(CAST_LIMITS.maxBytes - 10);
    await expect(cast.put(character('more'), { bytes: 11 })).rejects.toBeInstanceOf(CastFullError);
    // Replacing an item counts its new size instead of its old one.
    await expect(cast.put(character('big'), { bytes: CAST_LIMITS.maxBytes })).resolves.toBeTruthy();
  });

  it('bins an item for 30 days, can restore it, and purges it after', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 5 });
    const now = Date.parse('2026-12-08T12:00:00Z');
    await cast.bin('a', { now });
    expect(await cast.list()).toEqual([]);
    const bin = await cast.binList({ now });
    expect(bin.map((r) => r.castId)).toEqual(['a']);
    expect(bin[0].daysLeft).toBe(BIN_DAYS);
    await cast.restore('a');
    expect((await cast.list()).map((r) => r.castId)).toEqual(['a']);
    await cast.bin('a', { now });
    expect(await cast.purgeBin(now + (BIN_DAYS - 1) * DAY)).toEqual([]);
    expect(await cast.purgeBin(now + (BIN_DAYS + 1) * DAY)).toEqual(['a']);
    expect(await cast.get('a')).toBeNull();
  });

  it('counts the pictures of every item, binned ones too, as in use', async () => {
    const cast = await CastStore.open(new IDBFactory());
    const a = character('a', { poses: 2 });
    const o = character('oo', { kind: 'object' });
    await cast.put(a, { bytes: 1 });
    await cast.put(o, { bytes: 1 });
    await cast.bin('oo');
    const used = await cast.usedHashes();
    expect(used).toBeInstanceOf(Set);
    for (const p of a.poses) expect(used.has(p.hash)).toBe(true);
    expect(used.has(o.hash)).toBe(true);
    await cast.delete('oo');
    expect((await cast.usedHashes()).has(o.hash)).toBe(false);
  });

  it('finds an item by the castId a comic copy carries and can mark one removed', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 1 });
    await cast.markRemoved('a', { at: '2026-12-08T12:00:00.000Z' });
    const row = await cast.get('a');
    expect(row.removedAt).toBe('2026-12-08T12:00:00.000Z');
    expect(row.binnedAt).toBeTruthy();
    expect(await cast.list()).toEqual([]);
  });
});

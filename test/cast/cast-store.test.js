import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, afterEach } from 'vitest';
import { openDatabase, COMICS_STORE, AssetStore } from '../../src/core/assets.js';
import {
  CAST_STORE, CAST_KINDS, CAST_LIMITS, CAST_FULL_MESSAGE, CAST_PICTURE_GONE_MESSAGE,
  CastFullError, CastPictureGoneError, CastStore,
} from '../../src/core/castStore.js';
import { isClaimed, withPicturesLock } from '../../src/core/castGuard.js';
import { MAX_POSES } from '../../src/format/comic.js';
import { BIN_DAYS } from '../../src/save/projects.js';
import { png } from './helpers.js';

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

  it('keeps the byte charge when a save does not say how big the pictures are', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 1234 });
    const renamed = { ...character('a'), name: 'Zap the Great' };
    await cast.put(renamed);
    const row = await cast.get('a');
    expect(row.name).toBe('Zap the Great');
    expect(row.bytes).toBe(1234);
    expect(await cast.usage()).toBe(1234);
  });

  it('refuses a size that is not a count of bytes', async () => {
    const cast = await CastStore.open(new IDBFactory());
    // A whole, safe, non-negative count is the only thing that is a size: a
    // fraction, a number too big to be exact, or something that is not a
    // number at all is a bug in the caller, and must not be stored as 0.
    for (const bytes of [-1, Number.NaN, Number.POSITIVE_INFINITY, 'lots', 1.5, 2 ** 53, '12']) {
      const err = await cast.put(character('a'), { bytes }).catch((e) => e);
      expect(err).toBeInstanceOf(TypeError);
    }
    // Nothing was written by a refused save.
    expect(await cast.get('a')).toBeNull();
    expect(await cast.usage()).toBe(0);
  });

  it('takes null for "the size is not known", and keeps the charge it had', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 1234 });
    await cast.put({ ...character('a'), name: 'Renamed' }, { bytes: null });
    expect((await cast.get('a')).bytes).toBe(1234);
    await cast.put({ ...character('a'), name: 'Renamed again' }, { bytes: undefined });
    expect((await cast.get('a')).bytes).toBe(1234);
    expect(await cast.usage()).toBe(1234);
  });

  it('does not need a place of its kind for a row that sits in the bin', async () => {
    const cast = await CastStore.open(new IDBFactory());
    const items = [];
    for (let i = 0; i < CAST_LIMITS.perKind; i++) {
      const item = character(`c${i}`);
      items.push(item);
      await cast.put(item, { bytes: 1 });
    }
    await cast.bin('c0');
    // The place the binned item gave up is taken by another one: the kind is
    // full again, and the binned item is still in the bin.
    await cast.put(character('c50'), { bytes: 1 });
    // A stale copy of the binned item is written BACK as binned: it takes no
    // place in its kind, so a full kind is not a reason to refuse it. Its bytes
    // are still counted, and there is room for them.
    const stale = { ...items[0], name: 'Renamed while binned' };
    await expect(cast.put(stale, { bytes: 1 })).resolves.toBeTruthy();
    const row = await cast.get('c0');
    expect(row.name).toBe('Renamed while binned');
    expect(row.binnedAt).toBeTruthy();
    expect((await cast.list({ kind: 'character' })).length).toBe(CAST_LIMITS.perKind);
  });

  it('a stale rename does not take an item out of the bin', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 5 });
    // A copy taken while the item was in My cast (no stamp on it).
    const stale = { ...character('a'), name: 'Renamed while binned' };
    await cast.bin('a', { now: Date.parse('2026-12-08T12:00:00Z') });
    await cast.put(stale);
    const row = await cast.get('a');
    expect(row.name).toBe('Renamed while binned');
    expect(row.binnedAt).toBe('2026-12-08T12:00:00.000Z');
    expect(await cast.list()).toEqual([]);
    expect((await cast.binList()).map((r) => r.castId)).toEqual(['a']);
  });

  it('a stale binned copy does not put a restored item back in the bin', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 5 });
    await cast.bin('a', { now: Date.parse('2026-12-08T12:00:00Z') });
    // A copy taken while it was binned: it carries the stamp.
    const stale = { ...(await cast.get('a')), name: 'Back again' };
    await cast.restore('a');
    await cast.put(stale);
    const row = await cast.get('a');
    expect(row.name).toBe('Back again');
    expect(row.binnedAt).toBeUndefined();
    expect(row.removedAt).toBeUndefined();
    expect((await cast.list()).map((r) => r.castId)).toEqual(['a']);
  });

  it('takes an item out of the bin only when the caller asks for it', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 5 });
    await cast.bin('a');
    await cast.put({ ...character('a'), updatedAt: '2026-12-09T10:00:00.000Z' }, { takeOutOfBin: true });
    expect((await cast.get('a')).binnedAt).toBeUndefined();
    expect(await cast.list()).toHaveLength(1);
  });

  it('will not restore an item when its kind is already full, and leaves it binned', async () => {
    const cast = await CastStore.open(new IDBFactory());
    for (let i = 0; i < CAST_LIMITS.perKind; i++) await cast.put(character(`c${i}`), { bytes: 1 });
    // Let one item go to the bin, then fill its place with a new one.
    await cast.bin('c0');
    await cast.put(character('filler'), { bytes: 1 });
    const err = await cast.restore('c0').catch((e) => e);
    expect(err).toBeInstanceOf(CastFullError);
    expect((await cast.get('c0')).binnedAt).toBeTruthy();
    expect((await cast.binList()).map((r) => r.castId)).toContain('c0');
    // Room in another kind is no room here: the object it was never was.
    await expect(cast.put(character('o', { kind: 'object' }), { bytes: 1 })).resolves.toBeTruthy();
  });

  it('holds its pictures while it takes an item back out of the bin', async () => {
    const cast = await CastStore.open(new IDBFactory());
    const item = character('a', { poses: 2 });
    await cast.put(item, { bytes: 1 });
    await cast.bin('a');
    await cast.restore('a');
    // The pictures are held a moment longer than the write, exactly as a save
    // holds them, so a sweep already on its way cannot take them.
    for (const pose of item.poses) expect(isClaimed(pose.hash)).toBe(true);
  });

  it('a restore never doubles the byte charge, because the bin already holds it', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('big'), { bytes: 1000 });
    await cast.bin('big');
    await cast.put(character('other'), { bytes: CAST_LIMITS.maxBytes - 1000 });
    // The budget is exactly full and the binned item's bytes are part of it, so
    // taking it back adds nothing: the room check sees the same total.
    expect(await cast.usage()).toBe(CAST_LIMITS.maxBytes);
    await cast.restore('big');
    expect(await cast.usage()).toBe(CAST_LIMITS.maxBytes);
    expect((await cast.get('big')).binnedAt).toBeUndefined();
  });

  it('can erase an item whose bin stamp this app cannot read', async () => {
    const cast = await CastStore.open(new IDBFactory());
    await cast.put(character('a'), { bytes: 1 });
    await cast.put(character('b'), { bytes: 1 });
    // A stamp written by something that is not this app, or damaged since.
    await cast.change('a', (row) => { row.binnedAt = 'last Tuesday'; });
    await cast.change('b', (row) => { row.binnedAt = 'last Tuesday'; });
    // The bin's own 30-day sweep cannot read it, so it never lets it go...
    expect(await cast.purgeBin(Date.now())).toEqual([]);
    // ...but the child can still take it back, or throw it away for good.
    await cast.restore('a');
    expect((await cast.get('a')).binnedAt).toBeUndefined();
    expect((await cast.list()).map((r) => r.castId)).toEqual(['a']);
    await cast.delete('b');
    expect(await cast.get('b')).toBeNull();
  });
});

/** The browser's own navigator, put back once a test has borrowed it. */
const REAL_NAVIGATOR = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  if (REAL_NAVIGATOR) Object.defineProperty(globalThis, 'navigator', REAL_NAVIGATOR);
  else delete globalThis.navigator;
});

/** A stand-in for the Web Locks API that hands the lock out one caller at a time. */
function fakeLocks() {
  const tails = new Map();
  return {
    request(name, options, fn) {
      const previous = tails.get(name) || Promise.resolve();
      const run = previous.then(() => fn());
      tails.set(name, run.then(() => {}, () => {}));
      return run;
    },
  };
}

describe('a row that names a picture that is gone is never written', () => {
  /** My cast and the picture store over one database, with one picture in it. */
  async function ready(note) {
    const idb = new IDBFactory();
    const assets = new AssetStore(await openDatabase(idb));
    const cast = new CastStore(await openDatabase(idb), { assets });
    const blob = new Blob([png({ note })], { type: 'image/png' });
    const entry = await assets.put(blob, { width: 1, height: 1 });
    const item = {
      castId: note, kind: 'object', name: 'Tree', hash: entry.hash,
      assets: { [entry.hash]: { mime: 'image/png', width: 1, height: 1 } },
    };
    return { assets, cast, blob, entry, item };
  }

  it('refuses a queued save when a sweep takes the picture while the save waits for the lock', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: { locks: fakeLocks() }, configurable: true, writable: true });
    const { assets, cast, blob, entry, item } = await ready('taken before the write');
    // Another tab has none of this tab's claims: its sweep takes the lock and
    // the bytes, and only then is the save let in.
    const sweeping = withPicturesLock(() => assets.delete(entry.hash));
    const saving = cast.put(item, { bytes: blob.size });
    await sweeping;
    const err = await saving.catch((e) => e);
    // Nothing was written: no row names the picture that is gone.
    expect(await cast.get(item.castId)).toBeNull();
    expect(await cast.list()).toEqual([]);
    expect(await cast.usage()).toBe(0);
    expect(err).toBeInstanceOf(CastPictureGoneError);
    expect(err.message).toBe(CAST_PICTURE_GONE_MESSAGE);
    expect(err.message).toBe('That picture is gone. Please pick it again.');
    // A code as well as a class, so a caller can tell it apart by either.
    expect(err.code).toBe('CAST_PICTURE_GONE');
  });

  it('refuses to bring an item back when its picture is gone, and leaves it in the bin', async () => {
    const { assets, cast, item } = await ready('binned then swept');
    await cast.put(item, { bytes: 1 });
    await cast.bin(item.castId);
    await assets.delete(item.hash);
    const err = await cast.restore(item.castId).catch((e) => e);
    // Still in the bin, exactly as it was: nothing was written.
    expect((await cast.get(item.castId)).binnedAt).toBeTruthy();
    expect((await cast.binList()).map((r) => r.castId)).toEqual([item.castId]);
    expect(err).toBeInstanceOf(CastPictureGoneError);
  });

  it('asks nothing when it was opened without the picture store, as before', async () => {
    // A caller with no picture store to give is not held to a question it
    // cannot answer: the row is written exactly as it was before the check.
    const cast = await CastStore.open(new IDBFactory());
    await expect(cast.put(character('no-pictures'), { bytes: 1 })).resolves.toBeTruthy();
    expect((await cast.get('no-pictures')).name).toBe('Zap no-pictures');
  });
});

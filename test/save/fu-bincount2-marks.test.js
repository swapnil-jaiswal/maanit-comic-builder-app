/**
 * The bin's time count, worked out from each row's OWN mark (`binCountedAt`),
 * never from a stamp this device keeps in localStorage (review round 2 of PR 51:
 * DeepSeek, Sol and Opus all found the stamp could be lost, blocked, or written
 * twice by two windows, and count the same time over and over).
 *
 * The rule: at a check at `now`, a row's add is `min(now - binCountedAt,
 * BIN_CLOCK_SLACK_MS)`, and its mark moves to `now`. When the clock went back
 * nothing is added and the mark is NOT moved back, so no stretch of time can be
 * counted twice. A row goes only when its count is a whole 30 days AND its stamp
 * is a whole 30 days behind this clock.
 *
 * The stores are the real ones on fake-indexeddb: what is pinned here is what
 * survives real transactions.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { BIN_DAYS, BIN_MS, ComicStore } from '../../src/save/projects.js';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2026-12-01T00:00:00.000Z');

/** A ComicStore on a database of its own. @param {string} name */
async function openStore(name) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`fu-bincount2-${name}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests: null });
}

/** The cast store and the pictures it asks about, on one empty database. */
async function castStores() {
  const db = await openDatabase(new IDBFactory());
  const rows = new Map();
  const assets = {
    rows,
    async get(hash) { return rows.has(hash) ? rows.get(hash) : null; },
    async has(hash) { return rows.has(hash); },
    async delete(hash) { rows.delete(hash); },
    async url() { return null; },
  };
  return { castStore: new CastStore(db), comicStore: new ComicStore(db, { requests: null }), assets };
}

/** Every row the comic store is holding, binned or not. @param {ComicStore} store */
const allRows = (store) => store.tx('readonly', (s) => s.getAll());

/** One cast item that names one picture. */
function castItem(castId) {
  const hash = String(castId.length + 11).repeat(64).slice(0, 64);
  return {
    castId,
    kind: 'object',
    name: `Zap ${castId}`,
    hash,
    assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  };
}

/**
 * A comic in the bin since `binnedAt`, and (when `view` is given) an old tab
 * that has written the bin's stamp: `blocked` makes localStorage throw on every
 * touch, `throwing` makes the WRITE throw, as a full storage does.
 */
async function binnedComic(name, binnedAt, view = null) {
  const store = await openStore(name);
  const comic = createComic(name);
  await store.save(comic);
  await store.bin(comic.id, { now: binnedAt });
  if (view) installLocalStorage(view);
  return { store, comic };
}

/** @type {Storage | null} the storage the test put in place, undone after it */
let swappedStorage = null;

/**
 * Put a localStorage in place that is blocked (every touch throws), or that
 * takes a read but refuses the write, and no key at all.
 * @param {{ blocked?: boolean, throwing?: boolean }} view
 */
function installLocalStorage({ blocked = false, throwing = false } = {}) {
  const kept = new Map();
  const storage = {
    get length() {
      if (blocked) throw new Error('storage is blocked');
      return kept.size;
    },
    key: (i) => [...kept.keys()][i] ?? null,
    getItem(key) {
      if (blocked) throw new Error('storage is blocked');
      return kept.has(key) ? kept.get(key) : null;
    },
    setItem(key, value) {
      if (blocked || throwing) throw new Error('storage is full');
      kept.set(String(key), String(value));
    },
    removeItem(key) {
      if (blocked) throw new Error('storage is blocked');
      kept.delete(String(key));
    },
    clear() { kept.clear(); },
  };
  swappedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  return storage;
}

afterEach(() => {
  if (swappedStorage) {
    Object.defineProperty(globalThis, 'localStorage', swappedStorage);
    swappedStorage = null;
  }
  setCastSource(null);
});

describe('a device that cannot keep the bin stamp', () => {
  it('counts nothing twice across fifteen quick opens, and deletes nothing binned today', async () => {
    const { store, comic } = await binnedComic('quick', T0, { blocked: true });
    // Fifteen opens a minute apart: a store that read a stamp would count two
    // days for every one of them.
    for (let i = 1; i <= 15; i += 1) {
      expect(await store.purgeBin(T0 + i * MINUTE)).toEqual([]);
    }
    const [row] = await allRows(store);
    expect(row.binSeenMs).toBe(15 * MINUTE);
    expect(await store.load(comic.id)).not.toBeNull();
    // And the list is shown with the days it really has.
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS });
  });

  it('counts nothing twice when the stamp cannot be written and the clock leapt', async () => {
    const { store, comic } = await binnedComic('full', T0, { throwing: true });
    // The stamp never lands (a full storage), and the clock is a year on.
    for (let i = 1; i <= 15; i += 1) {
      expect(await store.purgeBin(T0 + 400 * DAY + i * MINUTE)).toEqual([]);
    }
    const [row] = await allRows(store);
    // The leap counts its two days (the first open), and the fourteen opens
    // after it count their minute each: not fifteen leaps.
    expect(row.binSeenMs).toBe(2 * DAY + 14 * MINUTE);
    expect(await store.load(comic.id)).not.toBeNull();
  });

  it('counts each stretch of a bouncing clock once, however many times it bounces', async () => {
    const { store, comic } = await binnedComic('bounce', T0);
    // Forward forty days, back, forward forty again, twenty times over. Only the
    // first forward leg is past the row's own mark; every later one counts
    // nothing, and the mark never goes back.
    for (let round = 0; round < 20; round += 1) {
      expect(await store.purgeBin(T0 + 40 * DAY)).toEqual([]);
      expect(await store.purgeBin(T0)).toEqual([]);
    }
    expect(await store.purgeBin(T0 + 40 * DAY)).toEqual([]);
    const [row] = await allRows(store);
    expect(row.binSeenMs).toBe(2 * DAY);
    expect(row.binCountedAt).toBe(new Date(T0 + 40 * DAY).toISOString());
    expect(await store.load(comic.id)).not.toBeNull();
  });
});

describe('a child who opens the app every day', () => {
  it('lets a comic go after thirty-one days', async () => {
    const { store, comic } = await binnedComic('daily', T0);
    const gone = [];
    for (let day = 1; day <= 31; day += 1) {
      gone.push(...(await store.purgeBin(T0 + day * DAY)));
    }
    // Thirty days of opens is thirty days counted, and its stamp is thirty days
    // behind this clock: it goes, once.
    expect(gone).toEqual([comic.id]);
    expect(await store.load(comic.id)).toBeNull();
    expect(await store.binList()).toEqual([]);
  });
});

describe('a comic another window has open', () => {
  it('is asked about before it is deleted, even with no stamp on this device', async () => {
    const { store, comic } = await binnedComic('asked', T0 - 40 * DAY, { blocked: true });
    await store.tx('readwrite', (s) => {
      const get = s.get(comic.id);
      get.onsuccess = () => s.put({ ...get.result, binSeenMs: BIN_MS });
      return get;
    });
    const asked = [];
    const gone = await store.purgeBin(T0, {
      isOpenElsewhere: (id) => { asked.push(id); return true; },
    });
    // It was asked about — the count made it a candidate — and the answer kept it.
    expect(asked).toEqual([comic.id]);
    expect(gone).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    expect((await store.binList())[0]).toMatchObject({ daysLeft: 0, waiting: true });
  });

  it('is deleted when the other window says it is not open', async () => {
    const { store, comic } = await binnedComic('not-asked', T0 - 40 * DAY);
    await store.tx('readwrite', (s) => {
      const get = s.get(comic.id);
      get.onsuccess = () => s.put({ ...get.result, binSeenMs: BIN_MS });
      return get;
    });
    expect(await store.purgeBin(T0, { isOpenElsewhere: () => false })).toEqual([comic.id]);
  });
});

describe('taking a comic back and binning it again', () => {
  it('starts the count from nothing, with the mark at the new stamp', async () => {
    const { store, comic } = await binnedComic('again', T0);
    for (let day = 1; day <= 5; day += 1) await store.purgeBin(T0 + day * DAY);
    expect((await allRows(store))[0].binSeenMs).toBe(5 * DAY);

    await store.restore(comic.id);
    const [back] = await allRows(store);
    expect(back.binSeenMs).toBeUndefined();
    expect(back.binCountedAt).toBeUndefined();

    await store.bin(comic.id, { now: T0 + 6 * DAY });
    const [again] = await allRows(store);
    expect(again.binSeenMs).toBeUndefined();
    expect(again.binCountedAt).toBe(new Date(T0 + 6 * DAY).toISOString());
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS });
    // And it counts from its own new stamp: a day later, a day.
    await store.purgeBin(T0 + 7 * DAY);
    expect((await allRows(store))[0].binSeenMs).toBe(DAY);
  });
});

describe('what one check adds to a binned cast item', () => {
  it('is each row\'s own mark too, so a bouncing clock cannot age it', async () => {
    const { castStore, comicStore, assets } = await castStores();
    const item = castItem('zap');
    await castStore.put(item, { bytes: 10 });
    assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('zap', { now: T0 });
    setCastSource(castStore);

    for (let round = 0; round < 20; round += 1) {
      expect(await castStore.purgeBin(T0 + 40 * DAY)).toEqual([]);
      expect(await castStore.purgeBin(T0)).toEqual([]);
    }
    // The last check was the clock put back, so the mark it was counted up to is
    // in the future: the count starts again from nothing, and its stamp never
    // moved (it was binned today).
    expect((await castStore.get('zap')).binSeenMs).toBe(0);
    expect((await castStore.get('zap')).binCountedAt).toBe(new Date(T0).toISOString());
    expect((await castStore.binList())[0]).toMatchObject({ castId: 'zap', daysLeft: BIN_DAYS });
    // One forward leg after that earns its two days and no more: a bouncing
    // clock never ages the item.
    expect(await castStore.purgeBin(T0 + 40 * DAY)).toEqual([]);
    expect((await castStore.get('zap')).binSeenMs).toBe(2 * DAY);
    expect((await castStore.binList())[0]).toMatchObject({ castId: 'zap', daysLeft: BIN_DAYS - 2 });
    expect(await comicStore.list()).toEqual([]);
  });

  it('starts an old-format item at zero and marks it, the same as a comic', async () => {
    const { castStore } = await castStores();
    const item = castItem('old');
    await castStore.put(item, { bytes: 10 });
    await castStore.bin('old', { now: T0 - 40 * DAY });
    await castStore.change('old', (row) => {
      row.binSeenMs = 12 * DAY;
      delete row.binCountedAt;
    });
    setCastSource(castStore);

    expect(await castStore.purgeBin(T0)).toEqual([]);
    expect(await castStore.get('old')).toMatchObject({
      binSeenMs: 0,
      binCountedAt: new Date(T0).toISOString(),
    });
    expect(await castStore.purgeBin(T0 + DAY)).toEqual([]);
    expect((await castStore.get('old')).binSeenMs).toBe(DAY);
  });
});

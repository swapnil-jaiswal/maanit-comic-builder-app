/**
 * The time an item has really spent in the bin (owner's OK 2026-12-10).
 *
 * The bin used to trust the `binnedAt` stamp alone, with a global hold to cover a
 * clock that leapt: a hold froze the whole bin for a month, so a child who opened
 * the app every few days never saw it empty. Now each binned row carries
 * `binSeenMs`, the time it has counted in the bin, added up one check at a time
 * (each check adds the gap since the last one, cut to two days). A row is deleted
 * only when that count is a whole 30 days AND its stamp is a whole 30 days behind
 * this clock, so a leapt clock can only ever miss time, never take it.
 *
 * These are the comic and cast stores themselves, not stand-ins: the count has to
 * survive real saves and real restores, and both bins have to keep the same rule.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { BIN_DAYS, BIN_MS, ComicStore } from '../../src/save/projects.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T00:00:00.000Z');
const H = (n) => String(n).repeat(64).slice(0, 64);

/** A ComicStore on a database of its own. @param {string} name */
async function openStore(name) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`fu-bincount-${name}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests: null });
}

/** The cast store and the picture store the bin only ever asks questions of. */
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
  return { castStore: new CastStore(db), comicStore: new ComicStore(db), assets };
}

/** One cast item that names one picture. */
function castItem(castId) {
  const hash = H(castId.length + 7);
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

/** Every row the comic store is holding, binned or not. @param {ComicStore} store */
const allRows = (store) => store.tx('readonly', (s) => s.getAll());

afterEach(() => {
  vi.useRealTimers();
  setCastSource(null);
});

describe('what one check adds to a binned comic', () => {
  it('counts the time since the last open, a check at a time', async () => {
    const store = await openStore('counts-up');
    const comic = createComic('Counted');
    await store.save(comic);
    await store.bin(comic.id, { now: T0 });

    // The child opens My comics a day later: one day is counted.
    expect(await store.purgeBin(T0 + DAY)).toEqual([]);
    expect((await allRows(store))[0].binSeenMs).toBe(DAY);

    // Two days after that: two more, and the bin says how many days are left.
    expect(await store.purgeBin(T0 + 3 * DAY)).toEqual([]);
    expect((await allRows(store))[0].binSeenMs).toBe(3 * DAY);
    expect((await store.binList())[0]).toMatchObject({ binSeenMs: 3 * DAY, daysLeft: BIN_DAYS - 3 });
  });

  it('counts at most two days a check, so a leapt clock cannot make a comic look old', async () => {
    const store = await openStore('leap');
    const comic = createComic('Still here');
    await store.save(comic);
    await store.bin(comic.id, { now: T0 });

    // The clock is a year further on: one check, two days counted, nothing gone.
    expect(await store.purgeBin(T0 + 400 * DAY)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    expect((await allRows(store))[0].binSeenMs).toBe(2 * DAY);
  });

  it('starts again when the clock went back, never a negative amount', async () => {
    const store = await openStore('back');
    const comic = createComic('Not younger');
    await store.save(comic);
    await store.bin(comic.id, { now: T0 });
    await store.purgeBin(T0 + 5 * DAY);
    expect((await allRows(store))[0].binSeenMs).toBe(2 * DAY);

    // The clock is put back 40 days: the mark the check left is now in the
    // future, and nothing it counted can be trusted. The count restarts from
    // nothing — it neither shrinks nor is frozen — so a corrected clock counts
    // its thirty days again rather than never.
    expect(await store.purgeBin(T0 - 35 * DAY)).toEqual([]);
    const [row] = await allRows(store);
    expect(row.binSeenMs).toBe(0);
    expect(row.binCountedAt).toBe(new Date(T0 - 35 * DAY).toISOString());
  });

  it('starts an old-format row at zero, marks it now, and counts from there', async () => {
    const store = await openStore('no-stamp');
    const comic = createComic('From before');
    await store.save(comic);
    // Binned forty days ago by a version before the mark existed: a stamp and a
    // count, and no `binCountedAt`.
    await store.bin(comic.id, { now: T0 - 40 * DAY });
    await store.tx('readwrite', (s) => {
      const get = s.get(comic.id);
      get.onsuccess = () => {
        const row = { ...get.result, binSeenMs: 5 * DAY };
        delete row.binCountedAt;
        s.put(row);
      };
      return get;
    });

    // The first check counts nothing it cannot account for: the row starts at
    // zero with its mark at now, however old and however full it looked.
    expect(await store.purgeBin(T0)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    expect((await allRows(store))[0]).toMatchObject({
      binSeenMs: 0,
      binCountedAt: new Date(T0).toISOString(),
    });
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS });

    // From there it counts like any other row: a day later, one day.
    expect(await store.purgeBin(T0 + DAY)).toEqual([]);
    expect((await allRows(store))[0].binSeenMs).toBe(DAY);
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS - 1 });
  });

  it('counts from the newest stamp in the store when the device has no record', async () => {
    const store = await openStore('no-baseline');
    const comic = createComic('Nothing to go on');
    // Its own edit is older than the stamp that put it in the bin, so the newest
    // moment in the store is the bin stamp.
    comic.updatedAt = new Date(T0 - 41 * DAY).toISOString();
    await store.save(comic);
    await store.bin(comic.id, { now: T0 - 40 * DAY });

    // No last open at all (storage blocked or cleared): the newest moment in the
    // store is where counting starts, so it gains two days and stays.
    expect(await store.purgeBin(T0)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    expect((await allRows(store))[0].binSeenMs).toBe(2 * DAY);
  });

  it('needs both the count and the stamp before it deletes anything', async () => {
    const store = await openStore('both-halves');
    const fresh = createComic('Fresh but counted');
    const old = createComic('Old and counted');
    const nearly = createComic('Old but barely seen');
    await store.save(fresh);
    await store.save(old);
    await store.save(nearly);
    await store.bin(fresh.id, { now: T0 - DAY });
    await store.bin(old.id, { now: T0 - 40 * DAY });
    await store.bin(nearly.id, { now: T0 - 40 * DAY });
    // Two of them have counted a whole period of time in the bin; the third is
    // ten days short of one, before this check adds anything.
    await store.tx('readwrite', (s) => {
      const rows = s.getAll();
      rows.onsuccess = () => {
        for (const row of rows.result) s.put({ ...row, binSeenMs: BIN_MS });
      };
      return rows;
    });
    await store.tx('readwrite', (s) => {
      const get = s.get(nearly.id);
      get.onsuccess = () => s.put({ ...get.result, binSeenMs: BIN_MS - 10 * DAY });
      return get;
    });

    const gone = await store.purgeBin(T0);
    // Only the one whose stamp AND count are both up: the one binned yesterday
    // keeps its whole time in the bin, count or not, and the one ten days short
    // of its count keeps what is left of it.
    expect(gone).toEqual([old.id]);
    expect(await store.load(fresh.id)).not.toBeNull();
    expect(await store.load(nearly.id)).not.toBeNull();
    // The days shown are the count's: the fresh row has counted its whole period
    // (only a leap could do that, and it is why the bin never deletes on the
    // count alone), the other has one day left.
    expect((await store.binList()).map((entry) => entry.daysLeft)).toEqual([0, 8]);
  });

  it('keeps the count across a save, and drops it when the comic comes back out', async () => {
    const store = await openStore('saves');
    const comic = createComic('Auto-saved');
    await store.save(comic);
    await store.bin(comic.id, { now: T0 });
    await store.purgeBin(T0 + 3 * DAY);

    // Another window's auto-save, or a Drive write-back, writes the row again
    // while it is in the bin: the time it counted belongs to the bin.
    await store.save(comic);
    expect((await allRows(store))[0]).toMatchObject({ binnedAt: new Date(T0).toISOString(), binSeenMs: 2 * DAY });

    // Taking it back clears the count with the stamp: in again tomorrow and it
    // has its whole thirty days.
    await store.restore(comic.id);
    expect((await allRows(store))[0].binSeenMs).toBeUndefined();
    await store.bin(comic.id, { now: T0 + 30 * DAY });
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS });
  });
});

describe('what one check adds to a binned cast item', () => {
  it('counts it the same way, and lets it go once its own time is up', async () => {
    const { castStore, comicStore, assets } = await castStores();
    const item = castItem('zap');
    await castStore.put(item, { bytes: 10 });
    assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('zap', { now: T0 });
    setCastSource(castStore);

    expect(await castStore.purgeBin(T0 + DAY)).toEqual([]);
    expect((await castStore.get('zap')).binSeenMs).toBe(DAY);
    expect((await castStore.binList())[0]).toMatchObject({ castId: 'zap', daysLeft: BIN_DAYS - 1 });

    // A leap of a year counts two days, not a year.
    expect(await castStore.purgeBin(T0 + 400 * DAY)).toEqual([]);
    expect((await castStore.get('zap')).binSeenMs).toBe(3 * DAY);

    // And the day its own count reaches thirty — with its stamp also thirty days
    // behind this clock — it is gone.
    await castStore.change('zap', (row) => { row.binSeenMs = BIN_MS - DAY; });
    expect(await castStore.purgeBin(T0 + 401 * DAY)).toEqual(['zap']);
    expect(await castStore.get('zap')).toBe(null);
    expect(await comicStore.list()).toEqual([]);
  });

  it('empties for a child who opens the app every three days, in about thirty to forty-five days', async () => {
    const { castStore } = await castStores();
    const item = castItem('slow');
    await castStore.put(item, { bytes: 10 });
    await castStore.bin('slow', { now: T0 });
    setCastSource(castStore);

    // Every three days, each check counts the two days it may count — so its
    // thirty days are counted at the fifteenth check, forty-five days in.
    let got = 0;
    let checks = 0;
    for (let at = T0 + 3 * DAY; at <= T0 + 45 * DAY; at += 3 * DAY) {
      checks += 1;
      if ((await castStore.purgeBin(at)).length) got = checks;
    }
    expect(checks).toBe(15);
    expect(got).toBe(15);
    expect(await castStore.get('slow')).toBe(null);
  });
});

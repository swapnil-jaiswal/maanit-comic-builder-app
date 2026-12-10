/**
 * A mark in the FUTURE resets the count (review round 3 of PR 51).
 *
 * Before this round, a check taken while the clock was ahead left every row's
 * mark in the future, where `now <= binCountedAt` meant nothing was ever added
 * again: the bin froze, and a comic binned while the clock was ahead never went.
 * And because every forward leg only counted past the row's own high-water mark,
 * +40 / back / +80 / back … earned two more days each time, so thirty bounces
 * reached thirty counted days without thirty real ones.
 *
 * The rule now: a mark MORE THAN BIN_CLOCK_SLACK_MS ahead of this clock starts
 * the row again from nothing (binSeenMs 0, mark = now), and a `binnedAt` that
 * far ahead moves to now with it. Every backwards step wipes what the forward
 * steps earned, so no sequence of clock changes can reach 30 counted days
 * without 30 real days at at most two a check.
 *
 * The stores are the real ones on fake-indexeddb; each test fails on the code
 * this round replaced.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { BIN_MS, ComicStore } from '../../src/save/projects.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T00:00:00.000Z');

/** A ComicStore on a database of its own. @param {string} name */
async function openStore(name) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`fu-bincount3-${name}`, 1);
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
  return { castStore: new CastStore(db), assets };
}

/** Every row the comic store is holding, binned or not. @param {ComicStore} store */
const allRows = (store) => store.tx('readonly', (s) => s.getAll());

/** One cast item that names one picture. */
function castItem(castId) {
  const hash = String(castId.length + 13).repeat(64).slice(0, 64);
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

/** A comic binned at `binnedAt` (its mark with it), ready for a check at now. */
async function binnedComic(name, binnedAt) {
  const store = await openStore(name);
  const comic = createComic(name);
  await store.save(comic);
  await store.bin(comic.id, { now: binnedAt });
  return { store, comic };
}

/** Put a value on a comic's row, the way a damaged or old writer would. */
async function setRow(store, id, change) {
  await store.tx('readwrite', (s) => {
    const get = s.get(id);
    get.onsuccess = () => s.put(change({ ...get.result }));
    return get;
  });
}

afterEach(() => setCastSource(null));

describe('a check taken by a clock that was ahead', () => {
  it('does not freeze the bin: a year-ahead check then daily opens delete at about day 30', async () => {
    const { store, comic } = await binnedComic('year-ahead', T0);
    // One check taken by a clock a year ahead: it earns its two days and leaves
    // its mark in the future. The clock is then put right, and the child opens
    // the app every day from the real today.
    expect(await store.purgeBin(T0 + 365 * DAY)).toEqual([]);
    let goneDay = 0;
    for (let day = 1; day <= 60 && !goneDay; day += 1) {
      const gone = await store.purgeBin(T0 + day * DAY);
      if (gone.length) goneDay = day;
      else expect(await store.load(comic.id)).not.toBeNull();
    }
    // Thirty real days of opens, not sixty and not for ever: the mark the leap
    // left in the future is rewritten by the next check, so counting goes on.
    expect(goneDay).toBeGreaterThanOrEqual(28);
    expect(goneDay).toBeLessThanOrEqual(32);
    expect(await store.load(comic.id)).toBeNull();
  });

  it('a comic binned while the clock was a year ahead goes about 30 days after the clock is put right', async () => {
    const ahead = T0 + 365 * DAY;
    const { store, comic } = await binnedComic('binned-ahead', ahead);
    // The clock is put right: the stamp stays as it was written, and nothing is
    // counted yet.
    expect(await store.purgeBin(T0)).toEqual([]);
    const [reset] = await allRows(store);
    expect(reset.binnedAt).toBe(new Date(ahead).toISOString());
    expect(reset.binSeenMs).toBe(0);
    expect(reset.binCountedAt).toBe(new Date(T0).toISOString());

    let goneDay = 0;
    for (let day = 1; day <= 45 && !goneDay; day += 1) {
      if ((await store.purgeBin(T0 + day * DAY)).length) goneDay = day;
    }
    expect(goneDay).toBeGreaterThanOrEqual(28);
    expect(goneDay).toBeLessThanOrEqual(32);
    expect(await store.load(comic.id)).toBeNull();
  });

  it('wipes what a forward leg earned: +40 / back, 30 times, deletes nothing binned today', async () => {
    const { store, comic } = await binnedComic('bounce', T0);
    // Each round is one far-ahead check and the clock put back. Only the check
    // in the future ever counts (two days), and the next one wipes it.
    for (let round = 2; round <= 31; round += 1) {
      expect(await store.purgeBin(T0 + round * 40 * DAY)).toEqual([]);
      expect(await store.purgeBin(T0)).toEqual([]);
    }
    const [row] = await allRows(store);
    expect(row.binSeenMs).toBe(0);
    expect(row.binCountedAt).toBe(new Date(T0).toISOString());
    // Its stamp never moved: it was binned today, and it is still here.
    expect(row.binnedAt).toBe(new Date(T0).toISOString());
    expect(await store.load(comic.id)).not.toBeNull();
  });

  it('the same for a My cast item', async () => {
    const { castStore } = await castStores();
    const item = castItem('zap');
    await castStore.put(item, { bytes: 10 });
    await castStore.bin('zap', { now: T0 + 365 * DAY });
    setCastSource(castStore);

    expect(await castStore.purgeBin(T0)).toEqual([]);
    expect(await castStore.get('zap')).toMatchObject({
      binnedAt: new Date(T0 + 365 * DAY).toISOString(),
      binSeenMs: 0,
      binCountedAt: new Date(T0).toISOString(),
    });
    let goneDay = 0;
    for (let day = 1; day <= 45 && !goneDay; day += 1) {
      if ((await castStore.purgeBin(T0 + day * DAY)).length) goneDay = day;
    }
    expect(goneDay).toBeGreaterThanOrEqual(28);
    expect(goneDay).toBeLessThanOrEqual(32);
    expect(await castStore.get('zap')).toBeNull();
  });
});

describe('the decision uses the count this check worked out', () => {
  it('a row with no mark and 99 days in binSeenMs is reset, not deleted', async () => {
    const { store, comic } = await binnedComic('no-mark', T0 - 40 * DAY);
    await setRow(store, comic.id, (row) => {
      delete row.binCountedAt;
      row.binSeenMs = 99 * DAY;
      return row;
    });
    // The old code read the stored 99 days (plus nothing) and deleted it; the
    // count this check made of the row is 0, so it starts again.
    expect(await store.purgeBin(T0)).toEqual([]);
    const [row] = await allRows(store);
    expect(row.binSeenMs).toBe(0);
    expect(row.binCountedAt).toBe(new Date(T0).toISOString());
    expect(await store.load(comic.id)).not.toBeNull();
  });

  it('a corrupt mark is a reset too, not a count from the damaged stamp', async () => {
    const { store, comic } = await binnedComic('corrupt-mark', T0 - 40 * DAY);
    await setRow(store, comic.id, (row) => {
      row.binCountedAt = 'not a time';
      row.binSeenMs = 99 * DAY;
      return row;
    });
    expect(await store.purgeBin(T0)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
  });

  it('a string count is not a count: "4e9" days does not delete an old row', async () => {
    const { store, comic } = await binnedComic('string-count', T0 - 40 * DAY);
    await setRow(store, comic.id, (row) => {
      row.binSeenMs = '4e9';
      return row;
    });
    expect(await store.purgeBin(T0)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
  });

  it('a huge count cannot delete a comic binned now, however the number was written', async () => {
    const { store, comic } = await binnedComic('huge-count', T0);
    await setRow(store, comic.id, (row) => {
      row.binSeenMs = 1e15;
      return row;
    });
    // The count half says "thirty days"; the stamp half says the comic went in
    // today, and deleting cannot be undone.
    expect(await store.purgeBin(T0)).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
  });
});

describe('a row that arrives with a count', () => {
  it('drops binSeenMs and binCountedAt: a new item never brings time in the bin', async () => {
    const { castStore } = await castStores();
    const item = {
      ...castItem('imported'),
      binSeenMs: BIN_MS + 5 * DAY,
      binCountedAt: new Date(T0).toISOString(),
    };
    await castStore.put(item, { bytes: 10 });
    const row = await castStore.get('imported');
    expect(row).not.toBeNull();
    expect(row.binSeenMs).toBeUndefined();
    expect(row.binCountedAt).toBeUndefined();
  });
});

describe('a clock that fell back to 2000 for one open', () => {
  it('does not delete a comic before its 30 real days', async () => {
    const { store, comic } = await binnedComic('flat-battery', T0);
    const Y2000 = Date.parse('2000-01-01T00:00:00.000Z');
    expect(await store.purgeBin(Y2000)).toEqual([]);
    expect(await store.purgeBin(T0 + 60000)).toEqual([]);
    const [row] = await allRows(store);
    expect(row.binnedAt).toBe(new Date(T0).toISOString());
    let goneDay = 0;
    for (let day = 1; day <= 45 && !goneDay; day += 1) {
      if ((await store.purgeBin(T0 + day * DAY)).length) goneDay = day;
    }
    expect(goneDay).toBeGreaterThanOrEqual(30);
    expect(goneDay).toBeLessThanOrEqual(32);
    expect(await store.load(comic.id)).toBeNull();
  });
});

import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  BIN_DAYS,
  ComicStore,
  binDaysLeft,
} from '../../src/save/projects.js';
import { createComic, createPage, createObject } from '../../src/format/comic.js';
import { jsonBytes, utf8Length } from '../../src/core/sizeBudget.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { addToHistory, readHistory } from '../../src/packages/aipicture/history.js';

/**
 * A ComicStore on a database of its own, so a test can count what is in it
 * (the app's own database is shared by every test in this file).
 * @param {string} name
 * @param {{ requests?: object | null }} [options]
 */
async function openStore(name, { requests = null } = {}) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`bin-test-${name}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests });
}

/** Every row the store is holding, binned or not. @param {ComicStore} store */
async function allRows(store) {
  return store.tx('readonly', (s) => s.getAll());
}

/** localStorage, as a Map, for the AI request history. */
function mapStorage() {
  const map = new Map();
  return {
    map,
    getItem: (/** @type {string} */ k) => (map.has(k) ? map.get(k) : null),
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => { map.set(k, String(v)); },
    removeItem: (/** @type {string} */ k) => { map.delete(k); },
  };
}

/** A comic with a real page and a changed stamp, so "exactly as it was" means something. */
function realComic(title) {
  const comic = createComic(title);
  comic.updatedAt = '2026-12-01T09:30:00.000Z';
  const page = createPage();
  page.objects.push(createObject('caption', { text: 'Hello there' }));
  comic.pages.push(page);
  return comic;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the bin', () => {
  it('takes a comic out of My comics and keeps it whole in this browser', async () => {
    const store = await openStore('out-of-list');
    const kept = createComic('Keep me');
    const binned = realComic('Bin me');
    await store.save(kept);
    await store.save(binned);
    const before = JSON.stringify(binned);

    const binnedAt = await store.bin(binned.id);

    expect(typeof binnedAt).toBe('string');
    expect((await store.list()).map((entry) => entry.title)).toEqual(['Keep me']);
    // It is not deleted: every page is still there, one load away.
    expect(await store.load(binned.id)).not.toBeNull();
    expect(JSON.stringify(await store.load(binned.id))).toBe(before);
    const entries = await store.binList();
    expect(entries.map((entry) => entry.title)).toEqual(['Bin me']);
    expect(entries[0].id).toBe(binned.id);
    expect(entries[0].daysLeft).toBe(BIN_DAYS);
  });

  it('refuses the comic that is open now, because its own save would bring it back', async () => {
    const store = await openStore('open-now');
    const open = createComic('Open now');
    await store.save(open);

    expect(await store.bin(open.id, { openId: open.id })).toBeNull();

    expect((await store.list()).map((entry) => entry.id)).toEqual([open.id]);
    expect(await store.binList()).toEqual([]);
  });

  it('says nothing was binned for a comic that is not in this browser', async () => {
    const store = await openStore('missing');
    expect(await store.bin('comic-not-here')).toBeNull();
    expect(await store.binList()).toEqual([]);
  });

  it('keeps the first stamp when a comic is put in the bin twice', async () => {
    const store = await openStore('twice');
    const comic = createComic('Twice');
    await store.save(comic);
    const first = await store.bin(comic.id, { now: Date.parse('2026-12-01T00:00:00.000Z') });
    const second = await store.bin(comic.id, { now: Date.parse('2026-12-10T00:00:00.000Z') });
    expect(second).toBe(first);
    const [entry] = await store.binList({ now: Date.parse('2026-12-01T00:00:00.000Z') });
    expect(entry.daysLeft).toBe(BIN_DAYS);
  });

  it('counts the whole days left, and never more than thirty', () => {
    const at = '2026-12-01T00:00:00.000Z';
    const day = 24 * 60 * 60 * 1000;
    const start = Date.parse(at);
    expect(binDaysLeft(at, start)).toBe(30);
    expect(binDaysLeft(at, start + day)).toBe(29);
    expect(binDaysLeft(at, start + 29 * day)).toBe(1);
    expect(binDaysLeft(at, start + 29 * day + 1000)).toBe(1);
    expect(binDaysLeft(at, start + 30 * day)).toBe(0);
    expect(binDaysLeft(at, start + 400 * day)).toBe(0);
    // A damaged stamp is not a reason to throw a comic away on a guess.
    expect(binDaysLeft('not a date', start)).toBe(30);
  });
});

describe('taking a comic back', () => {
  it('brings it back exactly: same id, title, pages, updatedAt and saved time', async () => {
    const store = await openStore('restore');
    const comic = realComic('Back again');
    await store.save(comic);
    const before = JSON.stringify(comic);
    const listed = (await store.list())[0];

    await store.bin(comic.id);
    const back = await store.restore(comic.id);

    expect(back).toEqual({ id: comic.id, title: 'Back again', updatedAt: comic.updatedAt, savedAt: listed.savedAt });
    // The next Save to Drive finds the same comic id, so it updates the same
    // Drive file instead of making a second one.
    expect(JSON.stringify(await store.load(comic.id))).toBe(before);
    const entry = (await store.list()).find((row) => row.id === comic.id);
    expect(entry).toMatchObject({
      id: comic.id,
      title: 'Back again',
      updatedAt: comic.updatedAt,
      savedAt: listed.savedAt,
    });
    expect(await store.binList()).toEqual([]);
    expect(await store.binUsage()).toEqual({ count: 0, bytes: 0 });
  });

  it('says nothing came back for a comic that is not in the bin', async () => {
    const store = await openStore('restore-missing');
    const comic = createComic('Never binned');
    expect(await store.restore(comic.id)).toBeNull();
    await store.save(comic);
    expect(await store.restore(comic.id)).toBeNull();
    expect((await store.list()).map((entry) => entry.id)).toEqual([comic.id]);
  });
});

describe('comics leave the bin for good', () => {
  it('deletes a comic after thirty days, and only then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('expiry');
    const comic = realComic('Old news');
    await store.save(comic);
    await store.bin(comic.id);

    // Day 29: still in the bin, with a day to go.
    vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));
    expect(await store.purgeBin()).toEqual([]);
    expect((await store.binList())[0]).toMatchObject({ id: comic.id, daysLeft: 1 });
    expect(await store.load(comic.id)).not.toBeNull();

    // Day 30: deleted for good.
    vi.setSystemTime(new Date('2026-12-31T00:00:00.000Z'));
    expect(await store.purgeBin()).toEqual([comic.id]);
    expect(await store.load(comic.id)).toBeNull();
    expect(await store.binList()).toEqual([]);
    // Nothing came back to My comics either.
    expect(await store.list()).toEqual([]);
  });

  it('leaves the comics that still have days to go', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('expiry-mixed');
    const old = createComic('Older');
    const fresh = createComic('Newer');
    await store.save(old);
    await store.save(fresh);
    await store.bin(old.id);
    vi.setSystemTime(new Date('2026-12-11T00:00:00.000Z'));
    await store.bin(fresh.id);

    vi.setSystemTime(new Date('2026-12-31T00:00:00.000Z'));
    expect(await store.purgeBin()).toEqual([old.id]);
    expect((await store.binList())[0]).toMatchObject({ id: fresh.id, daysLeft: 10 });
  });

  it('empties the bin now, whether or not the thirty days are up, and forgets the comics', async () => {
    const requests = mapStorage();
    const store = await openStore('empty', { requests });
    const a = createComic('One');
    const b = createComic('Two');
    const kept = createComic('Not binned');
    await store.save(a);
    await store.save(b);
    await store.save(kept);
    await store.bin(a.id);
    await store.bin(b.id);
    addToHistory(requests, a.id, { mode: 'scene', what: 'castle', text: 'A request' }, 1);

    const gone = await store.emptyBin();

    expect(gone.sort()).toEqual([a.id, b.id].sort());
    expect(await store.load(a.id)).toBeNull();
    expect(await store.load(b.id)).toBeNull();
    expect(readHistory(requests, a.id)).toEqual([]);
    // A comic that was never binned is not touched.
    expect((await store.list()).map((entry) => entry.id)).toEqual([kept.id]);
    expect(await store.binUsage()).toEqual({ count: 0, bytes: 0 });
  });
});

describe('the bin and the storage byte budget', () => {
  it('keeps one copy of a comic, so binning never doubles its bytes', async () => {
    const store = await openStore('budget');
    const comic = realComic('One copy only');
    const bytes = utf8Length(JSON.stringify(comic));
    await store.save(comic);

    await store.bin(comic.id);

    // The bin holds the comic's own bytes, not a second copy of them.
    expect(await store.binUsage()).toEqual({ count: 1, bytes });
    expect(await allRows(store)).toHaveLength(1);
    expect(utf8Length(JSON.stringify(await store.load(comic.id)))).toBe(bytes);
  });

  it('bins and restores a comic that is nearly full without growing it', async () => {
    const store = await openStore('nearly-full');
    const comic = createComic('Nearly full');
    // A real field, padded to within a few bytes of the per-comic ceiling.
    comic.pad = 'x'.repeat(FLIP_LIMITS.maxComicBytes - jsonBytes(comic) - 32);
    const bytes = utf8Length(JSON.stringify(comic));
    expect(bytes).toBeLessThanOrEqual(FLIP_LIMITS.maxComicBytes);
    await store.save(comic);

    await store.bin(comic.id);
    await store.restore(comic.id);

    // The stamp lives on the saved row, not in comic.json, so a comic at the
    // edge of the budget still fits, and it is the same size coming back.
    expect(utf8Length(JSON.stringify(await store.load(comic.id)))).toBe(bytes);
    expect(await store.binUsage()).toEqual({ count: 0, bytes: 0 });
  });
});

describe('a bin that cannot be written', () => {
  it('reports the failure instead of pretending the comic went in', async () => {
    const blocked = new ComicStore(/** @type {IDBDatabase} */ (/** @type {unknown} */ ({
      transaction() {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      },
    })));
    await expect(blocked.bin('any-comic')).rejects.toThrow();
    await expect(blocked.emptyBin()).rejects.toThrow();
  });
});

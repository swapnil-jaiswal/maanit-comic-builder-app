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
  const DAY_MS = 24 * 60 * 60 * 1000;

  /**
   * A child who opens My comics once a day from `from` to `to`: every check
   * counts that day against what is in the bin, exactly as ui.js does.
   * @param {ComicStore} store
   * @param {number} from
   * @param {number} to
   * @returns {Promise<string[]>} every id the checks deleted
   */
  async function openDaily(store, from, to) {
    const gone = [];
    for (let at = from + DAY_MS; at <= to; at += DAY_MS) {
      vi.setSystemTime(new Date(at));
      gone.push(...(await store.purgeBin(at)));
    }
    return gone;
  }

  it('deletes a comic once its thirty days in the bin have been counted, and only then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2026-12-01T00:00:00.000Z');
    vi.setSystemTime(new Date(start));
    const store = await openStore('expiry');
    const comic = realComic('Old news');
    await store.save(comic);
    await store.bin(comic.id);

    // Day 29: still in the bin, with a day to go.
    expect(await openDaily(store, start, start + 29 * DAY_MS)).toEqual([]);
    expect((await store.binList())[0]).toMatchObject({ id: comic.id, daysLeft: 1, binSeenMs: 29 * DAY_MS });
    expect(await store.load(comic.id)).not.toBeNull();

    // Day 30: deleted for good.
    expect(await openDaily(store, start + 29 * DAY_MS, start + 30 * DAY_MS)).toEqual([comic.id]);
    expect(await store.load(comic.id)).toBeNull();
    expect(await store.binList()).toEqual([]);
    // Nothing came back to My comics either.
    expect(await store.list()).toEqual([]);
  });

  it('leaves the comics that still have days to go', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2026-12-01T00:00:00.000Z');
    const later = Date.parse('2026-12-11T00:00:00.000Z');
    const end = Date.parse('2026-12-31T00:00:00.000Z');
    vi.setSystemTime(new Date(start));
    const store = await openStore('expiry-mixed');
    const old = createComic('Older');
    const fresh = createComic('Newer');
    await store.save(old);
    await store.save(fresh);
    await store.bin(old.id);
    expect(await openDaily(store, start, later)).toEqual([]);
    vi.setSystemTime(new Date(later));
    await store.bin(fresh.id);

    expect(await openDaily(store, later, end)).toEqual([old.id]);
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

describe('emptying the bin and another window', () => {
  /** A second store on the same database: another window of the same app. */
  function secondWindow(store) {
    return new ComicStore(/** @type {IDBDatabase} */ (store.db), { requests: null });
  }

  it('never deletes a comic another window has just taken back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('race-purge');
    const other = secondWindow(store);
    const comic = realComic('Race');
    await store.save(comic);
    await store.bin(comic.id);

    // Its 30 days are up, so this window's My comics purges...
    vi.setSystemTime(new Date('2026-12-31T00:00:00.000Z'));
    const purging = store.purgeBin();
    // ...while the child takes the comic back in the other window.
    const back = await other.restore(comic.id).catch(() => null);
    const gone = await purging;

    // Exactly one of the two happened. The bug was both: the restore said the
    // comic was back, and the delete took it away anyway.
    if (back) {
      expect(await store.load(comic.id)).not.toBeNull();
    } else {
      expect(gone).toContain(comic.id);
      expect(await store.load(comic.id)).toBeNull();
    }
  });

  it('empties only the rows the child agreed to, as they were then', async () => {
    const store = await openStore('race-empty');
    const other = secondWindow(store);
    const comics = [createComic('One'), createComic('Two')];
    for (const comic of comics) await store.save(comic);
    for (const comic of comics) await store.bin(comic.id);

    // The child is asked about the two comics in the bin. While the question
    // is on screen, another window takes one of them back and puts a third
    // comic in the bin.
    const counted = await store.binList();
    expect(counted).toHaveLength(2);
    const takenBack = counted[0];
    await other.restore(takenBack.id);
    const late = createComic('Three');
    await other.save(late);
    await other.bin(late.id);

    const gone = await store.emptyBin(counted.map(({ id, binnedAt }) => ({ id, binnedAt })));

    // Only the comic that was still in the bin went: the one that came back
    // stays in My comics, and the one binned after the question was asked was
    // never counted, so it is not thrown away.
    expect(gone).toEqual([counted[1].id]);
    expect((await store.list()).map((row) => row.id)).toEqual([takenBack.id]);
    expect(await store.load(takenBack.id)).not.toBeNull();
    expect(await store.load(counted[1].id)).toBeNull();
    expect((await store.binList()).map((entry) => entry.id)).toEqual([late.id]);
  });

  it('reads and deletes in one transaction, so nothing can slip in between', async () => {
    const store = await openStore('one-transaction');
    const comic = createComic('One transaction');
    await store.save(comic);
    await store.bin(comic.id);
    const spy = vi.spyOn(/** @type {any} */ (store.db), 'transaction');

    await store.emptyBin();
    // One readwrite transaction: no gap for a restore to land in.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('comics');
    expect(spy.mock.calls[0][1]).toBe('readwrite');

    spy.mockClear();
    // The count is worked out once from ONE read of the bin, and the delete is
    // its own readwrite transaction that re-reads and re-checks every row: a
    // row that changed in the gap is counted again and kept, never deleted on
    // the strength of the read alone.
    await store.purgeBin();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0][1]).toBe('readonly');
    expect(spy.mock.calls[1][1]).toBe('readwrite');
    spy.mockRestore();
  });
});

describe('a save from another window', () => {
  it('does not take a binned comic back into My comics', async () => {
    const store = await openStore('save-keeps-bin');
    const comic = realComic('Saved again');
    await store.save(comic);
    const binnedAt = await store.bin(comic.id);

    // Another tab's auto-save, or a Drive open that writes the comic back,
    // saves the same comic while it is in the bin.
    comic.title = 'Saved again!';
    await store.save(comic);

    // It is still binned, with the stamp it went in with: only taking it back
    // takes it out of the bin.
    expect(await store.list()).toEqual([]);
    const [entry] = await store.binList();
    expect(entry).toMatchObject({ id: comic.id, title: 'Saved again!', binnedAt, daysLeft: BIN_DAYS });
    // And the save itself landed: the bin holds the new work.
    expect((await store.load(comic.id)).title).toBe('Saved again!');
  });
});

describe('a clock that jumps', () => {
  it('counts at most two days a check, so a leapt clock cannot make a comic look old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2026-12-01T00:00:00.000Z');
    const DAY_MS = 24 * 60 * 60 * 1000;
    vi.setSystemTime(new Date(start));
    const store = await openStore('clock-jump');
    const comic = realComic('A year older');
    await store.save(comic);
    await store.bin(comic.id);

    // My comics was opened the next day. Then the laptop's clock jumps a year.
    vi.setSystemTime(new Date('2027-12-01T00:00:00.000Z'));
    expect(await store.purgeBin(Date.now())).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    // It counted its two days for that year, not a year: the bin says so.
    expect((await store.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS - 2, binSeenMs: 2 * DAY_MS });

    // The next open is measured from this one, so nothing looks any older: the
    // comic keeps the twenty-eight days it really has left, and goes when those
    // are counted.
    vi.setSystemTime(new Date('2027-12-02T00:00:00.000Z'));
    expect(await store.purgeBin(Date.now())).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    const from = Date.parse('2027-12-02T00:00:00.000Z');
    const gone = [];
    for (let at = from + DAY_MS; at <= from + 28 * DAY_MS; at += DAY_MS) {
      vi.setSystemTime(new Date(at));
      gone.push(...(await store.purgeBin(at)));
    }
    expect(gone).toEqual([comic.id]);
  });

  it('never throws away a comic whose stamp is in the future', async () => {
    const store = await openStore('clock-future');
    const comic = createComic('From the future');
    await store.save(comic);
    await store.bin(comic.id, { now: Date.parse('2027-06-01T00:00:00.000Z') });

    expect(await store.purgeBin(Date.parse('2026-12-31T00:00:00.000Z'))).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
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

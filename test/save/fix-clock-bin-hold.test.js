// @vitest-environment jsdom
/**
 * The bin's clock rule, as the final review found it (Opus and Sol), and where
 * the owner's follow-up of 2026-12-10 leaves it.
 *
 * Opus: an ordinary gap of more than two days counted as a clock that leapt, so
 * a child who opens the app every few days started a 30-day hold every time and
 * their bin was never emptied. The hold is gone. What protects the bin now is
 * each row's own count of time in it (`binSeenMs`), which a leapt clock can only
 * ever make SHORTER, so a gap no longer freezes anything.
 *
 * Sol: a move BACK cleared an active hold, so "jump forward 60 days, then back
 * 5" made the check after it look normal and delete an item binned yesterday.
 * A clock that moved back now counts nothing at all — never a negative amount —
 * so no move of the clock can add time that was not lived.
 *
 * The rule itself is one exported function in src/save/projects.js, imported by
 * both bins (no second copy).
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { binCheckStep, binCountFor, BIN_MS, ComicStore } from '../../src/save/projects.js';
import { purgeCastBin } from '../../src/packages/mychars/castBin.js';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const NOW = Date.parse('2026-12-08T12:00:00Z');
const H = (n) => String(n).repeat(64).slice(0, 64);

/** The picture store the bin only ever asks questions of. */
function fakeAssets() {
  const rows = new Map();
  return {
    rows,
    async get(hash) { return rows.has(hash) ? rows.get(hash) : null; },
    async has(hash) { return rows.has(hash); },
    async delete(hash) { rows.delete(hash); },
    async url() { return null; },
  };
}

/** One cast item, with the picture it names. */
function castItem(castId) {
  const hash = H(castId.length);
  return {
    castId,
    kind: 'object',
    name: `Zap ${castId}`,
    hash,
    assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

/** The stores one test needs, all on one empty database. */
async function stores() {
  const db = await openDatabase(new IDBFactory());
  return { castStore: new CastStore(db), comicStore: new ComicStore(db), assets: fakeAssets() };
}

/**
 * One cast item in the bin, binned at `binnedAt`, with its picture stored. When
 * `seenMs` is given the checks before this one are taken to have counted it
 * (the count is written on the row, the way purgeBin would have).
 */
async function binnedItem(castId, binnedAt, seenMs = 0) {
  const all = await stores();
  const item = castItem(castId);
  await all.castStore.put(item, { bytes: 10 });
  all.assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
  await all.castStore.bin(castId, { now: binnedAt });
  if (seenMs) await all.castStore.change(castId, (row) => { row.binSeenMs = seenMs; });
  setCastSource(all.castStore);
  return { ...all, item };
}

describe('a gap between opens (2-day slack, pinned by the protected e2e clock-guard test)', () => {
  it('inside the slack is not a clock that leapt', () => {
    const step = binCheckStep(NOW - DAY, NOW);
    expect(step.jumped).toBe(false);
    expect(step.at).toBe(NOW);
    // A first open has nothing to compare with, so nothing is claimed.
    expect(binCheckStep(null, NOW).jumped).toBe(false);
  });

  it('past the slack is reported, and counts only the two days a check may count', () => {
    const step = binCheckStep(NOW - 3 * DAY, NOW);
    expect(step.jumped).toBe(true);
    // The count is the row's own (projects.js binCountFor): a gap of three days
    // past its mark counts two.
    const row = { binnedAt: new Date(NOW - 31 * DAY).toISOString(), binCountedAt: new Date(NOW - 3 * DAY).toISOString(), binSeenMs: 0 };
    expect(binCountFor(row, NOW).add).toBe(2 * DAY);
    // The protected test's own numbers: ten days since the last open.
    expect(binCheckStep(NOW - 10 * DAY, NOW).jumped).toBe(true);
  });

  it('does not freeze the bin: an item whose 30 days are counted goes after a gap of days', async () => {
    // Binned 31 days ago, and the checks it lived through counted the whole 30
    // days (a child who opens the app every few days). Before the per-row count
    // the 3-day gap read as a leap and started a 30-day hold, so the item stayed
    // for ever.
    const { castStore, comicStore, assets, item } = await binnedItem('old', NOW - 31 * DAY, BIN_MS);
    // `put` keeps its claim on the bytes for CLAIM_GRACE_MS after a save, so let
    // that run out first: the sweep happens inside this one purge.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const gone = await purgeCastBin({ castStore, assets, comicStore, now: NOW });
    expect(gone).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
    expect(assets.rows.has(item.hash)).toBe(false);
  });

  it('purges it in My comics the same way', async () => {
    const { comicStore } = await stores();
    const comic = createComic('Old but trusted');
    await comicStore.save(comic);
    await comicStore.bin(comic.id, { now: NOW - 31 * DAY });
    await comicStore.tx('readwrite', (store) => {
      const get = store.get(comic.id);
      get.onsuccess = () => store.put({ ...get.result, binSeenMs: BIN_MS });
      return get;
    });
    const gone = await comicStore.purgeBin(NOW);
    expect(gone).toEqual([comic.id]);
  });
});

describe('a clock that really leapt (Sol)', () => {
  it('counts its two days and deletes nothing binned yesterday', async () => {
    const { castStore, comicStore, assets, item } = await binnedItem('yesterday', NOW - DAY);

    // The clock leaps 60 days: the check is reported, and it may count two days
    // — which is nothing against a comic binned yesterday.
    const jumped = NOW + 60 * DAY;
    const step = binCheckStep(NOW - DAY, jumped);
    expect(step.jumped).toBe(true);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped,
    })).toEqual([]);
    expect(await castStore.get('yesterday')).not.toBe(null);
    expect(assets.rows.has(item.hash)).toBe(true);
    expect((await castStore.get('yesterday')).binSeenMs).toBe(2 * DAY);
  });

  it('deletes nothing binned yesterday after forward 60 then back 5', async () => {
    const { castStore, comicStore, assets, item } = await binnedItem('put-back', NOW - DAY);

    // The clock leaps 60 days, then is put back 5. Neither move may add time:
    // the leap counts two days, the move back counts nothing (never a negative
    // amount), so the item keeps its whole time in the bin.
    const jumped = NOW + 60 * DAY;
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped,
    })).toEqual([]);
    const back = jumped - 5 * DAY;
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: back,
    })).toEqual([]);
    // And a minute later the clock reads normally: still nothing goes, because
    // the item's own count has barely moved.
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: back + MINUTE,
    })).toEqual([]);
    expect(await castStore.get('put-back')).not.toBe(null);
    expect(assets.rows.has(item.hash)).toBe(true);
  });

  it('never purges an item that is younger than the bin on the current clock', async () => {
    // Its count is a whole period, but its own stamp is not: a count that ran
    // high across a leap is no reason to delete it.
    const { castStore, comicStore, assets } = await binnedItem('fresh', NOW - DAY, BIN_MS);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: NOW,
    })).toEqual([]);
    expect(await castStore.get('fresh')).not.toBe(null);
  });
});

describe('the rule itself', () => {
  it('is one function in src/save/projects.js, imported by both bins', () => {
    const read = (path) => readFileSync(`${process.cwd()}/${path}`, 'utf8');
    const shared = read('src/save/projects.js');
    expect(shared.match(/export function binCheckStep\b/g)).toHaveLength(1);
    for (const path of ['src/save/ui.js', 'src/packages/mychars/castBin.js']) {
      const src = read(path);
      expect(src).not.toMatch(/function binCheckStep\b/);
      expect(src).toMatch(/import \{[^}]*\bbinCheckStep\b[^}]*\} from '[^']*projects\.js';/s);
    }
  });

  it('hands out a verdict and a baseline, and no hold to obey', () => {
    expect(Object.keys(binCheckStep(NOW - 40 * DAY, NOW)).sort()).toEqual(['at', 'jumped']);
    // The same verdict on a clock that moved back.
    expect(binCheckStep(NOW + 40 * DAY, NOW).jumped).toBe(true);
    expect(binCheckStep(NOW - 40 * DAY, NOW).jumped).toBe(true);
  });
});

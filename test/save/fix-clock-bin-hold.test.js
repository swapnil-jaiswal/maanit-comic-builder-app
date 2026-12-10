// @vitest-environment jsdom
/**
 * The bin's clock rule, as the final review found it (Opus and Sol).
 *
 * Opus: an ordinary gap of more than two days counted as a clock that leapt, so
 * a child who opens the app every few days started a 30-day hold every time and
 * their bin was never emptied. Only a move bigger than the bin itself is a leap
 * now, and a hold that has run out is not renewed by an ordinary gap.
 *
 * Sol: a move BACK cleared an active hold, so "jump forward 60 days, then back
 * 5" made the check after it look normal and delete an item binned yesterday.
 * A move back never shortens a hold now.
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
import { binCheckStep, BIN_MS, ComicStore } from '../../src/save/projects.js';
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

/** One cast item in the bin, binned at `binnedAt`, with its picture stored. */
async function binnedItem(castId, binnedAt) {
  const all = await stores();
  const item = castItem(castId);
  await all.castStore.put(item, { bytes: 10 });
  all.assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
  await all.castStore.bin(castId, { now: binnedAt });
  setCastSource(all.castStore);
  return { ...all, item };
}

describe('a gap between opens (2-day slack, pinned by the protected e2e clock-guard test)', () => {
  it('inside the slack is not a clock that leapt, so the bin works on time', () => {
    const step = binCheckStep(NOW - DAY, NOW, 0);
    expect(step.jumped).toBe(false);
    expect(step.mayPurge).toBe(true);
    expect(step.hold).toBe(0);
  });

  it('purges an item whose 30 days are up, in My cast', async () => {
    // Binned 31 days ago; the app was last opened 3 days ago, as it is most
    // weeks. Before the fix the 3-day gap read as a leap and started a 30-day
    // hold, so this call returned [] and the item stayed for ever.
    const { castStore, comicStore, assets, item } = await binnedItem('old', NOW - 31 * DAY);
    // `put` keeps its claim on the bytes for CLAIM_GRACE_MS after a save, so let
    // that run out first: the sweep happens inside this one purge.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const gone = await purgeCastBin({
      castStore, assets, comicStore, now: NOW, lastOpenedAt: NOW - DAY, holdUntil: 0,
    });
    expect(gone).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
    expect(assets.rows.has(item.hash)).toBe(false);
  });

  it('purges an item whose 30 days are up, in My comics', async () => {
    const { comicStore } = await stores();
    const comic = createComic('Old but trusted');
    await comicStore.save(comic);
    await comicStore.bin(comic.id, { now: NOW - 31 * DAY });
    const gone = await comicStore.purgeBin(NOW, { lastOpenedAt: NOW - DAY });
    expect(gone).toEqual([comic.id]);
  });

  it('does not renew a hold that has already run out', () => {
    // The hold ended yesterday and the app is next opened after an ordinary
    // one-day gap: the bin works, and the old hold is not stretched out.
    const step = binCheckStep(NOW - DAY, NOW, NOW - DAY);
    expect(step.mayPurge).toBe(true);
    expect(step.hold).toBe(0);
    // And one ordinary gap later it still works.
    expect(binCheckStep(step.at, step.at + DAY, step.hold).mayPurge).toBe(true);
  });
  it('past the slack waits a period, and nothing is deleted then', () => {
    const step = binCheckStep(NOW - 3 * DAY, NOW, 0);
    expect(step.jumped).toBe(true);
    expect(step.mayPurge).toBe(false);
    expect(step.hold).toBe(NOW + BIN_MS);
  });

  it('a hold left years ahead by a wrong clock is cut to one period', () => {
    const step = binCheckStep(NOW - DAY, NOW, NOW + 3650 * DAY);
    expect(step.mayPurge).toBe(false);
    expect(step.hold).toBe(NOW + BIN_MS);
  });
});

describe('a clock that really leapt (Sol)', () => {
  it('starts a hold on a 60-day jump forward', () => {
    const jumped = NOW + 60 * DAY;
    const step = binCheckStep(NOW - DAY, jumped, 0);
    expect(step.jumped).toBe(true);
    expect(step.mayPurge).toBe(false);
    expect(step.hold).toBe(jumped + BIN_MS);
  });

  it('keeps the hold when the clock is put back 5 days', () => {
    const jumped = NOW + 60 * DAY;
    const first = binCheckStep(NOW - DAY, jumped, 0);
    const back = binCheckStep(first.at, first.at - 5 * DAY, first.hold);
    expect(back.jumped).toBe(true);
    expect(back.mayPurge).toBe(false);
    // A full period from this clock: no time has really passed since the leap,
    // so the real wait left is still the whole period.
    expect(back.hold).toBe(back.at + BIN_MS);
  });

  it('starts no hold of its own when the clock is put back, so the bin is not frozen', () => {
    // With no hold to keep, a clock put back blocks this check only: nothing
    // can look 30 days old on a clock that went backwards.
    const back = binCheckStep(NOW + 40 * DAY, NOW, 0);
    expect(back.mayPurge).toBe(false);
    expect(back.hold).toBe(0);
    expect(binCheckStep(back.at, back.at + MINUTE, back.hold).mayPurge).toBe(true);
  });

  it('deletes nothing binned yesterday after forward 60 then back 5', async () => {
    const { castStore, comicStore, assets, item } = await binnedItem('yesterday', NOW - DAY);

    // The clock leaps 60 days: the check refuses and holds the bin.
    const jumped = NOW + 60 * DAY;
    const first = binCheckStep(NOW - DAY, jumped, 0);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped, lastOpenedAt: NOW - DAY, holdUntil: 0,
    })).toEqual([]);

    // The clock is put back 5 days. The old code cleared the hold here, so the
    // next check — a minute later, looking perfectly normal — deleted an item
    // binned yesterday for good.
    const back = binCheckStep(first.at, first.at - 5 * DAY, first.hold);
    const next = binCheckStep(back.at, back.at + MINUTE, back.hold);
    expect(next.mayPurge).toBe(false);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: back.at + MINUTE, lastOpenedAt: back.at, holdUntil: back.hold,
    })).toEqual([]);
    expect(await castStore.get('yesterday')).not.toBe(null);
    expect(assets.rows.has(item.hash)).toBe(true);
  });

  it('never purges an item that is younger than the bin on the current clock', async () => {
    // Even when a check is allowed to purge, an item binned yesterday is not
    // 30 days old on this clock, so it stays.
    const { castStore, comicStore, assets } = await binnedItem('fresh', NOW - DAY);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: NOW, lastOpenedAt: NOW - MINUTE, holdUntil: 0,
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
});

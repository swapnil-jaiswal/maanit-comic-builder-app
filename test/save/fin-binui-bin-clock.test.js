// @vitest-environment jsdom
/**
 * The bin and a clock that jumps (finding 1).
 *
 * A laptop clock that leaps forward makes every stamp in the bin look older than
 * it is, and deleting a comic cannot be undone. The stamp alone is therefore not
 * trusted: each row carries the time it has really counted in the bin
 * (`binSeenMs`), every check adds the gap since the last one — cut to two days —
 * and a row goes only when BOTH its count and its stamp say a whole 30 days. A
 * leapt clock can only ever MISS time, never add it.
 *
 * The clock is still judged, because the child is told when it looks wrong, and
 * that verdict is the one thing the two bins share: ONE function in
 * src/save/projects.js, imported by src/save/ui.js (My comics) and
 * src/packages/mychars/castBin.js (My cast), so they cannot disagree.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { binAboutToGo, binCheckStep, binCountFor, binDaysInLeft, BIN_MS, ComicStore } from '../../src/save/projects.js';
import { purgeCastBin, readBinCheck, markBinCheck } from '../../src/packages/mychars/castBin.js';
import { nextBinCheck } from '../../src/save/ui.js';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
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
  const now = '2026-12-08T10:00:00.000Z';
  return {
    castId,
    kind: 'object',
    name: `Zap ${castId}`,
    hash,
    assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } },
    createdAt: now,
    updatedAt: now,
  };
}

/** The stores one test needs, all on one empty database. */
async function stores() {
  const db = await openDatabase(new IDBFactory());
  return { castStore: new CastStore(db), comicStore: new ComicStore(db), assets: fakeAssets() };
}

describe('what one check counts, and what it refuses', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');

  it('counts the time past the row\'s own mark, and never more than two days of it', () => {
    const row = (countedAt, seen = 0) => ({ binnedAt: new Date(now - 40 * DAY).toISOString(), binCountedAt: new Date(countedAt).toISOString(), binSeenMs: seen });
    // A minute past the mark is a minute, and the mark moves on.
    expect(binCountFor(row(now - MINUTE), now)).toMatchObject({ add: MINUTE, binSeenMs: MINUTE, binCountedAt: now, changed: true });
    expect(binCountFor(row(now - 2 * DAY), now).add).toBe(2 * DAY);
    // A leap of forty days is two days' worth of time in the bin, not forty.
    expect(binCountFor(row(now - 40 * DAY), now).add).toBe(2 * DAY);
    // The clock going back counts nothing and does not move the mark back: the
    // same time can never be counted twice.
    expect(binCountFor(row(now + 40 * DAY), now)).toMatchObject({ add: 0, binSeenMs: 0, binCountedAt: now, changed: true });
    expect(binCountFor(row(now), now)).toMatchObject({ add: 0, changed: false });
    // A row binned before the mark existed starts here, with nothing counted.
    expect(binCountFor({ binnedAt: new Date(now - 40 * DAY).toISOString() }, now))
      .toMatchObject({ add: 0, binSeenMs: 0, binCountedAt: now, changed: true });
  });

  it('says the clock looks wrong only when it moved further than a laptop can', () => {
    expect(binCheckStep(now - 2 * MINUTE, now).jumped).toBe(false);
    expect(binCheckStep(now - 2 * DAY, now).jumped).toBe(false);
    expect(binCheckStep(now - 10 * DAY, now).jumped).toBe(true);
    expect(binCheckStep(now + 3 * DAY, now).jumped).toBe(true);
    // The first open on a laptop has nothing to compare with, and says nothing.
    expect(binCheckStep(null, now).jumped).toBe(false);
  });

  it('says a row\'s days come from the time it has counted, not from its stamp', () => {
    expect(binDaysInLeft(0)).toBe(30);
    expect(binDaysInLeft(DAY)).toBe(29);
    expect(binDaysInLeft(29 * DAY + 1000)).toBe(1);
    expect(binDaysInLeft(BIN_MS)).toBe(0);
    expect(binDaysInLeft(BIN_MS + 40 * DAY)).toBe(0);
  });

  it('wants both halves before it lets a row go', () => {
    const binnedAt = new Date(now - 40 * DAY).toISOString();
    // Its stamp is old, but nothing has been counted for it: it stays.
    expect(binAboutToGo({ binnedAt }, 2 * DAY, now)).toBe(false);
    // Its count is up, but its stamp is not 30 days behind this clock: it stays.
    expect(binAboutToGo({ binnedAt: new Date(now - DAY).toISOString(), binSeenMs: BIN_MS }, BIN_MS, now)).toBe(false);
    // Both: it may go. The count passed in is the one THIS check worked out
    // (binCountFor's post-check total), not one read off the row.
    expect(binAboutToGo({ binnedAt, binSeenMs: BIN_MS }, BIN_MS, now)).toBe(true);
    // The row's stored count alone is not enough: a check that reset it to
    // nothing (a mark in the future) passes 0, and the row stays.
    expect(binAboutToGo({ binnedAt, binSeenMs: BIN_MS }, 0, now)).toBe(false);
    // Not binned at all: never.
    expect(binAboutToGo({ binSeenMs: BIN_MS }, BIN_MS, now)).toBe(false);
  });

  it('is the rule My comics keeps too, through its own entry points', () => {
    // The record only says when My comics last opened; what keeps the bin safe
    // is the count on each row.
    expect(nextBinCheck(now)).toBe(now);
  });
});

describe('the device\'s own record of the last check', () => {
  it('is one key of JSON, and the old pair is read once and then removed', () => {
    localStorage.clear();
    const old = Date.parse('2026-12-01T00:00:00Z');
    // The two keys this file kept before it kept one.
    localStorage.setItem('comic-studio.cast-bin-checked', String(old));
    localStorage.setItem('comic-studio.cast-bin-hold', String(old + BIN_MS));
    expect(readBinCheck().at).toBe(old);

    markBinCheck(old + MINUTE, old);
    expect(JSON.parse(localStorage.getItem('comic-studio.cast-bin-check'))).toEqual({ at: old + MINUTE });
    expect(localStorage.getItem('comic-studio.cast-bin-checked')).toBe(null);
    expect(localStorage.getItem('comic-studio.cast-bin-hold')).toBe(null);
    expect(readBinCheck().at).toBe(old + MINUTE);
    // The old key is removed at every write, so one found again was written
    // since by an older copy of the app: the earlier of the two is read (this
    // only moves the clock message; the count is kept on each row).
    localStorage.setItem('comic-studio.cast-bin-checked', String(old));
    expect(readBinCheck().at).toBe(old);
    markBinCheck(old + 2 * MINUTE, old);
    expect(readBinCheck().at).toBe(old + 2 * MINUTE);
    localStorage.clear();
  });

  it('cannot be left half written, so a broken record cannot freeze the bin', () => {
    localStorage.clear();
    // Half of the old pair on its own — the hold with no baseline — used to be
    // a check with nothing to measure itself against.
    localStorage.setItem('comic-studio.cast-bin-hold', String(Date.parse('2026-12-30T00:00:00Z')));
    expect(readBinCheck().at).toBe(null);
    localStorage.clear();
  });
});

describe('the item binned yesterday, when the clock jumps 40 days (finding 1)', () => {
  it('is still in the bin after the jump and the check that follows it', async () => {
    const { castStore, comicStore, assets } = await stores();
    const now = Date.parse('2026-12-08T12:00:00Z');
    const item = castItem('kept');
    await castStore.put(item, { bytes: 10 });
    assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('kept', { now: now - DAY });
    setCastSource(castStore);

    // Yesterday the bin was checked. Then the clock leaps 40 days forward.
    const jumped = now + 40 * DAY;
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped,
    })).toEqual([]);

    // The next check is a minute after the baseline the jump wrote, so it looks
    // like an ordinary day — and must still delete nothing, because the item has
    // counted two days and a minute, not thirty.
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped + MINUTE,
    })).toEqual([]);
    expect(await castStore.get('kept')).not.toBe(null);
    expect(assets.rows.has(item.hash)).toBe(true);
    expect((await castStore.get('kept')).binSeenMs).toBe(2 * DAY + MINUTE);

    // A caller that does not pass the stamps still gets the protection: the
    // device's own record is read instead.
    localStorage.setItem('comic-studio.cast-bin-checked', String(jumped + MINUTE));
    expect(await purgeCastBin({ castStore, assets, comicStore, now: jumped + 2 * MINUTE })).toEqual([]);
    expect(await castStore.get('kept')).not.toBe(null);
    localStorage.clear();
  });

  it('goes for good once its own thirty days have been counted', async () => {
    const { castStore, comicStore, assets } = await stores();
    const now = Date.parse('2026-12-08T12:00:00Z');
    const item = castItem('old');
    await castStore.put(item, { bytes: 10 });
    assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('old', { now: now - 31 * DAY });
    // The checks it lived through counted the whole period (a child who opens
    // the app every few days, each check adding its two days).
    await castStore.change('old', (row) => { row.binSeenMs = BIN_MS; });
    setCastSource(castStore);

    expect(await purgeCastBin({
      castStore, assets, comicStore, now,
    })).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
  });
});

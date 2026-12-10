// @vitest-environment jsdom
/**
 * What the bin keeps in this device's storage: ONE key of JSON, so a storage
 * that took half a write cannot leave a record the next check measures itself
 * against and gets wrong (owner's OK 2026-12-10).
 *
 * The two keys each bin used to keep (`…-bin-seen` and `…-bin-hold`, one for the
 * time and one for the hold) are still read, so a device that has just upgraded
 * — and the protected e2e, which writes the old key by hand — keeps its history.
 * They are removed by the first check that writes, and where both records are
 * there the EARLIER moment wins: trusting the later one is what hides a clock
 * that leapt.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BIN_DAYS, BIN_MS } from '../../src/save/projects.js';
import { BIN_CHECK_KEY, markBinCheck, nextBinCheck, readBinCheck } from '../../src/save/ui.js';
import { BIN_CHECK_KEY as CAST_KEY, markBinCheck as markCast, readBinCheck as readCast } from '../../src/packages/mychars/castBin.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T00:00:00.000Z');

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('My comics keeps the bin\'s last open in one key', () => {
  it('writes one key, and reads it back', () => {
    markBinCheck(T0, null);
    expect(localStorage.length).toBe(1);
    expect(JSON.parse(localStorage.getItem(BIN_CHECK_KEY))).toEqual({ at: T0 });
    expect(readBinCheck()).toEqual({ at: T0 });
  });

  it('upgrades the pair it used to keep: read once, then gone', () => {
    localStorage.setItem('comic-studio:bin-seen', String(T0));
    localStorage.setItem('comic-studio:bin-hold', String(T0 + BIN_MS));
    // A device that has only the old pair still says when My comics opened.
    expect(readBinCheck()).toEqual({ at: T0 });

    markBinCheck(T0 + DAY, T0);
    expect(JSON.parse(localStorage.getItem(BIN_CHECK_KEY))).toEqual({ at: T0 + DAY });
    expect(localStorage.getItem('comic-studio:bin-seen')).toBe(null);
    expect(localStorage.getItem('comic-studio:bin-hold')).toBe(null);
  });

  it('reads an old key written since the last check, and the next check clears it', () => {
    // Every write removes `comic-studio:bin-seen`, so finding it beside the new
    // key means an older copy of the app wrote it since: the earlier one is the
    // honest last open (the protected clock-guard test builds exactly this).
    markBinCheck(T0 + 10 * DAY, null);
    localStorage.setItem('comic-studio:bin-seen', String(T0));
    expect(readBinCheck()).toEqual({ at: T0 });
    markBinCheck(T0 + 11 * DAY, T0);
    expect(localStorage.getItem('comic-studio:bin-seen')).toBe(null);
    expect(readBinCheck()).toEqual({ at: T0 + 11 * DAY });
    // With the new key gone, the old one is all there is: it is still read, so a
    // device that has just upgraded still explains itself.
    localStorage.setItem('comic-studio:bin-seen', String(T0));
    localStorage.removeItem(BIN_CHECK_KEY);
    expect(readBinCheck()).toEqual({ at: T0 });
  });

  it('cannot be left half written: the old hold key alone says nothing', () => {
    localStorage.setItem('comic-studio:bin-hold', String(T0 + BIN_MS));
    expect(readBinCheck()).toEqual({ at: null });
  });

  it('is a record the next open moves on', () => {
    expect(nextBinCheck(T0, T0 + DAY)).toBe(T0 + DAY);
    expect(nextBinCheck(null, T0)).toBe(T0);
  });
});

describe('My cast keeps its own in one key too', () => {
  it('writes one key, and upgrades the pair it used to keep', () => {
    expect(CAST_KEY).not.toBe(BIN_CHECK_KEY);
    localStorage.setItem('comic-studio.cast-bin-checked', String(T0));
    localStorage.setItem('comic-studio.cast-bin-hold', String(T0 + BIN_MS));
    expect(readCast()).toEqual({ at: T0 });

    markCast(T0 + DAY);
    expect(JSON.parse(localStorage.getItem(CAST_KEY))).toEqual({ at: T0 + DAY });
    expect(localStorage.getItem('comic-studio.cast-bin-checked')).toBe(null);
    expect(localStorage.getItem('comic-studio.cast-bin-hold')).toBe(null);
    expect(readCast()).toEqual({ at: T0 + DAY });
  });

  it('starts counting from the newest stamp when the device has no record at all', () => {
    // Nothing in storage: the store's own newest stamp is the baseline, and
    // purgeBin covers that (fu-bincount-time-in-bin). Here only the storage half
    // is pinned: no record, no baseline, and nothing to read as a leap.
    expect(readCast()).toEqual({ at: null });
  });
});

describe('the days a binned row shows', () => {
  it('come from the time it counted, not from its stamp', async () => {
    const { CastStore } = await import('../../src/core/castStore.js');
    const { openDatabase } = await import('../../src/core/assets.js');
    const { IDBFactory } = await import('fake-indexeddb');
    const cast = new CastStore(await openDatabase(new IDBFactory()));
    const hash = 'a'.repeat(64);
    await cast.put({ castId: 'fresh', kind: 'object', name: 'Fresh', hash, updatedAt: new Date(T0).toISOString() }, { bytes: 1 });
    await cast.bin('fresh', { now: T0 - 40 * DAY });
    // Its stamp is forty days old and it has counted nothing yet: it still has
    // its whole thirty days.
    expect((await cast.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS, waiting: false });

    // Counted for a day and a half: the count is what is shown, rounded up.
    await cast.change('fresh', (row) => { row.binSeenMs = DAY + DAY / 2; });
    expect((await cast.binList())[0]).toMatchObject({ daysLeft: BIN_DAYS - 1 });

    // A clock that looked wrong is carried on the entry, so the row can say it
    // — but the days shown are still its own count: a leapt clock can only ever
    // miss time, so it is not a reason to hide the number.
    expect((await cast.binList({ clockWrong: true }))[0])
      .toMatchObject({ daysLeft: BIN_DAYS - 1, clockWrong: true, waiting: false });
  });
});

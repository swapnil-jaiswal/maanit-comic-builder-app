// @vitest-environment jsdom
/**
 * The bin and a clock that jumps (finding 1).
 *
 * A laptop clock that leaps forward makes every item in the bin look older than
 * it is, and emptying the bin cannot be undone. The guard used to refuse the
 * check that saw the jump and then write the jumped time down as the new
 * baseline, so the NEXT check looked normal and deleted an item binned
 * yesterday. A jump now also starts a hold — nothing is purged until 30 days of
 * the jumped clock have gone by, by which time anything binned before the jump
 * really is 30 days old — and a jump back starts none, so the bin is never stuck.
 *
 * Both bins keep the same rule, as ONE function in src/save/projects.js that
 * both import (src/save/ui.js for My comics, src/packages/mychars/castBin.js
 * for My cast), so the two bins cannot disagree.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { binCheckStep, BIN_MS, ComicStore } from '../../src/save/projects.js';
import { purgeCastBin } from '../../src/packages/mychars/castBin.js';
import { nextBinCheck, nextBinCheckHold } from '../../src/save/ui.js';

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

describe('what one check of the bin may do about the clock (finding 1)', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');

  it('purges on a clock that only moved a little, so an ordinary day is unchanged', () => {
    const step = binCheckStep(now - 2 * MINUTE, now);
    expect(step.jumped).toBe(false);
    expect(step.mayPurge).toBe(true);
    expect(step.hold).toBe(0);

    // The first check on a laptop has nothing to compare with.
    expect(binCheckStep(null, now).mayPurge).toBe(true);
  });

  it('trusts nothing on a check far from the baseline, in either direction', () => {
    expect(binCheckStep(now - 40 * DAY, now).mayPurge).toBe(false);
    expect(binCheckStep(now + 40 * DAY, now).mayPurge).toBe(false);
  });

  it('holds every check for 30 days after a forward jump, and then lets the bin work', () => {
    // My comics was opened yesterday; then the clock jumps 40 days.
    const first = binCheckStep(now - DAY, now + 40 * DAY);
    expect(first.jumped).toBe(true);
    expect(first.mayPurge).toBe(false);
    expect(first.hold).toBe(now + 40 * DAY + BIN_MS);

    // The very next check — one minute later, on the jumped clock — looks
    // normal against the baseline it just wrote, and must still not delete.
    const next = binCheckStep(first.at, first.at + MINUTE, first.hold);
    expect(next.jumped).toBe(false);
    expect(next.mayPurge).toBe(false);
    expect(next.hold).toBe(first.hold);

    // The child keeps opening the app while the clock stays jumped: each open
    // moves the baseline on, and the hold refuses every one of them.
    let state = next;
    let when = next.at;
    while (when + DAY < first.hold) {
      when += DAY;
      state = binCheckStep(when - DAY, when, state.hold);
      expect(state.mayPurge).toBe(false);
      expect(state.hold).toBe(first.hold);
    }

    // The first open after the hold has run out does the work, by which time an
    // item binned before the jump really is 30 days old.
    expect(binCheckStep(when, first.hold + 1, state.hold).mayPurge).toBe(true);
  });

  it('starts a new hold when the app is next opened long after the last one, so nothing is judged by a stale clock', () => {
    // The hold had already run out on the jumped clock, and the laptop was not
    // opened in between: that open is a clock that moved further than a laptop
    // can, so it is refused, and the protection starts again from it. Nothing
    // is ever deleted on a guess (a bin that waits is only a bin that waits).
    const first = binCheckStep(now - DAY, now + 40 * DAY, 0);
    const late = binCheckStep(first.at, first.hold + 40 * DAY, first.hold);
    expect(late.mayPurge).toBe(false);
    expect(late.hold).toBe(first.hold + 40 * DAY + BIN_MS);
  });

  it('does not leave the bin stuck after a backward jump', () => {
    // The clock is put back 40 days: nothing can look 30 days old, and no hold
    // is started, so the bin is not frozen until the clock climbs back.
    const back = binCheckStep(now + 40 * DAY, now, 0);
    expect(back.jumped).toBe(true);
    expect(back.mayPurge).toBe(false);
    expect(back.hold).toBe(0);

    // A minute later the clock is steady again: the bin works as it always did.
    const next = binCheckStep(back.at, back.at + MINUTE, back.hold);
    expect(next.mayPurge).toBe(true);
    expect(next.hold).toBe(0);
  });

  it('is the rule My comics keeps too, through its own entry points', () => {
    // The stamps My comics writes: the baseline moves on, and the hold is what
    // protects the bin.
    expect(nextBinCheck(now - DAY, now)).toBe(now);
    expect(nextBinCheckHold(now - DAY, now)).toBe(0);
    expect(nextBinCheckHold(now - DAY, now + 40 * DAY)).toBe(now + 40 * DAY + BIN_MS);
    // A gap inside the two-day slack starts no hold, and a hold that has run
    // out is dropped rather than kept or renewed.
    expect(nextBinCheckHold(now - DAY, now, now - DAY)).toBe(0);
    // A gap past the slack waits a period (the protected clock-guard test).
    expect(nextBinCheckHold(now - 3 * DAY, now)).toBe(now + BIN_MS);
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
    const first = binCheckStep(now - DAY, jumped, 0);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: jumped, lastOpenedAt: now - DAY, holdUntil: 0,
    })).toEqual([]);

    // The next check is a minute after the baseline the jump wrote, so it looks
    // like an ordinary day — and must still delete nothing, because the item was
    // binned only a day and a minute ago.
    const next = binCheckStep(first.at, first.at + MINUTE, first.hold);
    expect(next.mayPurge).toBe(false);
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: first.at + MINUTE, lastOpenedAt: first.at, holdUntil: first.hold,
    })).toEqual([]);
    expect(await castStore.get('kept')).not.toBe(null);
    expect(assets.rows.has(item.hash)).toBe(true);

    // A caller that does not pass the stamps still gets the protection: the
    // device's own record is read instead.
    localStorage.setItem('comic-studio.cast-bin-checked', String(first.at));
    localStorage.setItem('comic-studio.cast-bin-hold', String(first.hold));
    expect(await purgeCastBin({ castStore, assets, comicStore, now: first.at + 2 * MINUTE })).toEqual([]);
    expect(await castStore.get('kept')).not.toBe(null);
    localStorage.clear();
  });

  it('goes for good once the hold has run out, so the bin is not frozen for ever', async () => {
    const { castStore, comicStore, assets } = await stores();
    const now = Date.parse('2026-12-08T12:00:00Z');
    const item = castItem('old');
    await castStore.put(item, { bytes: 10 });
    assets.rows.set(item.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('old', { now: now - DAY });
    setCastSource(castStore);

    const jumped = now + 40 * DAY;
    const first = binCheckStep(now - DAY, jumped, 0);
    const atTheEnd = first.hold + 1;
    expect(await purgeCastBin({
      castStore, assets, comicStore, now: atTheEnd, lastOpenedAt: first.hold, holdUntil: first.hold,
    })).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
  });
});

// @vitest-environment jsdom
/**
 * What the bin of My cast must not lose: an item put back in another window
 * while the "Empty the bin" question was on screen, a picture the comic that is
 * open still names, a picture a comic saved a moment ago names, every picture
 * when there is no comics store to ask, and the bin itself when the clock has
 * jumped.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource, withPicturesLock } from '../../src/core/castGuard.js';
import { ComicStore } from '../../src/save/projects.js';
import { purgeCastBin, renderCastBin, sweepFreedPictures } from '../../src/packages/mychars/castBin.js';

const DAY = 24 * 60 * 60 * 1000;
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

/** One cast item, with the pictures it names. */
function character(castId, { kind = 'object', name = `Zap ${castId}` } = {}) {
  const hash = H(`${castId}`);
  const now = '2026-12-08T10:00:00.000Z';
  return { castId, kind, name, hash, assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } }, createdAt: now, updatedAt: now };
}

/** The stores one test needs, all on one empty database. */
async function stores() {
  const db = await openDatabase(new IDBFactory());
  return { db, castStore: new CastStore(db), comicStore: new ComicStore(db), assets: fakeAssets() };
}

/** The button of the bin whose words are exactly these. */
function btn(container, text) {
  return [...container.querySelectorAll('button')].find((b) => b.textContent === text) || null;
}

/** A Web Locks stand-in that runs one request at a time, in the order asked. */
function fakeLocks() {
  let chain = Promise.resolve();
  return {
    request(name, options, fn) {
      const run = chain.then(() => fn());
      chain = run.then(() => {}, () => {});
      return run;
    },
  };
}

/** Install the lock stand-in, so a test can hold the pictures lock itself. */
function useFakeLocks() {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { locks: fakeLocks() }, configurable: true, writable: true });
  return () => {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete globalThis.navigator;
  };
}

let container;
let restoreNavigator = null;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); });
afterEach(() => {
  container.remove();
  if (restoreNavigator) restoreNavigator();
  restoreNavigator = null;
  setCastSource(null);
  vi.restoreAllMocks();
});

describe('emptying the bin of My cast', () => {
  it('deletes in one turn of the store, so an item put back in another window stays', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.bin('zap');
    setCastSource(castStore);
    const say = vi.fn();
    // The other window puts the item back at the moment the "yes" lands: the
    // store must check each row again inside the transaction that deletes it,
    // and this window must never delete a row it read one at a time.
    const racing = {
      binList: (options) => castStore.binList(options),
      usedHashes: () => castStore.usedHashes(),
      emptyBin: vi.fn(async (agreed) => {
        await castStore.restore('zap');
        return castStore.emptyBin(agreed);
      }),
      get: vi.fn((castId) => castStore.get(castId)),
      delete: vi.fn((castId) => castStore.delete(castId)),
      restore: (castId) => castStore.restore(castId),
    };
    renderCastBin(container, { castStore: racing, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '🗑️ Empty the bin (1 thing)')).not.toBe(null));
    btn(container, '🗑️ Empty the bin (1 thing)').click();
    await vi.waitFor(() => expect(btn(container, '✔️ Yes, throw them away')).not.toBe(null));
    btn(container, '✔️ Yes, throw them away').click();

    await vi.waitFor(() => expect(say).toHaveBeenCalled());
    expect(say).toHaveBeenCalledWith('The bin was already empty.');
    // One turn of the store, with the rows as they were counted; no row was
    // read and deleted one call at a time.
    expect(racing.emptyBin).toHaveBeenCalledTimes(1);
    expect(racing.emptyBin.mock.calls[0][0]).toEqual([{ castId: 'zap', binnedAt: expect.any(String) }]);
    expect(racing.get).not.toHaveBeenCalled();
    expect(racing.delete).not.toHaveBeenCalled();
    // The item is still here, out of the bin, and no delete was recorded.
    const row = await castStore.get('zap');
    expect(row).not.toBe(null);
    expect(row.binnedAt).toBeUndefined();
    expect(await castStore.gone()).toEqual([]);
  });

  it('records every item it throws away for good', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.bin('zap');
    setCastSource(castStore);
    const say = vi.fn();
    renderCastBin(container, { castStore, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '🗑️ Empty the bin (1 thing)')).not.toBe(null));
    btn(container, '🗑️ Empty the bin (1 thing)').click();
    await vi.waitFor(() => expect(btn(container, '✔️ Yes, throw them away')).not.toBe(null));
    btn(container, '✔️ Yes, throw them away').click();

    await vi.waitFor(async () => expect(await castStore.get('zap')).toBe(null));
    expect((await castStore.gone()).map((entry) => entry.castId)).toEqual(['zap']);
  });
});

describe('a sweep and the comics it must not forget', () => {
  it('keeps a picture the comic that is open names in its assets', async () => {
    const { castStore, comicStore, assets } = await stores();
    const hash = H('open');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    // Not saved anywhere: the page the child is drawing on, and nothing else.
    const open = { id: 'live', assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } } };
    setCastSource(castStore);

    expect(await sweepFreedPictures([hash], { assets, comicStore, getOpenComic: () => open })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
    // Nothing open and nothing saved: the same picture is free.
    expect(await sweepFreedPictures([hash], { assets, comicStore, getOpenComic: () => null })).toEqual([hash]);
    expect(assets.rows.has(hash)).toBe(false);
  });

  it('reads the saved comics inside its own turn, so one saved while it waits is seen', async () => {
    restoreNavigator = useFakeLocks();
    const { castStore, assets } = await stores();
    const hash = H('named');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    const comic = { id: 'c1', assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } } };
    const saved = { done: false };
    const lateStore = {
      list: async () => (saved.done ? [{ id: 'c1' }] : []),
      binList: async () => [],
      load: async () => comic,
    };
    setCastSource(castStore);

    // Hold the pictures lock: the sweep can only read the comics after this.
    let open = () => {};
    const gate = new Promise((resolve) => { open = resolve; });
    const holding = withPicturesLock(() => gate);
    const sweep = sweepFreedPictures([hash], { assets, comicStore: lateStore });
    // The child saves a comic while the sweep waits for its turn.
    saved.done = true;
    open();
    await holding;

    // The sweep asked after it had the lock, so it saw the comic and kept the
    // picture; a snapshot read before the wait would have deleted it.
    expect(await sweep).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
  });

  it('deletes nothing when there is no comics store to ask', async () => {
    const { castStore, assets } = await stores();
    const hash = H('noStore');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    setCastSource(castStore);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await sweepFreedPictures([hash], { assets })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
  });
});

describe('purgeCastBin and the clock', () => {
  it('counts two days for a clock that jumped, and the whole period for one that did not', async () => {
    const { castStore, comicStore, assets } = await stores();
    const now = Date.parse('2026-12-08T12:00:00Z');
    const old = character('old');
    await castStore.put(old, { bytes: 10 });
    assets.rows.set(old.hash, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('old', { now: now - 31 * DAY });
    setCastSource(castStore);

    // 40 days since the bin was last checked: the clock, not the bin, moved, so
    // this check may count two days and no more. An item binned 31 days ago has
    // counted none of them yet, so it stays (the safe direction).
    expect(await purgeCastBin({ castStore, assets, comicStore, now, lastOpenedAt: now - 40 * DAY })).toEqual([]);
    expect(await castStore.get('old')).not.toBe(null);
    expect(assets.rows.has(old.hash)).toBe(true);
    expect((await castStore.get('old')).binSeenMs).toBe(2 * DAY);

    // Twenty-eight daily checks later its own thirty days are counted, and it
    // leaves for good.
    let gone = [];
    for (let i = 1; i <= 28; i += 1) {
      const at = now + i * DAY;
      gone = gone.concat(await purgeCastBin({ castStore, assets, comicStore, now: at, lastOpenedAt: at - DAY }));
    }
    expect(gone).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
  });
});

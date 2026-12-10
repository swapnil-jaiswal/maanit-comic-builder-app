// @vitest-environment jsdom
/**
 * PR 41, review round 2, the bin of My cast and the rebuild: the "empty the
 * bin" answer is about the rows that were counted, the comic that is open is
 * read inside the sweep's own turn, and a clock that jumped moves the bin's
 * baseline on instead of freezing it for ever.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource, withPicturesLock } from '../../src/core/castGuard.js';
import { rebuildCastFromComics } from '../../src/core/castRebuild.js';
import { renderCastBin } from '../../src/packages/mychars/castBin.js';
import { exifChunk, memoryAssets, png } from './helpers.js';

const H = (n) => String(n).repeat(64).slice(0, 64);
const BIN_SEEN_KEY = 'comic-studio.cast-bin-checked';
const BIN_CHECK_KEY = 'comic-studio.cast-bin-check';

/** One cast item, with the pictures it names. */
function character(castId, { kind = 'object', name = `Zap ${castId}` } = {}) {
  const hash = H(castId);
  const now = '2026-12-08T10:00:00.000Z';
  return { castId, kind, name, hash, assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } }, createdAt: now, updatedAt: now };
}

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

/** The stores one test needs, all on one empty database. */
async function stores() {
  const db = await openDatabase(new IDBFactory());
  return { db, castStore: new CastStore(db), comicStore: { list: async () => [], binList: async () => [], load: async () => null }, assets: fakeAssets() };
}

/** The button of the bin whose words are exactly these. */
function btn(container, text) {
  return [...container.querySelectorAll('button')].find((b) => b.textContent === text) || null;
}

/** A Web Locks stand-in that runs one request at a time, in the order asked. */
function fakeLocks() {
  let chain = Promise.resolve();
  return {
    request(name, fn) {
      const run = chain.then(() => fn());
      chain = run.then(() => {}, () => {});
      return run;
    },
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
  localStorage.clear();
});

describe('emptying the bin', () => {
  it('throws away only the rows the child was asked about', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.bin('zap');
    await castStore.put(character('tree'), { bytes: 10 });
    setCastSource(castStore);
    const say = vi.fn();
    const bin = renderCastBin(container, { castStore, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '🗑️ Empty the bin (1 thing)')).not.toBe(null));
    btn(container, '🗑️ Empty the bin (1 thing)').click();
    await vi.waitFor(() => expect(btn(container, '✔️ Yes, throw them away')).not.toBe(null));

    // While the question is up, another tab bins the second item and this tab
    // is refreshed: the answer is still about the one row that was counted.
    await castStore.bin('tree');
    await bin.refresh();
    btn(container, '✔️ Yes, throw them away').click();

    await vi.waitFor(async () => expect(await castStore.get('zap')).toBe(null));
    const tree = await castStore.get('tree');
    expect(tree).not.toBe(null);
    expect(typeof tree.binnedAt).toBe('string');
  });
});

describe('the comic that is open', () => {
  it('is read inside the sweep\'s own turn, so one opened while it waits is seen', async () => {
    restoreNavigator = (() => {
      const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', { value: { locks: fakeLocks() }, configurable: true, writable: true });
      return () => {
        if (before) Object.defineProperty(globalThis, 'navigator', before);
        else delete globalThis.navigator;
      };
    })();
    const { castStore, assets } = await stores();
    const hash = H('late');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    setCastSource(castStore);
    const { sweepFreedPictures } = await import('../../src/packages/mychars/castBin.js');

    let open = null;
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    const holding = withPicturesLock(() => gate);
    const sweep = sweepFreedPictures([hash], { assets, comicStore: { list: async () => [], binList: async () => [], load: async () => null }, getOpenComic: () => open });
    // The child opens a comic that shows the picture while the sweep waits.
    open = { id: 'live', assets: { [hash]: { mime: 'image/png', width: 10, height: 10 } } };
    release();
    await holding;

    expect(await sweep).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
  });

  it('is asked again when a rebuild takes back the pictures of a skipped item', async () => {
    const assets = memoryAssets();
    // A picture that still carries the place it was taken: the rebuild stores
    // it under the hash of its clean bytes, so that new hash is the orphan.
    const raw = png({ note: 'photo', before: [exifChunk()] });
    const stored = await assets.put(new Blob([raw], { type: 'image/png' }), { width: 1, height: 1 });
    const comic = {
      id: 'c1',
      characters: [{ style: 'picture', name: 'Zap', poses: [{ name: 'standing', hash: stored.hash }] }],
      assets: { [stored.hash]: { mime: 'image/png', width: 1, height: 1 } },
    };
    const comicStore = { list: async () => [{ id: 'c1' }], load: async () => comic };
    const castStore = {
      list: async () => [],
      binList: async () => [],
      usedHashes: async () => new Set(),
      // The store refuses the item, so its new picture is an orphan.
      put: async () => { throw new Error('the store said no'); },
    };
    setCastSource(castStore);
    // The comic that is open names whatever picture the rebuild has just
    // stored: the sweep must ask for it INSIDE its own turn to see this.
    const getOpenComic = () => ({
      id: 'live',
      assets: Object.fromEntries([...assets.rows.keys()].map((hash) => [hash, { mime: 'image/png', width: 1, height: 1 }])),
    });

    await rebuildCastFromComics({ comicStore, castStore, assets, getOpenComic });
    // The raw picture and the cleaned one: the orphan was kept because the
    // comic that is open names it (base deletes it and leaves only the raw).
    expect(assets.rows.size).toBe(2);
  });
});

describe('the bin\'s clock check', () => {
  it('moves the baseline on after a jump, so the bin is not stuck for ever', async () => {
    const { castStore, comicStore, assets } = await stores();
    setCastSource(castStore);
    const old = Date.now() - 400 * 24 * 60 * 60 * 1000;
    // A device that has only the key this file used to keep: it is read once,
    // and the one key written in its place is what the next check counts from.
    localStorage.setItem(BIN_SEEN_KEY, String(old));
    const bin = renderCastBin(container, { castStore, assets, comicStore });
    await bin.refresh();
    const kept = JSON.parse(localStorage.getItem(BIN_CHECK_KEY)).at;
    expect(kept).toBeGreaterThan(old + 100 * 24 * 60 * 60 * 1000);
    // One key now, not a pair.
    expect(localStorage.getItem(BIN_SEEN_KEY)).toBe(null);
  });
});

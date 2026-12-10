// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openDatabase } from '../../src/core/assets.js';
import { CastFullError, CastStore } from '../../src/core/castStore.js';
import { CLAIM_GRACE_MS, setCastSource } from '../../src/core/castGuard.js';
import { ComicStore } from '../../src/save/projects.js';
import { createComic } from '../../src/format/comic.js';
import { purgeCastBin, renderCastBin, sweepFreedPictures } from '../../src/packages/mychars/castBin.js';

const DAY = 24 * 60 * 60 * 1000;
const H = (n) => String(n).repeat(64).slice(0, 64);

/**
 * Wait until the save just made has let go of its pictures. A cast save holds
 * the hashes it wrote for CLAIM_GRACE_MS after it lands (src/core/castStore.js,
 * put()), so a sweep run in the same tick keeps them: the bytes are freed once
 * the claim drops, and a test that means "nothing wants this any more" has to
 * be past that moment.
 * @returns {Promise<void>}
 */
const afterGrace = () => new Promise((resolve) => setTimeout(resolve, CLAIM_GRACE_MS + 25));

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
function character(castId, { poses = 1, kind = 'character', name = `Zap ${castId}` } = {}) {
  const list = Array.from({ length: poses }, (_, i) => ({ name: `pose ${i + 1}`, hash: H(`${castId}${i}`) }));
  const assets = Object.fromEntries(list.map((pose) => [pose.hash, { mime: 'image/png', width: 10, height: 10 }]));
  const now = '2026-12-08T10:00:00.000Z';
  if (kind !== 'character') {
    const hash = list[0].hash;
    return { castId, kind, name, hash, assets: { [hash]: assets[hash] }, createdAt: now, updatedAt: now };
  }
  return { castId, kind, name, poses: list, assets, createdAt: now, updatedAt: now };
}

/** A comic that shows one picture, saved in My comics. */
async function saveComicWith(comicStore, hashes) {
  const comic = createComic('With a picture');
  for (const hash of hashes) comic.assets[hash] = { mime: 'image/png', width: 10, height: 10 };
  await comicStore.save(comic);
  return comic;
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

let container;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); });
afterEach(() => {
  container.remove();
  setCastSource(null);
  vi.restoreAllMocks();
});

describe('the bin of My cast', () => {
  it('the bin lists binned items with days left', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.put(character('gone', { kind: 'object', name: 'Red car' }), { bytes: 10 });
    await castStore.bin('zap');
    await castStore.bin('gone');
    setCastSource(castStore);

    renderCastBin(container, { castStore, assets, comicStore, onChange: () => {}, say: () => {} });

    await vi.waitFor(() => expect(container.querySelectorAll('.mychars-card')).toHaveLength(2));
    const cards = [...container.querySelectorAll('.mychars-card')];
    const words = cards.map((card) => card.textContent).join(' | ');
    expect(words).toContain('Zap zap');
    expect(words).toContain('Red car');
    // A fresh bin entry has its whole 30 days, said in words a child reads.
    expect(words).toContain('30 days left');
    expect(cards.every((card) => card.textContent.includes('days left'))).toBe(true);
    // Both can be taken back, and the bin says how much is in it.
    expect([...container.querySelectorAll('button')].filter((b) => b.textContent === '↩️ Put back')).toHaveLength(2);
    expect(btn(container, '🗑️ Empty the bin (2 things)')).not.toBe(null);
    // The list is empty, so nothing is marked "ready to be thrown away".
    expect(container.textContent).not.toContain('ready to be thrown away');
  });

  it('Put back restores the item to My cast', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.bin('zap');
    setCastSource(castStore);
    const onChange = vi.fn();
    const say = vi.fn();
    renderCastBin(container, { castStore, assets, comicStore, onChange, say });

    await vi.waitFor(() => expect(btn(container, '↩️ Put back')).not.toBe(null));
    btn(container, '↩️ Put back').click();

    await vi.waitFor(async () => expect((await castStore.list()).map((r) => r.castId)).toEqual(['zap']));
    expect((await castStore.get('zap')).binnedAt).toBeUndefined();
    // The bin is empty again, and the tab beside it is told to show the item.
    await vi.waitFor(() => expect(container.textContent).toContain('The bin is empty.'));
    expect(onChange).toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith('Zap zap is back in My cast.');
  });

  it('a Put back the limits refuse keeps the item in the bin and says why', async () => {
    // The fix wave: restore() checks the limits and throws CastFullError, so a
    // full kind cannot be refilled from the bin by mistake. The clone under
    // test has the older store, so the refusal is the store's part to show: the
    // bin must believe the row, not the promise.
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('first'), { bytes: 10 });
    await castStore.bin('first');
    setCastSource(castStore);
    const say = vi.fn();
    const fullCast = {
      binList: (options) => castStore.binList(options),
      usedHashes: () => castStore.usedHashes(),
      get: (castId) => castStore.get(castId),
      delete: (castId) => castStore.delete(castId),
      restore: async () => { throw new CastFullError(); },
    };
    renderCastBin(container, { castStore: fullCast, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '↩️ Put back')).not.toBe(null));
    btn(container, '↩️ Put back').click();

    await vi.waitFor(() => expect(say).toHaveBeenCalled());
    expect(say.mock.calls[0][0]).toMatch(/My cast is full/);
    expect((await castStore.get('first')).binnedAt).toBeTruthy();
    await vi.waitFor(() => expect(btn(container, '↩️ Put back')).not.toBe(null));
  });

  it('a Put back that quietly leaves the stamp on says why too', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('first'), { bytes: 10 });
    await castStore.bin('first');
    const say = vi.fn();
    const stubborn = {
      binList: (options) => castStore.binList(options),
      usedHashes: () => castStore.usedHashes(),
      get: (castId) => castStore.get(castId),
      delete: (castId) => castStore.delete(castId),
      restore: async () => {},
    };
    renderCastBin(container, { castStore: stubborn, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '↩️ Put back')).not.toBe(null));
    btn(container, '↩️ Put back').click();

    await vi.waitFor(() => expect(say).toHaveBeenCalled());
    expect(say.mock.calls[0][0]).toMatch(/My cast is full/);
    expect(container.textContent).not.toContain('is back in My cast');
  });

  it('Empty the bin asks first, then throws the records away', async () => {
    const { castStore, comicStore, assets } = await stores();
    await castStore.put(character('zap'), { bytes: 10 });
    await castStore.bin('zap');
    setCastSource(castStore);
    const say = vi.fn();
    renderCastBin(container, { castStore, assets, comicStore, onChange: () => {}, say });

    await vi.waitFor(() => expect(btn(container, '🗑️ Empty the bin (1 thing)')).not.toBe(null));
    btn(container, '🗑️ Empty the bin (1 thing)').click();

    // The question is shown and nothing has gone yet.
    await vi.waitFor(() => expect(container.textContent).toContain('Throw away this thing for good?'));
    expect(await castStore.get('zap')).not.toBe(null);

    btn(container, '✖️ No').click();
    await vi.waitFor(() => expect(container.textContent).not.toContain('Throw away this thing for good?'));
    expect(await castStore.get('zap')).not.toBe(null);

    btn(container, '🗑️ Empty the bin (1 thing)').click();
    await vi.waitFor(() => expect(btn(container, '✔️ Yes, throw them away')).not.toBe(null));
    btn(container, '✔️ Yes, throw them away').click();

    // The line about what went is said once the freed pictures have been
    // asked about, which is a turn after the record goes: wait for it.
    await vi.waitFor(() => expect(say).toHaveBeenCalledWith('🗑️ 1 thing is gone for good.'));
    await vi.waitFor(async () => expect(await castStore.get('zap')).toBe(null));
    await vi.waitFor(() => expect(container.textContent).toContain('The bin is empty.'));
  });
});

describe('purgeCastBin', () => {
  it('purgeCastBin deletes records older than 30 days, then their pictures', async () => {
    const { castStore, comicStore, assets } = await stores();
    // Today, not a fixed date: the bin's clock-jump guard compares this with
    // the last check, stamped by the real clock, and refuses to purge across a
    // jump of more than two days (a fixed date turned these red two days on).
    const now = Date.now();
    const old = character('old');
    const young = character('young');
    await castStore.put(old, { bytes: 10 });
    await castStore.put(young, { bytes: 10 });
    for (const hash of [...Object.keys(old.assets), ...Object.keys(young.assets)]) {
      assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    }
    await castStore.bin('old', { now: now - 31 * DAY });
    await castStore.bin('young', { now: now - 2 * DAY });
    setCastSource(castStore);
    await afterGrace();

    // The record must be gone BEFORE its picture is deleted, so the bytes are
    // never taken out from under an item that could still be put back.
    const rowAtDelete = [];
    const remove = assets.delete.bind(assets);
    assets.delete = async (hash) => { rowAtDelete.push(await castStore.get('old')); await remove(hash); };

    const gone = await purgeCastBin({ castStore, assets, comicStore, now });

    expect(gone).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
    for (const hash of Object.keys(old.assets)) expect(assets.rows.has(hash)).toBe(false);
    expect(rowAtDelete.every((row) => row === null)).toBe(true);
    expect(rowAtDelete.length).toBe(Object.keys(old.assets).length);
    // The item still inside its 30 days keeps its record and its picture.
    expect(await castStore.get('young')).not.toBe(null);
    for (const hash of Object.keys(young.assets)) expect(assets.rows.has(hash)).toBe(true);
  });

  it('purgeCastBin keeps a picture another binned item still holds', async () => {
    const { castStore, comicStore, assets } = await stores();
    // Today, not a fixed date: the bin's clock-jump guard compares this with
    // the last check, stamped by the real clock, and refuses to purge across a
    // jump of more than two days (a fixed date turned these red two days on).
    const now = Date.now();
    const old = character('old');
    const kept = character('kept', { kind: 'object' });
    // The one picture of the object is also a pose of the character.
    const shared = kept.hash;
    old.poses[0].hash = shared;
    old.assets[shared] = { mime: 'image/png', width: 10, height: 10 };
    await castStore.put(old, { bytes: 10 });
    await castStore.put(kept, { bytes: 10 });
    assets.rows.set(shared, new Blob(['x'], { type: 'image/png' }));
    await castStore.bin('old', { now: now - 31 * DAY });
    setCastSource(castStore);

    expect(await purgeCastBin({ castStore, assets, comicStore, now })).toEqual(['old']);
    expect(await castStore.get('old')).toBe(null);
    expect(assets.rows.has(shared)).toBe(true);
  });
});

describe('sweepFreedPictures', () => {
  it('sweepFreedPictures keeps a picture a saved comic still shows', async () => {
    const { castStore, comicStore, assets } = await stores();
    const hash = H('shown');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    const comic = await saveComicWith(comicStore, [hash]);
    setCastSource(castStore);

    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
    // The same picture, once the comic is gone from My comics, is freed.
    await comicStore.bin(comic.id);
    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
    await comicStore.delete(comic.id);
    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([hash]);
    expect(assets.rows.has(hash)).toBe(false);
  });

  it('sweepFreedPictures keeps a picture another cast item holds', async () => {
    const { castStore, comicStore, assets } = await stores();
    const hash = H('shared');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    const held = character('held');
    held.assets[hash] = { mime: 'image/png', width: 10, height: 10 };
    held.poses.push({ name: 'sitting', hash });
    await castStore.put(held, { bytes: 10 });
    setCastSource(castStore);
    await afterGrace();

    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
    // Nothing wants it any more: the bytes go.
    await castStore.delete('held');
    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([hash]);
  });

  it('sweepFreedPictures deletes nothing when the cast cannot be read', async () => {
    const { comicStore, assets } = await stores();
    const hash = H('unreadable');
    assets.rows.set(hash, new Blob(['x'], { type: 'image/png' }));
    setCastSource({ usedHashes: async () => { throw new Error('My cast could not be read.'); } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await sweepFreedPictures([hash], { assets, comicStore })).toEqual([]);
    expect(assets.rows.has(hash)).toBe(true);
  });
});

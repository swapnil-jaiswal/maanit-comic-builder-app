import { describe, it, expect } from 'vitest';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { createCastItem, validateCastItem, CAST_ITEM_VERSION } from '../../src/format/cast.js';
import {
  writeCastFile, readCastFile, castFileName, MAX_CAST_FILE_BYTES, CAST_JSON,
  castPicturesWrittenBy, castPicturesClaim, releaseCastPictures, discardCastPicturesWrittenBy,
} from '../../src/save/castFile.js';
import { MAX_FILE_BYTES, MAX_JSON_BYTES } from '../../src/save/comicFile.js';
import { MAX_POSES } from '../../src/format/comic.js';
import { hashBlob } from '../../src/core/assets.js';
import { isClaimed } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { png, memoryAssets } from './helpers.js';

async function picture(assets, note) {
  return assets.put(new Blob([png({ note })], { type: 'image/png' }), { width: 1, height: 1 });
}

async function zap(assets) {
  const a = await picture(assets, 'standing');
  const b = await picture(assets, 'waving');
  return createCastItem({
    kind: 'character',
    name: 'Zap',
    poses: [{ name: 'standing', hash: a.hash }, { name: 'waving', hash: b.hash }],
    assets: { [a.hash]: { mime: a.mime, width: 1, height: 1 }, [b.hash]: { mime: b.mime, width: 1, height: 1 } },
  });
}

/** A picture store that also says how it was used. */
function countingAssets() {
  const inner = memoryAssets();
  const calls = [];
  return {
    calls,
    rows: inner.rows,
    async put(blob, size) {
      calls.push('put');
      return inner.put(blob, size);
    },
    async get(hash) { return inner.get(hash); },
    async has(hash) { return inner.has(hash); },
    async delete(hash) { calls.push('delete'); return inner.delete(hash); },
    async keys() { return inner.keys(); },
  };
}

/**
 * Write a wrong uncompressed size into a zip's records, so the zip says one
 * thing and hands over another (as a hostile file would).
 */
function lieAboutSize(zipped, name, size) {
  const view = new DataView(zipped.buffer, zipped.byteOffset, zipped.byteLength);
  let eocd = -1;
  for (let i = zipped.length - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  const entries = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const text = new TextDecoder();
  for (let i = 0; i < entries; i += 1) {
    const nameLen = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const entryName = text.decode(zipped.subarray(at + 46, at + 46 + nameLen));
    if (entryName === name) {
      view.setUint32(at + 24, size, true); // central directory: uncompressed size
      const local = view.getUint32(at + 42, true);
      view.setUint32(local + 22, size, true); // local header: uncompressed size
      return zipped;
    }
    at += 46 + nameLen + extra + comment;
  }
  throw new Error(`no zip entry called ${name}`);
}

/** The year a zip entry's own date field holds (DOS dates count from 1980). */
function zipYear(zipped, name) {
  const view = new DataView(zipped.buffer, zipped.byteOffset, zipped.byteLength);
  let eocd = -1;
  for (let i = zipped.length - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  const entries = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const text = new TextDecoder();
  for (let i = 0; i < entries; i += 1) {
    const nameLen = view.getUint16(at + 28, true);
    const entryName = text.decode(zipped.subarray(at + 46, at + 46 + nameLen));
    if (entryName === name) {
      const dos = view.getUint16(at + 14, true); // central directory: date
      return 1980 + (dos >> 9);
    }
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  throw new Error(`no zip entry called ${name}`);
}

describe('format/cast.js', () => {
  it('createCastItem gives a fresh castId, a version and timestamps', async () => {
    const assets = memoryAssets();
    const one = await zap(assets);
    const two = await zap(assets);
    expect(one.castId).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(one.castId).not.toBe(two.castId);
    expect(one.version).toBe(CAST_ITEM_VERSION);
    expect(one.kind).toBe('character');
    expect(Number.isFinite(Date.parse(one.createdAt))).toBe(true);
    expect(one.updatedAt).toBe(one.createdAt);
    expect(validateCastItem(one)).toEqual([]);
  });

  it('accepts an object and a background holding one picture', async () => {
    const assets = memoryAssets();
    const p = await picture(assets, 'tree');
    for (const kind of ['object', 'background']) {
      const item = createCastItem({ kind, name: 'Tree', hash: p.hash, assets: { [p.hash]: { mime: 'image/png', width: 1, height: 1 } } });
      expect(validateCastItem(item)).toEqual([]);
    }
  });

  it('finds the problems in a bad item', async () => {
    const assets = memoryAssets();
    const good = await zap(assets);
    expect(validateCastItem({ ...good, kind: 'monster' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, name: '' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, name: 'x'.repeat(41) }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, castId: '' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [] }).length).toBeGreaterThan(0);
    const many = Array.from({ length: MAX_POSES + 1 }, (_, i) => ({ name: `p${i}`, hash: good.poses[0].hash }));
    expect(validateCastItem({ ...good, poses: many }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [{ name: 'gone', hash: 'f'.repeat(64) }] }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [good.poses[0], { ...good.poses[1], name: ' Standing ' }] }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, kind: 'object', poses: undefined }).length).toBeGreaterThan(0);
    expect(validateCastItem(null).length).toBeGreaterThan(0);
  });
});

describe('save/castFile.js', () => {
  it('has 2 MB more room than one item may take in the store', () => {
    expect(MAX_CAST_FILE_BYTES).toBe(52 * 1024 * 1024);
    expect(MAX_CAST_FILE_BYTES).toBeLessThan(MAX_FILE_BYTES);
    expect(CAST_JSON).toBe('cast.json');
  });

  it('refuses to write a file bigger than the cap', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    // The real budget, with the file pushed past it.
    const size = await (await writeCastFile(item, assets)).size;
    await expect(writeCastFile(item, assets, { maxBytes: size - 1 }))
      .rejects.toThrow('This item has too many pictures to save as a file.');
    // Exactly at the cap is still a file this app can open again.
    await expect(writeCastFile(item, assets, { maxBytes: size })).resolves.toBeTruthy();
  });

  it('writes a zip with cast.json and the pictures named by hash, never comic.json', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const blob = await writeCastFile(item, assets);
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const names = Object.keys(entries).sort();
    expect(names).toContain('cast.json');
    expect(names).not.toContain('comic.json');
    for (const hash of Object.keys(item.assets)) expect(names).toContain(`images/${hash}.png`);
    expect(names.length).toBe(1 + Object.keys(item.assets).length);
  });

  it('gives the same bytes for the same item', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const a = new Uint8Array(await (await writeCastFile(item, assets)).arrayBuffer());
    const b = new Uint8Array(await (await writeCastFile(item, assets)).arrayBuffer());
    expect(a).toEqual(b);
  });

  it('reads back the same item and stores its pictures', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    const back = await readCastFile(blob, to);
    expect(back).toEqual(item);
    for (const hash of Object.keys(item.assets)) expect(await to.has(hash)).toBe(true);
    // The caller keeps the item, so it lets go of the claim the read took.
    expect(releaseCastPictures(back)).toBe(true);
  });

  it('refuses a missing picture when writing', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    await assets.delete(item.poses[0].hash);
    await expect(writeCastFile(item, assets)).rejects.toThrow();
  });

  it('refuses a .comic file, a damaged picture and a file that is too big', async () => {
    const assets = memoryAssets();
    const notCast = new Blob([zipSync({ 'comic.json': strToU8('{}') })]);
    await expect(readCastFile(notCast, memoryAssets())).rejects.toThrow(/not a My cast file/);

    const item = await zap(assets);
    const files = { 'cast.json': strToU8(JSON.stringify(item)) };
    for (const hash of Object.keys(item.assets)) files[`images/${hash}.png`] = png({ note: 'swapped' });
    await expect(readCastFile(new Blob([zipSync(files)]), memoryAssets())).rejects.toThrow();

    const huge = { size: MAX_CAST_FILE_BYTES + 1, arrayBuffer: async () => new ArrayBuffer(0) };
    await expect(readCastFile(huge, memoryAssets())).rejects.toThrow(/too big/);
  });

  it('refuses an item that does not validate', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const files = { 'cast.json': strToU8(JSON.stringify({ ...item, kind: 'monster' })) };
    for (const hash of Object.keys(item.assets)) {
      files[`images/${hash}.png`] = new Uint8Array(await (await assets.get(hash)).arrayBuffer());
    }
    await expect(readCastFile(new Blob([zipSync(files)]), memoryAssets())).rejects.toThrow();
  });

  it('names the file safely after the item', async () => {
    expect(castFileName({ name: 'Zap the Cat!' })).toBe('zap-the-cat.cast');
    expect(castFileName({ name: '***' })).toBe('cast-item.cast');
    expect(castFileName({ name: 'x'.repeat(80) }).length).toBeLessThanOrEqual(45);
  });

  it('every picture hash really is the hash of its bytes', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    for (const hash of Object.keys(item.assets)) expect(await hashBlob(await assets.get(hash))).toBe(hash);
  });

  it('writes only the keys a file holds, never the store bookkeeping', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const charged = {
      ...item,
      bytes: 4321,
      binnedAt: '2026-12-08T10:00:00.000Z',
      removedAt: '2026-12-07T10:00:00.000Z',
      driveFileId: 'a key from another version',
    };
    const blob = await writeCastFile(charged, assets);
    const json = JSON.parse(strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))[CAST_JSON]));
    expect(json.bytes).toBeUndefined();
    expect(json.binnedAt).toBeUndefined();
    expect(json.removedAt).toBeUndefined();
    expect(json.driveFileId).toBeUndefined();
    // The item itself is all there.
    expect(json).toEqual(item);
  });

  it('drops the bin stamps a hand-made file carries', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const files = {
      [CAST_JSON]: strToU8(JSON.stringify({ ...item, binnedAt: '2026-12-08T10:00:00.000Z', bytes: 99 })),
    };
    for (const hash of Object.keys(item.assets)) {
      files[`images/${hash}.png`] = new Uint8Array(await (await assets.get(hash)).arrayBuffer());
    }
    const back = await readCastFile(new Blob([zipSync(files)]), memoryAssets());
    expect(back.binnedAt).toBeUndefined();
    expect(back.bytes).toBeUndefined();
    expect(back).toEqual(item);
    releaseCastPictures(back);
  });

  it('checks every picture before it stores any of them', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const hashes = Object.keys(item.assets);
    const files = { [CAST_JSON]: strToU8(JSON.stringify(item)) };
    files[`images/${hashes[0]}.png`] = new Uint8Array(await (await assets.get(hashes[0])).arrayBuffer());
    // The second picture is not the picture it says it is.
    files[`images/${hashes[1]}.png`] = strToU8('not a picture at all');
    const to = countingAssets();
    await expect(readCastFile(new Blob([zipSync(files)]), to)).rejects.toThrow();
    // Nothing was written: not even the good picture that came first.
    expect(to.calls).toEqual([]);
    expect(await to.has(hashes[0])).toBe(false);
  });

  it('records the pictures it wrote, so an item that is refused can be swept', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    // One of the two pictures is already on this device.
    const shared = Object.keys(item.assets)[0];
    await to.put(await from.get(shared), { width: 1, height: 1 });

    const back = await readCastFile(blob, to);
    expect(castPicturesWrittenBy(back)).toEqual([Object.keys(item.assets)[1]]);
    // The sweep takes back only what this read wrote.
    expect(await discardCastPicturesWrittenBy(to, null, back)).toEqual([Object.keys(item.assets)[1]]);
    expect(await to.has(shared)).toBe(true);
    expect(await to.has(Object.keys(item.assets)[1])).toBe(false);
    // Sweeping twice does nothing the second time.
    expect(await discardCastPicturesWrittenBy(to, null, back)).toEqual([]);
  });

  it('clamps a date before 1980, the first day a zip can hold', async () => {
    const assets = memoryAssets();
    const item = { ...(await zap(assets)), updatedAt: '1970-01-01T00:00:00.000Z' };
    const zipped = new Uint8Array(await (await writeCastFile(item, assets)).arrayBuffer());
    expect(zipYear(zipped, CAST_JSON)).toBeGreaterThanOrEqual(1980);
    expect(zipYear(zipped, `images/${Object.keys(item.assets)[0]}.png`)).toBeGreaterThanOrEqual(1980);
  });

  it('refuses a small file that unpacks to something huge', async () => {
    // Zeros compress about 1000 to 1, so this file is tiny on disk.
    const bomb = new Blob([zipSync({ [CAST_JSON]: new Uint8Array(MAX_JSON_BYTES + 1) }, { level: 9 })]);
    expect(bomb.size).toBeLessThan(100 * 1024);
    await expect(readCastFile(bomb, memoryAssets())).rejects.toThrow(/too big/);
  });

  it('refuses a zip that lies about how big its entry is', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const big = new Uint8Array(4 * 1024 * 1024).fill(0x20);
    // Stored, not deflated: the bytes really are all there, and only the sizes
    // in the zip's own records are small. Trusting them skipped the 8 MB JSON
    // budget (finding 5).
    const zipped = lieAboutSize(zipSync({ [CAST_JSON]: [big, { level: 0 }] }, { level: 0 }), CAST_JSON, 396);
    await expect(readCastFile(new Blob([zipped]), assets)).rejects.toThrow(/too big/);

    // And a zip that says an entry is bigger than it is: the bytes that came
    // out are not the size it declared, so the file is damaged.
    const small = lieAboutSize(zipSync({ [CAST_JSON]: strToU8(JSON.stringify(item)) }), CAST_JSON, 4096);
    await expect(readCastFile(new Blob([small]), assets)).rejects.toThrow(/damaged/);
  });
});

/** A comic that shows one picture, as a saved comic or the open one does. */
function comicShowing(hash, { entry = true } = {}) {
  const comic = createComic();
  if (entry) comic.assets[hash] = { hash, mime: 'image/png', width: 1, height: 1, shelf: 'object', label: 'Tree' };
  else comic.characters.push({ id: 'char-1', name: 'Zap', poses: [{ name: 'standing', hash }] });
  return comic;
}

/** A .comic store with the given comics saved, and the rest in the bin. */
function comicsStore({ saved = [], binned = [] } = {}) {
  const all = [...saved, ...binned];
  return {
    async list() { return saved.map((comic) => ({ id: comic.id })); },
    async binList() { return binned.map((comic) => ({ id: comic.id })); },
    async load(id) { return all.find((comic) => comic.id === id) || null; },
  };
}

/** A picture store that also says whether a hash was held when it was written. */
function claimWatchingAssets() {
  const inner = memoryAssets();
  const held = [];
  return {
    rows: inner.rows,
    held,
    async put(blob, size) {
      held.push(isClaimed(await hashBlob(blob)));
      return inner.put(blob, size);
    },
    async get(hash) { return inner.get(hash); },
    async has(hash) { return inner.has(hash); },
    async delete(hash) { return inner.delete(hash); },
    async keys() { return inner.keys(); },
  };
}

describe('a cast item\'s pictures are held by the read that wrote them', () => {
  it('holds every one of them before the first is written, and gives the release back', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = claimWatchingAssets();
    const back = await readCastFile(blob, to);
    // Before the fix the claim came after the writes, so a sweep could take
    // the bytes out from under the item between them.
    expect(to.held).toEqual([true, true]);
    const release = castPicturesClaim(back);
    expect(typeof release).toBe('function');
    for (const hash of Object.keys(item.assets)) expect(isClaimed(hash)).toBe(true);
    releaseCastPictures(back);
    for (const hash of Object.keys(item.assets)) expect(isClaimed(hash)).toBe(false);
    // Letting go twice, or for an item nothing was read into, does nothing.
    expect(releaseCastPictures(back)).toBe(false);
    expect(releaseCastPictures({})).toBe(false);
  });

  it('sweeps the pictures it had written when a later one cannot be stored', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const [first, second] = Object.keys(item.assets);
    const to = memoryAssets();
    let writes = 0;
    const failing = {
      rows: to.rows,
      async put(inner, size) {
        writes += 1;
        if (writes === 2) throw new Error('the laptop is full');
        return to.put(inner, size);
      },
      async get(hash) { return to.get(hash); },
      async has(hash) { return to.has(hash); },
      async delete(hash) { return to.delete(hash); },
      async keys() { return to.keys(); },
    };
    await expect(readCastFile(blob, failing)).rejects.toThrow('the laptop is full');
    // Both pictures were attempted: the first was really written, and it is not
    // left behind; the claim the read took is not left holding it either.
    expect(writes).toBe(2);
    expect(await to.keys()).toEqual([]);
    expect(isClaimed(first)).toBe(false);
    expect(isClaimed(second)).toBe(false);
  });

  it('keeps a picture a saved comic still names when a later one cannot be stored', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const [first, second] = Object.keys(item.assets);
    const to = memoryAssets();
    let writes = 0;
    const failing = {
      ...to,
      async put(inner, size) {
        writes += 1;
        if (writes === 2) throw new Error('This comic is full.');
        return to.put(inner, size);
      },
    };
    // The first picture is one a saved comic shows: taking it back would leave
    // that comic with a picture it cannot draw.
    const store = comicsStore({ saved: [comicShowing(first)] });
    await expect(readCastFile(blob, failing, { store })).rejects.toThrow('This comic is full.');
    expect(writes).toBe(2);
    expect(await to.has(first)).toBe(true);
    expect(await to.has(second)).toBe(false);
  });

  it('keeps a picture the open comic shows when a later write fails', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const [first, second] = Object.keys(item.assets);
    const to = memoryAssets();
    let writes = 0;
    const failing = {
      ...to,
      async put(inner, size) {
        writes += 1;
        if (writes === 2) throw new Error('This comic is full.');
        return to.put(inner, size);
      },
    };
    // The open comic shows the first picture without holding an entry for it.
    await expect(readCastFile(blob, failing, { comic: comicShowing(first, { entry: false }) }))
      .rejects.toThrow('This comic is full.');
    expect(await to.has(first)).toBe(true);
    expect(await to.has(second)).toBe(false);
  });

  it('gives back the error that stopped the read even when the sweep rejects', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    let writes = 0;
    let asked = false;
    const failing = {
      ...to,
      async put(inner, size) {
        writes += 1;
        if (writes === 2) throw new Error('This comic is full.');
        return to.put(inner, size);
      },
    };
    // A store that cannot be read makes the sweep ask a question it cannot
    // answer; the read still fails for the reason it really failed.
    const store = {
      list() { asked = true; throw new Error('My comics cannot be read'); },
      load() { throw new Error('My comics cannot be read'); },
      binList() { throw new Error('My comics cannot be read'); },
    };
    await expect(readCastFile(blob, failing, { store })).rejects.toThrow('This comic is full.');
    // The sweep really did ask My comics, and its own failure did not replace
    // the reason the read failed.
    expect(asked).toBe(true);
  });
});

describe('sweeping a refused cast item asks the comics too', () => {
  /** An item read from a file into a store of its own, with its claim let go. */
  async function readItem() {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    const back = await readCastFile(blob, to);
    const [kept, loose] = Object.keys(item.assets);
    return { to, back, kept, loose };
  }

  it('keeps a picture a saved comic shows, and takes the one nothing shows', async () => {
    const { to, back, kept, loose } = await readItem();
    const store = comicsStore({ saved: [comicShowing(kept)] });
    expect(await discardCastPicturesWrittenBy(to, store, back)).toEqual([loose]);
    expect(await to.has(kept)).toBe(true);
    expect(await to.has(loose)).toBe(false);
  });

  it('keeps one a comic in the bin still shows', async () => {
    const { to, back, kept, loose } = await readItem();
    const store = comicsStore({ binned: [comicShowing(kept)] });
    expect(await discardCastPicturesWrittenBy(to, store, back, null)).toEqual([loose]);
    expect(await to.has(kept)).toBe(true);
  });

  it('keeps one the comic that is open shows, even without an entry for it', async () => {
    const { to, back, kept, loose } = await readItem();
    const open = comicShowing(kept, { entry: false });
    expect(await discardCastPicturesWrittenBy(to, comicsStore(), back, open)).toEqual([loose]);
    expect(await to.has(kept)).toBe(true);
  });

  it('lets go of the claim even when every picture was already on the device', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    // Every picture is already here, so this read wrote none of them and there
    // is nothing to sweep — but it took the claim all the same, and a refused
    // item must not leave this tab holding pictures nobody keeps.
    const hashes = Object.keys(item.assets);
    for (const hash of hashes) await to.put(await from.get(hash), { width: 1, height: 1 });
    const back = await readCastFile(blob, to);
    expect(castPicturesWrittenBy(back)).toEqual([]);
    for (const hash of hashes) expect(isClaimed(hash)).toBe(true);
    expect(await discardCastPicturesWrittenBy(to, null, back)).toEqual([]);
    for (const hash of hashes) expect(isClaimed(hash)).toBe(false);
    expect(castPicturesClaim(back)).toBe(null);
    // And the pictures are still there: a sweep takes back only what it wrote.
    for (const hash of hashes) expect(await to.has(hash)).toBe(true);
  });
});

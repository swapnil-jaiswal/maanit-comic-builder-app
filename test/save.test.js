import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AssetStore, hashBlob } from '../src/core/assets.js';
import { ComicStore, autoSave, prepareImport, renameComic } from '../src/save/projects.js';
import { addToHistory, readHistory } from '../src/packages/aipicture/history.js';
import { writeComicFile, readComicFile, readZipEnd, unpackedTooBig, comicFileName, discardPicturesWrittenBy, MAX_JSON_BYTES, MAX_UNPACKED_BYTES } from '../src/save/comicFile.js';
import { Editor } from '../src/core/editor.js';
import { addPage, addObject } from '../src/core/edits.js';
import { createComic, createPage, createObject } from '../src/format/comic.js';
import { ComicFullError, comicBytes, jsonBytes, recount } from '../src/core/sizeBudget.js';
import { FLIP_LIMITS } from '../src/format/flipbook.js';
import { zipSync, strToU8 } from 'fflate';

const PNG_1x1 = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
));

async function comicWithImage(assets, png = PNG_1x1) {
  const comic = createComic('JJ & Mikey!');
  const entry = await assets.put(new Blob([png], { type: 'image/png' }), { width: 1, height: 1 });
  comic.assets[entry.hash] = entry;
  comic.pages[0].objects.push(createObject('image', { assetHash: entry.hash }));
  return comic;
}

/**
 * A 1 x 1 PNG with a trailing byte, so each test's picture has its own hash:
 * the store and the database are shared by every test in this file, and bytes
 * are kept once per hash.
 * @param {number} tag
 * @returns {Uint8Array}
 */
function pngWithTag(tag) {
  const bytes = new Uint8Array(PNG_1x1.length + 1);
  bytes.set(PNG_1x1);
  bytes[PNG_1x1.length] = tag;
  return bytes;
}

/**
 * Make a zip lie about how big one of its entries is: the central directory
 * (and the local header) say `size` while the data is however big it really
 * is. This is what a `.comic` file from outside the app can do.
 * @param {Uint8Array} zipped
 * @param {string} name
 * @param {number} size
 * @returns {Uint8Array}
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

describe('ComicStore', () => {
  it('saves, lists newest first, loads and deletes', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const a = createComic('A');
    const b = createComic('B');
    await store.save(a);
    await new Promise((r) => setTimeout(r, 5));
    await store.save(b);
    const list = await store.list();
    expect(list[0].title).toBe('B');
    expect(await store.load(a.id)).toEqual(a);
    await store.delete(a.id);
    expect(await store.load(a.id)).toBeNull();
  });

  it('deleting a comic forgets its AI requests, and only its own', async () => {
    const assets = await AssetStore.open();
    /** localStorage, as a Map. */
    const map = new Map();
    const requests = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); },
    };
    const store = new ComicStore(assets.db, { requests });
    const a = createComic('A');
    const b = createComic('B');
    await store.save(a);
    await store.save(b);
    addToHistory(requests, a.id, { mode: 'scene', what: 'castle', text: 'A request' }, 1);
    addToHistory(requests, b.id, { mode: 'object', what: 'cup', text: 'B request' }, 2);

    await store.delete(a.id);

    expect(await store.load(a.id)).toBeNull();
    expect(readHistory(requests, a.id)).toEqual([]);
    expect(readHistory(requests, b.id).map((entry) => entry.text)).toEqual(['B request']);
  });

  it('deleting a comic works when the request history cannot be written', async () => {
    const assets = await AssetStore.open();
    const blocked = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    const store = new ComicStore(assets.db, { requests: blocked });
    const c = createComic('C');
    await store.save(c);
    await store.delete(c.id);
    expect(await store.load(c.id)).toBeNull();
  });

  it('auto-saves after changes', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const editor = new Editor({ comic: createComic('Auto') });
    let saves = 0;
    const saver = autoSave(editor, store, { delayMs: 10000, onSaved: () => { saves += 1; } });
    editor.stack.execute(addPage(editor.comic, createPage()));
    editor.stack.execute(addObject(editor.comic, editor.currentPageId, createObject('caption')));
    await saver.flush();
    expect(saves).toBe(1);
    expect((await store.load(editor.comic.id)).pages).toHaveLength(2);
  });

  it('saves the last edit of a comic when another one is opened', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const editor = new Editor({ comic: createComic('Episode 1') });
    const saver = autoSave(editor, store, { delayMs: 10000 });
    const first = editor.comic;
    editor.stack.execute(addPage(first, createPage()));
    editor.loadComic(createComic('Episode 2'));
    await saver.flush();
    expect((await store.load(first.id)).pages).toHaveLength(2);
    expect((await store.load(editor.comic.id)).title).toBe('Episode 2');
  });
});

describe('opening a file that is already here', () => {
  it('opens an identical file straight away, with no question', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const saved = createComic('Mine');
    saved.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(saved);

    let asked = 0;
    const result = await prepareImport(structuredClone(saved), store, { ask: () => { asked += 1; return 'copy'; } });
    expect(asked).toBe(0);
    expect(result.copied).toBe(false);
    expect(result.comic).toEqual(saved);
  });

  it('asks before a changed file with the same id can replace the comic here', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const saved = createComic('Mine');
    saved.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(saved);

    // Someone hands back an altered copy, dated far in the future so that it
    // used to win: it must never replace the comic without being asked.
    const altered = structuredClone(saved);
    altered.updatedAt = '9999-12-31T23:59:59.000Z';
    altered.pages[0].objects.push(createObject('caption', { text: 'not from me' }));

    const answers = [];
    const { comic, copied } = await prepareImport(altered, store, { ask: () => { answers.push('asked'); return 'copy'; } });
    expect(answers).toHaveLength(1);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe(saved.id);
    expect(comic.title).toBe('Mine (copy)');
    // The comic that was here is untouched.
    const kept = await store.load(saved.id);
    expect(kept).toEqual(JSON.parse(JSON.stringify(saved)));
  });

  it('opens a copy when nobody can be asked', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const saved = createComic('Mine');
    await store.save(saved);
    const altered = structuredClone(saved);
    altered.title = 'Mine, changed';
    const { copied } = await prepareImport(altered, store);
    expect(copied).toBe(true);
    expect((await store.load(saved.id)).title).toBe('Mine');
  });

  it('replaces the comic here only when that was the answer', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const saved = createComic('Mine');
    saved.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(saved);
    const changed = structuredClone(saved);
    changed.updatedAt = '2026-12-06T11:00:00.000Z';
    changed.title = 'Mine, renamed';

    const { comic, copied } = await prepareImport(changed, store, { ask: () => 'replace' });
    expect(copied).toBe(false);
    expect(comic.id).toBe(saved.id);
    await store.save(comic);
    expect((await store.load(saved.id)).title).toBe('Mine, renamed');
  });

  it('changes nothing when the child says "not now"', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const saved = createComic('Mine');
    await store.save(saved);
    const changed = structuredClone(saved);
    changed.title = 'Mine, renamed';
    const result = await prepareImport(changed, store, { ask: () => 'cancel' });
    expect(result.cancelled).toBe(true);
    expect((await store.load(saved.id)).title).toBe('Mine');
  });

  it('keeps the newer comic here as "<title> (before replace)" when a file replaces it', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const mine = createComic('Replace me');
    mine.updatedAt = '2026-12-06T10:00:00.000Z';
    mine.pages[0].objects.push(createObject('caption', { text: 'work I did today' }));
    await store.save(mine);

    // An older file, from before that work: replacing with it loses the work
    // unless the comic here is kept first (finding 4).
    const older = createComic('Replace me');
    older.id = mine.id;
    older.updatedAt = '2026-12-01T09:00:00.000Z';

    const { comic, copied, kept } = await prepareImport(older, store, { ask: () => 'replace' });
    expect(copied).toBe(false);
    expect(comic.updatedAt).toBe(older.updatedAt);
    expect(kept).toBe('Replace me (before replace)');
    // The database is shared by this whole file, so only these two rows count.
    const rows = (await store.list()).filter((r) => r.title.startsWith('Replace me'));
    expect(rows.map((r) => r.title).sort()).toEqual(['Replace me', 'Replace me (before replace)']);
    const keep = await store.load(rows.find((r) => r.title === 'Replace me (before replace)').id);
    expect(keep.updatedAt).toBe(mine.updatedAt);
    expect(keep.pages[0].objects).toHaveLength(mine.pages[0].objects.length);
    // Saving it, as the open does, puts the file's version under the old id.
    await store.save(comic);
    expect((await store.load(mine.id)).updatedAt).toBe(older.updatedAt);
  });

  it('does not make that copy when the file is the newer of the two', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const mine = createComic('Newer file');
    mine.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(mine);
    const newer = createComic('Newer file');
    newer.id = mine.id;
    newer.updatedAt = '2026-12-06T11:00:00.000Z';
    const { kept } = await prepareImport(newer, store, { ask: () => 'replace' });
    expect(kept).toBe('');
    const rows = (await store.list()).filter((r) => r.title.startsWith('Newer file'));
    expect(rows.map((r) => r.title)).toEqual(['Newer file']);
  });

  it('a file the child says "not now" to leaves no picture bytes behind', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const fromFile = await comicWithImage(assets, pngWithTag(1));
    const hash = Object.keys(fromFile.assets)[0];
    const blob = await writeComicFile(fromFile, assets);
    // A comic saved here under the same id, showing no pictures at all.
    const here = createComic('JJ & Mikey!');
    here.id = fromFile.id;
    here.updatedAt = '2026-12-01T10:00:00.000Z';
    await store.save(here);
    await assets.delete(hash); // the picture now lives only inside the file

    const read = await readComicFile(blob, assets);
    expect(await assets.has(hash)).toBe(true); // reading a file does put it there
    const result = await prepareImport(read, store, { ask: () => 'cancel' });
    expect(result.cancelled).toBe(true);
    expect(await discardPicturesWrittenBy(assets, store, read)).toEqual([hash]);
    expect(await assets.has(hash)).toBe(false);
  });

  it('"not now" keeps picture bytes another comic still shows', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const fromFile = await comicWithImage(assets, pngWithTag(2));
    const hash = Object.keys(fromFile.assets)[0];
    const blob = await writeComicFile(fromFile, assets);
    // Another comic here shows the same picture: bytes are stored once per
    // hash, so it must stay where it is.
    const other = await comicWithImage(assets, pngWithTag(2));
    other.title = 'Another';
    await store.save(other);
    const here = createComic('JJ & Mikey!');
    here.id = fromFile.id;
    here.updatedAt = '2026-12-01T10:00:00.000Z';
    await store.save(here);
    await assets.delete(hash);

    const read = await readComicFile(blob, assets);
    await prepareImport(read, store, { ask: () => 'cancel' });
    expect(await discardPicturesWrittenBy(assets, store, read)).toEqual([]);
    expect(await assets.has(hash)).toBe(true);
  });

  it('the discard takes away only bytes this read wrote, and only when it is called', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const fromFile = await comicWithImage(assets, pngWithTag(4));
    const hash = Object.keys(fromFile.assets)[0];
    const blob = await writeComicFile(fromFile, assets);
    await assets.delete(hash);
    const read = await readComicFile(blob, assets);
    // Reading a file writes its pictures; nothing takes them away unless an
    // answer of "not now" asks for it, which is what the discard does.
    expect(await assets.has(hash)).toBe(true);
    expect(await discardPicturesWrittenBy(assets, store, read)).toEqual([hash]);
  });

  it('opens an older file as a copy named as it always was', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const newer = createComic('Mine');
    newer.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(newer);
    const older = structuredClone(newer);
    older.updatedAt = '2026-12-01T10:00:00.000Z';
    const { comic, copied } = await prepareImport(older, store);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe(newer.id);
    expect(comic.title).toBe('Mine (older copy)');
  });
});

describe('.comic files', () => {
  it('round-trips a comic with its images', async () => {
    const assets = await AssetStore.open();
    const comic = await comicWithImage(assets);
    const blob = await writeComicFile(comic, assets);
    const hash = Object.keys(comic.assets)[0];
    await assets.delete(hash);
    const back = await readComicFile(blob, assets);
    expect(back).toEqual(comic);
    expect(await assets.has(hash)).toBe(true);
  });

  it('rejects files that are not comics or are damaged', async () => {
    const assets = await AssetStore.open();
    await expect(readComicFile(new Blob(['hello']), assets)).rejects.toThrow(/not a comic/);
    const noJson = new Blob([zipSync({ 'x.txt': strToU8('x') })]);
    await expect(readComicFile(noJson, assets)).rejects.toThrow(/not a comic/);
    const bad = createComic();
    bad.pages = [];
    const damaged = new Blob([zipSync({ 'comic.json': strToU8(JSON.stringify(bad)) })]);
    await expect(readComicFile(damaged, assets)).rejects.toThrow(/damaged/);
  });

  it('rejects a picture whose bytes do not match its hash', async () => {
    const assets = await AssetStore.open();
    const comic = await comicWithImage(assets);
    const hash = Object.keys(comic.assets)[0];
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      [`images/${hash}.png`]: new Uint8Array([9, 9, 9]),
    })]);
    await expect(readComicFile(file, assets)).rejects.toThrow(/damaged|not a PNG or JPEG/);
  });

  it('refuses a small file that unpacks to something huge', async () => {
    const assets = await AssetStore.open();
    // Zeros compress about 1000 to 1, so this file is tiny on disk.
    const bomb = new Blob([zipSync({ 'comic.json': new Uint8Array(MAX_JSON_BYTES + 1) }, { level: 9 })]);
    expect(bomb.size).toBeLessThan(100 * 1024);
    await expect(readComicFile(bomb, assets)).rejects.toThrow(/too big/);
  });

  it('refuses a zip that says 396 bytes and really hands over 4 MB', async () => {
    const assets = await AssetStore.open();
    // Stored, not deflated, so the bytes really are all there: only the sizes
    // in the zip's own records are small. Trusting them skipped the 8 MB JSON
    // budget (finding 5).
    const big = new Uint8Array(4 * 1024 * 1024).fill(0x20);
    const zipped = lieAboutSize(zipSync({ 'comic.json': [big, { level: 0 }] }, { level: 0 }), 'comic.json', 396);
    await expect(readComicFile(new Blob([zipped]), assets)).rejects.toThrow('This file is too big to open.');
  });

  it('refuses a zip that says an entry is bigger than it really is', async () => {
    const assets = await AssetStore.open();
    const comic = createComic('Short');
    const zipped = lieAboutSize(zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) }), 'comic.json', 4096);
    // The bytes that come out are a whole comic.json, but the zip said 4096:
    // a file that cannot even count its own bytes is not opened.
    await expect(readComicFile(new Blob([zipped]), assets)).rejects.toThrow('This comic file is damaged.');
  });

  it('a 33 KB zip claiming 396 bytes never unpacks to 32 MB', async () => {
    const assets = await AssetStore.open();
    // 32 MB of zeros compress to about 33 KB. The reviewer's worry was that the
    // unpacker grows its buffer past the size the zip declares; fflate 0.8.3
    // unpacks into a buffer of exactly the declared size, so this is refused
    // and never costs 32 MB. The declared-size check is what keeps that true
    // if the unpacker ever changes.
    const zeros = new Uint8Array(32 * 1024 * 1024);
    const zipped = lieAboutSize(zipSync({ 'comic.json': zeros }, { level: 9 }), 'comic.json', 396);
    expect(zipped.length).toBeLessThan(64 * 1024);
    const before = process.memoryUsage().arrayBuffers;
    await expect(readComicFile(new Blob([zipped]), assets)).rejects.toThrow(/too big|damaged/);
    const grew = process.memoryUsage().arrayBuffers - before;
    expect(grew).toBeLessThan(8 * 1024 * 1024);
  });

  it('skips extra files inside the zip', async () => {
    const assets = await AssetStore.open();
    const comic = createComic('Extras');
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      'secret/huge.bin': new Uint8Array(1024),
    })]);
    const back = await readComicFile(file, assets);
    expect(back.title).toBe('Extras');
  });

  it('rejects a picture whose bytes are not really a PNG or JPEG', async () => {
    const assets = await AssetStore.open();
    const bytes = new TextEncoder().encode('<html>not a picture</html>');
    const hash = await hashBlob(new Blob([bytes]));
    const comic = createComic('Mislabelled');
    comic.assets[hash] = { hash, mime: 'image/png', width: 100, height: 100 };
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      [`images/${hash}.png`]: bytes,
    })]);
    await expect(readComicFile(file, assets)).rejects.toThrow('That picture is not a PNG or JPEG.');
  });

  it('refuses a .comic whose picture is not the size it declares', async () => {
    const assets = await AssetStore.open();
    // A real 1 x 1 PNG, declared as 100 x 100.
    const hash = await hashBlob(new Blob([PNG_1x1]));
    const comic = createComic('Lying size');
    comic.assets[hash] = { hash, mime: 'image/png', width: 100, height: 100 };
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      [`images/${hash}.png`]: PNG_1x1,
    })]);
    await expect(readComicFile(file, assets)).rejects.toThrow(/wrong size/);
  });

  it('refuses a huge picture hiding behind a small declared size', async () => {
    const assets = await AssetStore.open();
    // A whole PNG (header, one IDAT, IEND) whose header says 30000 x 30000,
    // declared as 100 x 100. CRCs are not read, so these are zeros.
    const huge = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
      0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, // 30000 x 30000
      8, 6, 0, 0, 0,
      0, 0, 0, 0, // IHDR CRC
      0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 0, // IDAT, empty
      0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0, // IEND
    ]);
    const hash = await hashBlob(new Blob([huge]));
    const comic = createComic('Huge');
    comic.assets[hash] = { hash, mime: 'image/png', width: 100, height: 100 };
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      [`images/${hash}.png`]: huge,
    })]);
    await expect(readComicFile(file, assets)).rejects.toThrow(/too many pixels/);
  });

  it('refuses a picture whose size cannot be read', async () => {
    const assets = await AssetStore.open();
    // The PNG signature and nothing else: no IHDR, so no real size.
    const stub = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const hash = await hashBlob(new Blob([stub]));
    const comic = createComic('Stub');
    comic.assets[hash] = { hash, mime: 'image/png', width: 1, height: 1 };
    const file = new Blob([zipSync({
      'comic.json': strToU8(JSON.stringify(comic)),
      [`images/${hash}.png`]: stub,
    })]);
    await expect(readComicFile(file, assets)).rejects.toThrow(/could not be read/);
  });

  it('refuses a zip with more entries than a comic could need', async () => {
    const assets = await AssetStore.open();
    const files = {};
    for (let i = 0; i < 401; i += 1) files[`x${i}.txt`] = strToU8('x');
    const file = new Blob([zipSync(files)]);
    await expect(readComicFile(file, assets)).rejects.toThrow(/too big/);
  });

  it('refuses a tiny zip64 claim of billions of entries before unpacking', () => {
    // 98 bytes: a zip64 locator and an end record that claim 0xffffffff entries.
    const bytes = new Uint8Array(98);
    bytes.set([0x50, 0x4b, 0x06, 0x07], 56); // zip64 locator
    bytes.set([0x50, 0x4b, 0x05, 0x06], 76); // end of central directory
    bytes.set([0xff, 0xff], 84); // entries on this disk
    bytes.set([0xff, 0xff], 86); // total entries
    bytes.set([0xff, 0xff, 0xff, 0xff], 88); // directory size
    expect(() => readZipEnd(bytes)).toThrow();
    return expect(readComicFile(new Blob([bytes]), {})).rejects.toThrow(/too big/);
  });

  it('counts the bytes that really came out of the zip', () => {
    expect(unpackedTooBig({ 'comic.json': { length: 1024 } })).toBe(false);
    expect(unpackedTooBig({ a: { length: MAX_UNPACKED_BYTES + 1 } })).toBe(true);
    // Each entry under its own limit, but together over the output budget.
    const many = {};
    for (let i = 0; i < 20; i += 1) many[`f${i}`] = { length: 10 * 1024 * 1024 };
    expect(unpackedTooBig(many)).toBe(true);
  });

  it('keeps unknown fields in a comic file (forward compatibility)', async () => {
    const assets = await AssetStore.open();
    const comic = createComic('Future');
    comic.fromTheFuture = { lens: 'wide' };
    comic.pages[0].objects.push({ ...createObject('bubble'), futureField: true });
    const file = new Blob([zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) })]);
    const back = await readComicFile(file, assets);
    expect(back.fromTheFuture).toEqual({ lens: 'wide' });
    expect(back.pages[0].objects[0].futureField).toBe(true);
  });

  it('makes safe file names', () => {
    expect(comicFileName({ title: 'JJ & Mikey: Part 2!' })).toBe('jj-mikey-part-2.comic');
    expect(comicFileName({ title: '***' })).toBe('comic.comic');
  });
});

describe('renaming a saved comic', () => {
  it('changes the title, saves it and counts as a new edit', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('Old name');
    comic.updatedAt = '2026-12-01T10:00:00.000Z';
    await store.save(comic);

    const name = await renameComic(store, comic, '  Space   Cats  ');

    expect(name).toBe('Space Cats');
    expect(comic.title).toBe('Space Cats');
    // A new edit, so the file export, the recovery question and "Save to Drive"
    // all see the rename through their ordinary paths.
    expect(comic.updatedAt > '2026-12-01T10:00:00.000Z').toBe(true);
    const saved = await store.load(comic.id);
    expect(saved.title).toBe('Space Cats');
    expect((await store.list())[0].title).toBe('Space Cats');
  });

  it('keeps the old name, and writes nothing, for a blank or the same name', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('Mine');
    await store.save(comic);
    const savedAt = (await store.list())[0].savedAt;

    expect(await renameComic(store, comic, '   ')).toBeNull();
    expect(await renameComic(store, comic, 'Mine')).toBeNull();

    expect(comic.title).toBe('Mine');
    expect((await store.list())[0].savedAt).toBe(savedAt);
  });

  it('stops a very long name at 80 letters, as the name box does', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('Short');
    const name = await renameComic(store, comic, 'x'.repeat(200));
    expect(name).toHaveLength(80);
    expect((await store.load(comic.id)).title).toHaveLength(80);
  });

  // Review fix 1: the whole comic is written again under the new name, so the
  // running byte total the editor checks every edit against has to move with
  // it, and a name that would burst the cap is refused before anything changes.
  it('counts the new name in the running size of the open comic', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('A short name');
    recount(comic);
    const before = comicBytes(comic);
    expect(before).toBe(jsonBytes(comic));

    await renameComic(store, comic, 'x'.repeat(80));

    // The counter is the exact size of the comic again, not the size it had
    // before the rename (an 80-letter name is 79 bytes more than this one).
    expect(comic.title).toHaveLength(80);
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(comicBytes(comic)).toBeGreaterThan(before);
  });

  it('saves the same byte count for a name that is shorter', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('x'.repeat(80));
    recount(comic);
    const before = comicBytes(comic);

    await renameComic(store, comic, 'Short');

    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(comicBytes(comic)).toBeLessThan(before);
  });

  it('refuses a new name that would take a full comic over the size cap', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('Tiny');
    // A comic ten bytes under the cap: any longer name bursts it.
    comic.extra = 'y'.repeat(FLIP_LIMITS.maxComicBytes - jsonBytes(comic) - 10);
    recount(comic);

    await expect(renameComic(store, comic, 'x'.repeat(80))).rejects.toBeInstanceOf(ComicFullError);

    // Nothing changed, and the counter still matches the comic.
    expect(comic.title).toBe('Tiny');
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(await store.load(comic.id)).toBeNull();
  });

  // Review fix 2: a save that fails must not leave the new name in memory, or
  // the child's retry of the same name would find it already there and do
  // nothing at all.
  it('puts the old name and stamp back when the save fails', async () => {
    const comic = createComic('Old name');
    comic.updatedAt = '2026-12-01T10:00:00.000Z';
    recount(comic);
    const before = comicBytes(comic);
    let fails = true;
    const store = {
      save: async () => {
        if (fails) throw new Error('Saving was interrupted.');
        return '2026-12-02T10:00:00.000Z';
      },
    };

    await expect(renameComic(store, comic, 'New name')).rejects.toThrow('Saving was interrupted.');

    expect(comic.title).toBe('Old name');
    expect(comic.updatedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(comicBytes(comic)).toBe(before);

    // The same name, asked for again, is saved this time.
    fails = false;
    expect(await renameComic(store, comic, 'New name')).toBe('New name');
    expect(comic.title).toBe('New name');
    expect(comic.updatedAt > '2026-12-01T10:00:00.000Z').toBe(true);
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
  });
});

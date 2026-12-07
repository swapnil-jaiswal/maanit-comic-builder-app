import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../src/core/assets.js';
import { ComicStore, autoSave, prepareImport, renameComic } from '../src/save/projects.js';
import { addToHistory, readHistory } from '../src/packages/aipicture/history.js';
import { writeComicFile, readComicFile, comicFileName, MAX_JSON_BYTES } from '../src/save/comicFile.js';
import { Editor } from '../src/core/editor.js';
import { addPage, addObject } from '../src/core/edits.js';
import { createComic, createPage, createObject } from '../src/format/comic.js';
import { ComicFullError, comicBytes, jsonBytes, recount } from '../src/core/sizeBudget.js';
import { FLIP_LIMITS } from '../src/format/flipbook.js';
import { zipSync, strToU8 } from 'fflate';

async function comicWithImage(assets) {
  const comic = createComic('JJ & Mikey!');
  const entry = await assets.put(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }), { width: 4, height: 4 });
  comic.assets[entry.hash] = entry;
  comic.pages[0].objects.push(createObject('image', { assetHash: entry.hash }));
  return comic;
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

describe('opening an older file', () => {
  it('opens it as a copy so newer work is kept', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const newer = createComic('Mine');
    newer.updatedAt = '2026-12-06T10:00:00.000Z';
    await store.save(newer);
    const older = { ...newer, updatedAt: '2026-12-01T10:00:00.000Z' };
    const { comic, copied } = await prepareImport(older, store);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe(newer.id);
    expect(comic.title).toBe('Mine (older copy)');
    const same = await prepareImport({ ...newer, updatedAt: '2026-12-07T10:00:00.000Z' }, store);
    expect(same.copied).toBe(false);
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
    await expect(readComicFile(file, assets)).rejects.toThrow(/damaged/);
  });

  it('refuses a small file that unpacks to something huge', async () => {
    const assets = await AssetStore.open();
    // Zeros compress about 1000 to 1, so this file is tiny on disk.
    const bomb = new Blob([zipSync({ 'comic.json': new Uint8Array(MAX_JSON_BYTES + 1) }, { level: 9 })]);
    expect(bomb.size).toBeLessThan(100 * 1024);
    await expect(readComicFile(bomb, assets)).rejects.toThrow(/too big/);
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

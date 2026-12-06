import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../src/core/assets.js';
import { ComicStore, autoSave } from '../src/save/projects.js';
import { writeComicFile, readComicFile, comicFileName } from '../src/save/comicFile.js';
import { Editor } from '../src/core/editor.js';
import { addPage, addObject } from '../src/core/edits.js';
import { createComic, createPage, createObject } from '../src/format/comic.js';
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

  it('makes safe file names', () => {
    expect(comicFileName({ title: 'JJ & Mikey: Part 2!' })).toBe('jj-mikey-part-2.comic');
    expect(comicFileName({ title: '***' })).toBe('comic.comic');
  });
});

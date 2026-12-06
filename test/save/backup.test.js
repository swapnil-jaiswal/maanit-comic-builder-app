import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { ComicStore } from '../../src/save/projects.js';
import { BackupFailed, copyTitle, keepCopy } from '../../src/save/backup.js';
import { createComic, createPage, createObject } from '../../src/format/comic.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';

/**
 * A comic with a picture on its cover, so the copy has real pages and a real
 * asset hash to carry over.
 * @param {AssetStore} assets
 * @param {string} title
 * @param {'tall'|'wide'|'square'} [shape]
 */
async function comicWithPicture(assets, title, shape = 'tall') {
  const comic = createComic(title, shape);
  const entry = await assets.put(new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/png' }), { width: 4, height: 4 });
  comic.assets[entry.hash] = entry;
  const page = createPage();
  page.objects.push(createObject('image', { assetHash: entry.hash }));
  page.objects.push(createObject('caption', { text: 'Hello there' }));
  comic.pages.push(page);
  return comic;
}

/** A store whose save always fails, as a full disk does. */
function quotaFullStore(real) {
  return {
    save: async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); },
    load: (id) => real.load(id),
    list: () => real.list(),
    delete: (id) => real.delete(id),
  };
}

/** A store that accepts the write but hands back something different. */
function lossyStore(real) {
  return {
    save: (comic) => real.save(comic),
    load: async (id) => {
      const back = await real.load(id);
      return back ? { ...back, pages: [] } : back;
    },
    list: () => real.list(),
    delete: (id) => real.delete(id),
  };
}

describe('keepCopy', () => {
  it('keeps a copy with a new id and a shape-named title, and leaves the original alone', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'My comic');
    await store.save(comic);
    const before = JSON.parse(JSON.stringify(comic));

    const copyId = await keepCopy(store, comic);

    expect(copyId).not.toBe(comic.id);
    const copy = await store.load(copyId);
    expect(copy.id).toBe(copyId);
    expect(copy.title).toBe('My comic (Tall)');
    expect(copy.pages).toEqual(before.pages);
    expect(copy.assets).toEqual(before.assets);
    expect(Object.keys(copy.assets)).toEqual(Object.keys(before.assets));
    // The original is untouched, id included.
    expect(comic).toEqual(before);
    expect(await store.load(comic.id)).toEqual(before);
  });

  it('names the copy after the shape it has', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const wide = createComic('My comic', 'wide');
    expect(wide.page).toEqual(PAGE_SIZES.wide);

    const copyId = await keepCopy(store, wide);

    expect((await store.load(copyId)).title).toBe('My comic (Wide)');
  });

  it('gives the copy fresh createdAt and updatedAt and the same asset hashes', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Time test');
    comic.createdAt = '2020-01-01T00:00:00.000Z';
    comic.updatedAt = '2020-01-02T00:00:00.000Z';
    await store.save(comic);

    const copyId = await keepCopy(store, comic);
    const copy = await store.load(copyId);

    expect(copy.createdAt > '2020-01-02T00:00:00.000Z').toBe(true);
    expect(copy.updatedAt > '2020-01-02T00:00:00.000Z').toBe(true);
    expect(copy.updatedAt >= copy.createdAt).toBe(true);
    expect(Object.keys(copy.assets).sort()).toEqual(Object.keys(comic.assets).sort());
  });

  it('the copy is on disk: a fresh ComicStore on the same DB loads it', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Fresh store');
    await store.save(comic);
    const copyId = await keepCopy(store, comic);

    const fresh = new ComicStore(assets.db);
    const copy = await fresh.load(copyId);

    expect(copy).not.toBeNull();
    expect(copy.title).toBe('Fresh store (Tall)');
    expect(copy.pages).toEqual(comic.pages);
    expect(copy.pages[1].objects).toHaveLength(2);
  });

  it('editing the original afterwards does not change the copy', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Edit later');
    await store.save(comic);
    const copyId = await keepCopy(store, comic);
    const kept = await store.load(copyId);

    comic.title = 'Edited';
    comic.pages[0].objects.push(createObject('caption', { text: 'More' }));
    comic.pages.push(createPage());
    await store.save(comic);

    expect(await store.load(copyId)).toEqual(kept);
    expect((await store.load(copyId)).title).toBe('Edit later (Tall)');
    expect(await store.load(comic.id)).not.toEqual(kept);
  });

  it('a save that the browser refuses (full disk) throws BackupFailed and writes nothing', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Full disk');
    await store.save(comic);
    const idsBefore = (await store.list()).map((row) => row.id);

    const failing = quotaFullStore(store);
    await expect(keepCopy(failing, comic)).rejects.toBeInstanceOf(BackupFailed);

    expect((await store.list()).map((row) => row.id)).toEqual(idsBefore);
    expect(await store.load(comic.id)).toEqual(comic);
  });

  it('a read-back that does not match throws BackupFailed', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Corrupted');

    await expect(keepCopy(lossyStore(store), comic)).rejects.toBeInstanceOf(BackupFailed);
  });

  it('the failure message is plain English a child can read', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = createComic('Plain words');
    await store.save(comic);

    /** @type {Error | null} */
    let caught = null;
    try {
      await keepCopy(quotaFullStore(store), comic);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(BackupFailed);
    expect(caught.message).toBe("I couldn't keep a copy. Your comic is unchanged.");
    expect(caught.message).not.toMatch(/quota|error|undefined|null|\[object/i);
  });

  it('two copies at once get two ids, and neither overwrites the other', async () => {
    const assets = await AssetStore.open();
    const store = new ComicStore(assets.db);
    const comic = await comicWithPicture(assets, 'Twice');
    await store.save(comic);

    const [first, second] = await Promise.all([keepCopy(store, comic), keepCopy(store, comic)]);

    expect(first).not.toBe(second);
    expect(first).not.toBe(comic.id);
    expect(second).not.toBe(comic.id);
    const a = await store.load(first);
    const b = await store.load(second);
    expect(a.pages).toEqual(comic.pages);
    expect(b.pages).toEqual(comic.pages);
    expect(a.id).toBe(first);
    expect(b.id).toBe(second);
  });
});

/**
 * Review fix 4: the shape label used to be cut off a long title, because
 * `${title} (Tall)`.slice(0, 120) shortens from the end. The title is cut
 * first, so the label the copy is told apart by always survives.
 */
describe('copyTitle', () => {
  /** A comic with this title and shape, and nothing else. */
  function titled(title, shape) {
    return { title, page: PAGE_SIZES[shape] };
  }

  it('adds the shape after a short title', () => {
    expect(copyTitle(titled('My comic', 'tall'))).toBe('My comic (Tall)');
    expect(copyTitle(titled('My comic', 'wide'))).toBe('My comic (Wide)');
    expect(copyTitle(titled('My comic', 'square'))).toBe('My comic (Square)');
  });

  it('keeps the shape label on a title of the full 120 characters', () => {
    const title = 'a'.repeat(120);
    const copy = copyTitle(titled(title, 'wide'));
    expect(copy.length).toBeLessThanOrEqual(120);
    expect(copy.endsWith(' (Wide)')).toBe(true);
    expect(copy.startsWith('a'.repeat(120 - ' (Wide)'.length))).toBe(true);
  });

  it('keeps the shape label when the title is longer than the limit', () => {
    const copy = copyTitle(titled('My very long comic '.repeat(20), 'square'));
    expect(copy.length).toBeLessThanOrEqual(120);
    expect(copy.endsWith(' (Square)')).toBe(true);
  });

  it('does not leave a space before the label when it cuts at one', () => {
    // 112 characters of title fill the room left for it and one more: the cut
    // lands on a space, and that space must not double the label's own.
    const copy = copyTitle(titled(`${'b'.repeat(112)} cde`, 'tall'));
    expect(copy).toBe(`${'b'.repeat(112)} (Tall)`);
    expect(copy.length).toBeLessThanOrEqual(120);
  });

  it('survives a title that is empty or missing', () => {
    expect(copyTitle({ title: '', page: PAGE_SIZES.tall })).toBe(' (Tall)');
    expect(copyTitle({ page: PAGE_SIZES.wide })).toBe(' (Wide)');
  });
});

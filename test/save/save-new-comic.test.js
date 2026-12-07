import 'fake-indexeddb/auto';
/**
 * Change shape F2, the save half: saveNewComic(store, comic) keeps a comic the
 * caller already made (new id, own title) and proves it is on disk, the same
 * way keepCopy does (hermes/convert/PLAN.md). keepCopy keeps its behaviour:
 * test/save/backup.test.js stays green unchanged.
 */
import { describe, it, expect } from 'vitest';
import { AssetStore } from '../../src/core/assets.js';
import { ComicStore } from '../../src/save/projects.js';
import { BackupFailed, keepCopy, saveNewComic } from '../../src/save/backup.js';
import { createComic, createPage } from '../../src/format/comic.js';

/** The same store the app uses, on fake-indexeddb (as test/save/backup.test.js does). */
let assetsPromise = null;
async function freshStore() {
  if (!assetsPromise) assetsPromise = AssetStore.open();
  const assets = await assetsPromise;
  return new ComicStore(assets.db);
}

function aComic(title = 'Copy me - page 1 (Wide)') {
  const comic = createComic(title, 'wide');
  comic.pages.push(createPage('story', 'w2'));
  return comic;
}

describe('saveNewComic', () => {
  it('saves the comic as it is, under its own id and title, and hands the id back', async () => {
    const store = await freshStore();
    const comic = aComic();
    const id = await saveNewComic(store, comic);
    expect(id).toBe(comic.id);
    const back = await store.load(id);
    expect(back.title).toBe('Copy me - page 1 (Wide)');
    expect(back.pages).toHaveLength(2);
  });

  it('a refused write throws BackupFailed and leaves nothing behind', async () => {
    const real = await freshStore();
    const deleted = [];
    const store = {
      save: async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); },
      load: (id) => real.load(id),
      delete: async (id) => { deleted.push(id); },
    };
    const comic = aComic();
    await expect(saveNewComic(store, comic)).rejects.toBeInstanceOf(BackupFailed);
    expect(deleted).toEqual([comic.id]);
  });

  it('a read-back that differs throws BackupFailed and removes the half-saved comic', async () => {
    const real = await freshStore();
    const deleted = [];
    const store = {
      save: (c) => real.save(c),
      load: async (id) => ({ ...(await real.load(id)), title: 'something else' }),
      delete: async (id) => { deleted.push(id); return real.delete(id); },
    };
    const comic = aComic();
    await expect(saveNewComic(store, comic)).rejects.toBeInstanceOf(BackupFailed);
    expect(deleted).toEqual([comic.id]);
    expect(await real.load(comic.id)).toBeFalsy();
  });

  it('says the copy, not the comic, failed', async () => {
    const store = { save: async () => { throw new Error('no'); }, load: async () => null };
    const error = await saveNewComic(store, aComic()).catch((e) => e);
    expect(error.message).toBe("I couldn't save the copy. Your comic is unchanged.");
  });

  it('keepCopy still keeps a shape-named copy with a new id', async () => {
    const store = await freshStore();
    const comic = createComic('Old one', 'tall');
    const id = await keepCopy(store, comic);
    expect(id).not.toBe(comic.id);
    expect((await store.load(id)).title).toBe('Old one (Tall)');
  });
});

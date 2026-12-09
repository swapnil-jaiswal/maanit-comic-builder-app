// @vitest-environment jsdom
/**
 * The picture row format changed (bytes instead of a Blob), and the database
 * version has to say so: a tab still running the old build reads such a row as
 * a picture with nothing in it, so the version is raised on its own and
 * watchVersionChange() sends that tab to reload.
 *
 * The upgrade itself changes no store, so every row a version 4 database held —
 * a picture written as a Blob, and a My cast row — is still there, and still
 * reads, when the app opens it as version 5.
 *
 * This file also covers the small things that came with the change: the bytes
 * of a picture are read once and both hashed and stored, `getBytes()` hands a
 * file writer the bytes of either kind of row, and the error helper a failed
 * transaction uses never rejects with null.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
// fake-indexeddb's clone keeps a Node Blob as a Blob; the jsdom one it cannot
// clone, so the old row a version 4 database left is written with this one.
import { Blob as NodeBlob } from 'node:buffer';
import { unzipSync } from 'fflate';
import { AssetStore, hashBlob } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { createComic } from '../../src/format/comic.js';
import { recount } from '../../src/core/sizeBudget.js';
import { writeComicFile } from '../../src/save/comicFile.js';
import { writeCastFile } from '../../src/save/castFile.js';

/** A real 20×20 PNG, the same picture test/core/assets-bytes.test.js uses. */
const PNG = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
    'base64',
  ),
);
const WIDTH = 20;
const HEIGHT = 20;
/** The hash of those bytes, worked out outside the code under test. */
const PNG_HASH = 'fe0584b9f212275fb3def551e1d2826798a6aad1254878758285b7a1cde3d25b';

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A version 4 database, as the app left it: the four stores, a picture row that
 * holds the Blob itself (the old format), and one My cast row.
 * @param {IDBFactory} idb
 */
function version4Database(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open('comic-studio', 4);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('assets', { keyPath: 'hash' });
      db.createObjectStore('comics', { keyPath: 'id' });
      db.createObjectStore('cast', { keyPath: 'castId' });
      db.createObjectStore('castGone', { keyPath: 'castId' });
    };
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction(['assets', 'cast'], 'readwrite');
      t.objectStore('assets').put({
        hash: PNG_HASH,
        mime: 'image/png',
        width: WIDTH,
        height: HEIGHT,
        blob: new NodeBlob([PNG], { type: 'image/png' }),
      });
      t.objectStore('cast').put({
        castId: 'cast-1',
        kind: 'object',
        name: 'Hill',
        updatedAt: '2026-12-01T00:00:00.000Z',
        bytes: PNG.length,
      });
      t.oncomplete = () => {
        db.close();
        resolve(undefined);
      };
      t.onerror = () => reject(t.error);
    };
    req.onerror = () => reject(req.error);
  });
}

/** One row, as some older or damaged row: whatever this hands it. */
function rowDatabase(row) {
  return {
    transaction() {
      const request = { result: row, error: null, addEventListener() {} };
      const t = { error: null, objectStore: () => ({ get: () => request, put: () => request }) };
      queueMicrotask(() => {
        if (typeof t.oncomplete === 'function') t.oncomplete();
      });
      return t;
    },
  };
}

/** A database whose transactions fail the way this test says they do. */
function failingDatabase({ transactionError = null, requestError = null } = {}) {
  return {
    transaction() {
      const request = { result: undefined, error: requestError, addEventListener() {} };
      const t = {
        error: transactionError,
        objectStore: () => ({ get: () => request, put: () => request, getAll: () => request }),
      };
      queueMicrotask(() => {
        if (typeof t.onabort === 'function') t.onabort({ target: { error: null } });
      });
      return t;
    },
  };
}

describe('the version a picture-row change needs', () => {
  it('is 5, so a tab on the old build is closed and told to reload', async () => {
    const assets = await AssetStore.open(new IDBFactory());
    expect(assets.db.version).toBe(5);
    // No store came or went: the upgrade is only the version.
    expect([...assets.db.objectStoreNames].sort()).toEqual(['assets', 'cast', 'castGone', 'comics']);
    assets.db.close();
  });

  it('keeps every row of a version 4 database: the Blob picture and the cast row', async () => {
    const idb = new IDBFactory();
    await version4Database(idb);

    const assets = await AssetStore.open(idb);
    const blob = await assets.get(PNG_HASH);
    expect(blob).toBeInstanceOf(NodeBlob);
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);

    const row = await new Promise((resolve, reject) => {
      const req = assets.db.transaction('cast', 'readonly').objectStore('cast').get('cast-1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect(row.name).toBe('Hill');
    expect(row.kind).toBe('object');
    assets.db.close();
  });
});

describe('storing a picture', () => {
  it('reads its bytes once, and hashes exactly the bytes it stores', async () => {
    const assets = await AssetStore.open(new IDBFactory());
    const blob = new Blob([PNG], { type: 'image/png' });
    const read = blob.arrayBuffer.bind(blob);
    let reads = 0;
    blob.arrayBuffer = () => {
      reads += 1;
      return read();
    };

    const entry = await assets.put(blob, { width: WIDTH, height: HEIGHT });
    expect(reads).toBe(1);
    // The same hash as before the change: the bytes, not the way they arrived.
    expect(entry.hash).toBe(PNG_HASH);
    expect(await hashBlob(new Blob([PNG], { type: 'image/png' }))).toBe(PNG_HASH);
    expect(new Uint8Array(await assets.getBytes(entry.hash))).toEqual(PNG);
    assets.db.close();
  });
});

describe('the bytes of a picture', () => {
  it('are the stored bytes of a row written now', async () => {
    const assets = await AssetStore.open(new IDBFactory());
    const entry = await assets.put(new Blob([PNG], { type: 'image/png' }), { width: WIDTH, height: HEIGHT });
    expect(new Uint8Array(await assets.getBytes(entry.hash))).toEqual(PNG);
    assets.db.close();
  });

  it('are read out of the Blob of a row an older version wrote', async () => {
    const row = { hash: PNG_HASH, mime: 'image/png', width: WIDTH, height: HEIGHT, blob: new Blob([PNG], { type: 'image/png' }) };
    const assets = new AssetStore(rowDatabase(row));
    expect(new Uint8Array(await assets.getBytes(row.hash))).toEqual(PNG);
  });

  it('are null, with a warning, for a row that holds neither', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const row = { hash: 'c'.repeat(64), mime: 'image/png', width: WIDTH, height: HEIGHT };
    const assets = new AssetStore(rowDatabase(row));
    expect(await assets.getBytes(row.hash)).toBeNull();
    expect(warn).toHaveBeenCalledWith('picture row has no bytes:', row.hash);

    warn.mockClear();
    expect(await assets.get(row.hash)).toBeNull();
    expect(warn).toHaveBeenCalledWith('picture row has no bytes:', row.hash);
  });
});

describe('the file writers', () => {
  it('take the bytes straight from the store instead of making a Blob first', async () => {
    // A store that fails loudly if a writer still asks for a Blob.
    const assets = {
      get() { throw new Error('a writer should have asked for bytes'); },
      getBytes: async (hash) => (hash === PNG_HASH ? PNG.buffer.slice(0) : null),
    };

    const comic = createComic('Bytes not Blobs');
    comic.assets[PNG_HASH] = { hash: PNG_HASH, mime: 'image/png', width: WIDTH, height: HEIGHT };
    recount(comic);
    const file = await writeComicFile(comic, assets);
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    expect(files[`images/${PNG_HASH}.png`]).toEqual(PNG);

    const item = {
      castId: 'cast-1',
      kind: 'object',
      name: 'Hill',
      updatedAt: '2026-12-01T00:00:00.000Z',
      assets: { [PNG_HASH]: { hash: PNG_HASH, mime: 'image/png', width: WIDTH, height: HEIGHT } },
    };
    const castFile = await writeCastFile(item, assets);
    const inside = unzipSync(new Uint8Array(await castFile.arrayBuffer()));
    expect(inside[`images/${PNG_HASH}.png`]).toEqual(PNG);
  });

  it('says a picture is missing when the store has no bytes for it', async () => {
    const comic = createComic('Missing picture');
    comic.assets[PNG_HASH] = { hash: PNG_HASH, mime: 'image/png', width: WIDTH, height: HEIGHT };
    recount(comic);
    await expect(writeComicFile(comic, { getBytes: async () => null })).rejects.toThrow('missing');
  });
});

describe('a transaction that fails without an error of its own', () => {
  it('rejects My cast with a real Error, never null', async () => {
    const store = new CastStore(failingDatabase({ transactionError: null, requestError: null }));
    await expect(store.tx('readonly', (s) => s.get('anything'))).rejects.toBeInstanceOf(Error);
    await expect(store.tx('readonly', (s) => s.get('anything'))).rejects.toThrow('Storage was interrupted.');
  });

  it('rejects one of My cast’s own writes with a real Error, never null', async () => {
    const store = new CastStore(failingDatabase({ transactionError: null, requestError: null }));
    await expect(store.change('cast-1', (row) => row)).rejects.toBeInstanceOf(Error);
    await expect(store.change('cast-1', (row) => row)).rejects.toThrow('Storage was interrupted.');
  });
});
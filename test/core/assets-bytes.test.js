// @vitest-environment jsdom
/**
 * WebKit will not store a Blob in IndexedDB. A put holding one fails with
 * UnknownError ("Error preparing Blob/File data to be stored in object store"),
 * and the transaction it fails in carries no error of its own, so a rejection
 * built from the transaction alone hands the caller `null`.
 *
 * Pictures are therefore stored as their bytes plus their type, and a row an
 * older version wrote (which holds the Blob itself) still loads.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { unzipSync } from 'fflate';
import { AssetStore } from '../../src/core/assets.js';
import { createComic } from '../../src/format/comic.js';
import { recount } from '../../src/core/sizeBudget.js';
import { writeComicFile } from '../../src/save/comicFile.js';

/** A real 20×20 PNG: the store checks the picture's own bytes. */
const PNG = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
    'base64',
  ),
);
const WIDTH = 20;
const HEIGHT = 20;
const WEBKIT_FAILURE = 'Error preparing Blob/File data to be stored in object store';

const realPut = IDBObjectStore.prototype.put;
const realGetAllKeys = IDBObjectStore.prototype.getAllKeys;

/** Does this row hold a Blob (the one thing WebKit refuses)? */
function holdsBlob(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some((item) => item instanceof Blob);
}

/**
 * Fail a put the way WebKit fails one: a request error, no error on the
 * transaction, and not a thrown exception.
 */
function refuseLikeWebKit(store) {
  const listeners = [];
  const failure = Object.assign(new Error(WEBKIT_FAILURE), { name: 'UnknownError' });
  const request = {
    result: undefined,
    error: failure,
    addEventListener(type, fn) {
      if (type === 'error') listeners.push(fn);
    },
  };
  // A real request keeps the transaction open until it answers; the abort has
  // to happen while it is still open, and before it commits.
  realGetAllKeys.call(store);
  queueMicrotask(() => {
    for (const fn of listeners) fn();
    try {
      store.transaction.abort();
    } catch {
      // The store had already gone: nothing left to abort.
    }
  });
  return request;
}

/** A database whose transactions fail with whatever this test says they do. */
function failingDatabase({ transactionError, requestError }) {
  return {
    transaction() {
      const listeners = [];
      const request = {
        result: undefined,
        error: requestError,
        addEventListener(type, fn) {
          if (type === 'error') listeners.push(fn);
        },
      };
      const t = {
        error: transactionError,
        objectStore: () => ({ put: () => request }),
      };
      queueMicrotask(() => {
        for (const fn of listeners) fn();
        if (typeof t.onabort === 'function') t.onabort({ target: { error: null } });
      });
      return t;
    },
  };
}

let refusesBlobs = false;

beforeAll(() => {
  IDBObjectStore.prototype.put = function put(value, key) {
    if (refusesBlobs && holdsBlob(value)) return refuseLikeWebKit(this);
    return realPut.call(this, value, key);
  };
});

afterAll(() => {
  IDBObjectStore.prototype.put = realPut;
});

beforeEach(() => {
  refusesBlobs = false;
});

/** A database whose one row is whatever this test hands it. */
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

describe('a picture on a store that refuses Blobs (WebKit)', () => {
  it('saves the picture and makes the comic file', async () => {
    refusesBlobs = true;
    const assets = await AssetStore.open();
    const blob = new Blob([PNG], { type: 'image/png' });

    const entry = await assets.put(blob, { width: WIDTH, height: HEIGHT });
    expect(entry.mime).toBe('image/png');
    expect(await assets.has(entry.hash)).toBe(true);

    const back = await assets.get(entry.hash);
    expect(back).toBeInstanceOf(Blob);
    expect(back.type).toBe('image/png');
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(PNG);
    expect(await assets.url(entry.hash)).toMatch(/^blob:/);

    // The whole comic: the JSON and its picture, zipped as a .comic file.
    const comic = createComic('Kept on a phone');
    comic.assets[entry.hash] = entry;
    recount(comic);
    const file = await writeComicFile(comic, assets);
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    expect(files['comic.json']).toBeTruthy();
    expect(files[`images/${entry.hash}.png`]).toEqual(PNG);
    assets.releaseAll();
  });

  it('still loads a row an older version wrote with the Blob itself', async () => {
    // fake-indexeddb's clone turns a stored Blob into a plain object, which a
    // real browser does not do: this is the row Chrome or Firefox would hand
    // back from a version that stored the Blob itself.
    const old = new Blob([PNG], { type: 'image/png' });
    const row = { hash: 'a'.repeat(64), mime: 'image/png', width: WIDTH, height: HEIGHT, blob: old };

    const blob = await new AssetStore(rowDatabase(row)).get(row.hash);
    expect(blob).toBe(old);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);
  });

  it('loads a row of bytes as a picture of its own type', async () => {
    const row = { hash: 'b'.repeat(64), mime: 'image/jpeg', width: WIDTH, height: HEIGHT, bytes: PNG.buffer };

    const blob = await new AssetStore(rowDatabase(row)).get(row.hash);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/jpeg');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);
  });
});

describe('a transaction that fails without an error of its own', () => {
  it('rejects with the failing request’s error, which is a real Error', async () => {
    const failure = Object.assign(new Error(WEBKIT_FAILURE), { name: 'UnknownError' });
    const assets = new AssetStore(failingDatabase({ transactionError: null, requestError: failure }));
    await expect(assets.tx('readwrite', (store) => store.put({ hash: 'x' }))).rejects.toThrow(WEBKIT_FAILURE);
    await expect(assets.tx('readwrite', (store) => store.put({ hash: 'x' }))).rejects.toBeInstanceOf(Error);
  });

  it('rejects with a real Error even when nothing else says why', async () => {
    const assets = new AssetStore(failingDatabase({ transactionError: null, requestError: null }));
    await expect(assets.tx('readwrite', (store) => store.put({ hash: 'y' }))).rejects.toThrow('Storage was interrupted.');
  });
});

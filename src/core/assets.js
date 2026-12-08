/**
 * Image store shared by every package (save, import, export, AI).
 *
 * Image bytes live in IndexedDB, keyed by the lowercase SHA-256 hex hash of
 * their content. The comic JSON only holds the hash (see docs/FORMAT.md).
 * Object URLs are cached and must be released when no longer shown, so the
 * old laptop does not keep every image in memory.
 */

const DB_NAME = 'comic-studio';
const DB_VERSION = 3;
const STORE = 'assets';
/** Saved comics (src/save/projects.js). Created here so one upgrade makes both stores. */
export const COMICS_STORE = 'comics';
/** My cast (src/core/castStore.js): the saved characters, objects and backgrounds. */
export const CAST_STORE = 'cast';

/**
 * @param {Blob} blob
 * @returns {Promise<string>} lowercase SHA-256 hex
 */
export async function hashBlob(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  let hex = '';
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** @returns {Promise<IDBDatabase>} */
export function openDatabase(idb = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'hash' });
      if (!db.objectStoreNames.contains(COMICS_STORE)) db.createObjectStore(COMICS_STORE, { keyPath: 'id' });
      // An older database only gains the store it does not have yet, so the
      // pictures and comics already in this browser are left exactly as they are.
      if (!db.objectStoreNames.contains(CAST_STORE)) db.createObjectStore(CAST_STORE, { keyPath: 'castId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Please close other Comic Studio tabs and reload.'));
  });
}

export class AssetStore {
  /** @param {IDBDatabase} db */
  constructor(db) {
    this.db = db;
    /** @type {Map<string, string>} */
    this.urls = new Map();
  }

  /** @param {IDBFactory} [idb] */
  static async open(idb) {
    return new AssetStore(await openDatabase(idb));
  }

  /**
   * Store an image. Storing the same bytes twice keeps one copy.
   * @param {Blob} blob  PNG or JPEG, already shrunk to at most 1600 px.
   * @param {{ width: number, height: number }} size
   * @returns {Promise<{ hash: string, mime: string, width: number, height: number }>}
   *   the entry to put in comic.assets
   */
  async put(blob, { width, height }) {
    if (blob.type !== 'image/png' && blob.type !== 'image/jpeg') {
      throw new Error('Only PNG and JPEG pictures can be stored.');
    }
    const hash = await hashBlob(blob);
    await this.tx('readwrite', (store) => store.put({ hash, mime: blob.type, width, height, blob }));
    return { hash, mime: blob.type, width, height };
  }

  /** @param {string} hash @returns {Promise<Blob | null>} */
  async get(hash) {
    const row = await this.tx('readonly', (store) => store.get(hash));
    return row ? row.blob : null;
  }

  /** @param {string} hash @returns {Promise<boolean>} */
  async has(hash) {
    const key = await this.tx('readonly', (store) => store.getKey(hash));
    return key !== undefined;
  }

  /** @param {string} hash */
  async delete(hash) {
    this.release(hash);
    await this.tx('readwrite', (store) => store.delete(hash));
  }

  /** @returns {Promise<string[]>} every stored hash */
  async keys() {
    return this.tx('readonly', (store) => store.getAllKeys());
  }

  /**
   * An object URL for showing the image. Call release() when it is no longer shown.
   * @param {string} hash
   * @returns {Promise<string | null>}
   */
  async url(hash) {
    const cached = this.urls.get(hash);
    if (cached) return cached;
    const blob = await this.get(hash);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.urls.set(hash, url);
    return url;
  }

  /** @param {string} hash */
  release(hash) {
    const url = this.urls.get(hash);
    if (url) URL.revokeObjectURL(url);
    this.urls.delete(hash);
  }

  releaseAll() {
    for (const hash of [...this.urls.keys()]) this.release(hash);
  }

  /**
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   */
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Storage was interrupted.'));
    });
  }
}

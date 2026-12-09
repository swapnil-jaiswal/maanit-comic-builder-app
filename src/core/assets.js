/**
 * Image store shared by every package (save, import, export, AI).
 *
 * Image bytes live in IndexedDB, keyed by the lowercase SHA-256 hex hash of
 * their content. The comic JSON only holds the hash (see docs/FORMAT.md).
 * Object URLs are cached and must be released when no longer shown, so the
 * old laptop does not keep every image in memory.
 */

const DB_NAME = 'comic-studio';
/**
 * 4 added the castGone store.
 * 5 changed no store: it marks the picture rows that hold bytes
 * (`bytes` + `mime`) instead of the Blob itself (`blob`). A tab still running
 * the older build reads such a row as a picture with nothing in it, so the
 * version is raised on its own: watchVersionChange() then closes that tab and
 * tells it to reload, instead of letting it show comics with missing pictures.
 */
const DB_VERSION = 5;
const STORE = 'assets';
/** Saved comics (src/save/projects.js). Created here so one upgrade makes both stores. */
export const COMICS_STORE = 'comics';
/** My cast (src/core/castStore.js): the saved characters, objects and backgrounds. */
export const CAST_STORE = 'cast';
/**
 * What My cast deleted for good (src/core/castStore.js): one record per item
 * that left the bin, so a Google Drive sync can still be told about it after
 * the row is gone. It is written in the same transaction as the delete, so a
 * delete can never lose its record.
 */
export const CAST_GONE_STORE = 'castGone';

/** Said when another tab holds the database open, so the upgrade cannot run. */
export const OPEN_BLOCKED_MESSAGE = 'Please close other Comic Studio tabs and reload.';
/** Said when another tab upgraded the database under this page. */
export const OPEN_UPDATED_MESSAGE = 'Comic Studio was updated in another tab. Please reload this page.';

/**
 * Tell the page when another tab needs this connection closed (it is upgrading
 * the database). The connection is let go at once — holding it would keep that
 * other tab blocked — and the child is told why the tools went quiet, on the
 * app's own message line (src/main.js listens for `app-message`).
 * @param {IDBDatabase} db
 */
function watchVersionChange(db) {
  db.onversionchange = () => {
    db.close();
    if (typeof document === 'undefined' || !document || typeof document.dispatchEvent !== 'function') return;
    if (typeof CustomEvent !== 'function') return;
    document.dispatchEvent(new CustomEvent('app-message', { detail: { message: OPEN_UPDATED_MESSAGE, sticky: true } }));
  };
}

/**
 * The SHA-256 of some bytes, as lowercase hex.
 * @param {ArrayBuffer | Uint8Array} bytes
 * @returns {Promise<string>}
 */
async function hashBytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  let hex = '';
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/**
 * @param {Blob} blob
 * @returns {Promise<string>} lowercase SHA-256 hex
 */
export async function hashBlob(blob) {
  return hashBytes(await blob.arrayBuffer());
}

/**
 * The error a failed transaction should be rejected with — never null.
 *
 * The error the transaction carries is not always the error that happened:
 * WebKit leaves `request.error` set and `transaction.error` null when a put is
 * refused, so a rejection built from the transaction alone would hand the
 * caller `null` instead of a reason. Every transaction that rejects calls this,
 * so no caller has to guard against a missing error.
 * @param {IDBTransaction | null} t
 * @param {IDBRequest | null | undefined} request the request the transaction ran
 * @param {Event | null | undefined} [event] the error or abort event, if there was one
 * @returns {Error}
 */
export function transactionError(t, request, event) {
  const fromEvent = event && event.target && event.target.error ? event.target.error : null;
  return (t && t.error) || (request && request.error) || fromEvent || new Error('Storage was interrupted.');
}

/** @returns {Promise<IDBDatabase>} */
export function openDatabase(idb = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    // Another tab held the database open: the upgrade could not run, and this
    // page went on without a store. The request may still finish later, once
    // that tab closes — that connection is too late to be the one this call
    // asked for, and holding it would block the next upgrade, so it is closed.
    let refused = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'hash' });
      if (!db.objectStoreNames.contains(COMICS_STORE)) db.createObjectStore(COMICS_STORE, { keyPath: 'id' });
      // An older database only gains the store it does not have yet, so the
      // pictures and comics already in this browser are left exactly as they are.
      if (!db.objectStoreNames.contains(CAST_STORE)) db.createObjectStore(CAST_STORE, { keyPath: 'castId' });
      // Added in version 4: the items My cast deleted for good, so a Drive
      // sync still hears about a delete after the row has gone.
      if (!db.objectStoreNames.contains(CAST_GONE_STORE)) db.createObjectStore(CAST_GONE_STORE, { keyPath: 'castId' });
    };
    req.onsuccess = () => {
      const db = req.result;
      if (refused) {
        db.close();
        return;
      }
      watchVersionChange(db);
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      refused = true;
      reject(new Error(OPEN_BLOCKED_MESSAGE));
    };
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
    // The bytes are read ONCE and both hashed and stored: reading a picked
    // picture twice costs a phone a second copy in memory for nothing.
    const bytes = await blob.arrayBuffer();
    const hash = await hashBytes(bytes);
    // The bytes, not the Blob itself: WebKit will not store a Blob in
    // IndexedDB (it fails the put with UnknownError, "Error preparing
    // Blob/File data to be stored in object store"), and a picture that cannot
    // be stored is a picture the child loses.
    await this.tx('readwrite', (store) => store.put({ hash, mime: blob.type, width, height, bytes }));
    return { hash, mime: blob.type, width, height };
  }

  /**
   * Rows written by an older version hold the Blob itself (`blob`), rows
   * written now hold its bytes (`bytes`) and its type; both still load.
   * @param {string} hash
   * @returns {Promise<Blob | null>}
   */
  async get(hash) {
    const row = await this.tx('readonly', (store) => store.get(hash));
    if (!row) return null;
    if (row.blob) return row.blob;
    if (!row.bytes) {
      console.warn('picture row has no bytes:', hash);
      return null;
    }
    return new Blob([row.bytes], { type: row.mime || 'application/octet-stream' });
  }

  /**
   * A picture's bytes, without making a Blob of them: a file writer can put
   * them straight into its zip. Rows an older version wrote (the Blob itself)
   * are read out of that Blob; rows written now are the stored bytes.
   * @param {string} hash
   * @returns {Promise<ArrayBuffer | null>}
   */
  async getBytes(hash) {
    const row = await this.tx('readonly', (store) => store.get(hash));
    if (!row) return null;
    if (row.blob) return row.blob.arrayBuffer();
    if (!row.bytes) {
      console.warn('picture row has no bytes:', hash);
      return null;
    }
    return row.bytes;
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
      t.onerror = (event) => reject(transactionError(t, req, event));
      t.onabort = (event) => reject(transactionError(t, req, event));
    });
  }
}

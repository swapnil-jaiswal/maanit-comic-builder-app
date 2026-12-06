/**
 * Auto-save comics to IndexedDB (plan B3 and B5).
 * The comic JSON is stored as a string; its images are in the asset store.
 */
import { COMICS_STORE } from '../core/assets.js';

export class ComicStore {
  /** @param {IDBDatabase} db */
  constructor(db) {
    this.db = db;
  }

  /** @param {object} comic */
  async save(comic) {
    const row = {
      id: comic.id,
      title: comic.title,
      updatedAt: comic.updatedAt,
      savedAt: new Date().toISOString(),
      json: JSON.stringify(comic),
    };
    await this.tx('readwrite', (store) => store.put(row));
    return row.savedAt;
  }

  /** @param {string} id @returns {Promise<object | null>} */
  async load(id) {
    const row = await this.tx('readonly', (store) => store.get(id));
    return row ? JSON.parse(row.json) : null;
  }

  /** @returns {Promise<{ id: string, title: string, savedAt: string }[]>} newest first */
  async list() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .map(({ id, title, savedAt }) => ({ id, title, savedAt }))
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
  }

  /** @param {string} id */
  async delete(id) {
    await this.tx('readwrite', (store) => store.delete(id));
  }

  /**
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   */
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(COMICS_STORE, mode);
      const req = fn(t.objectStore(COMICS_STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Saving was interrupted.'));
    });
  }
}

/**
 * Save the editor's comic a short time after each change.
 * @param {import('../core/editor.js').Editor} editor
 * @param {ComicStore} store
 * @param {{ delayMs?: number, onSaved?: (at: string) => void, onError?: (e: Error) => void }} [options]
 * @returns {{ flush: () => Promise<void> }}
 */
export function autoSave(editor, store, { delayMs = 1000, onSaved = () => {}, onError = () => {} } = {}) {
  let timer = 0;
  let pending = false;
  let saving = Promise.resolve();
  const run = () => {
    clearTimeout(timer);
    if (!pending) return saving;
    pending = false;
    saving = saving
      .then(() => store.save(editor.comic))
      .then(onSaved)
      .catch((e) => onError(e));
    return saving;
  };
  const schedule = () => {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  };
  editor.on('change', schedule);
  editor.on('comic', schedule);
  return { flush: run };
}

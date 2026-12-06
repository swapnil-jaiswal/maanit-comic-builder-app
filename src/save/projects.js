/**
 * Auto-save comics to IndexedDB (plan B3 and B5).
 * The comic JSON is stored as a string; its images are in the asset store.
 */
import { COMICS_STORE } from '../core/assets.js';
import { newId } from '../format/comic.js';
import { clearHistory } from '../packages/aipicture/history.js';

/**
 * The browser's localStorage, where the AI request history lives, or null when
 * there is none (a node test, or a browser that blocks storage).
 * @returns {import('../packages/aipicture/history.js').HistoryStorage | null}
 */
function defaultRequestStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Touching localStorage throws when the browser blocks it.
    return null;
  }
}

export class ComicStore {
  /**
   * @param {IDBDatabase} db
   * @param {{ requests?: import('../packages/aipicture/history.js').HistoryStorage | null }} [options]
   *   `requests` is where the AI request history lives (localStorage in the
   *   browser). It is forgotten with the comic, so a deleted comic leaves no
   *   list behind.
   */
  constructor(db, { requests = defaultRequestStorage() } = {}) {
    this.db = db;
    this.requests = requests;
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

  /** @returns {Promise<{ id: string, title: string, updatedAt: string, savedAt: string }[]>} newest first */
  async list() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .map(({ id, title, updatedAt, savedAt }) => ({ id, title, updatedAt, savedAt }))
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
  }

  /** @param {string} id @returns {Promise<{ id: string, updatedAt: string } | null>} */
  async info(id) {
    const row = await this.tx('readonly', (store) => store.get(id));
    return row ? { id: row.id, updatedAt: row.updatedAt } : null;
  }

  /**
   * Delete a comic from My comics. Its AI request history goes with it: the
   * comic is gone, so the last 20 requests of it are forgotten too.
   * @param {string} id
   */
  async delete(id) {
    await this.tx('readwrite', (store) => store.delete(id));
    // The comic is already gone. A blocked or full storage must not make the
    // delete look failed, so the history part is best effort.
    try {
      clearHistory(this.requests, id);
    } catch {
      // Nothing to forget.
    }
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
  /** The comic that has unsaved changes, kept even after another is opened. */
  let dirty = null;
  let saving = Promise.resolve();
  const run = () => {
    clearTimeout(timer);
    if (!dirty) return saving;
    const comic = dirty;
    dirty = null;
    saving = saving
      .then(() => store.save(comic))
      .then(onSaved)
      .catch((e) => onError(e));
    return saving;
  };
  const schedule = () => {
    dirty = editor.comic;
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  };
  // Clearing the undo history is not an edit (and happens while a new comic loads).
  editor.on('change', (change) => { if (!change || change.type !== 'clear') schedule(); });
  editor.on('comic', () => {
    // A different comic was opened: save the last edits of the old one now.
    if (dirty && dirty !== editor.comic) run();
    schedule();
  });
  return { flush: run };
}

/**
 * Decide how to store a comic opened from a file. If this browser already
 * has a newer version of the same comic, the file is opened as a copy with
 * a new id, so the newer work is never overwritten.
 * @param {object} comic from readComicFile
 * @param {ComicStore} store
 * @returns {Promise<{ comic: object, copied: boolean }>}
 */
export async function prepareImport(comic, store) {
  const existing = await store.info(comic.id);
  if (!existing || !(existing.updatedAt > comic.updatedAt)) return { comic, copied: false };
  const copy = { ...comic, id: newId('comic'), title: `${comic.title} (older copy)`.slice(0, 120) };
  return { comic: copy, copied: true };
}

/**
 * Auto-save comics to IndexedDB (plan B3 and B5).
 * The comic JSON is stored as a string; its images are in the asset store.
 */
import { COMICS_STORE } from '../core/assets.js';
import { newId } from '../format/comic.js';
import { chargeGrowth, guardGrowth, patchDelta, utf8Length } from '../core/sizeBudget.js';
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

/**
 * The last `savedAt` this tab wrote, in milliseconds since 1970. Two saves can
 * land in the same millisecond (a fast disk, a coarse clock), and "newest
 * first" is what the recovery dialog and My comics are built on: the comic the
 * child just changed must never tie with the copy the change kept (review fix
 * 3). Every save is stamped strictly later than the one before it.
 */
let lastSavedAt = 0;

/**
 * A `savedAt` stamp that is always later than the last one written.
 * @returns {string}
 */
function nextSavedAt() {
  const now = Date.now();
  lastSavedAt = now > lastSavedAt ? now : lastSavedAt + 1;
  return new Date(lastSavedAt).toISOString();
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
      savedAt: nextSavedAt(),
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
      // A binned comic is out of My comics but still in the browser: it is
      // listed by binList instead, and nothing is deleted until it expires.
      .filter((row) => !row.binnedAt)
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
   * Put a saved comic in the bin: it leaves My comics but stays in this
   * browser, with all of its bytes, for BIN_DAYS days.
   *
   * The comic that is open right now is never binned (pass its id as
   * `openId`): its auto-save would write it straight back and the child would
   * see it reappear. The check is here as well as in the button, so no other
   * caller can do it either.
   *
   * @param {string} id
   * @param {{ openId?: string | null, now?: number }} [options]
   * @returns {Promise<string | null>} the `binnedAt` stamp, or null when there
   *   was nothing to bin (the comic is open now, or it is not in this browser)
   */
  async bin(id, { openId = null, now = Date.now() } = {}) {
    if (openId && id === openId) return null;
    return readModifyWrite(this.db, id, (row) => {
      // Already binned: keeping the first stamp keeps its 30 days honest.
      if (!row.binnedAt || !Number.isFinite(Date.parse(row.binnedAt))) {
        row.binnedAt = new Date(now).toISOString();
      }
      return row.binnedAt;
    });
  }

  /**
   * Take a comic back out of the bin, exactly as it went in: the row (its id,
   * title, pages, `updatedAt` and `savedAt`) is the one that was there all
   * along, so it is simply listed again, and the Drive record keyed by its id
   * still names the same file.
   * @param {string} id
   * @returns {Promise<{ id: string, title: string, updatedAt: string, savedAt: string } | null>}
   *   the comic that came back, or null when it is no longer here
   */
  async restore(id) {
    return readModifyWrite(this.db, id, (row) => {
      if (!row.binnedAt) return null;
      delete row.binnedAt;
      return { id: row.id, title: row.title, updatedAt: row.updatedAt, savedAt: row.savedAt };
    });
  }

  /**
   * The comics in the bin, most recently binned first, with the whole days
   * each one has left. Comics whose 30 days are up are left out: they are
   * deleted by `purgeBin`, which My comics runs first.
   * @param {{ now?: number }} [options]
   * @returns {Promise<BinEntry[]>}
   */
  async binList({ now = Date.now() } = {}) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    return rows
      .filter((row) => row.binnedAt && binDaysLeft(row.binnedAt, now) > 0)
      .map(({ id, title, updatedAt, savedAt, binnedAt }) => ({
        id, title, updatedAt, savedAt, binnedAt, daysLeft: binDaysLeft(binnedAt, now),
      }))
      .sort((a, b) => (a.binnedAt < b.binnedAt ? 1 : -1));
  }

  /**
   * Throw away the comics that have been in the bin for BIN_DAYS days. Called
   * every time My comics opens, so a comic leaves for good even if the bin is
   * never opened. A comic that is still within its 30 days is never touched.
   * @param {number} [now]
   * @returns {Promise<string[]>} the ids that were deleted
   */
  async purgeBin(now = Date.now()) {
    const rows = await this.tx('readonly', (store) => store.getAll());
    const gone = rows.filter((row) => row.binnedAt && binDaysLeft(row.binnedAt, now) === 0).map((row) => row.id);
    for (const id of gone) await this.delete(id);
    return gone;
  }

  /**
   * Empty the bin: throw away every comic in it, whether or not its 30 days
   * are up. The child is asked first (My comics asks with the number); this is
   * the part that cannot be undone.
   * @returns {Promise<string[]>} the ids that were deleted
   */
  async emptyBin() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    const gone = rows.filter((row) => Boolean(row.binnedAt)).map((row) => row.id);
    for (const id of gone) await this.delete(id);
    return gone;
  }

  /**
   * What the bin is holding, so the storage it takes can be counted: the
   * number of comics and the compact bytes of their one saved copy each.
   * Binning never copies a comic, so these bytes are the same bytes My comics
   * was already counting.
   * @returns {Promise<{ count: number, bytes: number }>}
   */
  async binUsage() {
    const rows = await this.tx('readonly', (store) => store.getAll());
    const binned = rows.filter((row) => Boolean(row.binnedAt));
    return {
      count: binned.length,
      bytes: binned.reduce((total, row) => total + utf8Length(String(row.json)), 0),
    };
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

/** The longest comic name, in characters (the same rule the name box applies). */
export const MAX_TITLE_CHARS = 80;

/* ------------------------------------------------------------------ *
 * The bin (design review 8: a comic can be thrown away, but a ten-year-
 * old must be able to get it back).
 *
 * A binned comic is NOT copied: its one saved row keeps all of its bytes
 * and gains a single `binnedAt` stamp, so the bin can never double what a
 * comic takes in storage. My comics lists only the rows without the stamp,
 * and taking a comic back removes the stamp again — same id, same title,
 * same pages, same `updatedAt`, so the Google Drive record (which is keyed
 * by the comic id) still points at the same file.
 * ------------------------------------------------------------------ */

/** How long a comic stays in the bin: after this it is deleted for good. */
export const BIN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a comic stays in the bin, in milliseconds. */
export const BIN_MS = BIN_DAYS * DAY_MS;

/**
 * When a binned comic is deleted for good, in milliseconds since 1970.
 * A stamp this app wrote is always ISO, so anything else means the row was
 * damaged: the comic is then treated as having just gone in the bin rather
 * than being thrown away on a guess (deleting cannot be undone).
 * @param {unknown} binnedAt
 * @returns {number}
 */
export function binExpiresAt(binnedAt) {
  const at = typeof binnedAt === 'string' ? Date.parse(binnedAt) : NaN;
  return (Number.isFinite(at) ? at : Date.now()) + BIN_MS;
}

/**
 * The whole days a binned comic still has in the bin: 30 for one that has
 * just gone in, 1 for one with hours to go, and 0 once it may be thrown
 * away. Never below 0 and never above BIN_DAYS.
 * @param {unknown} binnedAt
 * @param {number} [now]
 * @returns {number}
 */
export function binDaysLeft(binnedAt, now = Date.now()) {
  const left = binExpiresAt(binnedAt) - now;
  if (left <= 0) return 0;
  return Math.min(BIN_DAYS, Math.ceil(left / DAY_MS));
}

/**
 * @typedef {{ id: string, title: string, updatedAt: string, savedAt: string,
 *   binnedAt: string, daysLeft: number }} BinEntry
 */

/** One transaction whose work reads a row and, if there is one, writes it back. */
async function readModifyWrite(db, id, change) {
  const t = db.transaction(COMICS_STORE, 'readwrite');
  const store = t.objectStore(COMICS_STORE);
  const get = store.get(id);
  let answer = null;
  get.onsuccess = () => {
    const row = get.result;
    if (!row) return;
    answer = change(row);
    store.put(row);
  };
  await new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Saving was interrupted.'));
  });
  return answer;
}

/**
 * The `updatedAt` stamp for a rename. As with `nextSavedAt`, two renames in the
 * same millisecond must not tie: "newer" is what every save path compares.
 */
let lastTouchedAt = 0;
function nextUpdatedAt() {
  const now = Date.now();
  lastTouchedAt = now > lastTouchedAt ? now : lastTouchedAt + 1;
  return new Date(lastTouchedAt).toISOString();
}

/**
 * Give a saved comic a new name, and save it.
 *
 * The title is the only field that changes, but the comic counts as a new edit:
 * `updatedAt` moves on and the comic is written through the store again. That
 * is what carries the new name to Google Drive — nothing here renames a Drive
 * file. The next ordinary "☁️ Save to Drive" uploads the comic, and the file
 * takes its name from the title (drive/sync.js `driveFileName`), so the sync
 * rules still decide whether Drive may be written.
 *
 * The whole comic is written again, so the name is part of its size too: the
 * bytes it adds are counted with the shared size-budget helpers, and a name
 * that would take a nearly full comic over the cap is refused before anything
 * is changed (review fix 1). A save that fails puts the old name and stamp
 * back, so the comic on screen never shows a name the store does not have —
 * and asking for that name again is a real change, not a no-op (review fix 2).
 *
 * @param {ComicStore} store
 * @param {object} comic the comic as it is now (changed in place)
 * @param {string} title the words the child typed
 * @returns {Promise<string | null>} the name the comic now has, or null when
 *   nothing was saved (a blank name, or the one it already had)
 */
export async function renameComic(store, comic, title) {
  const name = String(title === undefined || title === null ? '' : title)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE_CHARS)
    .trim();
  if (!name || name === comic.title) return null;
  const previousTitle = comic.title;
  const previousUpdatedAt = comic.updatedAt;
  const updatedAt = nextUpdatedAt();
  // Counted on the comic as it stands, so nothing has to be put back to work
  // out what the change costs. A field the comic does not write counts as
  // absent, which is exactly how compact JSON counts it.
  const delta = patchDelta(comic, { title: name, updatedAt });
  guardGrowth(comic, delta);
  comic.title = name;
  comic.updatedAt = updatedAt;
  try {
    await store.save(comic);
  } catch (e) {
    comic.title = previousTitle;
    comic.updatedAt = previousUpdatedAt;
    throw e;
  }
  chargeGrowth(comic, delta);
  return name;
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
